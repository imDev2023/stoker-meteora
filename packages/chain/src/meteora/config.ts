// A DBC config for each launch option of ADR 0031, as `create_config2`'s arguments, and the way back: what launch
// options a config on chain holds.
//
// A config pins the Quote Asset, the Graduation Target, the coin's type, its tax and its Creator Lock for good: nothing
// closes or changes one, so every figure a config carries is set here, once, and read from the chain ever after.
import BN from "bn.js";
import { PublicKey } from "@solana/web3.js";
import {
  ActivationType, BaseFeeMode, CollectFeeMode, DammV2DynamicFeeMode, getBaseFeeParams, getMigratedPoolFeeParams, MigratedCollectFeeMode,
  MigratedTransferFeeAuthorityOption, MigrationFeeOption, MigrationOption, TokenAuthorityOption, TokenType, TransferFeeWithheldAuthority,
  validateConfigParameters,
  type ConfigParameters, type PoolConfig, type TransferFeeParameters,
} from "@meteora-ag/dynamic-bonding-curve-sdk";
import { LAUNCH_SHAPE, REWARD_TAX_BPS } from "../shape";
import { solveCurve, type DbcCurve } from "./shape";

/**
 * The fees a config of ours is created with (ADR 0031, the owner's verdicts of 2026-12-09, traders pay what they pay on
 * stoker, and of 2026-12-17, which is 1.25% on the curve as after Graduation). The one place these figures are
 * written; everything shown to a visitor is read back from a config on chain.
 */
export const METEORA_FEES = {
  /** A trader's fee on the curve, flat: no fee scheduler, so never a higher fee on a coin's first trades. */
  curveBps: 125,
  /** A trader's fee on the graduated pool. */
  graduatedPoolBps: 125,
  /** The share of a Compounding pool's fee that is added to its liquidity: none, so the fees stay claimable in the Quote Asset. */
  compoundingBps: 0,
  /** The Creator Fee on chain: none, the Creator's share is forwarded off chain (ADR 0009). */
  creatorTradingFeePercentage: 0,
} as const;

/**
 * How long a day of a Creator Lock's cliff lasts, in seconds. A deployment may shorten it for a test stack, so a lock's
 * release can be seen within a test; everywhere else a day is a day.
 */
export const LOCK_DAY_SECONDS = 86_400;

/** The Creator Lock's steps on this venue (ADR 0031): a lock is a config's, so the launch form offers steps, not a range. */
export const CREATOR_LOCK_STEPS = {
  /** The share of the supply locked, in basis points: 5%, 10% or 20%. */
  shareBps: [500, 1_000, 2_000],
  /** Days after Graduation until the whole lock is released. */
  cliffDays: [7, 30],
} as const;

export type CreatorLockStep = { shareBps: (typeof CREATOR_LOCK_STEPS.shareBps)[number]; cliffDays: (typeof CREATOR_LOCK_STEPS.cliffDays)[number] };

/**
 * What a Creator chooses that a config must carry: a tax (a Reward Launch or a Stoke Launch; which of the two is the
 * Launch's own record, not the chain's) or a Creator Lock (a standard coin alone), or neither.
 */
export type LaunchOptions = {
  /** The coin's own transfer fee in basis points, fixed for good; absent for a standard coin. */
  taxBps?: (typeof REWARD_TAX_BPS)[number] | null;
  creatorLock?: CreatorLockStep | null;
};

/** Every set of launch options a config of ours may have: the standard coin, the six lock steps and the five tax steps. */
export const LAUNCH_OPTIONS: readonly LaunchOptions[] = [
  {},
  ...CREATOR_LOCK_STEPS.shareBps.flatMap((shareBps) => CREATOR_LOCK_STEPS.cliffDays.map((cliffDays) => ({ creatorLock: { shareBps, cliffDays } }))),
  ...REWARD_TAX_BPS.map((taxBps) => ({ taxBps })),
];

