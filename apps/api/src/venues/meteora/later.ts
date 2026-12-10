// What is not built on Meteora yet, each answered as the interface asks: a job
// is told, in words its summary shows, that there is nothing it can do for the coin now, and never fails on one. A
// trader's own path (launch, trade, Graduation, the Indexer) is in the files beside this one. Each answer names the
// slice of ADR 0031 that replaces it; the slice deletes its lines here.
import type { SolRoutes } from "../../solRoutes";
import type { LiquidityAdded, LiquidityPlan, PlannedSale, RewardLiquidityAdded, RewardLiquidityPlan, Skipped, SolBuy } from "../venue";

const NOT_YET = "is not built for coins on Meteora yet";

/** This venue's pools serve no SOL route: the config registry's slice brings buys paid with SOL. */
export function solRoutes(): SolRoutes {
  throw new Error("the Meteora venue serves no SOL route source");
}

/** The Burn's and the Flywheel's slice. */
export const planSolBuy = (): Promise<SolBuy | null> => Promise.resolve(null);

/** The Reward Launches' slice: a Reward Sale. */
export const planSale = (): Promise<PlannedSale | Skipped> => Promise.resolve({ skipped: `a sale by the platform's own wallet ${NOT_YET}` });

/** A coin's tax on this venue is fixed at launch: no authority that could change it exists (ADR 0031). */
export const lockTax = (): Promise<{ alreadyLocked: true }> => Promise.resolve({ alreadyLocked: true });

/** The locked liquidity additions' slice: every addition joins the one position Graduation made. */
export const planLiquidityAdd = (): Promise<LiquidityPlan | Skipped> => Promise.resolve({ skipped: `a liquidity addition ${NOT_YET}` });
export const decodeLiquidityAdd = (): LiquidityAdded | null => null;
export const recordPosition = (): Promise<void> => Promise.resolve();
export const planRewardLiquidity = (): Promise<RewardLiquidityPlan | { waits: string }> => Promise.resolve({ waits: `the Reward Liquidity ${NOT_YET}` });
export function readRewardLiquidity(): Promise<RewardLiquidityAdded> {
  throw new Error("no transaction is a Reward Liquidity addition on Meteora yet");
}
