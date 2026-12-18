// A config for every launch option of ADR 0031: what the SDK's own validator says of each, what devnet's deployed
// program said of each (simulated once, nothing sent: `test/fixtures/simulate-configs.ts`), the two combinations
// refused by name, and the way back from a config on chain to its launch options.
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { PublicKey } from "@solana/web3.js";
import { MigratedCollectFeeMode, TokenType, validateConfigParameters } from "@meteora-ag/dynamic-bonding-curve-sdk";
import { describe, expect, it } from "vitest";
import {
  buildConfig, ConfigRefusedError, CREATOR_LOCK_STEPS, creatorLockAmount, LAUNCH_OPTIONS, launchOptionsKey, METEORA_FEES, readLaunchConfig, validateConfig,
  type ConfigRefusal, type ConfigRequest, type LaunchOptions,
} from "../../src/meteora/config";
import { createConfigIx } from "../../src/meteora/instructions";
import { METEORA } from "../../src/meteora/programs";
import { decodeCurveConfig } from "../../src/meteora/state";
import { REWARD_TAX_BPS } from "../../src/shape";
import { SIMULATED_TARGETS } from "../fixtures/simulated";
import { atSpikeCurveFee, devnetTransaction, expectLanded, landedFor, landedKey, recordedConnection, SPIKE_CURVE_FEE } from "./helpers";

const HERE = dirname(fileURLToPath(import.meta.url));
const platform = new PublicKey("FAvoMQT2JXoeos64VUpJEHUG1yoJqfn6gsJgADZcDJ7W");
const wallets = { feeClaimer: platform, leftoverReceiver: platform };
const refusal = (request: ConfigRequest): ConfigRefusal | null => {
  try {
    buildConfig(request);
    return null;
  } catch (e) {
    if (e instanceof ConfigRefusedError) return e.refusal;
    throw e;
  }
};

type Simulated = { target: string; options: LaunchOptions; err: unknown; unitsConsumed: number; owner: string | null; data: string | null };
const simulated = JSON.parse(readFileSync(resolve(HERE, "..", "fixtures", "devnet-simulated", "configs.json"), "utf8")) as Record<string, Simulated>;

describe("the launch options", () => {
  it("are the standard coin, six Creator Lock steps and five tax steps, each with a name of its own", () => {
    expect(LAUNCH_OPTIONS).toHaveLength(1 + CREATOR_LOCK_STEPS.shareBps.length * CREATOR_LOCK_STEPS.cliffDays.length + REWARD_TAX_BPS.length);
    expect(LAUNCH_OPTIONS).toHaveLength(12);
    expect(new Set(LAUNCH_OPTIONS.map(launchOptionsKey)).size).toBe(12);
    expect(launchOptionsKey({})).toBe("standard");
    expect(launchOptionsKey({ taxBps: null, creatorLock: null })).toBe("standard");
    expect(launchOptionsKey({ taxBps: 300 })).toBe("tax-300");
    expect(launchOptionsKey({ creatorLock: { shareBps: 1_000, cliffDays: 30 } })).toBe("lock-1000-30d");
  });
});