/** One name for a set of launch options, the same for the same options: what a config registry keys on beside the Quote Asset. */
export const launchOptionsKey = (o: LaunchOptions) =>
  o.taxBps ? `tax-${o.taxBps}` : o.creatorLock ? `lock-${o.creatorLock.shareBps}-${o.creatorLock.cliffDays}d` : "standard";

export type ConfigRefusal =
  /** DBC refuses locked vesting on a config with a transfer fee (`InvalidVestingParameters`, 6031). */
  | "TaxWithCreatorLock"
  /** DBC refuses a transfer fee whose graduated pool does not compound (`InvalidMigratedPoolFee`, 6044). */
  | "TaxWithoutCompounding"
  | "TaxNotAStep"
  | "CreatorLockNotAStep"
  | "TargetNotPositive";

/** A config this venue will not build, by name, so a caller can tell a Creator which choice was refused. */
export class ConfigRefusedError extends Error {
  constructor(
    readonly refusal: ConfigRefusal,
    message: string,
  ) {
    super(message);
    this.name = "ConfigRefusedError";
  }
}

export type ConfigRequest = LaunchOptions & {
  /** The Graduation Target in the Quote Asset's raw units. */
  target: bigint;
  /**
   * How the graduated pool collects its fee. Leave it out: a taxed coin's pool compounds, which is all DBC allows, and a
   * standard coin's collects in the Quote Asset. It is here so that the one wrong pairing is refused by name.
   */
  graduatedPool?: "quote" | "compounding";
  /** How long a day of a Creator Lock's cliff lasts, in seconds: `LOCK_DAY_SECONDS` unless a test stack shortens it. */
  lockDaySeconds?: number;
};

export type BuiltConfig = {
  /** `create_config2`'s first argument. */
  params: ConfigParameters;
  /** Its second: the coin's transfer fee, or null for a standard coin. */
  transferFee: TransferFeeParameters | null;
  /** The curve the config holds, with what DBC will compute from it. */
  curve: DbcCurve;
};

const bn = (v: bigint | number) => new BN(v.toString());
const big = (v: BN) => BigInt(v.toString());
const SUPPLY = big(LAUNCH_SHAPE.supply);
const SOLD = big(LAUNCH_SHAPE.totalBaseSell);
const NO_LIQUIDITY_VESTING = { vestingPercentage: 0, bpsPerPeriod: 0, numberOfPeriods: 0, cliffDurationFromMigrationTime: 0, frequency: 0 };

/** The coins a Creator Lock step holds, raw units. */
export const creatorLockAmount = (lock: Pick<CreatorLockStep, "shareBps">) => (SUPPLY * BigInt(lock.shareBps)) / 10_000n;

/**
 * The launch shape's curve for a Graduation Target and launch options. A Creator Lock comes out of the curve's sale and
 * never out of the pool's share (ADR 0023, ADR 0031), so a coin with a lock raises the same target for fewer coins and
 * graduates at the same market cap as one without.
 */
export function launchCurve(target: bigint, options: LaunchOptions = {}, compounding = Boolean(options.taxBps)): DbcCurve {
  const locked = options.creatorLock ? creatorLockAmount(options.creatorLock) : 0n;
  return solveCurve({ target, sold: SOLD - locked, locked, compounding });
}

/**
 * The config for a Graduation Target and launch options (ADR 0031): the launch shape as a one-point curve, a flat fee
 * with no scheduler, the whole graduated liquidity to the platform and permanently locked, a 1.25% graduated pool, and
 * for a taxed coin a Token-2022 mint whose transfer fee nobody can change, withdrawn by the platform, with a
 * Compounding pool. Throws `ConfigRefusedError` for the combinations DBC or the ADR refuses.
 */
