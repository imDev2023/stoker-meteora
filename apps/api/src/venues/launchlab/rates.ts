// LaunchLab and CPMM write every fee as a rate in one denominator, a million; the rest of the API speaks basis points.
import type BN from "bn.js";
import { RATE_DENOMINATOR } from "@launchpad/chain";
import type { Config } from "../../env";

/** Basis points from a rate in the 1e6 denominator LaunchLab and CPMM share. */
export const bps = (rate: BN) => (Number(rate.toString()) * 10_000) / RATE_DENOMINATOR;

/** The same for a rate that fits a number, as an account's own fee rates do. */
export const toBps = (rate: { toNumber(): number }) => (rate.toNumber() * 10_000) / RATE_DENOMINATOR;

/** A rate in the 1e6 denominator from basis points. */
export const rateOf = (basisPoints: number) => (basisPoints * RATE_DENOMINATOR) / 10_000;

/** The referral share fee on trades paired with an asset: our rate, capped by what its GlobalConfig allows (often nothing). */
export function referralShare(cfg: Config, maxShareFeeRate: number) {
  const maxBps = Math.floor((maxShareFeeRate * 10_000) / RATE_DENOMINATOR);
  const share = Math.min(cfg.referralShareBps, maxBps);
  return { allowed: share > 0, bps: share };
}
