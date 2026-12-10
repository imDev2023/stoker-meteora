// The Indexer's polling path (stoker-meteora #16). The webhook is the fast way in and promises nothing: a delivery can
// be late, out of order or never made, and a new address takes minutes to take effect. So on every run of the
// graduation watch the Indexer also reads the chain itself, in two passes that share one budget of transactions:
//
// - a newly graduated pool's history on every run, for `POOL_BACKFILL_SECONDS` after its Graduation was indexed;
// - the followed accounts in rotation: each venue's accounts that name every transaction of its curves (on Meteora, the
//   registry's configs) and each graduated pool once its first pass has closed, read again from its own cursor once
//   `INDEXER_POLL_SECONDS` have passed since its last read, the longest-waiting first.
//
// Indexing is idempotent, so a transaction the webhook did deliver is counted once, and one the webhook never
// delivered (a gap of minutes or of days) is indexed by the pass that reaches it. `docs/features/indexer.md`.
import { PublicKey, type Connection } from "@solana/web3.js";
import { and, asc, eq, isNull, lte, or, sql } from "drizzle-orm";
import { followedAccounts, graduations, type Db } from "@launchpad/db";
import type { Config } from "./env";
import { watchAddresses } from "./helius";
import { indexAccountHistory, type IndexResult } from "./indexer";
import { allVenues } from "./venues";

/**
 * The most transactions one run of the poll reads, over both passes: a run stays well inside a minute or two, and an
 * account it could not finish is carried on from its cursor by the next run.
 */
const POLL_TRANSACTIONS_PER_RUN = 150;
/** The most followed accounts one run reads: each costs the node a call even when nothing is new. */
const FOLLOWED_PER_RUN = 25;

export type Polled = {
  /** Pool trades of newly graduated Launches that the webhook had not delivered, now indexed from the pool's history. */
  backfilled: { mint: string; trades: number }[];
  /** The rotation: how many followed accounts this run read, and what it found that the Indexer did not have. */
  followed: { read: number; launched: number; traded: number; graduated: number };
  /** The accounts either pass could not read through, each with why: it is read again on the next run. */
  unread: { address: string; error: string }[];
};

/** One run of the poll. An account that cannot be read is named in `unread` and never stops the others. */
export async function pollChain(db: Db, cfg: Config, connection: Connection, now: Date): Promise<Polled> {
  const budget = { left: POLL_TRANSACTIONS_PER_RUN };
  const unread: Polled["unread"] = [];
  const backfilled = await backfillPools(db, cfg, connection, now, budget, unread);
  const followed = await pollFollowed(db, cfg, connection, now, budget, unread);
  return { backfilled, followed, unread };
}

const couldNotRead = (unread: Polled["unread"], address: string) => (e: unknown) => {
  console.error(`the poll could not read ${address}`, e);
  unread.push({ address, error: (e as Error).message });
  return null;
};

/**
 * The pool backfill. A webhook takes minutes to start delivering a newly added address (a pool trade a minute after
 * Graduation never arrived on devnet), so until `POOL_BACKFILL_SECONDS` after a Graduation was indexed, every run reads
 * what the new pool did since the last pass and indexes it. The pass that finds the window over is the last of these:
 * it closes the backfill and hands the pool to the rotation, which reads it again from the same cursor now and then.
 * A run backfills oldest Graduation first; a pool it could not finish stays open and is carried on from its cursor.
 */
async function backfillPools(db: Db, cfg: Config, connection: Connection, now: Date, budget: { left: number }, unread: Polled["unread"]) {
  const open = await db
    .select({ mint: graduations.mint, pool: graduations.pool, until: graduations.backfilledUntil, indexedAt: graduations.indexedAt })
    .from(graduations)
    // Solana's pools alone: an EVM coin never moves pools, and its chain's Indexer reads its pool from launch (#252).
    .where(and(eq(graduations.chain, "solana"), isNull(graduations.backfillClosedAt)))
    .orderBy(graduations.slot);
  const backfilled: Polled["backfilled"] = [];
  for (const g of open) {
    if (budget.left <= 0) break;
    const last = now.getTime() - g.indexedAt.getTime() >= cfg.poolBackfillSeconds * 1000;
    const read = await indexAccountHistory(db, cfg, connection, new PublicKey(g.pool), g.until, budget.left).catch(couldNotRead(unread, g.pool));
    if (!read) continue;
    const { newest, indexed, complete, seen } = read;
    budget.left -= seen;
    // A pass cut short, by the run's budget or by a transaction the node could not serve yet, leaves the backfill
    // open for the next run.
    const closing = last && complete;
    await db
      .update(graduations)
      .set({ backfilledUntil: newest, ...(closing ? { backfillClosedAt: now } : {}) })
      .where(eq(graduations.mint, g.mint));
    if (closing) await db.insert(followedAccounts).values({ address: g.pool, kind: "pool", cursor: newest, polledAt: now }).onConflictDoNothing();
    if (indexed.traded > 0) backfilled.push({ mint: g.mint, trades: indexed.traded });
  }
  return backfilled;
}

/**
 * The rotation over the followed accounts. Every venue is asked for its accounts first, so a config made since the
 * last run is followed from this one. An account read through to its newest transaction waits `INDEXER_POLL_SECONDS`
 * for its next read; one a run could not finish (the budget, or a transaction the node could not serve yet) keeps its
 * place at the front and is carried on from its cursor.
 *
 * Whatever a read finds that the Indexer did not have is something the webhook did not deliver in time, so those
 * accounts are put to the webhook again (`watchAddresses`, which writes only when one is missing from its list): a
 * webhook made anew, or one an address was dropped from, is mended by the accounts' own traffic.
 */
async function pollFollowed(db: Db, cfg: Config, connection: Connection, now: Date, budget: { left: number }, unread: Polled["unread"]): Promise<Polled["followed"]> {
  for (const venue of allVenues()) {
    const accounts = await venue.followedAccounts({ db });
    if (accounts.length) await db.insert(followedAccounts).values(accounts.map((address) => ({ address, kind: "config" as const }))).onConflictDoNothing();
  }
  const due = await db
    .select()
    .from(followedAccounts)
    .where(or(isNull(followedAccounts.polledAt), lte(followedAccounts.polledAt, new Date(now.getTime() - cfg.indexerPollSeconds * 1000))))
    .orderBy(sql`${followedAccounts.polledAt} asc nulls first`, asc(followedAccounts.createdAt))
    .limit(FOLLOWED_PER_RUN);
  const result: Polled["followed"] = { read: 0, launched: 0, traded: 0, graduated: 0 };
  const missed: string[] = [];
  for (const account of due) {
    if (budget.left <= 0) break;
    const read = await indexAccountHistory(db, cfg, connection, new PublicKey(account.address), account.cursor, budget.left).catch(couldNotRead(unread, account.address));
    if (!read) continue;
    const { newest, indexed, complete, seen } = read;
    budget.left -= seen;
    await db.update(followedAccounts).set({ cursor: newest, ...(complete ? { polledAt: now } : {}) }).where(eq(followedAccounts.address, account.address));
    result.read++;
    for (const k of ["launched", "traded", "graduated"] as const satisfies readonly (keyof IndexResult)[]) result[k] += indexed[k];
    if (indexed.launched + indexed.traded + indexed.graduated > 0) missed.push(account.address);
  }
  if (missed.length) await watchAddresses(cfg, missed).catch(couldNotRead(unread, "the webhook's address list"));
  return result;
}
