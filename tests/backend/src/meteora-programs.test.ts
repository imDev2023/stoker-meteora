// The local chain carries Meteora's programs (ADR 0031, docs/features/local-chain-meteora-programs.md): DBC, DAMM v2
// and the Locker as devnet runs them, fetched from devnet into an ignored cache when the chain starts and never in git.
// Proven here on whichever runtime the suite runs on, `solana-test-validator` on the Mac and Surfpool in CI: the
// programs are there and DBC does on the local chain what it did on devnet; the cache follows devnet's deployments and
// stands in for devnet when it cannot be reached; and the lint keeps the binaries out of git.
import { execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Keypair, LAMPORTS_PER_SOL, PublicKey, sendAndConfirmTransaction, SystemProgram, Transaction, TransactionInstruction } from "@solana/web3.js";
import {
  DAMM_V2_MIGRATION_CONFIG, DBC_POOL_AUTHORITY, METEORA_CLUSTER, METEORA_PROGRAMS, meteoraPrograms, startLocalnet, type MeteoraPrograms,
} from "@launchpad/localnet";
import { freePort } from "@launchpad/stack";
import { connection, fundedWallet } from "./client";
import spikeConfig from "./fixtures/dbc-standard-config.json" with { type: "json" };

const REPO = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
const UPGRADEABLE_LOADER = new PublicKey("BPFLoaderUpgradeab1e11111111111111111111111");
const programDataOf = (programId: string) => PublicKey.findProgramAddressSync([new PublicKey(programId).toBuffer()], UPGRADEABLE_LOADER)[0].toBase58();
const sha256 = (path: string) => createHash("sha256").update(readFileSync(path)).digest("hex");

/** An RPC address nothing answers on: devnet out of reach. */
const deadRpc = async () => `http://127.0.0.1:${await freePort()}`;

describe("Meteora's programs on the local chain", () => {
  it("runs DBC, DAMM v2 and the Locker, with DAMM v2's migration config and SOL in DBC's pool authority", async () => {
    const conn = connection();
    for (const [name, programId] of Object.entries(METEORA_PROGRAMS)) {
      const program = await conn.getAccountInfo(programId);
      expect(program?.executable, name).toBe(true);
      expect(program?.owner.toBase58(), name).toBe(UPGRADEABLE_LOADER.toBase58());
    }
    // A graduated pool whose fee the DBC config chooses is made on this config of DAMM v2's, which only Meteora creates.
    const migrationConfig = await conn.getAccountInfo(DAMM_V2_MIGRATION_CONFIG);
    expect(migrationConfig?.owner.toBase58()).toBe(METEORA_PROGRAMS.dammV2.toBase58());
    // The pool authority fronts a graduated pool's rent inside `migration_damm_v2`, which fails when it holds none.
    const poolAuthority = await conn.getAccountInfo(DBC_POOL_AUTHORITY);
    expect(poolAuthority?.owner.toBase58()).toBe(SystemProgram.programId.toBase58());
    expect(poolAuthority?.lamports).toBeGreaterThanOrEqual(10 * LAMPORTS_PER_SOL);
  });

  it("really runs each of them: an empty instruction is refused by the program itself, never by a runtime that cannot run it", async () => {
    // A validator loads any program file and says nothing of one it cannot run until something calls it: devnet's DAMM
    // v2 of 2026-12 is built for a newer SBPF version than Agave 2.2 runs, and every call of it answered "Program is
    // not deployed" (#82). `startLocalnet` asks each program this at its start and, where the validator was only the
    // default, starts the chain on Surfpool instead; so on whichever runtime this suite's chain is on, each one runs.
    const payer = await fundedWallet(1);
    for (const [name, programId] of Object.entries(METEORA_PROGRAMS)) {
      const tx = new Transaction().add(new TransactionInstruction({ programId, keys: [], data: Buffer.alloc(0) }));
      tx.feePayer = payer.publicKey;
      const { value } = await connection().simulateTransaction(tx, [payer]);
      expect(value.err, name).not.toBeNull();
      expect(JSON.stringify(value.err), name).not.toContain("UnsupportedProgramId");
      expect((value.logs ?? []).join("\n"), name).not.toContain("Program is not deployed");
    }
  });

  it("creates the spike's standard config with one `create_config2`, and DBC stores what devnet's DBC stored for it", async () => {
    const conn = connection();
    const payer = await fundedWallet(1);
    const config = Keypair.generate();
    const feeClaimer = new PublicKey(spikeConfig.feeClaimer);
    // The instruction the spike sent to devnet (issue #2, question 1), with a config key and a payer of this chain. The
    // platform's wallet and the leftover receiver sign nothing, so they stay the spike's and the account must come out
    // the same to the byte.
    const createConfig2 = new TransactionInstruction({
      programId: METEORA_PROGRAMS.dbc,
      keys: [
        { pubkey: config.publicKey, isSigner: true, isWritable: true },
        { pubkey: feeClaimer, isSigner: false, isWritable: false },
        { pubkey: new PublicKey(spikeConfig.leftoverReceiver), isSigner: false, isWritable: false },
        { pubkey: new PublicKey(spikeConfig.quoteMint), isSigner: false, isWritable: false },
        { pubkey: payer.publicKey, isSigner: true, isWritable: true },
        { pubkey: SystemProgram.programId, isSigner: false, isWritable: false },
        { pubkey: PublicKey.findProgramAddressSync([Buffer.from("__event_authority")], METEORA_PROGRAMS.dbc)[0], isSigner: false, isWritable: false },
        { pubkey: METEORA_PROGRAMS.dbc, isSigner: false, isWritable: false },
      ],
      data: Buffer.from(spikeConfig.instructionData, "base64"),
    });
    await sendAndConfirmTransaction(conn, new Transaction().add(createConfig2), [payer, config], { commitment: "confirmed" });

    const stored = await conn.getAccountInfo(config.publicKey, "confirmed");
    expect(stored?.owner.toBase58()).toBe(METEORA_PROGRAMS.dbc.toBase58());
    const data = stored!.data;
    // The fields other code finds by their place (the spike's README, question 5): the Quote Asset, the platform's
    // wallet as the fee claimer, and the launch shape's figures as devnet stored them.
    expect(new PublicKey(data.subarray(8, 40)).toBase58()).toBe(spikeConfig.quoteMint);
    expect(new PublicKey(data.subarray(40, 72)).toBase58()).toBe(spikeConfig.feeClaimer);
    expect(data.readBigUInt64LE(256), "swap_base_amount").toBe(793_098_450_550_981_698n);
    expect(data.readBigUInt64LE(264), "migration_quote_threshold").toBe(200_000_000n);
    expect(data.readBigUInt64LE(272), "migration_base_threshold").toBe(206_901_549_449_018_021n);
    expect(data.readBigUInt64LE(280), "migration_sqrt_price").toBe(573_527_801_524_263n);
    // And everything else: the same 1,048 bytes devnet's DBC wrote for the same instruction.
    expect(data.toString("base64")).toBe(spikeConfig.accountData);
  });
});

