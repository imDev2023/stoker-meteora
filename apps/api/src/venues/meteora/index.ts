// The Meteora venue (ADR 0031): the Dynamic Bonding Curve for the curve, graduating into a DAMM v2 pool whose whole
// liquidity is one permanently locked position the platform's wallet holds. The only folder of `apps/api` that may
// import `@launchpad/chain/meteora` (`eslint.config.js`); everything else reaches it through the `Venue` interface.
// The tracer bullet (stoker-meteora #10) built a standard coin's path: launch on a config made on first use, trade,
// Graduation by the watch, the Indexer. The config registry's slice (#11) pairs a coin with any mint the Quote Registry
// prices and brings buys paid with SOL. What is left to the slices after them is in ./later.
import type { Venue } from "../venue";
import { decode } from "./decode";
import { graduate } from "./graduate";
import {
  creatorLock, decodeLiquidityAdd, decodeRevenue, feeClaims, lockTax, planExactBuy, planLiquidityAdd, planRewardLiquidity, planSale, planSolBuy,
  prepareCreatorLockClaim, readRewardLiquidity, recordPosition,
} from "./later";
import { creatorLockProblem, launchAddress, launchConfig, prepareLaunch, quoteFirstBuy, shortestLock } from "./launch";
import { graduatedPool, holderKinds, tradeMarket } from "./market";
import { checkConfig, platformFees, prepareFeeChange, referralShare } from "./platform";
import { launchBlocker, launchTerms, quoteAssets, syncLaunchRules } from "./quotes";
import { solRoutes } from "./solRoute";

export const meteora: Venue = {
  name: "meteora",
  checkConfig,
  // DAMM v2 pools of SOL against Quote Assets, where a deployment names them (the local chain, devnet).
  solRouteSource: "meteora-damm-v2",
  solRoutes,
  platformFees,
  prepareFeeChange,
  launchTerms,
  launchBlocker,
  creatorLockProblem,
  shortestLock,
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
  // Any wallet may graduate a sold-out curve, and nobody else does on devnet: the graduation watch is the keeper.
  sendsGraduation: true,
  graduate,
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
