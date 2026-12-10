// The fee model as the read API states it (`GET /v1/platform`, `feeModel`): what a trader pays where a coin trades,
// who gets which part, and what the venue keeps beside its part of each trade, in words that belong to no venue. One
// function for both venues, from the figures each reads from its own chain accounts (`Venue.platformFees`): nothing
// here is a rate of its own. `docs/features/fee-model.md` is the record.
import type { FeeModel, LaunchVenue } from "@launchpad/contract";
import type { PlatformFees } from "../venues";

const BPS = 10_000;

export function feeModel(venue: LaunchVenue, f: PlatformFees): FeeModel {
  // After Graduation the platform collects the pool's creator fee less what the venue keeps of it, and the liquidity
  // providers' share of the venue's own fee, which is the platform's through its locked positions.
  const poolPlatform = (f.poolCreatorFeeBps * (BPS - f.poolCreatorFeeShareBps) + f.raydiumPoolFeeBps * f.raydiumPoolLpShareBps) / BPS;
  const poolTrader = f.poolCreatorFeeBps + f.raydiumPoolFeeBps;
  return {
    venue,
    curve: { traderBps: f.platformFeeBps + f.creatorFeeBps + f.raydiumCurveFeeBps, venueBps: f.raydiumCurveFeeBps, platformBps: f.platformFeeBps, creatorBps: f.creatorFeeBps },
    pool: { traderBps: poolTrader, venueBps: poolTrader - poolPlatform, platformBps: poolPlatform },
    referral: { bps: f.referralBps, paidBy: f.referralPaidBy },
    venueKeeps: {
      feeShareBps: f.venueFeeShareBps, graduationLiquidityBps: f.graduationLiquidityFeeBps, graduationSurplusShareBps: f.graduationSurplusShareBps,
      taxedRaiseShare: f.taxedRaiseShare,
    },
  };
}