/**
 * Devnet's RPC as far as the fetch reads it, serving the programs this run's cache already holds: each program's data
 * account says it was last deployed at the slot `slots` gives it. Every request is kept, so a test can tell the one
 * small read of the deployment slots from a program's whole download.
 */
async function startDevnetStandIn(warm: MeteoraPrograms, slots: Map<string, number>, genesisHash: string = METEORA_CLUSTER.genesisHash) {
  const programs = new Map(warm.programs.map((p) => [programDataOf(p.programId), p]));
  const downloads: string[] = [];
  const account = (address: string, slice?: { offset: number; length: number }) => {
    const program = programs.get(address);
    let found: { lamports: number; owner: string; data: Buffer } | null = null;
    if (program) {
      // Its kind (3, a program's data), the slot of its last deployment, an upgrade authority, then the program.
      const header = Buffer.alloc(45);
      header.writeUInt32LE(3, 0);
      header.writeBigUInt64LE(BigInt(slots.get(program.programId)!), 4);
      header.writeUInt8(1, 12);
      found = { lamports: 1, owner: UPGRADEABLE_LOADER.toBase58(), data: Buffer.concat([header, readFileSync(program.soPath)]) };
      if (!slice) downloads.push(program.name);
    } else if (warm.accounts.has(address)) {
      const file = JSON.parse(readFileSync(warm.accounts.get(address)!, "utf8")) as { account: { lamports: number; owner: string; data: [string, string] } };
      found = { lamports: file.account.lamports, owner: file.account.owner, data: Buffer.from(file.account.data[0], "base64") };
    }
    if (!found) return null;
    const data = slice ? found.data.subarray(slice.offset, slice.offset + slice.length) : found.data;
    return { lamports: found.lamports, owner: found.owner, executable: false, rentEpoch: 0, space: found.data.length, data: [data.toString("base64"), "base64"] };
  };
  const server = createServer((req, res) => {
    let body = "";
    req.on("data", (d) => (body += d));
    req.on("end", () => {
      const { id, method, params } = JSON.parse(body) as { id: number; method: string; params: [string[], { dataSlice?: { offset: number; length: number } }] };
      const result =
        method === "getGenesisHash" ? genesisHash : method === "getMultipleAccounts" ? { context: { slot: 1 }, value: params[0].map((a) => account(a, params[1].dataSlice)) } : undefined;
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify(result === undefined ? { jsonrpc: "2.0", id, error: { code: -32601, message: "Method not found" } } : { jsonrpc: "2.0", id, result }));
    });
  });
  const port = await freePort();
  await new Promise<void>((resolve) => server.listen(port, "127.0.0.1", resolve));
  return { rpcUrl: `http://127.0.0.1:${port}`, downloads, stop: () => new Promise<void>((resolve) => server.close(() => resolve())) };
}

