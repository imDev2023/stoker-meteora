// What real devnet answers with no SOL at all: the programs that are deployed there, and every config of this spike
// simulated against them. A simulation with signature checks off is paid, inside the simulation only, by any account
// that holds SOL; nothing is signed and nothing is sent. It proves a config is accepted or refused by the deployed
// program; launches, trades and Graduation need real transactions (the other steps).
import { createHash } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { Connection, Keypair, PublicKey, TransactionMessage, VersionedTransaction } from "@solana/web3.js";
import { MigratedCollectFeeMode, MigratedTransferFeeAuthorityOption, TransferFeeWithheldAuthority } from "@meteora-ag/dynamic-bonding-curve-sdk";

// The clusters are opened here, not through ./common, so this step runs whatever CLUSTER says.
const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const devnet = new Connection(process.env.DEVNET_RPC_URL ?? "https://api.devnet.solana.com", "confirmed");
const local = new Connection(`http://127.0.0.1:${process.env.LOCALNET_PORT ?? "8896"}`, "confirmed");
process.env.CLUSTER = "devnet";
const { buildConfig, createConfigIx } = await import("./config");
const { describeError } = await import("./common");
const { SUPPLY } = await import("./shape");
const { MAINNET_TARGET, TARGET } = await import("./target");

const lines: string[] = [];
const say = (line: string) => {
  console.log(line);
  lines.push(line);
};
say(`# Real devnet, nothing sent (${new Date().toISOString()})\n`);

