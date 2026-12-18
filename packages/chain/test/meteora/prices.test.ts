// What a curve and a graduated pool stood at before a trade, which neither program's event says: the reserve before,
// the coin vault around the trade, and the price before, each held to the spike's consecutive devnet trades, where the
// state one trade left is the state the next one found.
import BN from "bn.js";
import { describe, expect, it } from "vitest";
import { buildConfig } from "../../src/meteora/config";
import { decodeMeteoraTransaction, type MeteoraGraduation, type MeteoraPoolSwap, type MeteoraTrade } from "../../src/meteora/decode";
import { curveCoinReserve, curveCoinsSold, curveSqrtPriceAt, graduatedPoolPrices, sqrtPriceToPrice } from "../../src/meteora/prices";
import { quoteFirstBuy } from "../../src/meteora/quotes";
import type { DevnetTransaction } from "../fixtures/transactions";
import { atSpikeCurveFee, devnetTransaction } from "./helpers";

const event = <T>(name: DevnetTransaction) => decodeMeteoraTransaction(devnetTransaction(name))[0] as T;
const n = (v: { toString(): string }) => BigInt(v.toString());
const SUPPLY = 10n ** 18n;

describe("a curve before a trade", () => {
  const buy = event<MeteoraTrade>("standard-buy");
  const sell = event<MeteoraTrade>("standard-sell");
  const completing = event<MeteoraTrade>("standard-completing-buy");

  it("had raised nothing before its first buy, and each later trade found the reserve the one before left", () => {
    expect(n(buy.quoteReserveBefore)).toBe(0n);
    // 0.02 SOL in, 1% of it the fee, which stays out of the reserve.
    expect(n(buy.quoteReserve)).toBe(19_800_000n);
    expect(n(sell.quoteReserveBefore)).toBe(n(buy.quoteReserve));
    // The platform claimed its fees between the sell and the completing buy, which moves the vault and not the reserve.
    expect(n(completing.quoteReserveBefore)).toBe(n(sell.quoteReserve));
  });

  it("a taxed coin's sell found the reserve its buy left: the tax is the coin's, and the Quote Asset side is whole", () => {
    expect(n(event<MeteoraTrade>("taxed-sell").quoteReserveBefore)).toBe(n(event<MeteoraTrade>("taxed-buy-2").quoteReserve));
  });

  it("held the whole supply in its vault before the first buy, and what each trade left after it", () => {
    expect(n(buy.baseVault.before)).toBe(SUPPLY);
    expect(n(buy.baseVault.after)).toBe(SUPPLY - n(buy.amountOut));
    expect(n(sell.baseVault.before)).toBe(n(buy.baseVault.after));
    expect(n(sell.baseVault.after)).toBe(n(sell.baseVault.before) + n(sell.amountIn));
    expect(n(completing.baseVault.before)).toBe(n(sell.baseVault.after));
    // What the curve had sold when it completed is what the config said it sells, less the two raw units DBC's rounding kept.
    expect(SUPPLY - n(completing.baseVault.after)).toBe(793_098_450_550_980_784n);
  });

  it("a taxed coin's vault keeps the tax a sell withholds: it grows by all the coins that left the wallet", () => {
    const taxedSell = event<MeteoraTrade>("taxed-sell");
    // The vault's balance counts the withheld 3% too, which the tax's authority takes out later.
    expect(n(taxedSell.baseVault.after) - n(taxedSell.baseVault.before)).toBe((n(taxedSell.amountIn) * 9_700n) / 10_000n);
  });

  it("reads the vault backwards from its last balance when the transaction opened it, as a launch with a First Buy does", () => {
    const raw = devnetTransaction("standard-buy");
    const opened = { ...raw, meta: { ...raw.meta!, preTokenBalances: [] } };
    const first = decodeMeteoraTransaction(opened)[0] as MeteoraTrade;
    expect(n(first.baseVault.before)).toBe(SUPPLY);
    expect(n(first.baseVault.after)).toBe(n(buy.baseVault.after));
  });

  it("holds a coin reserve against the Quote Asset that falls as it sells, and has sold what its vault has let go", () => {
    const { params } = buildConfig({ target: 200_000_000n });
    const curve = { sqrtStartPrice: n(params.sqrtStartPrice), liquidity: n(params.curve[0]!.liquidity) };
    // Nothing sold at the start price; the reserve there is the constant product's coin side, above the whole sale.
    expect(n(curveCoinsSold(curve, params.sqrtStartPrice))).toBe(0n);
    const atStart = n(curveCoinReserve(curve, params.sqrtStartPrice));
    expect(atStart).toBeGreaterThan(793_100_000_000n * 10n ** 6n);
    // After each trade the curve has sold what left its vault, to the raw units DBC rounds each trade by.
    for (const trade of [buy, sell, completing]) {
      const sold = n(curveCoinsSold(curve, trade.nextSqrtPrice));
      const left = SUPPLY - n(trade.baseVault.after);
      expect(sold > left ? sold - left : left - sold).toBeLessThan(10_000n);
      expect(n(curveCoinReserve(curve, trade.nextSqrtPrice))).toBe(atStart - sold);
    }
  });

  it("stood at the price its reserve says: the start price with nothing raised, and the price each trade left", () => {
    const { params } = buildConfig({ target: 200_000_000n });
    const curve = { sqrtStartPrice: n(params.sqrtStartPrice), liquidity: n(params.curve[0]!.liquidity) };
    expect(n(curveSqrtPriceAt(curve, new BN(0)))).toBe(curve.sqrtStartPrice);
    for (const trade of [buy, sell, completing]) {
      const at = n(curveSqrtPriceAt(curve, trade.quoteReserve));
      const landed = n(trade.nextSqrtPrice);
      // Within one lamport's worth of price: the reserve counts whole units, and this curve raises only 0.2 SOL.
      expect(at > landed ? at - landed : landed - at).toBeLessThan(landed / 10n ** 7n);
    }
    const before = sqrtPriceToPrice(curveSqrtPriceAt(curve, sell.quoteReserveBefore), 6, 9);
    const left = sqrtPriceToPrice(buy.nextSqrtPrice, 6, 9);
    expect(Math.abs(before - left) / left).toBeLessThan(1e-7);
  });
});

