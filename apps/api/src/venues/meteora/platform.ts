// The deployment's side of the Meteora venue: its fee figures, and its part of the Quote Registry. There is no account
// of the platform's own to check or change here: a fee is each config's, fixed when the config is made (ADR 0031).
import { HTTPException } from "hono/http-exception";
import { PublicKey, type Keypair } from "@solana/web3.js";
import { WSOL_MINT } from "@launchpad/chain";
import { curveFeeBps, graduatedPoolFeeBps, METEORA_SHARES } from "@launchpad/chain/meteora";
import type { Config } from "../../env";
import type { LaunchRule, PlatformFees, VenueContext, VenueQuoteAsset } from "../venue";
import { loadConfig } from "./chain";
import { builtConfig, configAddress, configDay, findConfig } from "./configs";
import { CREATOR_LOCK_CAP_BPS } from "./creatorLock";

/** Nothing of this venue's settings can contradict another: it has none of its own. */
export function checkConfig() {}

/** The key of the config a standard coin paired with SOL launches on, at the deployment's Graduation Target. */
const solStandard = (cfg: Config) => ({ quoteMint: WSOL_MINT, target: BigInt(cfg.graduationTargetLamports.toString()), options: {}, ...configDay(cfg) });

/**
 * The fees as the chain has them: what the platform collects of a curve trade and of a graduated pool's trade, and
 * Meteora's own part of each, which a trader pays on top, under the contract's oldest names. They are read from the
 * config standard coins paired with SOL launch on, once it exists; until the first launch makes it, from what that
 * config will be made with, which is the same figures. Meteora's shares are DBC's own constants, as its SDK carries
 * them (`METEORA_SHARES`): no account holds them, and `tests/backend/src/meteora-fees.test.ts` holds each to what the
 * programs really pay.
 */
export async function platformFees({ db, cfg, connection }: VenueContext): Promise<PlatformFees> {
  const key = solStandard(cfg);
  const registered = await findConfig(db, key);
  const stored = registered ? await loadConfig(connection, new PublicKey(registered.address)) : null;
  const built = builtConfig(key).params;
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
 * The Quote Assets a coin can launch against here: SOL, in this slice. The config that stands on the registry's row is
 * the one a standard coin paired with it launches on at the deployment's Graduation Target, by its address, made or not.
 */
export function quoteAssets({ cfg }: VenueContext, operations: Keypair): Promise<VenueQuoteAsset[]> {
  return Promise.resolve([{ mint: WSOL_MINT, config: configAddress(operations, solStandard(cfg)), maxShareFeeRate: 0, creatorLockCapBps: CREATOR_LOCK_CAP_BPS }]);
}

/**
 * Nothing is written: a config is made for exactly the Graduation Target its launch carries, on first use, so there is
 * no rule on chain to keep in step with a price. Each asset admits its target and nothing else, and a Creator Lock up
 * to the largest step, which is the coin's config's and no asset's.
 */
export function syncLaunchRules(
  _ctx: VenueContext, _operations: Keypair, assets: { asset: VenueQuoteAsset; target: bigint | null; exact: boolean }[],
): Promise<{ rules: Map<string, LaunchRule>; missing: number; landed: number; failed: number }> {
  const rules = new Map(assets.map((q): [string, LaunchRule] => [q.asset.config.toBase58(), { band: q.target === null ? null : { min: q.target, max: q.target }, creatorLockCapBps: CREATOR_LOCK_CAP_BPS }]));
  return Promise.resolve({ rules, missing: 0, landed: 0, failed: 0 });
}

/**
 * What a referred curve trade pays its referrer, whatever the Quote Asset: DBC's own share of the fee the configs new
 * launches use carry, out of Meteora's part (`market.ts`). A coin on an older config is quoted its own config's figure.
 */
export const referralShare = (cfg: Config) => ({
  allowed: true,
  bps: Math.floor(curveFeeBps(builtConfig(solStandard(cfg)).params.poolFees.baseFee.cliffFeeNumerator).referral),
});
