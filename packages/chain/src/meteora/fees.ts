// The fee a trader pays on a curve and on a graduated pool, in basis points, and how it divides between Meteora and
// the platform (ADR 0031: Meteora keeps a fifth of every trading fee). A config's and a pool's own rates come from
// their accounts; DBC's own share is a constant of the program, which the SDK carries and no account holds.
import type BN from "bn.js";
import { FEE_DENOMINATOR, PROTOCOL_FEE_PERCENT } from "@meteora-ag/dynamic-bonding-curve-sdk";

const BPS = 10_000;

/** A fee as a trader pays it and as it divides: all of it, the venue's own part (Meteora's), and what the platform collects. */
export type FeeSplit = { total: number; venue: number; platform: number };

const split = (totalBps: number, venuePercent: number): FeeSplit => ({ total: totalBps, venue: (totalBps * venuePercent) / 100, platform: (totalBps * (100 - venuePercent)) / 100 });

/** A fee rate in basis points from a program's own numerator, which both programs write over a billion. */
export const feeNumeratorBps = (numerator: BN) => (Number(numerator.toString()) * BPS) / FEE_DENOMINATOR;

/** A curve's fee, from its config's flat rate (`poolFees.baseFee.cliffFeeNumerator`). */
export const curveFeeBps = (cliffFeeNumerator: BN) => split(feeNumeratorBps(cliffFeeNumerator), PROTOCOL_FEE_PERCENT);

/**
 * A graduated pool's fee, from its rate in basis points and the share of it the pool's own account says is Meteora's
 * (`poolFees.protocolFeePercent`); before a coin has a pool, the share DBC itself keeps stands in for it.
 */
export const graduatedPoolFeeBps = (totalBps: number, protocolFeePercent: number = PROTOCOL_FEE_PERCENT) => split(totalBps, protocolFeePercent);
