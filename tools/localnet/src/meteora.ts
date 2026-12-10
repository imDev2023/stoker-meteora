// Meteora's programs for the local chain: DBC, DAMM v2 and the Locker as devnet runs them (ADR 0031, "The local chain").
//
// Their source is under a non-commercial licence and their binaries may not be redistributed, so nothing of them is in
// git, unlike Raydium's under `fixtures/programs`. The chain fetches the deployed programs from devnet when it starts
// and keeps them in an ignored cache, which it fetches again whenever devnet's copy was redeployed. With devnet out of
// reach a warm cache starts the chain as it is, and a cold one stops it with the reason.
//
// `../meteora.json` is the one list of what is fetched; `scripts/meteora-binaries.mjs` reads the same list to keep any
// of it out of git. `meteoraPrograms` is the whole interface: both runtimes load what it returns.
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { LAMPORTS_PER_SOL, PublicKey, SystemProgram } from "@solana/web3.js";
import { meteoraPdas, quoteMintStanding, tokenBadgeData } from "@launchpad/chain/meteora";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");

type Listed = {
  cluster: string;
  genesisHash: string;
  rpcUrl: string;
  programs: { name: string; id: string }[];
  accounts: { name: string; address: string }[];
  funded: { name: string; address: string; sol: number }[];
};
const LISTED = JSON.parse(readFileSync(join(ROOT, "meteora.json"), "utf8")) as Listed;

/** The cluster the programs are fetched from, and the genesis hash a source must answer with to be taken for it. */
export const METEORA_CLUSTER = { name: LISTED.cluster, genesisHash: LISTED.genesisHash } as const;

/** An entry of the list by its name, so the list can gain entries and change order without moving these. */
function listed<T extends { name: string }>(entries: T[], name: string): T {
  const found = entries.find((e) => e.name === name);
  if (!found) throw new Error(`meteora.json lists nothing named "${name}"`);
  return found;
}

/** The three programs the local chain carries, at the addresses devnet and mainnet run them. */
export const METEORA_PROGRAMS = {
  dbc: new PublicKey(listed(LISTED.programs, "DBC").id),
  dammV2: new PublicKey(listed(LISTED.programs, "DAMM v2").id),
  locker: new PublicKey(listed(LISTED.programs, "the Locker").id),
} as const;
/** DAMM v2's config for a graduated pool whose fee the DBC config chooses (`MigrationFeeOption.Customizable`), cloned from devnet. */
export const DAMM_V2_MIGRATION_CONFIG = new PublicKey(listed(LISTED.accounts, "DAMM v2's customizable migration config").address);
/**
 * DBC's pool authority, a plain system account at an address the program derives. It fronts a graduated pool's rent
 * inside `migration_damm_v2`, which fails in DAMM v2 with "insufficient lamports 0" when it holds none, so the local
 * chain gives it SOL of its own rather than copy what devnet's happens to hold.
 */
export const DBC_POOL_AUTHORITY = new PublicKey(listed(LISTED.funded, "DBC's pool authority").address);

const UPGRADEABLE_LOADER = new PublicKey("BPFLoaderUpgradeab1e11111111111111111111111");
// A program-data account opens with its kind (u32, 3), the slot of its last deployment (u64) and its upgrade
// authority as an option (u8 and 32 bytes); the program's bytes follow.
const PROGRAM_DATA_KIND = 3;
const PROGRAM_DATA_HEADER = 4 + 8 + 1 + 32;
const ELF_MAGIC = Buffer.from([0x7f, 0x45, 0x4c, 0x46]);

const programDataAddress = (programId: PublicKey) => PublicKey.findProgramAddressSync([programId.toBuffer()], UPGRADEABLE_LOADER)[0];

export type MeteoraSource = {
  /** The devnet RPC to fetch from; `LOCALNET_DEVNET_RPC_URL`, else the public one. */
  rpcUrl?: string;
  /** Where the fetched programs are kept; `LOCALNET_PROGRAM_CACHE`, else the ignored `tools/localnet/.cache/meteora`. */
  cacheDir?: string;
  /** Hears the one line said when programs were fetched, or when the cache stood in for devnet; the console by default. */
  log?: (line: string) => void;
};

export type MeteoraProgram = { name: string; programId: string; soPath: string; deployedSlot: number; sha256: string; bytes: number };

export type MeteoraPrograms = {
  /** `devnet` when devnet answered and the cache is what it runs now; `cache` when devnet was out of reach. */
  from: "devnet" | "cache";
  programs: MeteoraProgram[];
  /** Account files in the fixtures' format, by address: what was cloned from devnet, and the pool authority with its SOL. */
  accounts: Map<string, string>;
};

