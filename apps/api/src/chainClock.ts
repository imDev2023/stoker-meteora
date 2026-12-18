// The chain's own clock (stoker-meteora #89). Every coin, trade and sold-out curve the Indexer writes is dated by its
// block, and a chain's block time is not the wall clock: a real cluster's is a second or two behind it, a local
// Surfpool's falls further behind for as long as it runs. What is counted from such a date is counted on this clock,
// so that both ends are the chain's.
import type { Connection } from "@solana/web3.js";

/** The block time of the chain's current slot; null when the chain gives none, or cannot be asked. */
export async function chainNow(connection: Connection): Promise<Date | null> {
  try {
    const seconds = await connection.getBlockTime(await connection.getSlot("confirmed"));
    return seconds === null ? null : new Date(seconds * 1000);
  } catch (e) {
    console.error("the chain's clock could not be read", e);
    return null;
  }
}

/**
 * The chain's time for an answer that must be given all the same: without one it is the wall clock's, and the log says
 * which answer was counted so. Never for an alert or a payment: those wait for the chain's clock (`chainNow`).
 */
export async function chainNowOrWall(connection: Connection, what: string): Promise<Date> {
  const now = await chainNow(connection);
  if (!now) console.error(`the chain gives no block time: ${what} counts on the wall clock`);
  return now ?? new Date();
}