describe("a config for each launch option", () => {
  for (const target of SIMULATED_TARGETS) {
    for (const options of LAUNCH_OPTIONS) {
      const name = `${launchOptionsKey(options)}@${target}`;
      it(`${name}: passes the SDK's validateConfigParameters, and devnet's program accepts it and stores what was built`, () => {
        const built = buildConfig({ target, ...options });
        expect(() => validateConfig(built, wallets)).not.toThrow();

        const answer = simulated[name]!;
        expect(answer.err, `devnet refused ${name}`).toBeNull();
        expect(answer.owner).toBe(METEORA.dbc.toBase58());
        const stored = decodeCurveConfig(Buffer.from(answer.data!, "base64"));
        // The program computed from the curve exactly what the solver said it would.
        expect(stored.swapBaseAmount.toString()).toBe(built.curve.swapBaseAmount.toString());
        expect(stored.migrationBaseThreshold.toString()).toBe(built.curve.migrationBaseAmount.toString());
        expect(stored.migrationSqrtPrice.toString()).toBe(built.curve.migrationSqrtPrice.toString());
        expect(stored.migrationQuoteThreshold.toString()).toBe(target.toString());
        // And the config on chain reads back as the options it was built from.
        expect(readLaunchConfig(stored)).toEqual({ target, options });
      });
    }
  }

  it("carries the fees of ADR 0031: 1.25% flat on the curve and on the graduated pool, nothing to the Creator on chain", () => {
    expect(METEORA_FEES).toEqual({ curveBps: 125, graduatedPoolBps: 125, compoundingBps: 0, creatorTradingFeePercentage: 0 });
    for (const options of LAUNCH_OPTIONS) {
      const { params } = buildConfig({ target: 85_000_000_000n, ...options });
      // 1.25% of DBC's fee denominator of 1e9, with no scheduler behind it.
      expect(params.poolFees.baseFee.cliffFeeNumerator.toString()).toBe("12500000");
      expect(params.poolFees.baseFee.firstFactor).toBe(0);
      expect(params.poolFees.baseFee.secondFactor.isZero() && params.poolFees.baseFee.thirdFactor.isZero()).toBe(true);
      expect(params.poolFees.dynamicFee).toBeNull();
      expect(params.migratedPoolFee.poolFeeBps).toBe(125);
      expect(params.compoundingFeeBps).toBe(0);
      expect(params.creatorTradingFeePercentage).toBe(0);
      // The whole graduated liquidity to the platform, permanently locked.
      expect([params.partnerPermanentLockedLiquidityPercentage, params.partnerLiquidityPercentage, params.creatorPermanentLockedLiquidityPercentage, params.creatorLiquidityPercentage]).toEqual([100, 0, 0, 0]);
    }
  });

  it("makes a taxed coin a Token-2022 coin with a Compounding pool, and any other an SPL coin whose pool collects in the Quote Asset", () => {
    const taxed = buildConfig({ target: 85_000_000_000n, taxBps: 300 });
    expect(taxed.params.tokenType).toBe(TokenType.Token2022);
    expect(taxed.params.migratedPoolFee.collectFeeMode).toBe(MigratedCollectFeeMode.Compounding);
    // The platform withdraws the tax (0), and nobody can change the fee after Graduation (0, Immutable).
    expect(taxed.transferFee).toEqual({ transferFeeBasisPoints: 300, withheldAuthority: 0, migratedTransferFeeAuthorityOption: 0 });
    const standard = buildConfig({ target: 85_000_000_000n });
    expect(standard.params.tokenType).toBe(TokenType.SPLToken);
    expect(standard.params.migratedPoolFee.collectFeeMode).toBe(MigratedCollectFeeMode.QuoteToken);
    expect(standard.transferFee).toBeNull();
  });

  it("writes a Creator Lock as the cliff amount less one raw unit and one period of one raw unit, as DBC wants it", () => {
    const { params } = buildConfig({ target: 85_000_000_000n, creatorLock: { shareBps: 1_000, cliffDays: 30 } });
    const v = params.lockedVesting;
    expect(creatorLockAmount({ shareBps: 1_000 })).toBe(100_000_000_000_000_000n);
    expect(v.cliffUnlockAmount.toString()).toBe("99999999999999999");
    expect([v.amountPerPeriod.toString(), v.numberOfPeriod.toString(), v.frequency.toString()]).toEqual(["1", "1", "1"]);
    expect(v.cliffDurationFromMigrationTime.toNumber()).toBe(30 * 86_400);
  });

  it("builds the instruction devnet took for the spike's two standard configs, account for account and byte for byte but for the curve's fee", () => {
    for (const [name, target] of [["standard-config", 200_000_000n], ["standard-config-85", 85_000_000_000n]] as const) {
      const landed = landedFor(devnetTransaction(name), METEORA.dbc)[0]!;
      // The spike made its configs at 1.00% on the curve, before the owner's verdict of 1.25% (#84): the one difference.
      const ix = createConfigIx(atSpikeCurveFee(buildConfig({ target })), {
        config: landedKey(landed, 0),
        feeClaimer: landedKey(landed, 1),
        leftoverReceiver: landedKey(landed, 2),
        quoteMint: landedKey(landed, 3),
        payer: landedKey(landed, 4),
      });
      expectLanded(ix, landed);
    }
  });
});