type AccountFile = { pubkey: string; account: { lamports: number; data: [string, "base64"]; owner: string; executable: boolean; rentEpoch: 0; space: number } };

type Cached = {
  cluster: string;
  fetchedAt: string;
  programs: Record<string, { deployedSlot: number; sha256: string; bytes: number }>;
  accounts: string[];
};

/** What a JSON-RPC `getAccountInfo` gives for an account, with its data as bytes. */
type Fetched = { lamports: number; owner: string; executable: boolean; data: Buffer };

class Unreachable extends Error {}

/** The RPC's host alone: a provider's URL carries its key in the path or the query, and this text reaches logs. */
function hostOf(rpcUrl: string) {
  try {
    return new URL(rpcUrl).host;
  } catch {
    return "the configured RPC";
  }
}

/** One JSON-RPC call, tried again on a rate limit, a server error or a dropped connection. */
async function rpc<T>(rpcUrl: string, method: string, params: unknown[], opts: { timeoutMs: number; attempts: number }): Promise<T> {
  let last = "";
  for (let attempt = 0; attempt < opts.attempts; attempt++) {
    if (attempt > 0) await new Promise((r) => setTimeout(r, 1_000 * 2 ** (attempt - 1)));
    try {
      const res = await fetch(rpcUrl, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
        signal: AbortSignal.timeout(opts.timeoutMs),
      });
      if (res.status === 429 || res.status >= 500) {
        last = `HTTP ${res.status}`;
        continue;
      }
      if (!res.ok) throw new Unreachable(`${method} answered HTTP ${res.status}`);
      const body = (await res.json()) as { result?: T; error?: { message: string } };
      if (body.error || body.result === undefined) throw new Unreachable(`${method} answered ${body.error?.message ?? "nothing"}`);
      return body.result;
    } catch (e) {
      if (e instanceof Unreachable) throw e;
      // fetch's own errors: no route, a refused connection, a timeout. The cause names which.
      const cause = (e as { cause?: { code?: string; message?: string } }).cause;
      last = cause?.code ?? cause?.message ?? (e as Error).name ?? String(e);
    }
  }
  throw new Unreachable(`${method} failed ${opts.attempts} times (${last})`);
}

type RpcAccount = { lamports: number; owner: string; executable: boolean; data: [string, string] } | null;

async function getAccounts(rpcUrl: string, addresses: PublicKey[], slice: { offset: number; length: number } | null, opts: { timeoutMs: number; attempts: number }) {
  const config = { encoding: "base64", commitment: "finalized", ...(slice ? { dataSlice: slice } : {}) };
  const { value } = await rpc<{ value: RpcAccount[] }>(rpcUrl, "getMultipleAccounts", [addresses.map((a) => a.toBase58()), config], opts);
  return value.map((a): Fetched | null => (a ? { lamports: a.lamports, owner: a.owner, executable: a.executable, data: Buffer.from(a.data[0], "base64") } : null));
}

const sha256 = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");

/** Writes a file whole or not at all, so two chains starting side by side never read half of one. */
function writeWhole(path: string, content: string | Uint8Array) {
  const partial = `${path}.${process.pid}.partial`;
  writeFileSync(partial, content);
  renameSync(partial, path);
}

const accountFile = (address: string, a: { lamports: number; owner: string; data: Buffer }): AccountFile => ({
  pubkey: address,
  // The validator reads `rentEpoch` as a u64 and devnet gives u64::MAX, which JSON cannot carry; 0 means the same.
  account: { lamports: a.lamports, data: [a.data.toString("base64"), "base64"], owner: a.owner, executable: false, rentEpoch: 0, space: a.data.length },
});

/** The cache as it stands, when every listed program and account is in it and each program's bytes are the ones recorded. */
function readCache(cacheDir: string): { cached: Cached; programs: MeteoraProgram[] } | null {
  const file = join(cacheDir, "cache.json");
  if (!existsSync(file)) return null;
  let cached: Cached;
  try {
    cached = JSON.parse(readFileSync(file, "utf8")) as Cached;
  } catch {
    return null;
  }
  if (cached.cluster !== LISTED.cluster) return null;
  const programs: MeteoraProgram[] = [];
  for (const { name, id } of LISTED.programs) {
    const known = cached.programs?.[id];
    const soPath = join(cacheDir, `${id}.so`);
    if (!known || !existsSync(soPath) || sha256(readFileSync(soPath)) !== known.sha256) return null;
    programs.push({ name, programId: id, soPath, ...known });
  }
  for (const { address } of LISTED.accounts) if (!cached.accounts?.includes(address) || !existsSync(join(cacheDir, `${address}.json`))) return null;
  return { cached, programs };
}

