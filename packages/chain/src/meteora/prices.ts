// Prices, in whole Quote Asset units per whole coin, from the square-root prices both programs keep (Q64.64: the
// square root of raw Quote Asset per raw coin, times 2^64), and the price a curve or a graduated pool stood at before a
// trade, which neither program's event carries. The Indexer stores a price before and after every trade so that
// candles join up; `test/meteora/prices.test.ts` holds each to consecutive devnet trades.
import BN from "bn.js";
import { CollectFeeMode, MAX_SQRT_PRICE, MIN_SQRT_PRICE } from "@meteora-ag/cp-amm-sdk";
import type { MeteoraPoolSwap } from "./decode";

const Q64 = 2 ** 64;
const big = (v: BN) => BigInt(v.toString());
const bn = (v: bigint) => new BN(v.toString());

/** A square-root price as a price: whole Quote Asset units for one whole coin. */
export function sqrtPriceToPrice(sqrtPrice: BN, baseDecimals: number, quoteDecimals: number): number {
  const root = Number(sqrtPrice.toString()) / Q64;
  return root * root * 10 ** (baseDecimals - quoteDecimals);
}

/**
 * The square-root price a curve of ours stands at when it has raised `quoteReserve`: a curve of the launch shape is one
 * liquidity from its start price up, so what it has raised says where it is. The reserve counts whole raw units, so
 * this is the program's own price to within one raw unit's worth: a few parts in the Graduation Target (under one in
 * ten million at a 0.2 SOL target, one in ten billion at 85 SOL).
 */
export function curveSqrtPriceAt(curve: { sqrtStartPrice: bigint; liquidity: bigint }, quoteReserve: BN): BN {
  return bn(curve.sqrtStartPrice + (big(quoteReserve) << 128n) / curve.liquidity);
}

/**
 * The coins a curve of ours holds against the Quote Asset at a square-root price: the coin side of the constant product
 * it trades on, its one liquidity over the price. It is what a trade of a given size moves the price against, and the
 * measure a sale by the platform's own wallet is bounded by, as a pool's coin reserve is after Graduation.
 */
export const curveCoinReserve = (curve: { liquidity: bigint }, sqrtPrice: BN): BN => bn(curve.liquidity / big(sqrtPrice));

/**
 * The coins a curve of ours has sold and not taken back when it stands at a square-root price: the most that can be
 * sold into it, since a curve pays a sell out of what its buyers paid in.
 */
export function curveCoinsSold(curve: { sqrtStartPrice: bigint; liquidity: bigint }, sqrtPrice: BN): BN {
  const now = big(sqrtPrice);
  return now <= curve.sqrtStartPrice ? new BN(0) : bn(curve.liquidity / curve.sqrtStartPrice - curve.liquidity / now);
}

/**
 * The prices a swap on a graduated pool moved between. The price after is the event's own. The price before comes from
 * the reserves the swap left and what it moved: a standard coin's pool is one position over the programs' whole price
 * range, where the Quote Asset it holds grows in step with the square-root price above the range's floor; a taxed
 * coin's Compounding pool is plain constant product, whose price is its two reserves' ratio. Good to about one part in
 * the pool's reserve, and only for a pool a curve graduated into.
 */
export function graduatedPoolPrices(swap: Pick<MeteoraPoolSwap, "collectFeeMode" | "nextSqrtPrice" | "reserves" | "reservesBefore" | "baseDecimals" | "quoteDecimals">) {
  const after = sqrtPriceToPrice(swap.nextSqrtPrice, swap.baseDecimals, swap.quoteDecimals);
  const now = { base: big(swap.reserves.base), quote: big(swap.reserves.quote) };
  const then = { base: big(swap.reservesBefore.base), quote: big(swap.reservesBefore.quote) };
  if (swap.collectFeeMode === CollectFeeMode.Compounding) {
    if (now.quote === 0n || then.base === 0n) return { before: after, after };
    return { before: after * (Number(then.quote * now.base) / Number(now.quote * then.base)), after };
  }
  const next = big(swap.nextSqrtPrice);
  const floor = big(MIN_SQRT_PRICE);
  const ceiling = big(MAX_SQRT_PRICE);
  let before: bigint;
  if (now.quote > 0n) {
    // The Quote Asset a position holds is its liquidity times the square-root price above the floor.
    before = floor + ((next - floor) * then.quote) / now.quote;
  } else if (now.base > 0n && next > 0n) {
    // A pool sold down to its floor holds no Quote Asset: the coins it holds are its liquidity times the distance, in
    // inverse square-root prices, to the ceiling.
    const scale = 1n << 192n;
    const inverse = scale / ceiling + ((scale / next - scale / ceiling) * then.base) / now.base;
    before = scale / inverse;
  } else {
    before = next;
  }
  return { before: sqrtPriceToPrice(bn(before), swap.baseDecimals, swap.quoteDecimals), after };
}
