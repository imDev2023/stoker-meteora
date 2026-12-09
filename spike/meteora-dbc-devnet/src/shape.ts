// Stoker's launch shape (CONTEXT.md, ADR 0005 as amended): 1 trillion coins at 6 decimals, 793.1 billion of them sold
// on a constant-product curve up to the Graduation Target, the rest moving to the pool at Graduation.
//
// On DBC that is a fixed-supply config whose curve has one segment: a single liquidity from the start price to the
// graduation price is exactly a constant-product curve. Every integer here is solved in bigint arithmetic and then
// checked with the SDK's own mirrors of `create_config`'s arithmetic, because DBC rounds each step and refuses a
// config whose curve needs one raw unit more than the fixed supply (`InvalidTokenSupply`).
import BN from "bn.js";
import {
  getBaseTokenForSwap,
  getMigrationBaseToken,
  getMigrationThresholdPrice,
  getSwapAmountWithBuffer,
  MigratedCollectFeeMode,
  MigrationOption,
} from "@meteora-ag/dynamic-bonding-curve-sdk";

export const COIN_DECIMALS = 6;
/** 1,000,000,000,000 coins at 6 decimals. */
export const SUPPLY = 10n ** 18n;
/** 793,100,000,000 coins: 79.31% of the supply. */
export const SOLD = 7931n * 10n ** 14n;

const Q128 = 1n << 128n;
const bn = (v: bigint) => new BN(v.toString());
const big = (v: BN) => BigInt(v.toString());

export type Curve = {
  sqrtStartPrice: bigint;
  /** One point: the graduation square-root price, and the liquidity from the start up to it. */
  point: { sqrtPrice: bigint; liquidity: bigint };
  /** What `create_config` will compute and store. */
  migrationSqrtPrice: bigint;
  swapBaseAmount: bigint;
  migrationBaseAmount: bigint;
  /** Coins neither sold, pooled nor locked: they go to `leftover_receiver` after Graduation. */
  leftover: bigint;
};

export type ShapeInput = {
  /** The Graduation Target in the quote's raw units. */
  target: bigint;
  supply?: bigint;
  sold?: bigint;
  /** Coins held for the Creator out of the curve's sale (DBC's locked vesting). */
  locked?: bigint;
  /** The graduated pool's fee mode: a Compounding pool is constant product, so its deposit is quote / price. */
  migratedCollectFeeMode?: MigratedCollectFeeMode;
};

/**
 * The one-segment curve that sells `sold` coins for `target` and graduates at the price where `target` pairs with the
 * coins that remain. In real numbers, with g the graduation square-root price and s the start: the pool takes
 * M = target / g^2 coins and the curve sells B = target / (s g), so g = sqrt(target / M) and s = target / (B g).
 * The start price is rounded up (a higher start sells less) and nudged until DBC's own check fits the fixed supply.
 */
export function solveCurve(input: ShapeInput): Curve {
  const supply = input.supply ?? SUPPLY;
  const sold = input.sold ?? SOLD;
  const locked = input.locked ?? 0n;
  const mode = input.migratedCollectFeeMode ?? MigratedCollectFeeMode.QuoteToken;
  const { target } = input;
  const pooled = supply - sold - locked;
  if (target <= 0n || pooled <= 0n) throw new Error("the target and the pooled coins must be positive");

  const g = isqrt((target * Q128) / pooled);
  const migrationBaseAmount = big(getMigrationBaseToken(bn(target), bn(g), MigrationOption.MET_DAMM_V2, mode));
  let curveBase = supply - locked - migrationBaseAmount;
  for (let attempt = 0; attempt < 32; attempt++) {
    const s = ceilDiv(target * Q128, curveBase * g);
    const point = { sqrtPrice: g, liquidity: (target * Q128) / (g - s) };
    const curve = [{ sqrtPrice: bn(point.sqrtPrice), liquidity: bn(point.liquidity) }];
    const migrationSqrtPrice = big(getMigrationThresholdPrice(bn(target), bn(s), curve));
    const swapBaseAmount = big(getBaseTokenForSwap(bn(s), bn(migrationSqrtPrice), curve));
    const withBuffer = big(getSwapAmountWithBuffer(bn(swapBaseAmount), bn(s), curve));
    const needed = withBuffer + migrationBaseAmount + locked;
    if (needed <= supply) {
      if (migrationSqrtPrice !== g) throw new Error(`the curve graduates at ${migrationSqrtPrice}, not at its last point ${g}`);
      return { sqrtStartPrice: s, point, migrationSqrtPrice, swapBaseAmount, migrationBaseAmount, leftover: supply - needed };
    }
    curveBase -= needed - supply;
  }
  throw new Error(`no one-segment curve fits a supply of ${supply} for a target of ${target}`);
}

export function isqrt(n: bigint): bigint {
  if (n < 0n) throw new Error("square root of a negative number");
  if (n < 2n) return n;
  let x = 1n << BigInt((n.toString(2).length + 1) >> 1);
  for (;;) {
    const y = (x + n / x) >> 1n;
    if (y >= x) return x;
    x = y;
  }
}

export function ceilDiv(a: bigint, b: bigint): bigint {
  return (a + b - 1n) / b;
}