describe("a price", () => {
  it("is whole Quote Asset units for one whole coin: the standard coin graduated at 0.2 SOL for 206.9 billion coins", () => {
    const graduated = event<MeteoraGraduation>("standard-migration");
    // 0.2 SOL beside the pool's coins: about 9.67e-13 SOL a coin.
    expect(sqrtPriceToPrice(graduated.sqrtPrice, 6, 9)).toBeCloseTo(0.2 / 206_901_549_449.018, 14);
    expect(sqrtPriceToPrice(new BN(2).pow(new BN(64)), 6, 6)).toBe(1);
  });
});

describe("a graduated pool before a swap", () => {
  const close = (a: number, b: number) => expect(Math.abs(a - b) / b).toBeLessThan(1e-7);

  it("the standard coin's pool: its first swap found the price it graduated at, and the next the price that swap left", () => {
    const graduated = event<MeteoraGraduation>("standard-migration");
    const sell = event<MeteoraPoolSwap>("standard-pool-sell");
    const buy = event<MeteoraPoolSwap>("standard-pool-buy");
    expect(n(sell.reservesBefore.quote)).toBe(n(graduated.quoteAmount));
    expect(n(sell.reservesBefore.base)).toBe(n(graduated.baseAmount));
    expect(n(buy.reservesBefore.quote)).toBe(n(sell.reserves.quote));
    expect(n(buy.reservesBefore.base)).toBe(n(sell.reserves.base));
    close(graduatedPoolPrices(sell).before, sqrtPriceToPrice(graduated.sqrtPrice, 6, 9));
    expect(graduatedPoolPrices(sell).after).toBe(sqrtPriceToPrice(sell.nextSqrtPrice, 6, 9));
    close(graduatedPoolPrices(buy).before, graduatedPoolPrices(sell).after);
    expect(graduatedPoolPrices(sell).before).toBeGreaterThan(graduatedPoolPrices(sell).after);
    expect(graduatedPoolPrices(buy).before).toBeLessThan(graduatedPoolPrices(buy).after);
  });

  it("the taxed coin's Compounding pool: the same, from its two reserves", () => {
    const graduated = event<MeteoraGraduation>("taxed-migration");
    const sell = event<MeteoraPoolSwap>("taxed-pool-sell");
    const buy = event<MeteoraPoolSwap>("taxed-pool-buy");
    expect(sell.collectFeeMode).toBe(2);
    close(graduatedPoolPrices(sell).before, sqrtPriceToPrice(graduated.sqrtPrice, 6, 9));
    close(graduatedPoolPrices(buy).before, graduatedPoolPrices(sell).after);
  });
});

describe("a First Buy on a config that is not on chain yet", () => {
  it("is quoted from what the config will be: the spike's first buy, to the raw unit", () => {
    const landed = event<MeteoraTrade>("standard-buy");
    const trade = { amountIn: new BN(20_000_000), slippageBps: 0, currentPoint: new BN(devnetTransaction("standard-buy").blockTime!) };
    const q = quoteFirstBuy(atSpikeCurveFee(buildConfig({ target: 200_000_000n })), trade);
    expect(n(q.amountOut)).toBe(n(landed.amountOut));
    expect(n(q.amountIn)).toBe(20_000_000n);
    expect(n(q.fees.trading) + n(q.fees.protocol)).toBe(200_000n);
    expect(n(q.nextSqrtPrice)).toBe(n(landed.nextSqrtPrice));
    expect(q.completes).toBe(false);
    // On a config of ours the same buy pays 1.25%, a fifth of it Meteora's, and the rest buys fewer coins.
    const ours = quoteFirstBuy(buildConfig({ target: 200_000_000n }), trade);
    expect([n(ours.fees.trading), n(ours.fees.protocol)]).toEqual([200_000n, 50_000n]);
    expect(n(ours.amountOut)).toBeLessThan(n(q.amountOut));
  });

  it("takes a taxed coin's tax off the coins, from the config's own rate", () => {
    const standard = quoteFirstBuy(buildConfig({ target: 200_000_000n }), { amountIn: new BN(20_000_000), slippageBps: 0, currentPoint: new BN(0) });
    const taxed = quoteFirstBuy(buildConfig({ target: 200_000_000n, taxBps: 300 }), { amountIn: new BN(20_000_000), slippageBps: 0, currentPoint: new BN(0) });
    // A taxed coin's curve is a little different (its pool compounds), so the comparison is to within a thousandth.
    const expected = (n(standard.amountOut) * 9_700n) / 10_000n;
    const off = n(taxed.amountOut) > expected ? n(taxed.amountOut) - expected : expected - n(taxed.amountOut);
    expect(off).toBeLessThan(expected / 1_000n);
  });

  it("says when the buy would take the whole curve", () => {
    const q = quoteFirstBuy(buildConfig({ target: 200_000_000n }), { amountIn: new BN(300_000_000), slippageBps: 0, currentPoint: new BN(0) });
    expect(q.completes).toBe(true);
    // A partial fill: charged for the curve, not for what was offered.
    expect(n(q.amountIn)).toBeLessThan(300_000_000n);
  });
});
