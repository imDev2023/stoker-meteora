// Question 4's mainnet half, read-only: does Meteora's keeper migrate a coin with a transfer fee, and how fast?
// Nothing is sent. It reads mainnet's DBC accounts through a public RPC: the configs whose `transfer_fee_flag` is 1,
// the migrated Token-2022 pools on them, and for a sample of those the transaction that ran `migration_damm_v2`.
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import bs58 from "bs58";
import { Connection, PublicKey } from "@solana/web3.js";

// Not from ./common: that module opens the spike's own cluster, and this script only ever reads mainnet.
const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

const RPC = process.env.MAINNET_RPC_URL ?? "https://api.mainnet-beta.solana.com";
const mainnet = new Connection(RPC, "confirmed");
const DBC = new PublicKey("dbcij3LWUppWqq96dh6gJWwBifmcGfLSB5D4DuSMaqN");
const KEEPER = "9rpVELNUXLoMjAcc19UCVLJ73xjXNoYKENvRMHcci2V2";
const SAMPLE = Number(process.env.SAMPLE ?? "12");

// Offsets from the IDL the SDK ships (program 0.2.2): PoolConfig is 1,048 bytes, a pool 424.
const CONFIG = { size: 1048, quoteMint: 8, feeClaimer: 40, transferFeeBps: 216, transferFeeFlag: 220, threshold: 264 };
const POOL = { size: 424, config: 72, baseMint: 136, poolType: 304, isMigrated: 305, finishCurveTimestamp: 344 };

const lines: string[] = [];
const say = (line: string) => {
  console.log(line);
  lines.push(line);
};

say(`# Mainnet, read-only: who migrates DBC coins that carry a transfer fee (${new Date().toISOString()})\n`);
say(`RPC: ${new URL(RPC).host}. Nothing was sent.\n`);

// 1. Every config with a transfer fee on the coin.
const configs = await mainnet.getProgramAccounts(DBC, {
  filters: [{ dataSize: CONFIG.size }, { memcmp: { offset: CONFIG.transferFeeFlag, bytes: bs58.encode(Uint8Array.from([1])) } }],
  dataSlice: { offset: 0, length: 272 },
});
const byConfig = new Map(
  configs.map((c) => [
    c.pubkey.toBase58(),
    {
      quoteMint: new PublicKey(c.account.data.subarray(CONFIG.quoteMint, CONFIG.quoteMint + 32)).toBase58(),
      feeClaimer: new PublicKey(c.account.data.subarray(CONFIG.feeClaimer, CONFIG.feeClaimer + 32)).toBase58(),
      bps: c.account.data.readUInt16LE(CONFIG.transferFeeBps),
      threshold: c.account.data.readBigUInt64LE(CONFIG.threshold),
    },
  ]),
);
const claimers = new Map<string, number>();
for (const c of byConfig.values()) claimers.set(c.feeClaimer, (claimers.get(c.feeClaimer) ?? 0) + 1);
say(`- ${configs.length} configs on mainnet have \`transfer_fee_flag\` 1, under ${claimers.size} fee claimers.`);
const quotes = new Map<string, number>();
for (const c of byConfig.values()) quotes.set(c.quoteMint, (quotes.get(c.quoteMint) ?? 0) + 1);
say(`- Their quote mints: ${[...quotes.entries()].sort((a, b) => b[1] - a[1]).slice(0, 6).map(([m, n]) => `${m} (${n})`).join(", ")}.`);

// 2. Every migrated Token-2022 pool, cut down to its config, coin and the time its curve completed.
await sleep(1500);
const pools = await mainnet.getProgramAccounts(DBC, {
  filters: [{ dataSize: POOL.size }, { memcmp: { offset: POOL.poolType, bytes: bs58.encode(Uint8Array.from([1, 1])) } }],
  dataSlice: { offset: POOL.config, length: POOL.finishCurveTimestamp + 8 - POOL.config },
});
const taxed = pools
  .map((p) => ({
    pool: p.pubkey.toBase58(),
    config: new PublicKey(p.account.data.subarray(0, 32)).toBase58(),
    mint: new PublicKey(p.account.data.subarray(POOL.baseMint - POOL.config, POOL.baseMint - POOL.config + 32)).toBase58(),
    finished: Number(p.account.data.readBigUInt64LE(POOL.finishCurveTimestamp - POOL.config)),
  }))
  .filter((p) => byConfig.has(p.config))
  .sort((a, b) => b.finished - a.finished);
