// What is not built on Meteora yet, each answered as the interface asks: a job
// is told, in words its summary shows, that there is nothing it can do for the coin now, and never fails on one. A
// trader's own path (launch, trade, Graduation, the Indexer) is in the files beside this one. Each answer names the
// slice of ADR 0031 that replaces it; the slice deletes its lines here.
import type { LiquidityAdded, LiquidityPlan, RewardLiquidityAdded, RewardLiquidityPlan, Skipped } from "../venue";

const NOT_YET = "is not built for coins on Meteora yet";

/** The locked liquidity additions' slice: every addition joins the one position Graduation made. */
export const planLiquidityAdd = (): Promise<LiquidityPlan | Skipped> => Promise.resolve({ skipped: `a liquidity addition ${NOT_YET}` });
export const decodeLiquidityAdd = (): LiquidityAdded | null => null;
export const recordPosition = (): Promise<void> => Promise.resolve();
export const planRewardLiquidity = (): Promise<RewardLiquidityPlan | { waits: string }> => Promise.resolve({ waits: `the Reward Liquidity ${NOT_YET}` });
export function readRewardLiquidity(): Promise<RewardLiquidityAdded> {
  throw new Error("no transaction is a Reward Liquidity addition on Meteora yet");
}
