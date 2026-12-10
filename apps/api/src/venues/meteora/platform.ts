// The deployment's side of the Meteora venue: its fee figures. There is no account of the platform's own to check or
// change here: a fee is each config's, fixed when the config is made (ADR 0031). Its part of the Quote Registry is ./quotes.
import { HTTPException } from "hono/http-exception";
import { PublicKey } from "@solana/web3.js";
import { WSOL_MINT } from "@launchpad/chain";
import { curveFeeBps, graduatedPoolFeeBps } from "@launchpad/chain/meteora";
import type { Config } from "../../env";
import type { PlatformFees, VenueContext } from "../venue";
import { loadConfig } from "./chain";
import { builtConfig, findConfig } from "./configs";

/** Nothing of this venue's settings can contradict another: it has none of its own. */
export function checkConfig() {}

/** The key of the config a standard coin paired with SOL launches on, at the deployment's Graduation Target. */
const solStandard = (cfg: Config) => ({ quoteMint: WSOL_MINT, target: BigInt(cfg.graduationTargetLamports.toString()), options: {} });

/**
 * The fees as the chain has them, under the contract's names of today (the fees slice reshapes them): what the platform
 * collects of a curve trade and of a graduated pool's trade, and Meteora's own part of each, which a trader pays on
 * top. They are read from the config standard coins paired with SOL launch on, once it exists; until the first launch
 * makes it, from what that config will be made with, which is the same figures.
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
  };
}

/** A fee is a config's, fixed for good: there is no transaction that changes the fees of the curves already launched. */
export function prepareFeeChange(): Promise<never> {
  throw new HTTPException(409, {
    message: "On Meteora a fee is fixed in each launch config when it is made and nothing changes it. New fees are a change to the configs new launches use.",
  });
}

/** No referred trade pays a referrer here yet: the fees slice brings DBC's own referral account. */
export const referralShare = () => ({ allowed: false, bps: 0 });