/** The account files both runtimes load: the cloned accounts from the cache, and the funded ones written here. */
function accountFiles(cacheDir: string): Map<string, string> {
  const files = new Map<string, string>();
  for (const { address } of LISTED.accounts) files.set(address, join(cacheDir, `${address}.json`));
  for (const { address, sol } of LISTED.funded) {
    const path = join(cacheDir, `${address}.json`);
    writeWhole(path, JSON.stringify(accountFile(address, { lamports: sol * LAMPORTS_PER_SOL, owner: SystemProgram.programId.toBase58(), data: Buffer.alloc(0) })));
    files.set(address, path);
  }
  return files;
}

/**
 * Brings the cache level with devnet and returns what it holds. One small request reads when each program was last
 * deployed; a program is downloaded only when the cache has none or devnet's was deployed since.
 */
async function refresh(rpcUrl: string, cacheDir: string, have: ReturnType<typeof readCache>, log: (line: string) => void): Promise<MeteoraProgram[]> {
  // A warm cache gives up on devnet quickly, since the chain starts without it; a cold one has nothing else to start on
  // (CI's every run), so it waits out a rate limit: five tries over fifteen seconds.
  const quick = { timeoutMs: 8_000, attempts: have ? 2 : 5 };
  const genesis = await rpc<string>(rpcUrl, "getGenesisHash", [], quick);
  if (genesis !== LISTED.genesisHash)
    throw new Error(`${hostOf(rpcUrl)} is not ${LISTED.cluster} (its genesis is ${genesis}): Meteora's programs are fetched from ${LISTED.cluster} alone`);

  const ids = LISTED.programs.map((p) => new PublicKey(p.id));
  const programData = ids.map(programDataAddress);
  const [headers, cloned] = await Promise.all([
    getAccounts(rpcUrl, programData, { offset: 0, length: PROGRAM_DATA_HEADER }, quick),
    getAccounts(rpcUrl, LISTED.accounts.map((a) => new PublicKey(a.address)), null, quick),
  ]);

  // Every download first and every file after, so a download that fails leaves the cache as it was, still whole.
  const programs: MeteoraProgram[] = [];
  const downloads: { soPath: string; elf: Buffer }[] = [];
  const fetched: string[] = [];
  for (const [i, program] of LISTED.programs.entries()) {
    const header = headers[i];
    if (!header || header.owner !== UPGRADEABLE_LOADER.toBase58() || header.data.readUInt32LE(0) !== PROGRAM_DATA_KIND)
      throw new Error(`${program.name} (${program.id}) is not an upgradeable program on ${LISTED.cluster}`);
    const kept = have?.programs.find((p) => p.programId === program.id);
    if (kept && kept.deployedSlot === Number(header.data.readBigUInt64LE(4))) {
      programs.push(kept);
      continue;
    }
    // The whole program-data account, a megabyte or two: the one large download, and only on a cold or stale cache.
    const [whole] = await getAccounts(rpcUrl, [programData[i]!], null, { timeoutMs: 120_000, attempts: 5 });
    const elf = whole?.data.subarray(PROGRAM_DATA_HEADER);
    if (!whole || !elf || !elf.subarray(0, 4).equals(ELF_MAGIC)) throw new Error(`${program.name}'s program data on ${LISTED.cluster} is not a program`);
    const soPath = join(cacheDir, `${program.id}.so`);
    // The slot is read from the download itself: devnet may have redeployed between the two requests.
    const deployedSlot = Number(whole.data.readBigUInt64LE(4));
    downloads.push({ soPath, elf });
    programs.push({ name: program.name, programId: program.id, soPath, deployedSlot, sha256: sha256(elf), bytes: elf.length });
    fetched.push(`${program.name} (${(elf.length / 1e6).toFixed(1)} MB, deployed at slot ${deployedSlot}${kept ? `, the cache had slot ${kept.deployedSlot}` : ""})`);
  }
  for (const [i, account] of LISTED.accounts.entries()) if (!cloned[i]) throw new Error(`${account.name} (${account.address}) does not exist on ${LISTED.cluster}`);
  for (const { soPath, elf } of downloads) writeWhole(soPath, elf);
  for (const [i, account] of LISTED.accounts.entries()) writeWhole(join(cacheDir, `${account.address}.json`), JSON.stringify(accountFile(account.address, cloned[i]!)));
  const cached: Cached = {
    cluster: LISTED.cluster,
    fetchedAt: fetched.length || !have ? new Date().toISOString() : have.cached.fetchedAt,
    programs: Object.fromEntries(programs.map((p) => [p.programId, { deployedSlot: p.deployedSlot, sha256: p.sha256, bytes: p.bytes }])),
    accounts: LISTED.accounts.map((a) => a.address),
  };
  writeWhole(join(cacheDir, "cache.json"), JSON.stringify(cached, null, 2));
  if (fetched.length) log(`local chain: fetched from ${LISTED.cluster} into ${cacheDir}: ${fetched.join(", ")}`);
  return programs;
}

