import { and, eq, sql } from "drizzle-orm";
import { launchMarkets, trades, type Db } from "@launchpad/db";

/**
 * Opens a Launch's market at its curve's starting price, so the board has a market cap for it before anyone trades.
 * A trade indexed before its launch (webhooks don't promise order) already opened it at a later price, which stays.
 */
export async function openMarket(db: Db, mint: string, price: number, slot: number, chain = "solana") {
  await db.insert(launchMarkets).values({ chain, mint, price, priceSlot: slot }).onConflictDoNothing();
}

type TradeRow = typeof trades.$inferInsert;

/**
 * Writes one trade of a Launch's coin and moves its market to the trade's price. Every trade, on the curve or in the
 * coin's pool after Graduation, goes through here, so the board's prices, market caps and volumes follow the coin
 * wherever it trades. Returns whether the trade is new; a second delivery changes nothing.
 * Within one slot the trade indexed last sets the price, since trades in different transactions of a slot have no order
 * we can see.
 */
export async function insertTrade(db: Db, row: TradeRow) {
  const inserted = await db.insert(trades).values(row).onConflictDoNothing().returning({ signature: trades.signature });
  if (inserted.length === 0) return false;
  await moveMarket(db, row);
  return true;
}

/** What a replay did with a trade: wrote it for the first time, corrected the row that was there, or found it as the decoder gives it. */
export type TradeWritten = "new" | "corrected" | "same";

/** The columns of a trade a decoder gives: everything but its key, its chain, an EVM chain's Creator credit and when it was indexed. */
const DECODED = [
  "mint", "venue", "trader", "side", "baseAmount", "quoteAmount", "protocolFee", "platformFee", "creatorFee", "shareFee", "referrer", "priceBefore", "priceAfter",
  "slot", "blockTime",
] as const satisfies readonly (keyof TradeRow)[];

/**
 * The operator's replay of a trade (stoker-meteora #16): a trade already written is set to what the decoder gives for
 * its transaction now, so a decoder fix reaches the rows from before it. The market follows a corrected trade by the
 * same rule as a new one. Nothing else hangs on the row by a stored figure: what a Creator, a trader or a holder was
 * paid is on the Ledger, which no replay touches.
 */
export async function rewriteTrade(db: Db, row: TradeRow): Promise<TradeWritten> {
  const key = and(eq(trades.signature, row.signature), eq(trades.eventIndex, row.eventIndex));
  const [stored] = await db.select().from(trades).where(key).limit(1);
  if (!stored) return (await insertTrade(db, row)) ? "new" : "same";
  // A column the row does not name takes the table's own default, as it would on a first write.
  const decoded = { shareFee: "0", referrer: null, ...Object.fromEntries(DECODED.filter((k) => row[k] !== undefined).map((k) => [k, row[k]])) } as Pick<TradeRow, (typeof DECODED)[number]>;
  if (!differs(stored, decoded)) return "same";
  await db.update(trades).set(decoded).where(key);
  await moveMarket(db, row);
  return "corrected";
}

/** Whether a stored row differs, in any column the decoder gives, from what it gives now. */
export function differs(stored: Record<string, unknown>, decoded: Record<string, unknown>) {
  const same = (a: unknown, b: unknown) => (a instanceof Date && b instanceof Date ? a.getTime() === b.getTime() : a === b);
  return Object.entries(decoded).some(([k, v]) => !same(stored[k], v));
}

async function moveMarket(db: Db, row: TradeRow) {
  await db
    .insert(launchMarkets)
    .values({ chain: row.chain ?? "solana", mint: row.mint, price: row.priceAfter, priceSlot: row.slot, lastTradeAt: row.blockTime })
    .onConflictDoUpdate({
      target: launchMarkets.mint,
      set: {
        price: sql`case when excluded.price_slot >= ${launchMarkets.priceSlot} then excluded.price else ${launchMarkets.price} end`,
        priceSlot: sql`greatest(excluded.price_slot, ${launchMarkets.priceSlot})`,
        lastTradeAt: sql`greatest(excluded.last_trade_at, ${launchMarkets.lastTradeAt})`,
        updatedAt: sql`now()`,
      },
    });
}
