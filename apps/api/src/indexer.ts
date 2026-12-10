import { Connection, type PublicKey } from "@solana/web3.js";
import { and, eq, inArray, isNull, sql } from "drizzle-orm";
import { writableAccounts, type RawTransaction } from "@launchpad/chain";
import type { LaunchVenue } from "@launchpad/contract";
import { curves, feeAnnouncements, graduations, launchDrafts, launches, launchMetadata, operatorAlerts, trades, type Db } from "@launchpad/db";
import { checkCopies, firstCopy, launchKeys } from "./copies/check";
import { indexAirdropPayments } from "./airdrop";
import type { Config } from "./env";
import { watchAddresses } from "./helius";
import { differs, insertTrade, openMarket, rewriteTrade, type TradeWritten } from "./market";
import { relabelQuoteMints } from "./quotes/labels";
import { recordPlatformFees } from "./routes/operator";
import { allVenues, type CurveTradeIndexed, type GraduationIndexed, type LaunchIndexed, type PlatformFeesChanged, type PoolTradeIndexed } from "./venues";

export type IndexResult = { launched: number; traded: number; graduated: number; airdropped: number };

/** What a replay did: what it wrote for the first time, as any delivery counts it, and the rows it found written and corrected. */
export type ReplayResult = IndexResult & { corrected: number };

/** How the Indexer writes: a delivery leaves a row already written alone, a replay sets it to what the decoder gives now. */
type Mode = { replay: boolean };

/** A batch in which some transactions could not be indexed; the rest were, so a retry only needs to bring these back. */
export class IndexBatchError extends Error {
  constructor(readonly result: IndexResult, readonly failed: { signature: string; error: string }[]) {
    super(`${failed.length} of the transactions could not be indexed: ${failed.map((f) => `${f.signature} (${f.error})`).join("; ")}`);
  }
}

/**
 * Writes the Launches, curve trades, Graduations and pool trades in a batch of confirmed transactions, as each venue
 * decodes them (`Venue.decode`): launches, trades and Graduations on our platform alone; a pool trade, when its pool is
 * one our Launches graduated into. An airdrop payment counts when its airdrop was prepared through our API.
 * Idempotent: the same transaction delivered twice (webhook retries, the client fast path, backfills) writes one row.
 * One transaction that can't be indexed never stops the others: the batch goes on, and `IndexBatchError` names what
 * failed at the end, so a retry of the batch only has those to bring back.
 * A transaction that may have written a Quote Asset's mint (an issuer changing an authority, a fee or a pause) has that
 * mint re-read for its Quote Risk Labels (#11) before the batch answers. The webhook does not watch the quote mints
 * (a busy one would deliver much of the chain), so this only catches a change in a transaction delivered for another
 * reason; the Quote Registry refresh re-reads every mint every five minutes.
 */
export async function indexTransactions(db: Db, cfg: Config, txs: RawTransaction[]): Promise<IndexResult> {
  const { corrected: _none, ...result } = await write(db, cfg, txs, { replay: false });
  void _none;
  return result;
}

/**
 * The operator's replay (stoker-meteora #16): indexes transactions again and, where a delivery would leave a row it
 * finds already written, sets the row to what the decoder gives now, so a decoder fix reaches the rows from before it.
 * It rewrites what a transaction says and nothing decided elsewhere: a trade's amounts, fees, trader and prices; a
 * Launch's addresses, name, shape, tax rate and Creator Lock; a Graduation's pool, time and sender. It leaves what the
 * draft chose (what a tax is for, the Payout Asset, the Destination), the copy label, the Graduation Fee as it stood
 * and the backfill's cursors, and it never writes to the Ledger. A coin's latest state (`curves`, `launch_markets`,
 * `graduations.price`) follows a corrected trade when that trade is the coin's newest; an older one left the state to
 * the trades after it.
 */
export function replayTransactions(db: Db, cfg: Config, txs: RawTransaction[]): Promise<ReplayResult> {
  return write(db, cfg, txs, { replay: true });
}

async function write(db: Db, cfg: Config, txs: RawTransaction[], mode: Mode): Promise<ReplayResult> {
  const result: ReplayResult = { launched: 0, traded: 0, graduated: 0, airdropped: 0, corrected: 0 };
  const failed: { signature: string; error: string }[] = [];
  const written = new Set<string>();
  for (const tx of txs) {
    try {
      await indexTransaction(db, cfg, tx, result, mode);
      if (!tx.meta?.err) for (const key of writableAccounts(tx)) written.add(key);
    } catch (e) {
      const signature = tx?.transaction?.signatures?.[0] ?? "unknown";
      console.error(`indexing ${signature} failed`, e);
      failed.push({ signature, error: (e as Error).message });
    }
  }
  if (written.size) await relabelQuoteMints(db, new Connection(cfg.rpcUrl, "confirmed"), [...written]);
  if (failed.length) throw new IndexBatchError(result, failed);
  return result;
}

