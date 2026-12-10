// What the tracer bullet (stoker-meteora #10) does not build on Meteora yet, each answered as the interface asks: a job
// is told, in words its summary shows, that there is nothing it can do for the coin now, and never fails on one. A
// trader's own path (launch, trade, Graduation, the Indexer) is in the files beside this one. Each answer names the
// slice of ADR 0031 that replaces it; the slice deletes its lines here.
import { HTTPException } from "hono/http-exception";
import type { SolRoutes } from "../../solRoutes";
import type {
  CreatorLockRead, ExactBuy, FeeClaim, LiquidityAdded, LiquidityPlan, PlannedSale, RevenueMovement, RewardLiquidityAdded, RewardLiquidityPlan, Skipped, SolBuy,
} from "../venue";

const NOT_YET = "is not built for coins on Meteora yet";

/** This venue's pools serve no SOL route: the config registry's slice brings buys paid with SOL. */
export function solRoutes(): SolRoutes {
  throw new Error("the Meteora venue serves no SOL route source");
}

/** The fees slice: a Creator Earnings Destination's burn buys an exact number of coins. */
export const planExactBuy = (): Promise<ExactBuy | Skipped> => Promise.resolve({ skipped: `a buy by the platform's own wallet ${NOT_YET}` });

/** The Burn's and the Flywheel's slice. */
export const planSolBuy = (): Promise<SolBuy | null> => Promise.resolve(null);

/** The Reward Launches' slice: a Reward Sale. */
export const planSale = (): Promise<PlannedSale | Skipped> => Promise.resolve({ skipped: `a sale by the platform's own wallet ${NOT_YET}` });

/** The fees slice: the platform's claims of a curve's fees, of its locked position's and of a Graduation's surplus. */
// eslint-disable-next-line require-yield -- nothing is claimed yet, and the collector reads the count this returns
export async function* feeClaims(): AsyncGenerator<FeeClaim, { positionsLeftForLater: number }> {
  return { positionsLeftForLater: 0 };
}

/** The fees slice. Until then no transaction is a claim of this venue's, so none of its movements is revenue here. */
export const decodeRevenue = (): RevenueMovement[] => [];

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

/** The Creator Lock's slice. No coin launches with a lock here yet (`configOptions`), so the chain holds none to read. */
export const creatorLock = (): Promise<CreatorLockRead | null> => Promise.resolve(null);
export function prepareCreatorLockClaim(): Promise<{ transaction: string; lastValidBlockHeight: number }> {
  throw new HTTPException(404, { message: "This coin has no Creator Lock." });
}
