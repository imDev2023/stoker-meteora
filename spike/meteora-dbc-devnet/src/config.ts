// A DBC config for one of Stoker's launch types, as `create_config2`'s arguments.
//
// The instruction is built straight from the IDL the SDK ships, not through `client.partner.createConfig2`, because the
// SDK validates on the client first and the spike wants the program's own answer, above all for the configs it must
// refuse. `validateConfigParameters` is still run beside it, so the README can say where the SDK and the chain agree.
import BN from "bn.js";
import { Keypair, PublicKey, type TransactionInstruction } from "@solana/web3.js";
import {
  ActivationType,
  BaseFeeMode,
  CollectFeeMode,
  DammV2DynamicFeeMode,
  getBaseFeeParams,
  getMigratedPoolFeeParams,
  MigratedCollectFeeMode,
  MigrationFeeOption,
  MigrationOption,
  TokenAuthorityOption,
  TokenType,
  validateConfigParameters,
  type ConfigParameters,
  type TransferFeeParameters,
} from "@meteora-ag/dynamic-bonding-curve-sdk";
import { dbc, WSOL } from "./common";
import { COIN_DECIMALS, solveCurve, SUPPLY, type Curve } from "./shape";

const bn = (v: bigint | number) => new BN(v.toString());

export type LaunchConfig = {
  /** The Graduation Target in the quote's raw units. */
  target: bigint;
  quoteMint?: PublicKey;
  /** The coin's own transfer fee (a Reward or Stoke Launch): Token-2022, and DBC's transfer-fee restrictions apply. */
  transferFee?: TransferFeeParameters;
  /** The fee on curve trades: a flat rate, or a scheduler falling from `startBps` to `endBps`. */
  fee: { startBps: number; endBps: number; periods: number; seconds: number };
  /** Coins locked for the Creator out of the curve's sale, with the cliff after Graduation. */
  creatorLock?: { amount: bigint; cliffSeconds: number };
  /** The graduated pool's fee in basis points. */
  graduatedFeeBps?: number;
  /** Who holds the graduated liquidity, in percent; the four sum to 100. */
  liquidity?: { partnerLocked: number; partner: number; creatorLocked: number; creator: number };
  supply?: bigint;
  sold?: bigint;
  /** Only to ask the program about a mode it should refuse: by default a taxed coin compounds and a standard one does not. */
  migratedCollectFeeMode?: MigratedCollectFeeMode;
};

export type BuiltConfig = { params: ConfigParameters; curve: Curve; transferFee: TransferFeeParameters | null; quoteMint: PublicKey };

