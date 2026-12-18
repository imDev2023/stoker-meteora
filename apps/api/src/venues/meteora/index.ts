// The Meteora venue (ADR 0031): the Dynamic Bonding Curve for the curve, graduating into a DAMM v2 pool whose whole
// liquidity is one permanently locked position the platform's wallet holds. The only folder of `apps/api` that may
// import `@launchpad/chain/meteora` (`eslint.config.js`); everything else reaches it through the `Venue` interface.
// The tracer bullet (stoker-meteora #10) built a standard coin's path: launch on a config made on first use, trade,
// Graduation by the watch, the Indexer. The Creator Lock's steps (#13) are in ./creatorLock. The fees slice (#12) added
// what follows a fee: the platform's claims (./fees), the referral DBC pays, and the buy a Creator Earnings
// Destination's burn makes. A Reward Launch (#14) is a tax step of the config registry, a Reward Sale in ./market, and
// ./tax. The config registry's slice (#11) pairs a coin with any mint the Quote Registry prices (./quotes, ./pairing)
// and brings buys paid with SOL (./solRoute). The locked liquidity additions (#15) are in ./liquidity: a Creator Earnings
// Destination of `liquidity`, a Reward Liquidity share and a Stoke Launch's whole tax each join the coin's one locked
// position, and so does a budget the operator points at liquidity. The Burn's and the Flywheel's buy with SOL (#17) is
// `planSolBuy` in ./market. Every method of the interface is built: nothing is left for a later slice.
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
import { checkConfig, platformFees, prepareFeeChange, programs, referralShare } from "./platform";
import { launchBlocker, launchTerms, quoteAssets, syncLaunchRules } from "./quotes";
import { solRoutes } from "./solRoute";
import { lockTax } from "./tax";

export const meteora: Venue = {
  name: "meteora",
  checkConfig,
  programs,
  // DAMM v2 pools of SOL against Quote Assets, where a deployment names them (the local chain, devnet).
  solRouteSource: "meteora-damm-v2",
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
  followedAccounts,
  // Any wallet may graduate a sold-out curve, and nobody else does on devnet: the graduation watch is the keeper.
  sendsGraduation: true,
  graduate,
  // DBC keeps a curve's fees in the curve itself, so each coin is claimed from on its own.
  curveClaims: "per-coin",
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
