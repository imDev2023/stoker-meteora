// The Reward Liquidity (#214, ADR 0006 amended): a Reward Launch whose Creator fixed a share at launch has that share of
// every harvested Reward Tax kept apart, in the transaction that withdraws the tax (`burns.ts`), in an account of its
// own the operations wallet holds. Once the coin has graduated and what is kept is worth a locked position of its own
// (`LIQUIDITY_ADD_MIN_LAMPORTS`), one transaction sells part of the kept coins in the coin's pool for its Quote Asset,
// deposits the pair and locks it for good, as the Creator Earnings `liquidity` rule does (ADR 0011): on LaunchLab as a
// position of its own under Raydium's lock program, whose Fee Key the operations wallet keeps, and on Meteora into the
// coin's one locked position (ADR 0031). Like every job transaction it is written down before it is sent and settled by
// its signature, so a run that dies leaves it for the next run, which records what landed; and the coins it adds are
// the account's own, so no run can ever add them twice.
//
// A Liquidity Launch (#215) is added the same way from the same account, which holds its whole tax instead of a share:
// the engine withdraws that tax straight into it (`engine.ts`), and everything below serves both kinds of coin.
import { PublicKey, SendTransactionError, type Connection, type Keypair } from "@solana/web3.js";
import { TOKEN_2022_PROGRAM_ID, unpackAccount } from "@solana/spl-token";
import { and, desc, eq, sql } from "drizzle-orm";
import { liquidityCoinAccount, rewardLiquidityQuoteAccount, signedTransaction, type RawTransaction } from "@launchpad/chain";
import type { LaunchVenue } from "@launchpad/contract";
import { jobTransactions, ledgerEntries, type Db } from "@launchpad/db";
import type { Config } from "../env";
import { worthAgainst } from "../fees/value";
import { fetchRawTransaction, indexTransactions } from "../indexer";
import { venueOf, type Venue } from "../venues";

const JOB = "reward-rounds";
/** The purpose an addition is written down under, and the Ledger kind it is recorded as. */
const KIND = "reward_liquidity";
const POLL_MS = 400;

/**
 * Why what is kept is not added yet, by what it is worth against the minimum (`LIQUIDITY_ADD_MIN_LAMPORTS`). A Quote
 * Asset the Quote Registry has no price for waits like one worth too little: the minimum is what keeps additions rare
 * (ADR 0006), and it cannot be held against an amount nobody can value.
 */
const WAITS = {
  enough: null,
  "too-little": "waits until what is kept is worth a locked position of its own",
  unpriced: "waits for a price of its Quote Asset: without one nobody can say whether what is kept is worth the minimum",
} as const;

/** A Reward Launch, or a Liquidity Launch (#215), as the addition needs it. */
export type LiquidityCoin = { mint: string; symbol: string; decimals: number; pool: string; venue: LaunchVenue | null; quoteMint: string };

/** One addition a run sent, as the job's summary carries it: strings, since a summary is stored and logged as JSON. */
export type LiquidityReport = {
  mint: string; signature: string; outcome: "landed" | "expired"; coinsSold: string | null; coinsAdded: string | null; quoteAdded: string | null; position: string;
  /** What the addition was planned from: the coins and Quote Asset kept, and the pool's two reserves at that moment. */
  plannedFrom: { coins: string; quote: string; coinReserve: string; quoteReserve: string };
};

/** What the Reward Liquidity holds for a coin now: coins kept and not added yet, and Quote Asset an earlier sale left. */
export async function liquidityWaiting(connection: Connection, ops: PublicKey, coin: Pick<LiquidityCoin, "mint" | "quoteMint">) {
  const mint = new PublicKey(coin.mint);
  const quoteMint = new PublicKey(coin.quoteMint);
  const quoteProgram = (await connection.getAccountInfo(quoteMint, "confirmed"))?.owner;
  if (!quoteProgram) throw new Error(`the Quote Asset's mint ${coin.quoteMint} does not exist`);
  const coinAccount = await liquidityCoinAccount(ops, mint, TOKEN_2022_PROGRAM_ID, "reward");
  const quoteAccount = await rewardLiquidityQuoteAccount(ops, mint, quoteProgram);
  const [coinInfo = null, quoteInfo = null] = await connection.getMultipleAccountsInfo([coinAccount.address, quoteAccount.address], "confirmed");
  const balance = (address: PublicKey, info: typeof coinInfo, program: PublicKey, of: PublicKey) => {
    if (!info || info.data.length === 0) return { opened: false, amount: 0n };
    const token = info.owner.equals(program) ? unpackAccount(address, info, program) : null;
    if (!token || !token.mint.equals(of) || !token.owner.equals(ops))
      throw new Error(`the address of the Reward Liquidity's account ${address.toBase58()} is taken by something else`);
    return { opened: true, amount: token.amount };
  };
  return {
    coinAccount: { ...coinAccount, ...balance(coinAccount.address, coinInfo, TOKEN_2022_PROGRAM_ID, mint) },
    quoteAccount: { ...quoteAccount, ...balance(quoteAccount.address, quoteInfo, quoteProgram, quoteMint), program: quoteProgram, lamports: quoteInfo?.lamports ?? 0 },
  };
}