async function indexTransaction(db: Db, cfg: Config, tx: RawTransaction, result: ReplayResult, mode: Mode) {
  const count = (kind: "launched" | "traded" | "graduated", written: TradeWritten) => {
    if (written === "new") result[kind]++;
    else if (written === "corrected") result.corrected++;
    return written === "new";
  };
  // A transaction is one venue's or nobody's: each venue decodes only its own programs' events, in the order they ran.
  for (const venue of allVenues()) {
    for (const e of await venue.decode({ db, cfg }, tx)) {
      if (e.kind === "pool_trade") count("traded", await indexPoolTrade(db, e, mode));
      else if (e.kind === "platform_fees") await indexPlatformFees(db, e);
      else if (e.kind === "launch") count("launched", await indexLaunch(db, cfg, venue.name, e, mode));
      else if (e.kind === "curve_trade") count("traded", await indexTrade(db, e, mode));
      else {
        const graduated = count("graduated", await indexGraduation(db, cfg, e, mode));
        // Swaps in the new pool may have been delivered before the migration (webhooks promise no order) and were
        // dropped, since the pool was not ours yet. Now that it is, its history so far is indexed and counted here. The
        // graduation watch carries on from there, for the minutes a webhook takes to start delivering a new address.
        if (graduated) {
          const backfilled = await indexAccountHistory(db, cfg, new Connection(cfg.rpcUrl, "confirmed"), e.pool, null);
          for (const k of Object.keys(backfilled.indexed) as (keyof IndexResult)[]) result[k] += backfilled.indexed[k];
          await db.update(graduations).set({ backfilledUntil: backfilled.newest }).where(eq(graduations.mint, e.mint.toBase58()));
        }
      }
    }
  }
  result.airdropped += await indexAirdropPayments(db, tx);
}

/** The newest transaction version the Indexer reads: legacy, 0 and 1 all decode from the same JSON. */
const MAX_TRANSACTION_VERSION = 1;

const SIGNATURE_PAGE = 1000;
// How many transactions a backfill fetches from the node at once.
const FETCH_BATCH = 8;

/**
 * Backfills one account: indexes each of its confirmed transactions newer than `until`, oldest first, and returns the
 * newest signature it got to (or `until` if there was nothing new), from which the next backfill can resume, with
 * what it indexed. A listed transaction that can't be fetched or indexed yet (an RPC node behind the one that listed
 * it, say) stops the backfill there, so the cursor never moves past a transaction that was not indexed. `limit` stops
 * it after that many transactions, for a caller that comes back; `complete` says whether it reached the newest one
 * listed, and `seen` how many it got through. A trade the Indexer already has (the webhook delivered it) is passed over without being fetched again.
 */
export async function indexAccountHistory(
  db: Db, cfg: Config, connection: Connection, account: PublicKey, until: string | null, limit = Infinity,
): Promise<{ newest: string | null; indexed: IndexResult; complete: boolean; seen: number }> {
  const listed: string[] = [];
  let before: string | undefined;
  for (;;) {
    const page = await connection.getSignaturesForAddress(account, { before, until: until ?? undefined, limit: SIGNATURE_PAGE }, "confirmed");
    listed.push(...page.filter((s) => !s.err).map((s) => s.signature));
    if (page.length < SIGNATURE_PAGE) break;
    before = page.at(-1)!.signature;
  }
  const found = listed.reverse().slice(0, limit);
  let newest = until;
  let seen = 0;
  let complete = found.length === listed.length;
  const indexed: IndexResult = { launched: 0, traded: 0, graduated: 0, airdropped: 0 };
  for (let i = 0; i < found.length && seen === i; i += FETCH_BATCH) {
    const batch = found.slice(i, i + FETCH_BATCH);
    const known = new Set((await db.select({ signature: trades.signature }).from(trades).where(inArray(trades.signature, batch))).map((t) => t.signature));
    const raws = await Promise.all(batch.map((signature) => (known.has(signature) ? null : fetchRawTransaction(cfg.rpcUrl, signature))));
    for (const [j, signature] of batch.entries()) {
      if (!known.has(signature)) {
        const raw = raws[j];
        if (!raw) {
          console.warn(`backfill of ${account.toBase58()} stopped at ${signature}, which could not be fetched yet`);
          complete = false;
          break;
        }
        const r = await indexTransactions(db, cfg, [raw]);
        for (const k of Object.keys(indexed) as (keyof IndexResult)[]) indexed[k] += r[k];
      }
      newest = signature;
      seen++;
    }
  }
  return { newest, indexed, complete, seen };
}

