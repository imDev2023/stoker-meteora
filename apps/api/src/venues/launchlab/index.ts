// The LaunchLab venue: Raydium LaunchLab for the curve, graduating into a Raydium CPMM pool whose liquidity is locked
// with Raydium's lock program. The only folder of `apps/api` that may import the LaunchLab and CPMM modules of
// `packages/chain` (`eslint.config.js`); everything else reaches them through the `Venue` interface (../venue).
import type { Venue } from "../venue";
import { creatorLock, prepareCreatorLockClaim } from "./creatorLock";
import { decode } from "./decode";
import { decodeRevenue, feeClaims, recordPosition } from "./fees";
import { creatorLockProblem, creatorLockSteps, launchAddress, launchBlocker, launchConfig, launchTerms, offeredConfigs, prepareLaunch, quoteFirstBuy, shortestLock } from "./launch";
import { decodeLiquidityAdd, planLiquidityAdd, planRewardLiquidity, readRewardLiquidity } from "./liquidity";
import { graduate, graduatedPool, holderKinds, planExactBuy, planSale, planSolBuy, tradeMarket } from "./market";
import { checkConfig, platformFees, prepareFeeChange, programs } from "./platform";
import { quoteAssets, syncLaunchRules } from "./quotes";
import { referralShare } from "./rates";
import { solRoutes } from "./solRoute";
import { lockTax } from "./tax";

export const launchlab: Venue = {
  name: "launchlab",
  checkConfig,
  programs,
  solRouteSource: "raydium-cpmm",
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
  offeredConfigs,
  launchAddress,
  prepareLaunch,
  tradeMarket,
  planExactBuy,
  planSolBuy,
  planSale,
  holderKinds,
  decode,
  // The webhook alone brings LaunchLab's transactions, as it always has: the poll follows no account of this venue.
  followedAccounts: () => Promise.resolve([]),
  // Only Raydium's migrate wallet graduates a LaunchLab curve, and its crank does so within seconds.
  sendsGraduation: false,
  curveClaims: "per-quote-asset",
  graduate,
  feeClaims,
  decodeRevenue,
  // LaunchLab's own authority holds a coin's tax until the migration hands it to the operations wallet.
  taxFinalFrom: "graduation",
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
