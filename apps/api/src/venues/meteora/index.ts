// The Meteora venue (ADR 0031): the Dynamic Bonding Curve for the curve, graduating into a DAMM v2 pool whose whole
// liquidity is one permanently locked position the platform's wallet holds. The only folder of `apps/api` that may
// import `@launchpad/chain/meteora` (`eslint.config.js`); everything else reaches it through the `Venue` interface.
// The tracer bullet (stoker-meteora #10) built a standard coin's path: launch on a config made on first use, trade,
// Graduation by the watch, the Indexer. The Creator Lock's steps (#13) are in ./creatorLock. A Reward Launch (#14) is a
// tax step of the config registry, a Reward Sale in ./market, and ./tax. What is left to the slices after them is in
// ./later.
import type { Venue } from "../venue";
import { creatorLock, creatorLockProblem, creatorLockSteps, prepareCreatorLockClaim, shortestLock } from "./creatorLock";
import { decode } from "./decode";
import { graduate } from "./graduate";
import {
  decodeLiquidityAdd, decodeRevenue, feeClaims, planExactBuy, planLiquidityAdd, planRewardLiquidity, planSolBuy, readRewardLiquidity, recordPosition, solRoutes,
} from "./later";
import { launchAddress, launchBlocker, launchConfig, launchTerms, prepareLaunch, quoteFirstBuy } from "./launch";
import { graduatedPool, holderKinds, planSale, tradeMarket } from "./market";
import { checkConfig, platformFees, prepareFeeChange, quoteAssets, referralShare, syncLaunchRules } from "./platform";
import { lockTax } from "./tax";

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
  // Any wallet may graduate a sold-out curve, and nobody else does on devnet: the graduation watch is the keeper.
  sendsGraduation: true,
  graduate,
  feeClaims,
  decodeRevenue,
  // A config of ours creates the coin with nobody able to change its tax (ADR 0031).
  taxFinalFrom: "launch",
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