const time = (blockTime: number | null) => new Date((blockTime ?? Math.floor(Date.now() / 1000)) * 1000);

async function indexLaunch(db: Db, cfg: Config, venue: LaunchVenue, e: LaunchIndexed, mode: Mode): Promise<TradeWritten> {
  // A Reward Launch's Payout Asset (ADR 0006, #43), Reward Burn (#183) and Reward Liquidity (#214), and where the
  // Creator's earnings go (ADR 0011, #113) are the Creator's choices at prepare time, kept with the draft; a coin launched
  // on our PlatformConfig without our API has no draft, pays its Holder Rewards in the coin, as every Reward Launch did
  // before, burns none of them, keeps none for its pool, and pays its earnings to the Creator's wallet. What a coin's tax
  // is for (#215) is the draft's too: a coin with a tax and no draft is a Reward Launch, and a Liquidity Launch, whose
  // whole tax goes to its pool, has no Payout Asset, Reward Burn or Reward Liquidity share at all.
  const [draft] = await db
    .select({ rewardPayout: launchDrafts.rewardPayout, rewardBurnBps: launchDrafts.rewardBurnBps, rewardLiquidityBps: launchDrafts.rewardLiquidityBps,
      taxKind: launchDrafts.taxKind, earningsDestination: launchDrafts.earningsDestination })
    .from(launchDrafts)
    .where(eq(launchDrafts.mint, e.mint.toBase58()))
    .limit(1);
  // Copy Protection (#120, ADR 0012): the keys the coin is protected under from now on, and whether it took an earlier
  // coin's name, ticker or image, which labels it (a refusal is prepare's; a launch made without our API, one prepared
  // in the minute before the original was indexed, and one after the original's window all land, with the label).
  const [metadata] = await db.select({ imageHash: launchMetadata.imageHash }).from(launchMetadata).where(eq(launchMetadata.id, e.mint.toBase58())).limit(1);
  const imageHash = metadata?.imageHash ?? null;
  const copy = firstCopy(await checkCopies(db, cfg, { name: e.name, symbol: e.symbol, imageHash, creator: e.creator.toBase58() }, time(e.blockTime), { window: false }));
  const taxKind = e.rewardTaxBps === null ? null : (draft?.taxKind ?? "reward");
  // What the launch transaction itself says, which a replay sets again on a Launch already written.
  const decoded = {
    ...launchKeys(e.name, e.symbol),
    pool: e.pool.toBase58(),
    creator: e.creator.toBase58(),
    quoteMint: e.quoteMint.toBase58(),
    // The venue the launch transaction was decoded by, and the venue's config it was made on, for good (#21).
    venue,
    config: e.config.toBase58(),
    name: e.name,
    symbol: e.symbol,
    metadataUri: e.uri,
    decimals: e.decimals,
    supply: e.supply.toString(),
    totalBaseSell: e.totalBaseSell.toString(),
    graduationTarget: e.graduationTarget.toString(),
    rewardTaxBps: e.rewardTaxBps,
    // The Creator Lock (ADR 0023) as the launch transaction set it, whoever built it: the venue's decoder has already
    // held it to our limits and to the shape, its coins taken out of the sale.
    lockedAmount: e.lock?.lockedAmount.toString() ?? null,
    lockCliffSeconds: e.lock?.cliffSeconds ?? null,
    lockUnlockSeconds: e.lock?.unlockSeconds ?? null,
    createdSignature: e.signature,
    createdSlot: e.slot,
    createdAt: time(e.blockTime),
  };
  const inserted = await db
    .insert(launches)
    .values({
      ...decoded,
      imageHash,
      copyOf: copy?.of?.mint ?? null,
      copyKind: copy?.kind ?? null,
      mint: e.mint.toBase58(),
      taxKind,
      rewardPayout: taxKind === "reward" ? (draft?.rewardPayout ?? "coin") : null,
      rewardBurnBps: taxKind === "reward" ? (draft?.rewardBurnBps ?? 0) : null,
      rewardLiquidityBps: taxKind === "reward" ? (draft?.rewardLiquidityBps ?? 0) : null,
      earningsDestination: draft?.earningsDestination ?? "wallet",
    })
    .onConflictDoNothing()
    .returning({ mint: launches.mint });
  await openMarket(db, e.mint.toBase58(), e.openingPrice, e.slot);
  if (inserted.length) return "new";
  if (!mode.replay) return "same";
  const [stored] = await db.select().from(launches).where(eq(launches.mint, e.mint.toBase58())).limit(1);
  if (!stored || !differs(stored, decoded)) return "same";
  await db.update(launches).set(decoded).where(eq(launches.mint, e.mint.toBase58()));
  return "corrected";
}