describe("the configs the builder refuses", () => {
  it("refuses a tax with a Creator Lock, by name", () => {
    expect(refusal({ target: 85_000_000_000n, taxBps: 300, creatorLock: { shareBps: 1_000, cliffDays: 7 } })).toBe("TaxWithCreatorLock");
    expect(() => buildConfig({ target: 85_000_000_000n, taxBps: 300, creatorLock: { shareBps: 1_000, cliffDays: 7 } })).toThrow(ConfigRefusedError);
  });

  it("refuses a tax whose graduated pool does not compound, by name", () => {
    expect(refusal({ target: 85_000_000_000n, taxBps: 300, graduatedPool: "quote" })).toBe("TaxWithoutCompounding");
    expect(refusal({ target: 85_000_000_000n, taxBps: 300, graduatedPool: "compounding" })).toBeNull();
    expect(refusal({ target: 85_000_000_000n, graduatedPool: "quote" })).toBeNull();
  });

  it("refuses them for the reason the SDK's validator gives when either is forced past the builder", () => {
    const taxed = buildConfig({ target: 85_000_000_000n, taxBps: 300 });
    const locked = buildConfig({ target: 85_000_000_000n, creatorLock: { shareBps: 1_000, cliffDays: 7 } });
    const standard = buildConfig({ target: 85_000_000_000n });
    const check = (params: typeof taxed.params) => () => validateConfigParameters({ ...params, leftoverReceiver: platform }, { transferFeeParameters: taxed.transferFee, feeClaimer: platform });
    expect(check(taxed.params)).not.toThrow();
    expect(check({ ...taxed.params, lockedVesting: locked.params.lockedVesting })).toThrow();
    expect(check({ ...taxed.params, migratedPoolFee: standard.params.migratedPoolFee })).toThrow();
  });

  it("refuses a tax or a Creator Lock that is not one of the steps, and a target of nothing", () => {
    expect(refusal({ target: 85_000_000_000n, taxBps: 250 as never })).toBe("TaxNotAStep");
    expect(refusal({ target: 85_000_000_000n, taxBps: 1_001 as never })).toBe("TaxNotAStep");
    expect(refusal({ target: 85_000_000_000n, creatorLock: { shareBps: 1_500 as never, cliffDays: 7 } })).toBe("CreatorLockNotAStep");
    expect(refusal({ target: 85_000_000_000n, creatorLock: { shareBps: 1_000, cliffDays: 3 as never } })).toBe("CreatorLockNotAStep");
    expect(refusal({ target: 0n })).toBe("TargetNotPositive");
  });
});

describe("reading a config on chain back", () => {
  // The spike's four configs, as devnet holds them.
  const SPIKE = {
    standard: "9tGKLspZ445dYCpaknL9KpioAy4c2xG8TZUvSxXS8XBR",
    standard85: "8DjNGZfc6vkvCEwUfQD197oC6MjJeJc3YaSAVP4XkpkU",
    taxedWithOpeningFee: "BSpkHbaFu73Y14EnTsQUSvWHxbGWRsDQp93bwXMEn1iX",
    lockedOutOfThePool: "3SiCushZoPwJskXMne4MzhEE6sSHWq7XG33HSzosJcj9",
  };
  const connection = recordedConnection("config");
  const stored = async (address: string) => decodeCurveConfig((await connection.getAccountInfo(new PublicKey(address)))!.data);
  /** One of the spike's configs at the curve fee ours carry, so a refusal below is for the field the test names and not for the fee. */
  const atOurFee = async (address: string) => {
    const config = await stored(address);
    const cliffFeeNumerator = buildConfig({ target: 85_000_000_000n }).params.poolFees.baseFee.cliffFeeNumerator;
    return { ...config, poolFees: { ...config.poolFees, baseFee: { ...config.poolFees.baseFee, cliffFeeNumerator } } };
  };

  it("knows the spike's two standard configs as ours but for their curve fee: one made at 1.00% is none of ours", async () => {
    for (const [address, target] of [[SPIKE.standard, 200_000_000n], [SPIKE.standard85, 85_000_000_000n]] as const) {
      const config = await stored(address);
      expect(config.poolFees.baseFee.cliffFeeNumerator.toString()).toBe(SPIKE_CURVE_FEE.toString());
      expect(readLaunchConfig(config)).toBeNull();
      expect(readLaunchConfig(await atOurFee(address))).toEqual({ target, options: {} });
    }
  });

  it("does not take a config with an opening fee for one of ours (ADR 0031: no fee scheduler)", async () => {
    const config = await stored(SPIKE.taxedWithOpeningFee);
    expect(config.transferFeeBasisPoints).toBe(300);
    expect(readLaunchConfig(config)).toBeNull();
  });

  it("does not take a config whose lock came out of the pool's coins for one of ours", async () => {
    const config = await atOurFee(SPIKE.lockedOutOfThePool);
    expect(config.lockedVestingConfig.cliffUnlockAmount.toString()).toBe("99999999999999999");
    expect(readLaunchConfig(config)).toBeNull();
  });

  it("does not take a config that differs from ours in one field for one of ours", async () => {
    const ours = await atOurFee(SPIKE.standard85);
    expect(readLaunchConfig(ours)).not.toBeNull();
    expect(readLaunchConfig({ ...ours, migratedPoolFeeBps: 25 })).toBeNull();
    expect(readLaunchConfig({ ...ours, creatorTradingFeePercentage: 50 })).toBeNull();
    expect(readLaunchConfig({ ...ours, partnerPermanentLockedLiquidityPercentage: 50, partnerLiquidityPercentage: 50 })).toBeNull();
    expect(readLaunchConfig({ ...ours, sqrtStartPrice: ours.sqrtStartPrice.addn(1) })).toBeNull();
  });
});