say(`- ${pools.length} migrated Token-2022 pools in all; ${taxed.length} of them are on a transfer-fee config.`);

// 3. For the newest of those: who sent \`migration_damm_v2\`, and how long after the curve completed.
const rows: string[] = [];
const signers = new Map<string, number>();
const delays: number[] = [];
for (const p of taxed.slice(0, SAMPLE)) {
  await sleep(2500);
  const c = byConfig.get(p.config)!;
  // Newest first; a graduated pool is quiet, so its migration is among its last transactions.
  const sigs = await mainnet.getSignaturesForAddress(new PublicKey(p.pool), { limit: 40 });
  const after = sigs.filter((s) => !s.err && (s.blockTime ?? 0) >= p.finished - 1).reverse();
  let found: { signature: string; payer: string; delay: number; slots: number | null; withSwap: boolean } | null = null;
  let completingSlot: number | null = null;
  for (const s of after.slice(0, 10)) {
    await sleep(1500);
    const tx = await mainnet.getTransaction(s.signature, { commitment: "confirmed", maxSupportedTransactionVersion: 1 as any });
    const logs = tx?.meta?.logMessages ?? [];
    const swaps = logs.some((l) => /Instruction: Swap2?$/.test(l));
    if (logs.some((l) => l.includes("Instruction: MigrationDammV2"))) {
      const keys = tx!.transaction.message.getAccountKeys({ accountKeysFromLookups: tx!.meta!.loadedAddresses });
      found = { signature: s.signature, payer: keys.get(0)!.toBase58(), delay: (tx!.blockTime ?? 0) - p.finished, slots: completingSlot === null ? null : tx!.slot - completingSlot, withSwap: swaps };
      break;
    }
    // The last swap before the migration is the buy that completed the curve.
    if (swaps && tx) completingSlot = tx.slot;
  }
  if (found) {
    signers.set(found.payer, (signers.get(found.payer) ?? 0) + 1);
    delays.push(found.delay);
  }
  rows.push(`| \`${p.mint}\` | ${c.bps} | \`${c.quoteMint.slice(0, 8)}...\` ${c.threshold} | ${new Date(p.finished * 1000).toISOString()} | ${found ? `${found.delay} s${found.withSwap ? ", in the completing buy's own transaction" : found.slots !== null ? `, ${found.slots} slots` : ""}` : "not found in its last 40"} | ${found ? `\`${found.payer}\`${found.payer === KEEPER ? " (Meteora's keeper)" : ""}` : "-"} | ${found ? `\`${found.signature.slice(0, 16)}...\`` : "-"} |`);
}
say(`\n| Coin | Tax (bps) | Quote and threshold (raw) | Curve completed | Migrated after | Sent by | Transaction |`);
say(`|---|---|---|---|---|---|---|`);
for (const r of rows) say(r);
say(`\n- Senders in this sample: ${[...signers.entries()].map(([k, n]) => `\`${k}\`${k === KEEPER ? " (Meteora's keeper)" : ""} ${n}`).join(", ") || "none found"}.`);
if (delays.length) say(`- Delay from curve completion to migration: ${Math.min(...delays)} s at best, ${delays.sort((a, b) => a - b)[Math.floor(delays.length / 2)]} s at the median, ${Math.max(...delays)} s at worst.`);

mkdirSync(resolve(ROOT, "out"), { recursive: true });
writeFileSync(resolve(ROOT, "out", "mainnet_keeper.md"), lines.join("\n") + "\n");