export function buildConfig(request: ConfigRequest): BuiltConfig {
  const { target, taxBps, creatorLock, lockDaySeconds = LOCK_DAY_SECONDS } = request;
  const taxed = Boolean(taxBps);
  if (target <= 0n) throw new ConfigRefusedError("TargetNotPositive", "A Graduation Target is a positive number of the Quote Asset's raw units.");
  if (taxBps && !(REWARD_TAX_BPS as readonly number[]).includes(taxBps)) {
    throw new ConfigRefusedError("TaxNotAStep", `A coin's tax is one of ${REWARD_TAX_BPS.map((b) => `${b / 100}%`).join(", ")}.`);
  }
  if (taxed && creatorLock) {
    throw new ConfigRefusedError("TaxWithCreatorLock", "A taxed coin cannot have a Creator Lock: the Dynamic Bonding Curve refuses the two together.");
  }
  if (creatorLock && !isCreatorLockStep(creatorLock)) {
    throw new ConfigRefusedError(
      "CreatorLockNotAStep",
      `A Creator Lock is ${CREATOR_LOCK_STEPS.shareBps.map((b) => `${b / 100}%`).join(", ")} of the supply for ${CREATOR_LOCK_STEPS.cliffDays.join(" or ")} days.`,
    );
  }
  const graduatedPool = request.graduatedPool ?? (taxed ? "compounding" : "quote");
  if (taxed && graduatedPool !== "compounding") {
    throw new ConfigRefusedError("TaxWithoutCompounding", "A taxed coin's graduated pool compounds: the Dynamic Bonding Curve allows nothing else.");
  }
  const compounding = graduatedPool === "compounding";
  const curve = launchCurve(target, { taxBps, creatorLock }, compounding);
  const locked = creatorLock ? creatorLockAmount(creatorLock) : 0n;
  const migrated = getMigratedPoolFeeParams(MigrationOption.MET_DAMM_V2, MigrationFeeOption.Customizable, {
    collectFeeMode: compounding ? MigratedCollectFeeMode.Compounding : MigratedCollectFeeMode.QuoteToken,
    dynamicFee: DammV2DynamicFeeMode.Disabled,
    poolFeeBps: METEORA_FEES.graduatedPoolBps,
    compoundingFeeBps: METEORA_FEES.compoundingBps,
  });
  const params: ConfigParameters = {
    poolFees: {
      // A scheduler that starts and ends at the same rate with no periods: a flat fee.
      baseFee: getBaseFeeParams({
        baseFeeMode: BaseFeeMode.FeeSchedulerLinear,
        feeSchedulerParam: { startingFeeBps: METEORA_FEES.curveBps, endingFeeBps: METEORA_FEES.curveBps, numberOfPeriod: 0, totalDuration: 0 },
      }),
      dynamicFee: null,
    },
    collectFeeMode: CollectFeeMode.QuoteToken,
    migrationOption: MigrationOption.MET_DAMM_V2,
    activationType: ActivationType.Timestamp,
    tokenType: taxed ? TokenType.Token2022 : TokenType.SPLToken,
    tokenDecimal: LAUNCH_SHAPE.decimals,
    // The whole graduated liquidity is the platform's, permanently locked, as one position.
    partnerLiquidityPercentage: 0,
    partnerPermanentLockedLiquidityPercentage: 100,
    creatorLiquidityPercentage: 0,
    creatorPermanentLockedLiquidityPercentage: 0,
    migrationQuoteThreshold: bn(target),
    sqrtStartPrice: bn(curve.sqrtStartPrice),
    // The whole lock is released at the cliff. DBC refuses a lock with no period (`InvalidVestingParameters`), so it is
    // written as the cliff amount less one raw unit, plus one period of one raw unit a second later, as the SDK writes it.
    lockedVesting: creatorLock
      ? { amountPerPeriod: bn(1), cliffDurationFromMigrationTime: bn(creatorLock.cliffDays * lockDaySeconds), frequency: bn(1), numberOfPeriod: bn(1), cliffUnlockAmount: bn(locked - 1n) }
      : { amountPerPeriod: bn(0), cliffDurationFromMigrationTime: bn(0), frequency: bn(0), numberOfPeriod: bn(0), cliffUnlockAmount: bn(0) },
    migrationFeeOption: migrated.migrationFeeOption,
    tokenSupply: { preMigrationTokenSupply: LAUNCH_SHAPE.supply, postMigrationTokenSupply: LAUNCH_SHAPE.supply },
    creatorTradingFeePercentage: METEORA_FEES.creatorTradingFeePercentage,
    tokenUpdateAuthority: TokenAuthorityOption.Immutable,
    migrationFee: { feePercentage: 0, creatorFeePercentage: 0 },
    migratedPoolFee: migrated.migratedPoolFee,
    poolCreationFee: bn(0),
    partnerLiquidityVestingInfo: NO_LIQUIDITY_VESTING,
    creatorLiquidityVestingInfo: NO_LIQUIDITY_VESTING,
    migratedPoolBaseFeeMode: migrated.migratedPoolBaseFeeMode,
    migratedPoolMarketCapFeeSchedulerParams: migrated.migratedPoolMarketCapFeeSchedulerParams,
    enableFirstSwapWithMinFee: false,
    compoundingFeeBps: migrated.compoundingFeeBps,
    padding: [0, 0],
    curve: [{ sqrtPrice: bn(curve.point.sqrtPrice), liquidity: bn(curve.point.liquidity) }],
  };
  const transferFee: TransferFeeParameters | null = taxBps
    ? {
        transferFeeBasisPoints: taxBps,
        // The platform harvests the tax, and after Graduation nobody holds the authority to change the fee.
        withheldAuthority: TransferFeeWithheldAuthority.Partner,
        migratedTransferFeeAuthorityOption: MigratedTransferFeeAuthorityOption.Immutable,
      }
    : null;
  return { params, transferFee, curve };
}

