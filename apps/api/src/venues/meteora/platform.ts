// The venue's programs and its fee figures. There is no account of the platform's own to check or change here: a fee is
// each config's, fixed when the config is made (ADR 0031). Its part of the Quote Registry is ./quotes.
import type { Keypair } from "@solana/web3.js";
import { WSOL_MINT } from "@launchpad/chain";
import { curveFeeBps, graduatedPoolFeeBps, METEORA, METEORA_SHARES, type FeeSplit } from "@launchpad/chain/meteora";
import type { FeeModel } from "@launchpad/contract";
import type { Config } from "../../env";
import type { VenueContext } from "../venue";
import { loadConfig } from "./chain";
import { builtConfig, configDay, nextConfig } from "./configs";

/** The Dynamic Bonding Curve for the curve and DAMM v2 for the pool: the same two ids on every cluster. */
export const programs = { curve: METEORA.dbc, pool: METEORA.dammV2 };

/** The key of the config the next standard coin paired with SOL launches on, at the deployment's Graduation Target. */
const solStandard = (cfg: Config) => ({ quoteMint: WSOL_MINT, target: BigInt(cfg.graduationTargetLamports.toString()), options: {}, ...configDay(cfg) });

const trade = (fee: FeeSplit) => ({ traderBps: fee.total, venueBps: fee.venue, platformBps: fee.platform });

/**
 * The fees as the chain has them: what a trader pays on the curve and in the pool, how it divides between Meteora and
 * the platform, and what Meteora keeps beside it. The rates are read from the config the next standard coin paired with
 * SOL launches on (`nextConfig`), once it exists; until a launch makes it, the first one ever or the first since a fee
 * changed, from what it will be made with, which is the same figures. Meteora's shares are DBC's own constants, as its
 * SDK carries them (`METEORA_SHARES`): no account holds them, and `tests/backend/src/meteora-fees.test.ts` holds each to
 * what the programs really pay.
 */
export async function feeModel({ cfg, connection }: VenueContext, operations: Keypair): Promise<FeeModel> {
  const next = nextConfig(operations, solStandard(cfg));
  const stored = await loadConfig(connection, next.address);
  const built = next.built.params;
  const curve = curveFeeBps(stored ? stored.poolFees.baseFee.cliffFeeNumerator : built.poolFees.baseFee.cliffFeeNumerator);
  return {
    venue: "meteora",
    // Nothing to the Creator on chain: the Creator's share is forwarded off chain (ADR 0009).
    curve: { ...trade(curve), creatorBps: stored ? stored.creatorTradingFeePercentage : built.creatorTradingFeePercentage },
    pool: trade(graduatedPoolFeeBps(stored ? stored.migratedPoolFeeBps : built.migratedPoolFee.poolFeeBps)),
    referral: { bps: Math.floor(curve.referral) },
    venueKeeps: {
      feeShareBps: METEORA_SHARES.feeShareBps, graduationLiquidityBps: METEORA_SHARES.graduatedLiquidityBps, graduationSurplusShareBps: METEORA_SHARES.surplusShareBps,
      taxedRaiseShare: true,
    },
  };
}

/**
 * What a referred curve trade pays its referrer, whatever the Quote Asset: DBC's own share of the fee the configs new
 * launches use carry (what `nextConfig` is made with, whoever's wallet makes it), out of Meteora's part (`market.ts`). A
 * coin on an older config is quoted its own config's figure.
 */
export const referralShare = (cfg: Config) => ({
  allowed: true,
  bps: Math.floor(curveFeeBps(builtConfig(solStandard(cfg)).params.poolFees.baseFee.cliffFeeNumerator).referral),
});
