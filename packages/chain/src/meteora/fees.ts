// The fee a trader pays on a curve and on a graduated pool, in basis points, and how it divides between Meteora and
// the platform (ADR 0031: Meteora keeps a fifth of every trading fee). A config's and a pool's own rates come from
// their accounts; DBC's own shares are constants of the program, which the SDK carries and no account holds.
// `tests/backend/src/meteora-fees.test.ts` holds every figure here to what the local chain's programs really pay.
import type BN from "bn.js";
import {
  FEE_DENOMINATOR, HOST_FEE_PERCENT, PARTNER_AND_CREATOR_SURPLUS_SHARE, PROTOCOL_FEE_PERCENT, PROTOCOL_LIQUIDITY_MIGRATION_FEE_BPS,
} from "@meteora-ag/dynamic-bonding-curve-sdk";

const BPS = 10_000;

/**
 * A fee as a trader pays it and as it divides: all of it, the venue's own part (Meteora's), and what the platform
 * collects. `referral` is what a referred trade pays its referrer, out of the venue's part: the trader pays the same
 * and the platform collects the same, with or without a referrer.
 */
export type FeeSplit = { total: number; venue: number; platform: number; referral: number };

const split = (totalBps: number, venuePercent: number, referralPercent: number): FeeSplit => {
  const venue = (totalBps * venuePercent) / 100;
  return { total: totalBps, venue, platform: totalBps - venue, referral: (venue * referralPercent) / 100 };
};

/** A fee rate in basis points from a program's own numerator, which both programs write over a billion. */
export const feeNumeratorBps = (numerator: BN) => (Number(numerator.toString()) * BPS) / FEE_DENOMINATOR;

/** A curve's fee, from its config's flat rate (`poolFees.baseFee.cliffFeeNumerator`). */
export const curveFeeBps = (cliffFeeNumerator: BN) => split(feeNumeratorBps(cliffFeeNumerator), PROTOCOL_FEE_PERCENT, HOST_FEE_PERCENT);

/**
 * A graduated pool's fee, from its rate in basis points and the shares of it the pool's own account says are Meteora's
 * and a referrer's (`poolFees.protocolFeePercent`, `poolFees.referralFeePercent`); before a coin has a pool, the shares
 * DBC itself keeps stand in for them.
 */
export const graduatedPoolFeeBps = (totalBps: number, protocolFeePercent: number = PROTOCOL_FEE_PERCENT, referralFeePercent: number = HOST_FEE_PERCENT) =>
  split(totalBps, protocolFeePercent, referralFeePercent);

/**
 * What Meteora keeps of a coin's money beside its part of each trade's fee, as DBC's program fixes it:
 * - `feeShareBps`: its part of every trading fee, in basis points of the fee (a fifth);
 * - `referralShareBps`: the part of that part it hands a referred trade's referrer, in basis points of its part;
 * - `graduatedLiquidityBps`: its part of the liquidity a Graduation moves into the pool, both sides, in basis points;
 * - `surplusShareBps`: its part of what a curve raised above its Graduation Target, in basis points of the surplus.
 * On a taxed coin the coins a Graduation sends to the pool pay the coin's own tax, so the pool takes that much less of
 * the Quote Asset beside them and Meteora keeps the Quote Asset left over: the tax rate's share of the raise.
 */
export const METEORA_SHARES = {
  feeShareBps: PROTOCOL_FEE_PERCENT * 100,
  referralShareBps: HOST_FEE_PERCENT * 100,
  graduatedLiquidityBps: PROTOCOL_LIQUIDITY_MIGRATION_FEE_BPS,
  surplusShareBps: (100 - PARTNER_AND_CREATOR_SURPLUS_SHARE) * 100,
} as const;