describe("the cache of Meteora's programs", () => {
  // What the suite's own chain started on: the cache this checkout keeps, read without asking devnet again.
  let warm: MeteoraPrograms;
  const scratch = mkdtempSync(join(tmpdir(), "launchpad-meteora-cache-"));
  beforeAll(async () => {
    warm = await meteoraPrograms({ rpcUrl: await deadRpc(), log: () => undefined });
  });
  afterAll(() => rmSync(scratch, { recursive: true, force: true }));

  it("holds the three programs and nothing of them is in the repository", () => {
    expect(warm.programs.map((p) => p.programId).sort()).toEqual(Object.values(METEORA_PROGRAMS).map((p) => p.toBase58()).sort());
    // With `LOCALNET_PROGRAM_CACHE` the cache may be outside the checkout, where git has nothing to ignore.
    const inside = warm.programs.map((p) => p.soPath).filter((path) => path.startsWith(REPO));
    // `git check-ignore` prints the paths it ignores and fails when it ignores none of them.
    if (inside.length) expect(execFileSync("git", ["check-ignore", ...inside], { cwd: REPO }).toString().trim().split("\n")).toEqual(inside);
    expect(execFileSync("git", ["ls-files", "*.so"], { cwd: REPO }).toString()).not.toMatch(new RegExp(warm.programs.map((p) => p.programId).join("|")));
  });

  it("fetches every program into a cold cache, then nothing large while devnet's programs stay as deployed", async () => {
    const cacheDir = join(scratch, "follows-devnet");
    const slots = new Map(warm.programs.map((p, i) => [p.programId, 1_000 + i]));
    const devnet = await startDevnetStandIn(warm, slots);
    const said: string[] = [];
    try {
      const first = await meteoraPrograms({ rpcUrl: devnet.rpcUrl, cacheDir, log: (line) => said.push(line) });
      expect(first.from).toBe("devnet");
      expect(devnet.downloads.sort()).toEqual(warm.programs.map((p) => p.name).sort());
      for (const program of first.programs) {
        expect(program.deployedSlot, program.name).toBe(slots.get(program.programId));
        expect(program.soPath.startsWith(cacheDir), program.name).toBe(true);
        expect(sha256(program.soPath), program.name).toBe(warm.programs.find((p) => p.programId === program.programId)!.sha256);
      }
      expect(said).toHaveLength(1);
      expect(said[0]).toContain("fetched from devnet");

      // A second start asks devnet when each was deployed and downloads none of them.
      devnet.downloads.length = 0;
      const second = await meteoraPrograms({ rpcUrl: devnet.rpcUrl, cacheDir, log: (line) => said.push(line) });
      expect(second.from).toBe("devnet");
      expect(devnet.downloads).toEqual([]);
      expect(second.programs).toEqual(first.programs);
      expect(said).toHaveLength(1);

      // Devnet redeploys DBC: the next start fetches DBC again, and only DBC.
      const dbc = METEORA_PROGRAMS.dbc.toBase58();
      slots.set(dbc, 2_000);
      const third = await meteoraPrograms({ rpcUrl: devnet.rpcUrl, cacheDir, log: (line) => said.push(line) });
      expect(devnet.downloads).toEqual(["DBC"]);
      expect(third.programs.find((p) => p.programId === dbc)!.deployedSlot).toBe(2_000);
      expect(said).toHaveLength(2);
      expect(said[1]).toMatch(/DBC .*deployed at slot 2000, the cache had slot 1000/);
    } finally {
      await devnet.stop();
    }

    // Devnet out of reach: the cache as it stands, and a line that says so.
    const offline = await meteoraPrograms({ rpcUrl: await deadRpc(), cacheDir, log: (line) => said.push(line) });
    expect(offline.from).toBe("cache");
    expect(offline.programs.find((p) => p.programId === METEORA_PROGRAMS.dbc.toBase58())!.deployedSlot).toBe(2_000);
    expect(said).toHaveLength(3);
    expect(said[2]).toMatch(/devnet could not be reached at 127\.0\.0\.1:\d+ .*starting on Meteora's programs as cached on/);
  });

  it("starts a chain on a warm cache with devnet out of reach", async () => {
    const said: string[] = [];
    const chain = await startLocalnet({ meteora: { rpcUrl: await deadRpc(), log: (line) => said.push(line) } });
    try {
      expect(said.join("\n")).toContain("devnet could not be reached");
      for (const [name, programId] of Object.entries(METEORA_PROGRAMS)) expect((await chain.connection.getAccountInfo(programId))?.executable, name).toBe(true);
      expect(await chain.connection.getBalance(DBC_POOL_AUTHORITY)).toBeGreaterThanOrEqual(10 * LAMPORTS_PER_SOL);
    } finally {
      await chain.stop();
    }
  }, 180_000);

  it("refuses to start on a cold cache with devnet out of reach, and says why and what to do", async () => {
    const cacheDir = join(scratch, "cold");
    const starting = startLocalnet({ meteora: { rpcUrl: await deadRpc(), cacheDir, log: () => undefined } });
    await expect(starting).rejects.toThrow(/the local chain cannot start: Meteora's programs \(DBC, DAMM v2, the Locker\) are not in the cache at .*cold, and devnet could not be reached at 127\.0\.0\.1:\d+/);
    await expect(starting).rejects.toThrow(/never in git.*LOCALNET_DEVNET_RPC_URL/);
  });

  it("takes programs from devnet alone: an RPC of another cluster is refused, a warm cache or not", async () => {
    const mainnet = await startDevnetStandIn(warm, new Map(warm.programs.map((p) => [p.programId, 1])), "5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d");
    try {
      await expect(meteoraPrograms({ rpcUrl: mainnet.rpcUrl, cacheDir: join(scratch, "other-cluster"), log: () => undefined })).rejects.toThrow(/is not devnet/);
      await expect(meteoraPrograms({ rpcUrl: mainnet.rpcUrl, log: () => undefined })).rejects.toThrow(/is not devnet/);
    } finally {
      await mainnet.stop();
    }
  });
});

describe("the lint that keeps Meteora's binaries out of git", () => {
  const ELF = Buffer.from([0x7f, 0x45, 0x4c, 0x46, 2, 1, 1, 0]);
  /** Runs the check on a repository made of `files`, a `.gitignore` among them when given. */
  function lint(files: Record<string, string | Buffer>) {
    const root = mkdtempSync(join(tmpdir(), "launchpad-meteora-lint-"));
    try {
      execFileSync("git", ["init", "--quiet"], { cwd: root });
      for (const [path, content] of Object.entries(files)) {
        mkdirSync(dirname(join(root, path)), { recursive: true });
        writeFileSync(join(root, path), content);
      }
      const run = spawnSync(process.execPath, [join(REPO, "scripts", "meteora-binaries.mjs"), "--root", root], { encoding: "utf8" });
      return { status: run.status, said: run.stdout + run.stderr };
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  }
  const dbc = METEORA_PROGRAMS.dbc.toBase58();
  /** The one program git holds, Metaplex Token Metadata, where the local chain keeps it. */
  const metaplex = "tools/localnet/fixtures/programs/metaqbxxUerdq28cj1RbAWkYQm3ybzjb6a8bt518x1s.so";

  it("passes on Metaplex's fixture and on a cache that git ignores", () => {
    const clean = lint({ [metaplex]: ELF, ".gitignore": "tools/localnet/.cache/\n", [`tools/localnet/.cache/meteora/${dbc}.so`]: ELF, "README.md": "hello" });
    expect(clean.said).toContain("none is a program of Meteora's");
    expect(clean.status).toBe(0);
  });

  it("fails on a `.so` named for one of the three program ids, wherever it is", () => {
    for (const programId of Object.values(METEORA_PROGRAMS)) {
      const found = lint({ [metaplex]: ELF, [`tools/localnet/fixtures/programs/${programId.toBase58()}.so`]: ELF });
      expect(found.status, programId.toBase58()).toBe(1);
      expect(found.said).toContain(`${programId.toBase58()}.so is `);
      expect(found.said).toContain("Meteora's and may not be redistributed");
    }
  });

  it("fails on a program under another name, and on any program file outside the fixtures", () => {
    const renamed = lint({ [`research/${dbc}.bin`]: ELF });
    expect(renamed.status).toBe(1);
    expect(renamed.said).toContain(`research/${dbc}.bin is DBC's program`);
    const other = lint({ "tools/localnet/fixtures/programs/unknown.so": ELF, "docs/dump": ELF });
    expect(other.status).toBe(1);
    expect(other.said).toContain("tools/localnet/fixtures/programs/unknown.so is a program file");
    expect(other.said).toContain("docs/dump is a program file");
  });
});
