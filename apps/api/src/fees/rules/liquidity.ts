// The `liquidity` rule (ADR 0011, #184): once a coin has graduated, its Creator Earnings buy the coin in its pool, pair
// what they bought with the Quote Asset and add the pair to the pool, locked for good in the same transaction; the
// operations wallet keeps the key that collects the position's fees. How an addition is planned, read back and put on
// record is the coin's venue's (`Venue.planLiquidityAdd`, `decodeLiquidityAdd`, `recordPosition`); on LaunchLab the LP
// tokens are locked with Raydium's lock program and the key is a Fee Key (`venues/launchlab/liquidity.ts`).
import { PublicKey } from "@solana/web3.js";
import type { RawTransaction } from "@launchpad/chain";
import type { Db } from "@launchpad/db";
import type { Config } from "../../env";
import { venueOf, type Venue } from "../../venues";
import type { RulePot } from "../creatorShares";
import type { BuybackRow } from "./buyback";
import type { BuybackOutcome, BuybackPlan, RuleDeps, Skipped } from "./types";

/**
 * Plans one liquidity addition for the coin with at most `amount` of its Quote Asset. Skipped, with the reason, before
 * Graduation (the share waits for the pool) and whenever the pool cannot take it right now.
 */
export async function planLiquidityAdd(
  { db, cfg, operations, connection }: Pick<RuleDeps, "db" | "cfg" | "operations" | "connection">, pot: Pick<RulePot, "mint" | "curve" | "venue">, amount: bigint,
): Promise<BuybackPlan | Skipped> {
  return venueOf(pot.venue).planLiquidityAdd({ db, cfg, connection }, operations, { mint: pot.mint, pool: pot.curve }, amount);
}

/** What a landed addition did: the coins it bought, and the coins and Quote Asset its deposit put into the pool. */
export function decodeLiquidityRun(venue: Venue, cfg: Config, raw: RawTransaction, row: BuybackRow): BuybackOutcome {
  const did = venue.decodeLiquidityAdd(cfg, raw, new PublicKey(row.market), new PublicKey(row.mint));
  if (!did) throw new Error(`transaction ${row.signature} is not a liquidity addition to pool ${row.market}`);
  return { coins: BigInt(did.coinsBought.toString()), coinsAdded: BigInt(did.coinsAdded.toString()), quoteAdded: BigInt(did.quoteAdded.toString()) };
}

/** Puts a landed addition's locked position on record, so the Fee Collector collects its fees from its next run. */
export async function registerFeeKey(venue: Venue, db: Db, operationsWallet: PublicKey, row: BuybackRow): Promise<void> {
  if (!row.feeKey || !row.lockedLiquidity) throw new Error(`the liquidity addition ${row.signature} was recorded without its Fee Key`);
  await venue.recordPosition({ db }, operationsWallet, { feeKey: row.feeKey, lockedLiquidity: row.lockedLiquidity, pool: row.market });
}
