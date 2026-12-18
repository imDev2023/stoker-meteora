// The Meteora venue (ADR 0031): the Dynamic Bonding Curve for the curve, graduating into a DAMM v2 pool whose whole
// liquidity is one permanently locked position the platform's wallet holds. The only folder of `apps/api` that may
// import `@launchpad/chain/meteora` (`eslint.config.js`); everything else reaches it through the `Venue` interface.
// Launching is ./launch, on a config of the registry (./configs) at the target the Quote Registry offers (./quotes,
// ./pairing); trading, a Reward Sale and the Burn's and the Flywheel's buys are ./market, with ./solRoute for a buy paid
// with SOL; the Indexer's side is ./decode and ./follow; Graduation is ./graduate; what the platform claims is ./fees;
// the locked liquidity additions are ./liquidity, which join the one position ./position finds; the Creator Lock's steps
// are ./creatorLock, and who could change a coin's tax is ./tax.
import type { Venue } from "../venue";
import { creatorLock, creatorLockProblem, creatorLockSteps, prepareCreatorLockClaim, shortestLock } from "./creatorLock";
import { decode } from "./decode";
import { followedAccounts } from "./follow";
import { graduate } from "./graduate";
import { decodeRevenue, feeClaims } from "./fees";
import { offeredConfigs } from "./configs";
import { launchAddress, launchConfig, prepareLaunch, quoteFirstBuy } from "./launch";
import { decodeLiquidityAdd, planLiquidityAdd, planRewardLiquidity, readRewardLiquidity, recordPosition } from "./liquidity";
import { graduatedPool, holderKinds, planExactBuy, planSale, planSolBuy, tradeMarket } from "./market";
import { feeModel, programs, referralShare } from "./platform";
import { launchBlocker, launchRules, launchTerms, quoteAssets } from "./quotes";
import { solRoutes } from "./solRoute";
import { taxAuthority } from "./tax";

export const meteora: Venue = {
  name: "meteora",
  programs,
  // DAMM v2 pools of SOL against Quote Assets, where a deployment names them (the local chain, devnet).
  solRouteSource: "meteora-damm-v2",
  solRoutes,
  feeModel,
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
  followedAccounts,
  graduate,
  feeClaims,
  decodeRevenue,
  taxAuthority,
  graduatedPool,
  planLiquidityAdd,
  decodeLiquidityAdd,
  recordPosition,
  planRewardLiquidity,
  readRewardLiquidity,
  quoteAssets,
  launchRules,
  referralShare,
  creatorLock,
  prepareCreatorLockClaim,
};
