import type BN from "bn.js";

/** Which way a trade goes: `buy` pays the Quote Asset for coins, `sell` pays coins for the Quote Asset. */
export type Side = "buy" | "sell";

/** Where a curve is in its life: trading, sold out and waiting for its Graduation, or graduated into its pool. */
export type CurveStatus = "live" | "graduating" | "graduated";

/** The least the trader accepts: the quoted output less the slippage tolerance, in basis points. */
export function minAmountOut(amountOut: BN, slippageBps: number) {
  return amountOut.muln(10_000 - slippageBps).divn(10_000);
}