/**
 * Meteora's programs and the accounts they need, ready for a runtime to load: fetched from devnet into the cache when
 * it has none or devnet's were redeployed, and read from the cache as it is when devnet cannot be reached. Throws, with
 * the reason and the remedy, when the cache is cold and devnet is out of reach.
 */
export async function meteoraPrograms(source: MeteoraSource = {}): Promise<MeteoraPrograms> {
  const rpcUrl = source.rpcUrl ?? process.env.LOCALNET_DEVNET_RPC_URL ?? LISTED.rpcUrl;
  const cacheDir = source.cacheDir ?? process.env.LOCALNET_PROGRAM_CACHE ?? join(ROOT, ".cache", "meteora");
  const log = source.log ?? ((line: string) => console.warn(line));
  mkdirSync(cacheDir, { recursive: true });
  const have = readCache(cacheDir);
  try {
    const programs = await refresh(rpcUrl, cacheDir, have, log);
    return { from: "devnet", programs, accounts: accountFiles(cacheDir) };
  } catch (e) {
    const reason = (e as Error).message;
    if (!(e instanceof Unreachable)) throw e;
    if (!have) {
      throw new Error(
        `the local chain cannot start: Meteora's programs (${LISTED.programs.map((p) => p.name).join(", ")}) are not in the cache at ${cacheDir}, ` +
          `and ${LISTED.cluster} could not be reached at ${hostOf(rpcUrl)} to fetch them: ${reason}. ` +
          `They are never in git, so the first start needs ${LISTED.cluster}: check the connection and start again, or name another ${LISTED.cluster} RPC in LOCALNET_DEVNET_RPC_URL.`,
        { cause: e },
      );
    }
    log(`local chain: ${LISTED.cluster} could not be reached at ${hostOf(rpcUrl)} (${reason}); starting on Meteora's programs as cached on ${have.cached.fetchedAt}`);
    return { from: "cache", programs: have.programs, accounts: accountFiles(cacheDir) };
  }
}

/**
 * Meteora's token badges for the chain's quote mints, written to `dir` as account files by address.
 *
 * DBC pairs a coin with a Token-2022 mint that has issuer extensions (every tokenized stock: a permanent delegate, a
 * pause switch, a transfer hook slot) only when Meteora's operator has made a token badge for it, and on mainnet it has
 * for most of them, by whole issuer catalogs. Nothing on a local chain can call that operator, so the chain stands in
 * for it the way it stands in for Raydium's admin with the GlobalConfigs: it plants the badge account itself, for every
 * quote mint among `mints` (account files by address) that needs one and charges no transfer fee. A mint that charges
 * a fee gets none, as the taxed quote the chain makes for itself gets none, so both cases can be tested: badged, and in
 * need of a badge it does not have.
 */
export function tokenBadgeFixtures(dir: string, mints: Map<string, string>): Map<string, string> {
  const out = new Map<string, string>();
  for (const [address, path] of mints) {
    const fixture = JSON.parse(readFileSync(path, "utf8")) as { account: { data: [string, string]; owner: string } };
    const mint = new PublicKey(address);
    let standing;
    try {
      // The epoch only matters to a transfer fee that is scheduled, and a mint with any fee config beyond zero gets no badge here.
      standing = quoteMintStanding(mint, { owner: new PublicKey(fixture.account.owner), data: Buffer.from(fixture.account.data[0], "base64") }, 0);
    } catch {
      continue; // not a mint: a Metaplex metadata account among the quote files
    }
    if (standing.pairs !== "badge" || standing.transferFee) continue;
    const data = tokenBadgeData(mint);
    const badge = meteoraPdas.dbc.tokenBadge(mint).toBase58();
    const file: AccountFile = {
      pubkey: badge,
      // Rent-exempt at the rate every cluster has had since genesis, with room to spare.
      account: { lamports: (data.length + 128) * 6_960 * 3, data: [data.toString("base64"), "base64"], owner: METEORA_PROGRAMS.dbc.toBase58(), executable: false, rentEpoch: 0, space: data.length },
    };
    const target = join(dir, `token_badge_${badge}.json`);
    writeFileSync(target, JSON.stringify(file));
    out.set(badge, target);
  }
  return out;
}