export function buildConfig(c: LaunchConfig): BuiltConfig {
  const taxed = c.transferFee !== undefined;
  // DBC's transfer-fee restrictions: a Customizable migration fee and a Compounding graduated pool.
  const migratedCollectFeeMode = c.migratedCollectFeeMode ?? (taxed ? MigratedCollectFeeMode.Compounding : MigratedCollectFeeMode.QuoteToken);
  const locked = c.creatorLock?.amount ?? 0n;
  const curve = solveCurve({ target: c.target, supply: c.supply, sold: c.sold, locked, migratedCollectFeeMode });
  const supply = c.supply ?? SUPPLY;
  const liquidity = c.liquidity ?? { partnerLocked: 100, partner: 0, creatorLocked: 0, creator: 0 };
  const migrated = getMigratedPoolFeeParams(MigrationOption.MET_DAMM_V2, MigrationFeeOption.Customizable, {
    collectFeeMode: migratedCollectFeeMode,
    dynamicFee: DammV2DynamicFeeMode.Disabled,
    poolFeeBps: c.graduatedFeeBps ?? 125,
    compoundingFeeBps: 0,
  });
  const noVesting = { vestingPercentage: 0, bpsPerPeriod: 0, numberOfPeriods: 0, cliffDurationFromMigrationTime: 0, frequency: 0 };
  const params: ConfigParameters = {
    poolFees: {
      baseFee: getBaseFeeParams({
        baseFeeMode: BaseFeeMode.FeeSchedulerLinear,
        feeSchedulerParam: { startingFeeBps: c.fee.startBps, endingFeeBps: c.fee.endBps, numberOfPeriod: c.fee.periods, totalDuration: c.fee.seconds },
      }),
      dynamicFee: null,
    },
    collectFeeMode: CollectFeeMode.QuoteToken,
    migrationOption: MigrationOption.MET_DAMM_V2,
    activationType: ActivationType.Timestamp,
    tokenType: taxed ? TokenType.Token2022 : TokenType.SPLToken,
    tokenDecimal: COIN_DECIMALS,
    partnerLiquidityPercentage: liquidity.partner,
    partnerPermanentLockedLiquidityPercentage: liquidity.partnerLocked,
    creatorLiquidityPercentage: liquidity.creator,
    creatorPermanentLockedLiquidityPercentage: liquidity.creatorLocked,
    migrationQuoteThreshold: bn(c.target),
    sqrtStartPrice: bn(curve.sqrtStartPrice),
    // The whole lock is released at the cliff. DBC refuses a lock with no period (`InvalidVestingParameters`), so it is
    // written as the cliff plus one period of one raw unit a second later, which is how the SDK writes it too.
    lockedVesting:
      locked > 0n
        ? { amountPerPeriod: bn(1), cliffDurationFromMigrationTime: bn(c.creatorLock!.cliffSeconds), frequency: bn(1), numberOfPeriod: bn(1), cliffUnlockAmount: bn(locked - 1n) }
        : { amountPerPeriod: bn(0), cliffDurationFromMigrationTime: bn(0), frequency: bn(0), numberOfPeriod: bn(0), cliffUnlockAmount: bn(0) },
    migrationFeeOption: migrated.migrationFeeOption,
    tokenSupply: { preMigrationTokenSupply: bn(supply), postMigrationTokenSupply: bn(supply) },
    creatorTradingFeePercentage: 0,
    tokenUpdateAuthority: TokenAuthorityOption.Immutable,
    migrationFee: { feePercentage: 0, creatorFeePercentage: 0 },
    migratedPoolFee: migrated.migratedPoolFee,
    poolCreationFee: bn(0),
    partnerLiquidityVestingInfo: noVesting,
    creatorLiquidityVestingInfo: noVesting,
    migratedPoolBaseFeeMode: migrated.migratedPoolBaseFeeMode,
    migratedPoolMarketCapFeeSchedulerParams: migrated.migratedPoolMarketCapFeeSchedulerParams,
    enableFirstSwapWithMinFee: false,
    compoundingFeeBps: migrated.compoundingFeeBps,
    padding: [0, 0],
    curve: [{ sqrtPrice: bn(curve.point.sqrtPrice), liquidity: bn(curve.point.liquidity) }],
  };
  return { params, curve, transferFee: c.transferFee ?? null, quoteMint: c.quoteMint ?? WSOL };
}

/** `create_config2`, as the program takes it. The config account is a new keypair that signs. */
export async function createConfigIx(built: BuiltConfig, config: Keypair, feeClaimer: PublicKey, payer: PublicKey): Promise<TransactionInstruction> {
  return dbc.program.methods
    .createConfig2(built.params, built.transferFee)
    .accountsPartial({ config: config.publicKey, feeClaimer, leftoverReceiver: feeClaimer, quoteMint: built.quoteMint, payer })
    .instruction();
}

/** What the SDK's own validator says of a config: null when it accepts, its message when it refuses. */
export function sdkVerdict(built: BuiltConfig, feeClaimer: PublicKey): string | null {
  try {
    validateConfigParameters({ ...built.params, leftoverReceiver: feeClaimer } as any, { transferFeeParameters: built.transferFee, feeClaimer });
    return null;
  } catch (e) {
    return e instanceof Error ? e.message : String(e);
  }
}
