// The Meteora venue (ADR 0031): the Dynamic Bonding Curve for the curve, graduating into a DAMM v2 pool whose whole
// liquidity is one permanently locked position the platform's wallet holds. The only folder of `apps/api` that may
// import `@launchpad/chain/meteora` (`eslint.config.js`); everything else reaches it through the `Venue` interface.
// The tracer bullet (stoker-meteora #10) built a standard coin's path: launch on a config made on first use, trade,
// Graduation by the watch, the Indexer. The Creator Lock's steps (#13) are in ./creatorLock. The fees slice (#12) added
// what follows a fee: the platform's claims (./fees), the referral DBC pays, and the buy a Creator Earnings
// Destination's burn makes. What is left to the slices after them is in ./later.
import type { Venue } from "../venue";
import { creatorLock, creatorLockProblem, creatorLockSteps, prepareCreatorLockClaim, shortestLock } from "./creatorLock";
import { decode } from "./decode";
import { followedAccounts } from "./follow";
import { graduate } from "./graduate";
import { decodeRevenue, feeClaims } from "./fees";
import {
  decodeLiquidityAdd, lockTax, planLiquidityAdd, planRewardLiquidity, planSale, planSolBuy, readRewardLiquidity, recordPosition, solRoutes,
} from "./later";
import { launchAddress, launchBlocker, launchConfig, launchTerms, prepareLaunch, quoteFirstBuy } from "./launch";
import { graduatedPool, holderKinds, planExactBuy, tradeMarket } from "./market";
import { checkConfig, platformFees, prepareFeeChange, quoteAssets, referralShare, syncLaunchRules } from "./platform";

export const meteora: Venue = {
  name: "meteora",
  checkConfig,
  solRouteSource: null,
  solRoutes,
  platformFees,
  prepareFeeChange,
  launchTerms,
  launchBlocker,
  creatorLockProblem,
  shortestLock,
  creatorLockSteps,
  quoteFirstBuy,
  launchConfig,
  launchAddress,
  prepareLaunch,
  tradeMarket,
  planExactBuy,
  planSolBuy,
  planSale,
  holderKinds,
  decode,
  followedAccounts,
  // Any wallet may graduate a sold-out curve, and nobody else does on devnet: the graduation watch is the keeper.
  sendsGraduation: true,
  graduate,
  // DBC keeps a curve's fees in the curve itself, so each coin is claimed from on its own.
  curveClaims: "per-coin",
  feeClaims,
  decodeRevenue,
  lockTax,
  graduatedPool,
  planLiquidityAdd,
  decodeLiquidityAdd,
  recordPosition,
  planRewardLiquidity,
  readRewardLiquidity,
  quoteAssets,
  syncLaunchRules,
  referralShare,
  creatorLock,
  prepareCreatorLockClaim,
};
