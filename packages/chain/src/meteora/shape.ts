// The launch shape (CONTEXT.md, ADR 0005, ADR 0031) as a DBC curve: 1 trillion coins at 6 decimals, 793.1 billion of
// them sold on a constant-product curve up to the Graduation Target, the rest paired with the target at Graduation.
//
// On DBC a constant-product curve is a fixed-supply config whose curve has one point: a single liquidity from the start
// price to the graduation price. Every integer is solved in bigint arithmetic and then checked with the SDK's own
// mirrors of `create_config`'s arithmetic, because DBC rounds each step and refuses a config whose curve needs one raw
// unit more than the fixed supply (`InvalidTokenSupply`, 6020). The spike proved the solver against devnet
// (`spike/meteora-dbc-devnet/README.md`, question 1); `test/meteora/shape.test.ts` holds it to those figures.
import BN from "bn.js";
import {
  getBaseTokenForSwap, getMigrationBaseToken, getMigrationThresholdPrice, getSwapAmountWithBuffer, MigratedCollectFeeMode, MigrationOption,
} from "@meteora-ag/dynamic-bonding-curve-sdk";
import { LAUNCH_SHAPE } from "../shape";

const Q128 = 1n << 128n;
const bn = (v: bigint) => new BN(v.toString());
const big = (v: BN) => BigInt(v.toString());

export type DbcCurve = {
  sqrtStartPrice: bigint;
  /** The curve's one point: the graduation square-root price, and the liquidity from the start up to it. */
  point: { sqrtPrice: bigint; liquidity: bigint };
  /** What `create_config2` computes from them and stores: the price a coin graduates at, */
  migrationSqrtPrice: bigint;
  /** the coins the curve sells (`swap_base_amount`), */
  swapBaseAmount: bigint;
  /** and the coins that go to the graduated pool (`migration_base_threshold`). */
  migrationBaseAmount: bigint;
  /** Coins neither sold, pooled nor locked: `withdraw_leftover` sends them to the config's leftover receiver. */
  leftover: bigint;
};

export type CurveInput = {
  /** The Graduation Target in the Quote Asset's raw units. */
  target: bigint;
  /** The coins the curve sells; the launch shape's sale by default. */
  sold?: bigint;
  /** Coins held for the Creator (a Creator Lock, DBC's locked vesting): neither sold nor pooled. */
  locked?: bigint;
  /** A taxed coin's graduated pool is Compounding, plain constant product, and takes a slightly different deposit. */
  compounding?: boolean;
  /** The launch shape's by default. */
  supply?: bigint;
};

/**
 * The one-point curve that sells `sold` coins for `target` and graduates at the price where `target` pairs with the
 * coins that remain once the sale and the lock are taken from the supply. In real numbers, with g the graduation
 * square-root price and s the start: the pool takes M = target / g^2 coins and the curve sells B = target / (s g), so
 * g = sqrt(target / M) and s = target / (B g). The start price is rounded up (a higher start sells less) and the sale is
 * cut by what DBC's own check says is missing until the curve fits the fixed supply.
 *
 * Whose share a Creator Lock comes out of is the caller's choice, by what it passes as `sold`: `launchCurve` in
 * `config.ts` takes it out of the sale (ADR 0023), and the spike's devnet config left the sale whole and took it out of
 * the pool's coins.
 */
export function solveCurve(input: CurveInput): DbcCurve {
  const supply = input.supply ?? big(LAUNCH_SHAPE.supply);
  const sold = input.sold ?? big(LAUNCH_SHAPE.totalBaseSell);
  const locked = input.locked ?? 0n;
  const mode = input.compounding ? MigratedCollectFeeMode.Compounding : MigratedCollectFeeMode.QuoteToken;
  const { target } = input;
  const pooled = supply - sold - locked;
  if (target <= 0n) throw new Error("a Graduation Target is a positive number of raw units");
  if (sold <= 0n || locked < 0n || pooled <= 0n) throw new Error("the sale, the lock and the pool's coins do not fit the supply");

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
  throw new Error(`no one-point curve fits a supply of ${supply} for a target of ${target}`);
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

const ceilDiv = (a: bigint, b: bigint) => (a + b - 1n) / b;