/**
 * One coin's turn: settles an addition an earlier run left in flight, then adds what is kept when the coin has
 * graduated, its pool can take it and it is worth the minimum. A reason in words when it waits; null when nothing is
 * kept at all.
 */
export async function addRewardLiquidity(
  db: Db, cfg: Config, connection: Connection, operations: Keypair, coin: LiquidityCoin,
): Promise<{ added: LiquidityReport | null; settled: { landed: number; failed: number; expired: number }; waits: string | null }> {
  const ops = operations.publicKey;
  const venue = venueOf(coin.venue);
  const settled = await settlePendingAdditions(db, cfg, connection, venue, ops, coin.mint);
  const none = { added: null, settled };
  if (settled.inFlight) return { ...none, waits: "an earlier addition may still land" };
  const kept = await liquidityWaiting(connection, ops, coin);
  if (kept.coinAccount.amount === 0n) return { ...none, waits: null };
  // Whether the pool can take it, what it is worth there and the transaction that adds it are the venue's
  // (`Venue.planRewardLiquidity`); the minimum is ours, read only once the pool is there to price what is kept.
  const plan = await venue.planRewardLiquidity({ db, cfg, connection }, operations, coin, kept, async (quoteMint, amount) =>
    WAITS[(await worthAgainst(db, cfg.liquidityAddMinLamports))(quoteMint, amount)]);
  if ("waits" in plan) return { ...none, waits: plan.waits };
  const { position, plannedFrom } = plan;
  const tx = await signedTransaction(connection, operations, plan.instructions, plan.lookupTables, plan.signers);
  await db
    .insert(jobTransactions)
    .values({ signature: tx.signature, job: JOB, purpose: KIND, subject: coin.mint, lastValidBlockHeight: tx.lastValidBlockHeight })
    .onConflictDoNothing();
  try {
    await connection.sendRawTransaction(tx.serialized, { preflightCommitment: "confirmed" });
  } catch (e) {
    // Only a transaction the node refused is known not to have gone out; anything else may still land and stays pending.
    if (!(e instanceof SendTransactionError)) throw e;
    await resolve(db, tx.signature, "failed", e.message);
    throw new Error(`the Reward Liquidity addition ${tx.signature} was refused: ${e.message}`, { cause: e });
  }
  for (;;) {
    const s = await settle(db, cfg, connection, venue, ops, { signature: tx.signature, subject: coin.mint, lastValidBlockHeight: tx.lastValidBlockHeight });
    if (s) {
      if (s.outcome === "failed") throw new Error(`the Reward Liquidity addition ${tx.signature} failed on-chain: ${s.error}`);
      const did = s.outcome === "landed" ? s.did : null;
      const added: LiquidityReport = {
        mint: coin.mint, signature: tx.signature, outcome: s.outcome, coinsSold: did?.coinsSold ?? null, coinsAdded: did?.coinsAdded ?? null,
        quoteAdded: did?.quoteAdded ?? null, position, plannedFrom,
      };
      return { added, settled, waits: null };
    }
    await new Promise((r) => setTimeout(r, POLL_MS));
  }
}

/** Settles the coin's additions an earlier run left in flight; while one may still land, the coin adds nothing more. */
async function settlePendingAdditions(db: Db, cfg: Config, connection: Connection, venue: Venue, ops: PublicKey, mint: string) {
  const pending = await db
    .select()
    .from(jobTransactions)
    .where(and(eq(jobTransactions.job, JOB), eq(jobTransactions.purpose, KIND), eq(jobTransactions.subject, mint), eq(jobTransactions.status, "pending")));
  const out = { landed: 0, failed: 0, expired: 0, inFlight: false };
  for (const p of pending) {
    const s = await settle(db, cfg, connection, venue, ops, p);
    if (s) out[s.outcome]++;
    else out.inFlight = true;
  }
  return out;
}

type Did = { coinsSold: string; coinsAdded: string; quoteAdded: string };
type Settled = { outcome: "landed"; did: Did } | { outcome: "failed"; error: string } | { outcome: "expired" };

/** Where one addition stands: landed (and on the Ledger), failed on-chain, expired unlanded, or null while it may still land. */
async function settle(
  db: Db, cfg: Config, connection: Connection, venue: Venue, ops: PublicKey, t: { signature: string; subject: string; lastValidBlockHeight: number },
): Promise<Settled | null> {
  const { value: [status] } = await connection.getSignatureStatuses([t.signature], { searchTransactionHistory: true });
  if (status?.err) {
    const error = JSON.stringify(status.err);
    await resolve(db, t.signature, "failed", error);
    return { outcome: "failed", error };
  }
  if (status?.confirmationStatus === "confirmed" || status?.confirmationStatus === "finalized") {
    const raw = await fetchRawTransaction(cfg.rpcUrl, t.signature);
    if (!raw) return null;
    const did = await recordAddition(db, cfg, connection, venue, ops, raw, new PublicKey(t.subject));
    await resolve(db, t.signature, "landed");
    return { outcome: "landed", did };
  }
  if (!status && (await connection.getBlockHeight("confirmed")) > t.lastValidBlockHeight) {
    await resolve(db, t.signature, "expired");
    return { outcome: "expired" };
  }
  return null;
}