/**
 * The SDK's own check of a config, the mirror of the program's: throws what the SDK throws. `createConfigIx` runs it
 * before it builds, as the SDK's `createConfig2` does.
 */
export function validateConfig(built: BuiltConfig, wallets: { feeClaimer: PublicKey; leftoverReceiver: PublicKey }) {
  validateConfigParameters({ ...built.params, leftoverReceiver: wallets.leftoverReceiver }, { transferFeeParameters: built.transferFee, feeClaimer: wallets.feeClaimer });
}

const isCreatorLockStep = (lock: { shareBps: number; cliffDays: number }): lock is CreatorLockStep =>
  (CREATOR_LOCK_STEPS.shareBps as readonly number[]).includes(lock.shareBps) && (CREATOR_LOCK_STEPS.cliffDays as readonly number[]).includes(lock.cliffDays);

/**
 * What a config on chain is, when it is exactly one `buildConfig` makes: its Graduation Target and launch options, or
 * null for any other config. Who made a config proves nothing (anyone can create one that names our wallet as its fee
 * claimer), so this compares every field that decides how a coin on it launches, trades and graduates. A Creator Lock's
 * cliff is read in the days of the deployment that asks (`lockDaySeconds`).
 */
export function readLaunchConfig(stored: PoolConfig, lockDaySeconds = LOCK_DAY_SECONDS): { target: bigint; options: LaunchOptions } | null {
  const target = big(stored.migrationQuoteThreshold);
  const taxBps = stored.transferFeeFlag === 1 ? stored.transferFeeBasisPoints : 0;
  const v = stored.lockedVestingConfig;
  const lockedAmount = big(v.cliffUnlockAmount) + big(v.amountPerPeriod) * big(v.numberOfPeriod);
  const lock = lockedAmount > 0n ? { shareBps: Number((lockedAmount * 10_000n) / SUPPLY), cliffDays: Number(big(v.cliffDurationFromMigrationTime) / BigInt(lockDaySeconds)) } : null;
  let expected: BuiltConfig;
  try {
    expected = buildConfig({ target, taxBps: (taxBps || null) as LaunchOptions["taxBps"], creatorLock: lock as CreatorLockStep | null, lockDaySeconds });
  } catch {
    return null;
  }
  const p = expected.params;
  const fee = stored.poolFees.baseFee;
  const point = stored.curve[0];
  const same =
    // The curve: its start, its one point, the target and the fixed supply.
    stored.sqrtStartPrice.eq(p.sqrtStartPrice) &&
    point !== undefined && point.sqrtPrice.eq(p.curve[0]!.sqrtPrice) && point.liquidity.eq(p.curve[0]!.liquidity) &&
    stored.curve.slice(1).every((c) => c.sqrtPrice.isZero() && c.liquidity.isZero()) &&
    stored.fixedTokenSupplyFlag === 1 &&
    stored.preMigrationTokenSupply.eq(LAUNCH_SHAPE.supply) && stored.postMigrationTokenSupply.eq(LAUNCH_SHAPE.supply) &&
    stored.tokenDecimal === p.tokenDecimal &&
    // The coin: its token program, its tax and who withdraws it, and nobody able to change its metadata.
    stored.tokenType === p.tokenType &&
    stored.transferFeeFlag === (expected.transferFee ? 1 : 0) &&
    stored.transferFeeWithheldAuthority === (expected.transferFee?.withheldAuthority ?? 0) &&
    stored.migratedTransferFeeAuthorityOption === (expected.transferFee?.migratedTransferFeeAuthorityOption ?? 0) &&
    stored.tokenUpdateAuthority === p.tokenUpdateAuthority &&
    // The curve's fee: flat, in the Quote Asset, nothing to the Creator on chain, and no fee to launch.
    fee.cliffFeeNumerator.eq(p.poolFees.baseFee.cliffFeeNumerator) && fee.firstFactor === 0 && fee.secondFactor.isZero() && fee.thirdFactor.isZero() &&
    fee.baseFeeMode === p.poolFees.baseFee.baseFeeMode &&
    stored.poolFees.dynamicFee.initialized === 0 &&
    stored.collectFeeMode === p.collectFeeMode &&
    stored.creatorTradingFeePercentage === p.creatorTradingFeePercentage &&
    stored.poolCreationFee.isZero() &&
    stored.enableFirstSwapWithMinFee === 0 &&
    stored.activationType === p.activationType &&
    // Graduation: into DAMM v2, the whole liquidity the platform's and locked, at our pool fee, nothing skimmed.
    stored.migrationOption === p.migrationOption &&
    stored.migrationFeeOption === p.migrationFeeOption &&
    stored.migrationFeePercentage === 0 && stored.creatorMigrationFeePercentage === 0 &&
    stored.partnerPermanentLockedLiquidityPercentage === 100 &&
    stored.partnerLiquidityPercentage === 0 && stored.creatorLiquidityPercentage === 0 && stored.creatorPermanentLockedLiquidityPercentage === 0 &&
    stored.partnerLiquidityVestingInfo.isInitialized === 0 && stored.creatorLiquidityVestingInfo.isInitialized === 0 &&
    stored.migratedPoolFeeBps === METEORA_FEES.graduatedPoolBps &&
    stored.migratedCollectFeeMode === p.migratedPoolFee.collectFeeMode &&
    stored.migratedDynamicFee === p.migratedPoolFee.dynamicFee &&
    stored.migratedPoolBaseFeeMode === p.migratedPoolBaseFeeMode &&
    stored.migratedCompoundingFeeBps === METEORA_FEES.compoundingBps &&
    // The Creator Lock, to the raw unit and the second.
    v.cliffUnlockAmount.eq(p.lockedVesting.cliffUnlockAmount) && v.amountPerPeriod.eq(p.lockedVesting.amountPerPeriod) &&
    v.numberOfPeriod.eq(p.lockedVesting.numberOfPeriod) && v.frequency.eq(p.lockedVesting.frequency) &&
    v.cliffDurationFromMigrationTime.eq(p.lockedVesting.cliffDurationFromMigrationTime);
  if (!same) return null;
  return { target, options: { ...(taxBps ? { taxBps: taxBps as LaunchOptions["taxBps"] } : {}), ...(lock ? { creatorLock: lock as CreatorLockStep } : {}) } };
}
