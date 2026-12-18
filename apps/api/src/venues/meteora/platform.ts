// The deployment's side of the Meteora venue: its fee figures. There is no account of the platform's own to check or
// change here: a fee is each config's, fixed when the config is made (ADR 0031). Its part of the Quote Registry is ./quotes.
import { HTTPException } from "hono/http-exception";
import type { Keypair } from "@solana/web3.js";
import { WSOL_MINT } from "@launchpad/chain";
import { curveFeeBps, graduatedPoolFeeBps, METEORA, METEORA_SHARES } from "@launchpad/chain/meteora";
import type { Config } from "../../env";
import type { PlatformFees, VenueContext } from "../venue";
import { loadConfig } from "./chain";
import { builtConfig, configDay, nextConfig } from "./configs";

/** Nothing of this venue's settings can contradict another: it has none of its own. */
export function checkConfig() {}

/** The Dynamic Bonding Curve for the curve and DAMM v2 for the pool: the same two ids on every cluster. */
export const programs = () => ({ curve: METEORA.dbc, pool: METEORA.dammV2 });

/** The key of the config the next standard coin paired with SOL launches on, at the deployment's Graduation Target. */
const solStandard = (cfg: Config) => ({ quoteMint: WSOL_MINT, target: BigInt(cfg.graduationTargetLamports.toString()), options: {}, ...configDay(cfg) });

/**
 * The fees as the chain has them: what the platform collects of a curve trade and of a graduated pool's trade, and
 * Meteora's own part of each, which a trader pays on top, under the contract's oldest names. They are read from the
 * config the next standard coin paired with SOL launches on (`nextConfig`), once it exists; until a launch makes it, the
 * first one ever or the first since a fee changed, from what it will be made with, which is the same figures. Meteora's
 * shares are DBC's own constants, as its SDK carries them (`METEORA_SHARES`): no account holds them, and
 * `tests/backend/src/meteora-fees.test.ts` holds each to what the programs really pay.
 */
export async function platformFees({ cfg, connection }: VenueContext, operations: Keypair): Promise<PlatformFees> {
  const next = nextConfig(operations, solStandard(cfg));
  const stored = await loadConfig(connection, next.address);
  const built = next.built.params;
  const curve = curveFeeBps(stored ? stored.poolFees.baseFee.cliffFeeNumerator : built.poolFees.baseFee.cliffFeeNumerator);
  const pool = graduatedPoolFeeBps(stored ? stored.migratedPoolFeeBps : built.migratedPoolFee.poolFeeBps);
  return {
    platformFeeBps: curve.platform,
    // Nothing to the Creator on chain: the Creator's share is forwarded off chain (ADR 0009).
    creatorFeeBps: stored ? stored.creatorTradingFeePercentage : built.creatorTradingFeePercentage,
    // What the platform's locked position collects of a pool trade, none of which the venue takes back when it is claimed.
    poolCreatorFeeBps: pool.platform,
    poolCreatorFeeShareBps: 0,
    raydiumCurveFeeBps: curve.venue,
    // Meteora's own part of a pool trade, none of which reaches the pool's positions.
    raydiumPoolFeeBps: pool.venue,
    raydiumPoolLpShareBps: 0,
    venueFeeShareBps: METEORA_SHARES.feeShareBps,
    graduationLiquidityFeeBps: METEORA_SHARES.graduatedLiquidityBps,
    graduationSurplusShareBps: METEORA_SHARES.surplusShareBps,
    taxedRaiseShare: true,
    referralBps: Math.floor(curve.referral),
    referralPaidBy: "venue",
  };
}

/** A fee is a config's, fixed for good: there is no transaction that changes the fees of the curves already launched. */
export function prepareFeeChange(): Promise<never> {
  throw new HTTPException(409, {
    message: "On Meteora a fee is fixed in each launch config when it is made and nothing changes it. New fees are a change to the configs new launches use.",
  });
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
