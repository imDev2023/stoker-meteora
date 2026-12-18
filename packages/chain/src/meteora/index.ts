// The Meteora venue (ADR 0031): a coin launches on the Dynamic Bonding Curve and graduates into DAMM v2.
// `docs/features/meteora-venue.md` is its record: what each module is for, every setting, and how to change one.
export { METEORA } from "./programs";
export { meteoraPdas } from "./pda";
export { solveCurve, type CurveInput, type DbcCurve } from "./shape";
export {
  buildConfig, ConfigRefusedError, CREATOR_LOCK_STEPS, creatorLockAmount, LAUNCH_OPTIONS, launchCurve, launchOptionsKey, LOCK_DAY_SECONDS, METEORA_FEES,
  readLaunchConfig, validateConfig,
  type BuiltConfig, type ConfigRefusal, type ConfigRequest, type CreatorLockStep, type LaunchOptions,
} from "./config";
export { configKeypair } from "./configKey";
export {
  claimCreatorLockInstructions, configCreatorLock, decodeLockEscrow, lockedAmount, lockReleasedAt, lockUnlockedAt, type LockEscrow,
} from "./creatorLock";
export { curveStatus, decodeCurve, decodeCurveConfig, decodeGraduatedPool, decodePosition, graduationStep, type GraduationStep } from "./state";
export {
  poolTakesSwaps, quoteCurveBuyExactOut, quoteCurveTrade, quoteDeposit, quoteFirstBuy, quotePoolBuyExactOut, quotePoolSwap,
  type CurveQuote, type CurveTrade, type DepositQuote, type ExactBuyQuote, type PoolQuote, type PoolTrade,
} from "./quotes";
export {
  claimCurveFeeIx, createConfigIx, createLockerInstructions, curveBuyExactOutIx, curveSwapIx, curveSwapMode, graduationIx, GRADUATION_COMPUTE_UNITS, launchCurveKeys, launchInstructions,
  launchIx,
  withdrawLeftoverIx, withdrawSurplusIx,
  type CurveKeys, type CurveSwap, type LaunchKeys,
} from "./instructions";
export {
  addLiquidityIx, claimPositionFeeIx, graduatedPoolKeys, lockedLiquidityInstructions, permanentLockIx, poolBuyExactOutIx, poolSwapIx,
  type GraduatedPoolKeys, type LiquidityAddition, type PoolSwap, type PositionKeys,
} from "./damm";
export {
  decodeLockedAddition, LIQUIDITY_BUY_SLIPPAGE_BPS, LIQUIDITY_DEPOSIT_SLACK_BPS, planAdditionWithCoins, planAdditionWithQuote, poolAfterSwap,
  type AdditionWithCoins, type AdditionWithQuote, type CoinAdditionRequest, type DepositSide, type LockedAddition, type QuoteAdditionRequest,
} from "./liquidity";
export { isTokenBadge, quoteMintStanding, tokenBadgeData, type QuoteMintStanding } from "./quoteMint";
export { platformLookupAddresses } from "./lookup";
export { openRoutePool, routePoolAccounts, routePoolAddress } from "./routePool";
export { curveCoinReserve, curveCoinsSold, curveSqrtPriceAt, graduatedPoolPrices, sqrtPriceToPrice } from "./prices";
export { curveFeeBps, feeNumeratorBps, graduatedPoolFeeBps, METEORA_SHARES, type FeeSplit } from "./fees";
export { CLAIM_COMPUTE_UNITS, curveClaimInstructions, curveClaimsWaiting, positionClaimInstructions, positionFeesWaiting, type FeesWaiting } from "./claims";
export { decodeMeteoraClaims, type MeteoraClaim } from "./revenue";
export {
  decodeMeteoraTransaction, meteoraInstructionName,
  type MeteoraEvent, type MeteoraGraduation, type MeteoraLaunch, type MeteoraPoolSwap, type MeteoraTrade,
} from "./decode";
