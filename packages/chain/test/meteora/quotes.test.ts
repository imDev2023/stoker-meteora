// Quotes, each held to what a devnet trade of the spike really paid: the curve or the pool is put back as it stood
// just before the trade (its account as devnet holds it today, with the price and reserves the trade before left), the
// trade is quoted, and the quote must be what reached the wallet, to the raw unit.
import BN from "bn.js";
import { PublicKey } from "@solana/web3.js";
import type { PoolConfig, VirtualPool } from "@meteora-ag/dynamic-bonding-curve-sdk";
import type { PoolState } from "@meteora-ag/cp-amm-sdk";
import { beforeAll, describe, expect, it } from "vitest";
import { decodeMeteoraTransaction, type MeteoraGraduation, type MeteoraPoolSwap, type MeteoraTrade } from "../../src/meteora/decode";
import { dammProgram } from "../../src/meteora/programs";
import { quoteCurveTrade, quoteDeposit, quoteFirstBuy, quotePoolSwap } from "../../src/meteora/quotes";
import { curveStatus, decodeCurve, decodeCurveConfig, decodeGraduatedPool, graduationStep } from "../../src/meteora/state";
import type { DevnetTransaction } from "../fixtures/transactions";
import { devnetTransaction, emittedEvents, recordedConnection } from "./helpers";

const connection = recordedConnection("quotes");
const account = async (address: string) => (await connection.getAccountInfo(new PublicKey(address)))!.data;
const event = <T>(name: DevnetTransaction) => decodeMeteoraTransaction(devnetTransaction(name))[0] as T;
const n = (v: { toString(): string }) => BigInt(v.toString());
const TAX = { bps: 300, maximumFee: new BN("18446744073709551615") };
const SLIPPAGE = 300;

let standard: { curve: VirtualPool; config: PoolConfig; pool: PoolState };
let taxed: { curve: VirtualPool; config: PoolConfig; pool: PoolState };

beforeAll(async () => {
  standard = {
    curve: decodeCurve(await account("F71frqQpm5YKNTVMbmrXTMD5KaZuKeRcQLJkFqQcAmzf")),
    config: decodeCurveConfig(await account("9tGKLspZ445dYCpaknL9KpioAy4c2xG8TZUvSxXS8XBR")),
    pool: decodeGraduatedPool(await account("2CCLQugrjgNKJc5EXqz1Sux2495jKvwnoVxXUBhRkgCV")),
  };
  taxed = {
    curve: decodeCurve(await account("RSAR2UbzNYJ3U9YHqBU3Cr4JPUkQw14fySU9mEBPeah")),
    config: decodeCurveConfig(await account("BSpkHbaFu73Y14EnTsQUSvWHxbGWRsDQp93bwXMEn1iX")),
    pool: decodeGraduatedPool(await account("JA3GpprMp6jpdYXo1Vuz9WDDEYTqBs64jCBFJXiJv2J1")),
  };
});

/** A curve as it stood after a trade (or at launch, when there was none): its price and what it had raised. */
const curveAt = (c: { curve: VirtualPool; config: PoolConfig }, after: MeteoraTrade | null): VirtualPool => ({
  ...c.curve,
  poolState: {
    ...c.curve.poolState,
    sqrtPrice: after ? after.nextSqrtPrice : c.config.sqrtStartPrice,
    quoteReserve: after ? after.quoteReserve : new BN(0),
    isMigrated: 0,
    migrationProgress: 0,
  },
});
const at = (name: DevnetTransaction) => new BN(devnetTransaction(name).blockTime!);