async function indexTrade(db: Db, e: CurveTradeIndexed, mode: Mode): Promise<TradeWritten> {
  const mint = e.mint.toBase58();
  const price = e.priceAfter;
  const written = await writeTrade(db, mode, {
    signature: e.signature,
    eventIndex: e.index,
    mint,
    venue: "curve",
    trader: e.trader.toBase58(),
    side: e.side,
    baseAmount: e.baseAmount.toString(),
    quoteAmount: e.quoteAmount.toString(),
    protocolFee: e.fees.protocol.toString(),
    platformFee: e.fees.platform.toString(),
    creatorFee: e.fees.creator.toString(),
    shareFee: e.fees.share.toString(),
    referrer: e.fees.share.isZero() ? null : (e.referrer?.toBase58() ?? null),
    priceBefore: e.priceBefore,
    priceAfter: price,
    slot: e.slot,
    blockTime: time(e.blockTime),
  });

  // The curve moves to a trade from a later slot, or to the next trade in the same slot, which starts where the stored
  // state ends. A second delivery and a late delivery of an earlier trade never move it backwards.
  // The buy that sells the curve out stamps when it did, which the graduation watch measures from.
  // The operator's replay also sets the state again from the trade it came from, which is the stored slot's when no
  // other transaction traded the curve in that slot (where one did, the order of the two is not ours to see).
  const replayed = mode.replay
    ? sql` or (excluded.slot = ${curves.slot} and not exists (select 1 from ${trades} t where t.mint = ${mint} and t.venue = 'curve' and t.slot = ${e.slot} and t.signature <> ${e.signature}))`
    : sql``;
  await db
    .insert(curves)
    .values({
      mint,
      realQuote: e.curve.realQuote.toString(),
      realBase: e.curve.realBase.toString(),
      price,
      status: e.curve.status,
      slot: e.slot,
      completedAt: e.curve.status === "live" ? null : time(e.blockTime),
    })
    .onConflictDoUpdate({
      target: curves.mint,
      set: {
        realQuote: sql`excluded.real_quote`,
        realBase: sql`excluded.real_base`,
        price: sql`excluded.price`,
        status: sql`excluded.status`,
        slot: sql`excluded.slot`,
        completedAt: sql`coalesce(${curves.completedAt}, excluded.completed_at)`,
        updatedAt: sql`now()`,
      },
      setWhere: sql`excluded.slot > ${curves.slot} or (excluded.slot = ${curves.slot} and ${curves.realBase} = ${e.curve.before.realBase.toString()} and ${curves.realQuote} = ${e.curve.before.realQuote.toString()})${replayed}`,
    });
  return written;
}

/** A trade's row, through the one writer of `trades`: left alone when it is already there, or corrected by a replay. */
const writeTrade = async (db: Db, mode: Mode, row: Parameters<typeof insertTrade>[1]): Promise<TradeWritten> =>
  mode.replay ? rewriteTrade(db, row) : (await insertTrade(db, row)) ? "new" : "same";

/**
 * The admin changed the fees traders pay on a venue's curves (on LaunchLab, our PlatformConfig's): the earliest announcement that named these rates and is not yet applied
 * records the transaction that applied it (#22). The block time is not compared with the announced time: the local
 * chain's clock lags the wall clock, and a change the admin applied early is still that announcement applied.
 */
async function indexPlatformFees(db: Db, e: PlatformFeesChanged) {
  await recordPlatformFees(db, { platformFeeBps: e.platformFeeBps, creatorFeeBps: e.creatorFeeBps });
  const [due] = await db
    .select({ id: feeAnnouncements.id })
    .from(feeAnnouncements)
    .where(
      and(
        eq(feeAnnouncements.platformFeeBps, e.platformFeeBps),
        eq(feeAnnouncements.creatorFeeBps, e.creatorFeeBps),
        isNull(feeAnnouncements.appliedSignature),
      ),
    )
    .orderBy(feeAnnouncements.effectiveAt)
    .limit(1);
  if (!due) return 0;
  const updated = await db
    .update(feeAnnouncements)
    .set({ appliedSignature: e.signature, appliedAt: time(e.blockTime) })
    .where(and(eq(feeAnnouncements.id, due.id), isNull(feeAnnouncements.appliedSignature)))
    .returning({ id: feeAnnouncements.id });
  return updated.length;
}