// 1. The programs, and whether the local clone runs the same bytes.
const LOADER = new PublicKey("BPFLoaderUpgradeab1e11111111111111111111111");
const PROGRAMS: [string, string][] = [
  ["DBC", "dbcij3LWUppWqq96dh6gJWwBifmcGfLSB5D4DuSMaqN"],
  ["DAMM v2", "cpamdpZCGKUy5JxQXB4dcpGPiikHawvSWAd6mEn1sGG"],
  ["Locker (Jupiter Lock)", "LocpQgucEQHbqNABEYvBvwoxCPsSbG91A1QaQhQQqjn"],
];
say(`| Program | Id | Last deployed (devnet slot) | Upgrade authority | Program bytes (sha256) | The local clone's bytes |`);
say(`|---|---|---|---|---|---|`);
for (const [name, id] of PROGRAMS) {
  const [programData] = PublicKey.findProgramAddressSync([new PublicKey(id).toBuffer()], LOADER);
  const read = async (c: Connection) => {
    const info = await c.getAccountInfo(programData, "confirmed").catch(() => null);
    if (!info) return null;
    // UpgradeableLoaderState::ProgramData: a 4-byte tag, the slot, an optional authority, then the ELF.
    const slot = info.data.readBigUInt64LE(4);
    const authority = info.data[12] === 1 ? new PublicKey(info.data.subarray(13, 45)).toBase58() : "none";
    return { slot, authority, hash: createHash("sha256").update(info.data.subarray(45)).digest("hex") };
  };
  const d = await read(devnet);
  const l = await read(local);
  say(`| ${name} | \`${id}\` | ${d?.slot ?? "not found"} | \`${d?.authority}\` | \`${d?.hash.slice(0, 16)}...\` | ${l ? (l.hash === d?.hash ? "identical" : `different (\`${l.hash.slice(0, 16)}...\`)`) : "no local validator running"} |`);
}
const authority = new PublicKey("FhVo3mqL8PW5pH5U2CN4XE33DokiyZnUwuGpH2hmHLuM");
say(`\n- DBC's pool authority \`${authority.toBase58()}\` holds ${(await devnet.getBalance(authority)) / 1e9} SOL on devnet: it pays the rent of every graduated pool.`);

// 2. Every config of the spike, simulated against the deployed program.
const payer = authority; // any account with SOL; it signs nothing
const partner = Keypair.generate().publicKey;
const FLAT = { startBps: 100, endBps: 100, periods: 0, seconds: 0 };
const SCHEDULER = { startBps: 5000, endBps: 100, periods: 10, seconds: 30 };
const TAX = { transferFeeBasisPoints: 300, withheldAuthority: TransferFeeWithheldAuthority.Partner, migratedTransferFeeAuthorityOption: MigratedTransferFeeAuthorityOption.Immutable };
const LOCK = { amount: SUPPLY / 10n, cliffSeconds: 7 * 86_400 };
const cases: [string, Parameters<typeof buildConfig>[0]][] = [
  ["Standard coin, the launch shape, target 0.2 SOL, flat 1%", { target: TARGET, fee: FLAT }],
  ["Standard coin, the launch shape, target 85 SOL (mainnet's), flat 1%", { target: MAINNET_TARGET, fee: FLAT }],
  ["Standard coin with a Creator Lock of a tenth of the supply, seven days", { target: MAINNET_TARGET, fee: FLAT, creatorLock: LOCK }],
  ["Standard coin with a Creator Lock of a fifth of the supply, seven days", { target: MAINNET_TARGET, fee: FLAT, creatorLock: { ...LOCK, amount: SUPPLY / 5n } }],
  ["Standard coin with an opening fee, 50% to 1% over 30 s", { target: MAINNET_TARGET, fee: SCHEDULER }],
  ["Taxed coin (3%, immutable) with the opening fee, target 85 SOL", { target: MAINNET_TARGET, fee: SCHEDULER, transferFee: TAX }],
  ["Taxed coin at 5%, flat 1% curve fee", { target: MAINNET_TARGET, fee: FLAT, transferFee: { ...TAX, transferFeeBasisPoints: 500 } }],
  ["Taxed coin at 1%, flat 1% curve fee", { target: MAINNET_TARGET, fee: FLAT, transferFee: { ...TAX, transferFeeBasisPoints: 100 } }],
  ["Taxed coin with a Creator Lock", { target: MAINNET_TARGET, fee: FLAT, transferFee: TAX, creatorLock: LOCK }],
  ["Taxed coin whose graduated pool does not compound", { target: MAINNET_TARGET, fee: FLAT, transferFee: TAX, migratedCollectFeeMode: MigratedCollectFeeMode.QuoteToken }],
  ["Taxed coin at 10.01%", { target: MAINNET_TARGET, fee: FLAT, transferFee: { ...TAX, transferFeeBasisPoints: 1001 } }],
];
say(`\n| Config | Devnet's answer | Compute units | What it would store |`);
say(`|---|---|---|---|`);
for (const [label, launch] of cases) {
  const built = buildConfig(launch);
  const config = Keypair.generate();
  const ix = await createConfigIx(built, config, partner, payer);
  const message = new TransactionMessage({ payerKey: payer, recentBlockhash: (await devnet.getLatestBlockhash()).blockhash, instructions: [ix] }).compileToV0Message();
  const sim = await devnet.simulateTransaction(new VersionedTransaction(message), { sigVerify: false, replaceRecentBlockhash: true, commitment: "confirmed" });
  const verdict = sim.value.err ? `refused: ${describeError(sim.value.err, sim.value.logs ?? [])}` : "accepted";
  const c = built.curve;
  say(`| ${label} | ${verdict} | ${sim.value.unitsConsumed ?? "-"} | sold on the curve ${c.swapBaseAmount} (${((Number(c.swapBaseAmount) / Number(SUPPLY)) * 100).toFixed(4)}%), pooled ${c.migrationBaseAmount}, leftover ${c.leftover} |`);
}
const mainnet = new Connection(process.env.MAINNET_RPC_URL ?? "https://api.mainnet-beta.solana.com", "confirmed");
say(`\n- Rent for a config's 1,048 bytes: ${await devnet.getMinimumBalanceForRentExemption(1048)} lamports on devnet and ${await mainnet.getMinimumBalanceForRentExemption(1048).catch(() => "unread")} on mainnet (one read, nothing sent); the local validator, an older release, still charges ${await local.getMinimumBalanceForRentExemption(1048).catch(() => "unread")}.`);

mkdirSync(resolve(ROOT, "out"), { recursive: true });
writeFileSync(resolve(ROOT, "out", "devnet_simulated.md"), lines.join("\n") + "\n");