describe("a curve trade", () => {
  it("reads a curve's account: where it stands, and that every field is under poolState", () => {
    expect(graduationStep(standard.curve)).toBe("done");
    expect(curveStatus(standard.curve)).toBe("graduated");
    expect(graduationStep(curveAt(standard, null))).toBe("selling");
    expect(curveStatus(curveAt(standard, null))).toBe("live");
    const sold = { ...standard.curve, poolState: { ...standard.curve.poolState, isMigrated: 0 } };
    expect(graduationStep({ ...sold, poolState: { ...sold.poolState, migrationProgress: 1 } })).toBe("locker");
    expect(graduationStep({ ...sold, poolState: { ...sold.poolState, migrationProgress: 2 } })).toBe("migration");
    expect(curveStatus({ ...sold, poolState: { ...sold.poolState, migrationProgress: 2 } })).toBe("graduating");
    expect(standard.curve.poolState.config.toBase58()).toBe("9tGKLspZ445dYCpaknL9KpioAy4c2xG8TZUvSxXS8XBR");
  });

  it("the first buy on the standard coin, 0.02 SOL: the coins the wallet received, a floor 3% under, and the 1% fee", () => {
    const landed = event<MeteoraTrade>("standard-buy");
    const q = quoteCurveTrade(curveAt(standard, null), standard.config, { side: "buy", amountIn: new BN(20_000_000), slippageBps: SLIPPAGE, currentPoint: at("standard-buy") });
    expect(n(q.amountOut)).toBe(n(landed.amountOut));
    expect(n(q.amountIn)).toBe(20_000_000n);
    expect(n(q.minimumAmountOut)).toBe((n(landed.amountOut) * 9_700n) / 10_000n);
    expect([n(q.fees.trading), n(q.fees.protocol), n(q.fees.referral)]).toEqual([160_000n, 40_000n, 0n]);
    expect(n(q.nextSqrtPrice)).toBe(n(landed.nextSqrtPrice));
    expect(q.completes).toBe(false);
  });

  it("a First Buy, quoted before the curve exists, is that same buy", () => {
    const landed = event<MeteoraTrade>("standard-buy");
    const trade = { amountIn: new BN(20_000_000), slippageBps: SLIPPAGE, currentPoint: at("standard-launch") };
    const q = quoteFirstBuy(standard.config, trade);
    expect(n(q.amountOut)).toBe(n(landed.amountOut));
    expect(n(q.minimumAmountOut)).toBe((n(landed.amountOut) * 9_700n) / 10_000n);
    expect(q.completes).toBe(false);
    // A First Buy of more than the whole curve takes the curve and no more: 0.2 SOL and its 1% fee.
    const whole = quoteFirstBuy(standard.config, { ...trade, amountIn: new BN(1_000_000_000) });
    expect(whole.completes).toBe(true);
    expect(n(whole.amountIn) > 202_000_000n && n(whole.amountIn) < 202_100_000n).toBe(true);
    // Every coin the curve sells, to within the last raw unit of its rounding.
    expect(n(standard.config.swapBaseAmount) - n(whole.amountOut)).toBe(1n);
  });

  it("a First Buy on a taxed coin's config is the buy the new curve would take that instant, the tax off it", () => {
    // The spike's taxed config has an opening fee, so the instant matters: the First Buy lands with the launch.
    const opened = taxed.curve.poolState.activationPoint;
    const trade = { amountIn: new BN(10_000_000), slippageBps: SLIPPAGE, currentPoint: opened };
    const first = quoteFirstBuy(taxed.config, trade);
    const onCurve = quoteCurveTrade(curveAt(taxed, null), taxed.config, { side: "buy", ...trade });
    expect(n(first.amountOut)).toBe(n(onCurve.amountOut));
    expect(n(first.minimumAmountOut)).toBe(n(onCurve.minimumAmountOut));
    // Half the buy is the opening fee at that instant, and 3% of the coins never reach the wallet.
    expect(n(first.fees.trading) + n(first.fees.protocol)).toBe(5_000_000n);
    const withoutTax = quoteFirstBuy({ ...taxed.config, transferFeeFlag: 0 }, trade);
    expect(n(withoutTax.amountOut) - n(first.amountOut)).toBe((n(withoutTax.amountOut) * 300n + 9_999n) / 10_000n);
  });

  it("the sell of half that buy: the SOL the curve paid", () => {
    const landed = event<MeteoraTrade>("standard-sell");
    const q = quoteCurveTrade(curveAt(standard, event<MeteoraTrade>("standard-buy")), standard.config, { side: "sell", amountIn: landed.amountIn, slippageBps: SLIPPAGE, currentPoint: at("standard-sell") });
    expect(n(q.amountOut)).toBe(n(landed.amountOut));
    expect(n(q.amountIn)).toBe(n(landed.amountIn));
    expect([n(q.fees.trading), n(q.fees.protocol)]).toEqual([n(landed.fees.trading), n(landed.fees.protocol)]);
    expect(q.completes).toBe(false);
  });

  it("the completing buy: offered 0.2009 SOL, charged the 0.19325 the curve had left, and the curve is sold out", () => {
    const landed = event<MeteoraTrade>("standard-completing-buy");
    const q = quoteCurveTrade(curveAt(standard, event<MeteoraTrade>("standard-sell")), standard.config, { side: "buy", amountIn: new BN(200_893_543), slippageBps: SLIPPAGE, currentPoint: at("standard-completing-buy") });
    expect(n(q.amountIn)).toBe(193_250_163n);
    expect(n(q.amountIn)).toBe(n(landed.amountIn));
    expect(n(q.amountOut)).toBe(n(landed.amountOut));
    expect(q.completes).toBe(true);
  });

  it("a taxed coin's sell: the SOL for the coins that left the wallet, 3% of which never reached the curve", () => {
    // The trade before it is the spike's last logged buy (two of its taxed buys are not consecutive: the curve's
    // reserve shows a sell of the first, interrupted attempt between them, which the README does not list).
    const landed = event<MeteoraTrade>("taxed-sell");
    const q = quoteCurveTrade(curveAt(taxed, event<MeteoraTrade>("taxed-buy-2")), taxed.config, { side: "sell", amountIn: landed.amountIn, slippageBps: SLIPPAGE, currentPoint: at("taxed-sell") });
    expect(n(q.amountOut)).toBe(n(landed.amountOut));
    expect(n(q.amountOut)).toBe(4_889_812n);
  });

  it("a taxed coin's completing buy: a partial fill of up to 0.192816727 SOL, and the coins after the 3% tax, with nothing but the config to say so", () => {
    const landed = event<MeteoraTrade>("taxed-completing-buy");
    const q = quoteCurveTrade(curveAt(taxed, event<MeteoraTrade>("taxed-sell")), taxed.config, { side: "buy", amountIn: new BN(192_816_727), slippageBps: SLIPPAGE, currentPoint: at("taxed-completing-buy") });
    expect(n(q.amountIn)).toBe(n(landed.amountIn));
    expect(n(q.amountIn) < 192_816_727n).toBe(true);
    expect(n(q.amountOut)).toBe(n(landed.amountOut));
    // The floor is set on what reaches the wallet, which is what the program checks.
    expect(n(q.minimumAmountOut)).toBe((n(landed.amountOut) * 9_700n) / 10_000n);
    expect(q.completes).toBe(true);
  });

  it("follows the chain's time through a fee that changes with it: the spike's buy inside its opening window", () => {
    const landed = event<MeteoraTrade>("taxed-buy-in-window");
    const q = quoteCurveTrade(curveAt(taxed, null), taxed.config, { side: "buy", amountIn: new BN(10_000_000), slippageBps: SLIPPAGE, currentPoint: at("taxed-buy-in-window") });
    expect(n(q.amountOut)).toBe(n(landed.amountOut));
    expect(n(q.fees.trading) + n(q.fees.protocol)).toBe(3_530_000n);
  });
});