/**
 * One of our curves moved into its pool: the Launch has graduated, and any alert about it waiting is resolved. The new
 * pool joins the Helius webhook first, where one is configured, so its swaps keep arriving; if that fails the
 * migration is not recorded, the batch fails, and Helius delivers it again. The Graduation Fee (ADR 0015) is fixed
 * here, as the setting stands, for the Fee Collector and the Creator Forward to withhold from the Creator's share.
 */
async function indexGraduation(db: Db, cfg: Config, e: GraduationIndexed, mode: Mode): Promise<TradeWritten> {
  const mint = e.mint.toBase58();
  await watchAddresses(cfg, [e.pool.toBase58()]);
  // What the Graduation's transaction says: where the coin trades now, when it moved there, and who sent it.
  const decoded = { pool: e.pool.toBase58(), signature: e.signature, slot: e.slot, graduatedAt: time(e.blockTime), sender: e.sender.toBase58() };
  const inserted = await db
    .insert(graduations)
    .values({ mint, ...decoded, feeLamports: cfg.graduationFeeLamports.toString() })
    .onConflictDoNothing()
    .returning({ mint: graduations.mint });
  await db
    .update(operatorAlerts)
    .set({ resolvedAt: sql`now()` })
    .where(and(eq(operatorAlerts.kind, "graduation_stuck"), eq(operatorAlerts.subject, mint), isNull(operatorAlerts.resolvedAt)));
  if (inserted.length) return "new";
  if (!mode.replay) return "same";
  const [stored] = await db.select().from(graduations).where(eq(graduations.mint, mint)).limit(1);
  if (!stored || !differs(stored, decoded)) return "same";
  await db.update(graduations).set(decoded).where(eq(graduations.mint, mint));
  return "corrected";
}

/** A trade in a pool one of our Launches graduated into; swaps in any other pool are ignored. */
async function indexPoolTrade(db: Db, e: PoolTradeIndexed, mode: Mode): Promise<TradeWritten> {
  const [g] = await db
    .select({ mint: graduations.mint, quoteMint: launches.quoteMint })
    .from(graduations)
    .innerJoin(launches, eq(launches.mint, graduations.mint))
    // A pool on Solana: an EVM coin's v4 pool is read by its chain's Indexer (#252).
    .where(and(eq(launches.chain, "solana"), eq(graduations.pool, e.pool.toBase58())))
    .limit(1);
  if (!g) return "same";
  // Which of the pool's two mints was paid in says whether the swap bought the coin or sold it.
  const t = e.priced(g.quoteMint);
  const priceAfter = t.priceAfter;
  // Through the one writer of trades like a curve trade, so the board's price, market cap and volume follow the coin into its pool.
  const written = await writeTrade(db, mode, {
    signature: e.signature,
    eventIndex: e.index,
    mint: g.mint,
    venue: "pool",
    trader: e.trader.toBase58(),
    side: t.side,
    baseAmount: t.baseAmount.toString(),
    quoteAmount: t.quoteAmount.toString(),
    protocolFee: e.protocolFee.toString(),
    platformFee: e.platformFee.toString(),
    creatorFee: "0",
    priceBefore: t.priceBefore,
    priceAfter,
    slot: e.slot,
    blockTime: time(e.blockTime),
  });
  // The pool's price follows its latest trade by slot; within one slot, the last one indexed wins. A second delivery
  // never moves it; a replay that corrected the trade does, by the same rule.
  if (written !== "same")
    await db
      .update(graduations)
      .set({ price: priceAfter, priceSlot: e.slot })
      .where(and(eq(graduations.mint, g.mint), sql`coalesce(${graduations.priceSlot}, 0) <= ${e.slot}`));
  return written;
}

/**
 * Fetches one transaction in the same JSON shape Helius raw webhooks deliver. It asks for transactions up to version 1:
 * a node answers a version 1 transaction only to a caller that names it, and with an error to one that names 0
 * (routers send a share of mainnet's trades that way since 2026-10), while legacy and version 0 are served the same.
 */
export async function fetchRawTransaction(rpcUrl: string, signature: string): Promise<RawTransaction | null> {
  const res = await fetch(rpcUrl, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: 1,
      method: "getTransaction",
      params: [signature, { encoding: "json", commitment: "confirmed", maxSupportedTransactionVersion: MAX_TRANSACTION_VERSION }],
    }),
  });
  if (!res.ok) throw new Error(`RPC getTransaction failed: ${res.status}`);
  const body = (await res.json()) as { result: RawTransaction | null; error?: { message: string } };
  if (body.error) throw new Error(`RPC getTransaction failed: ${body.error.message}`);
  return body.result;
}