/**
 * Records a landed addition, read back from its transaction by the coin's venue: on the Ledger, the coins its sale took
 * into the pool, then the coins and the Quote Asset its deposit put into the pool, to the locked position; the position,
 * so the Fee Collector collects its fees from its next run; and the sale as the trade of the coin it is.
 */
async function recordAddition(db: Db, cfg: Config, connection: Connection, venue: Venue, ops: PublicKey, raw: RawTransaction, mint: PublicKey): Promise<Did> {
  const signature = raw.transaction.signatures[0]!;
  const meta = raw.meta as (RawTransaction["meta"] & { postTokenBalances?: { mint: string; uiTokenAmount: { decimals: number } }[] }) | null;
  const did = await venue.readRewardLiquidity({ db, cfg, connection }, ops, raw, mint);
  const { pool, quoteMint } = did;
  const { feeKey, lockedLiquidity } = did.position;
  const decimals = (m: PublicKey, fallback: number) => meta?.postTokenBalances?.find((b) => b.mint === m.toBase58())?.uiTokenAmount.decimals ?? fallback;
  const entry = { signature, kind: KIND, source: ops.toBase58(), launchMint: mint.toBase58(), slot: raw.slot, blockTime: new Date((raw.blockTime ?? Math.floor(Date.now() / 1000)) * 1000) };
  const coinDecimals = decimals(mint, 6);
  await db
    .insert(ledgerEntries)
    .values([
      ...(did.coinsSold.isZero()
        ? []
        : [{ ...entry, eventIndex: 0, assetMint: mint.toBase58(), assetDecimals: coinDecimals, amount: did.coinsSold.toString(), destination: pool.toBase58() }]),
      { ...entry, eventIndex: 1, assetMint: mint.toBase58(), assetDecimals: coinDecimals, amount: did.coinsAdded.toString(), destination: lockedLiquidity.toBase58() },
      {
        ...entry, eventIndex: 2, assetMint: quoteMint.toBase58(), assetDecimals: decimals(quoteMint, did.quoteDecimals), amount: did.quoteAdded.toString(),
        destination: lockedLiquidity.toBase58(),
      },
    ])
    .onConflictDoNothing();
  await venue.recordPosition({ db }, ops, { feeKey: feeKey.toBase58(), lockedLiquidity: lockedLiquidity.toBase58(), pool: pool.toBase58() });
  await indexTransactions(db, cfg, [raw]).catch((e) => console.error(`indexing Reward Liquidity addition ${signature} failed`, e));
  return { coinsSold: did.coinsSold.toString(), coinsAdded: did.coinsAdded.toString(), quoteAdded: did.quoteAdded.toString() };
}

async function resolve(db: Db, signature: string, status: "landed" | "failed" | "expired", error?: string) {
  await db.update(jobTransactions).set({ status, error: error ?? null, resolvedAt: sql`now()` }).where(eq(jobTransactions.signature, signature));
}

/** A coin's Reward Liquidity additions as the Ledger has them: every coin and Quote Asset added so far, and the newest `limit`. */
export async function additionsOf(db: Db, mint: string, limit = 10) {
  const added = and(eq(ledgerEntries.kind, KIND), eq(ledgerEntries.launchMint, mint));
  const [totals] = await db
    .select({
      coins: sql<string>`coalesce(sum(${ledgerEntries.amount}) filter (where ${ledgerEntries.eventIndex} = 1), 0)::text`,
      quote: sql<string>`coalesce(sum(${ledgerEntries.amount}) filter (where ${ledgerEntries.eventIndex} = 2), 0)::text`,
    })
    .from(ledgerEntries)
    .where(added);
  const rows = await db
    .select({ signature: ledgerEntries.signature, eventIndex: ledgerEntries.eventIndex, amount: ledgerEntries.amount, destination: ledgerEntries.destination, blockTime: ledgerEntries.blockTime })
    .from(ledgerEntries)
    .where(and(added, sql`${ledgerEntries.eventIndex} in (1, 2)`))
    .orderBy(desc(ledgerEntries.slot), desc(ledgerEntries.recordedAt))
    .limit(limit * 2);
  const recent = new Map<string, { signature: string; coins: string; quote: string; position: string; time: string }>();
  for (const r of rows) {
    const a = recent.get(r.signature) ?? { signature: r.signature, coins: "0", quote: "0", position: r.destination, time: r.blockTime.toISOString() };
    if (r.eventIndex === 1) a.coins = r.amount;
    else a.quote = r.amount;
    recent.set(r.signature, a);
  }
  return { coinsAdded: totals!.coins, quoteAdded: totals!.quote, recent: [...recent.values()].slice(0, limit) };
}