/** A graduated pool as it stood after a swap, or as Graduation left it. */
const poolAt = (p: PoolState, graduation: MeteoraGraduation, after: MeteoraPoolSwap | null): PoolState => ({
  ...p,
  liquidity: graduation.liquidity,
  sqrtPrice: after ? after.nextSqrtPrice : graduation.sqrtPrice,
  tokenAAmount: after ? after.reserves.base : graduation.baseAmount,
  tokenBAmount: after ? after.reserves.quote : graduation.quoteAmount,
});

describe("a swap on the graduated pool", () => {
  it("the standard coin sold back, the pool's first swap: the SOL the wallet received", () => {
    const landed = event<MeteoraPoolSwap>("standard-pool-sell");
    const q = quotePoolSwap(poolAt(standard.pool, event<MeteoraGraduation>("standard-migration"), null), { side: "sell", amountIn: landed.amountIn, slippageBps: SLIPPAGE, currentPoint: at("standard-pool-sell") });
    expect(n(q.amountOut)).toBe(n(landed.amountOut));
    expect(n(q.minimumAmountOut)).toBe((n(landed.amountOut) * 9_700n) / 10_000n);
    expect(n(q.fee)).toBe(n(landed.fees.claiming) + n(landed.fees.protocol));
    expect(n(q.nextSqrtPrice)).toBe(n(landed.nextSqrtPrice));
  });

  it("a buy on it with 0.015 SOL: the coins the wallet received", () => {
    const landed = event<MeteoraPoolSwap>("standard-pool-buy");
    const q = quotePoolSwap(poolAt(standard.pool, event<MeteoraGraduation>("standard-migration"), event<MeteoraPoolSwap>("standard-pool-sell")), { side: "buy", amountIn: new BN(15_000_000), slippageBps: SLIPPAGE, currentPoint: at("standard-pool-buy") });
    expect(n(q.amountOut)).toBe(n(landed.amountOut));
    expect(n(q.fee)).toBe(n(landed.fees.claiming) + n(landed.fees.protocol));
    // A standard coin has no tax to withhold on either side.
    expect([n(q.transferFees.in), n(q.transferFees.out)]).toEqual([0n, 0n]);
  });

  it("the taxed coin sold back on its Compounding pool: the SOL for the coins that left the wallet", () => {
    const landed = event<MeteoraPoolSwap>("taxed-pool-sell");
    const q = quotePoolSwap(poolAt(taxed.pool, event<MeteoraGraduation>("taxed-migration"), null), { side: "sell", amountIn: landed.amountIn, slippageBps: SLIPPAGE, currentPoint: at("taxed-pool-sell"), baseTransferFee: TAX });
    expect(n(q.amountOut)).toBe(n(landed.amountOut));
    // Without the tax the quote would promise more than the wallet got.
    const untaxed = quotePoolSwap(poolAt(taxed.pool, event<MeteoraGraduation>("taxed-migration"), null), { side: "sell", amountIn: landed.amountIn, slippageBps: SLIPPAGE, currentPoint: at("taxed-pool-sell") });
    expect(n(untaxed.amountOut) > n(landed.amountOut)).toBe(true);
    // The tax the quote names is 3% of the coins that left the wallet, rounded up, withheld on the pool's vault.
    expect([n(q.transferFees.in), n(q.transferFees.out)]).toEqual([(n(landed.amountIn) * 300n + 9_999n) / 10_000n, 0n]);
  });

  it("a buy on the taxed coin's pool: the coins after the 3% tax", () => {
    const landed = event<MeteoraPoolSwap>("taxed-pool-buy");
    const q = quotePoolSwap(poolAt(taxed.pool, event<MeteoraGraduation>("taxed-migration"), event<MeteoraPoolSwap>("taxed-pool-sell")), { side: "buy", amountIn: new BN(15_000_000), slippageBps: SLIPPAGE, currentPoint: at("taxed-pool-buy"), baseTransferFee: TAX });
    expect(n(q.amountOut)).toBe(n(landed.amountOut));
    expect(n(q.minimumAmountOut)).toBe((n(landed.amountOut) * 9_700n) / 10_000n);
    // 3% of the coins the pool sent, rounded up, withheld on the wallet's account: the rest is what arrived.
    const sent = n(q.amountOut) + n(q.transferFees.out);
    expect([n(q.transferFees.in), n(q.transferFees.out)]).toEqual([0n, (sent * 300n + 9_999n) / 10_000n]);
  });

  it("refuses a swap of nothing", () => {
    expect(() => quotePoolSwap(standard.pool, { side: "buy", amountIn: new BN(0), slippageBps: SLIPPAGE, currentPoint: at("standard-pool-buy") })).toThrow(/amount/);
  });
});

describe("an addition to the locked position", () => {
  /** A figure of the `EvtLiquidityChange` a devnet addition emitted. */
  const liquidityChange = (name: DevnetTransaction) => {
    const data = emittedEvents(devnetTransaction(name), dammProgram()).find((e) => e.name === "evtLiquidityChange")!.data;
    return (field: string) => {
      const value = data[field];
      if (value === undefined) throw new Error(`the event has no ${field}`);
      return BigInt(value.toString());
    };
  };

  it("the standard coin's pool, 0.005 SOL: the liquidity devnet added and the coins it took beside the SOL", () => {
    const added = liquidityChange("standard-add-liquidity");
    const q = quoteDeposit(poolAt(standard.pool, event<MeteoraGraduation>("standard-migration"), event<MeteoraPoolSwap>("standard-pool-buy")), new BN(5_000_000));
    expect(n(q.liquidity)).toBe(added("liquidityDelta"));
    // The README's "unlocked 9935647584594637348883611043171" after the addition.
    expect(n(q.liquidity)).toBe(9_935_647_584_594_637_348_883_611_043_171n);
    expect(n(q.quote)).toBe(added("tokenBAmount"));
    expect(n(q.base)).toBe(added("transferFeeIncludedTokenAAmount"));
  });

  it("the taxed coin's Compounding pool: the same, with the 3% tax on the coins deposited", () => {
    const added = liquidityChange("taxed-add-liquidity");
    const q = quoteDeposit(poolAt(taxed.pool, event<MeteoraGraduation>("taxed-migration"), event<MeteoraPoolSwap>("taxed-pool-buy")), new BN(5_000_000), TAX);
    expect(n(q.liquidity)).toBe(added("liquidityDelta"));
    expect(n(q.liquidity)).toBe(9_643_382_122_363_009_615_156_344_697_511n);
    expect(n(q.base)).toBe(added("transferFeeIncludedTokenAAmount"));
    expect(added("transferFeeIncludedTokenAAmount") > added("tokenAAmount")).toBe(true);
  });
});
