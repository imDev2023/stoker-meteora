// The Meteora venue's part of the Quote Registry (stoker-meteora #11, ADR 0031): which mints a coin can be paired with,
// and the Graduation Target the launch configs offered for each one pin.
//
// A DBC config pins its Graduation Target in the Quote Asset's raw units for good, and every other target is another
// config, with rent of its own. So a launch does not take the target at the live price, as on LaunchLab: the registry
// keeps one offered target per asset (`quote_assets.graduation_target`), every launch paired with the asset is made on
// a config at that target, and the offered target moves only when the target at the latest price has left the band
// around it. The Quote Registry refresh moves it, and so does a launch that is priced outside the band. The configs of
// the old target stay on chain and in the config registry, their coins untouched; they are just no longer offered.
import { PublicKey, type Keypair } from "@solana/web3.js";
import { and, eq, isNull } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import { WSOL_MINT } from "@launchpad/chain";
import { createConfigIx } from "@launchpad/chain/meteora";
import { quoteAssets as registry } from "@launchpad/db";
import { quoteTicker } from "../../quotes/ticker";
import type { LaunchRule, QuoteAssetRow, VenueContext, VenueQuoteAsset } from "../venue";
import { builtConfig, configDay, nextConfig } from "./configs";
import { CREATOR_LOCK_CAP_BPS } from "./creatorLock";
import { quotePairing, quotePairings } from "./pairing";

const WSOL = WSOL_MINT.toBase58();
const BPS = 10_000n;

/**
 * The registry's band: how far the Graduation Target at the latest price may stand from the target an asset's configs
 * pin before new launches get a new config, either side, in basis points. 5% is the drift at which ADR 0005 (as the
 * owner amended it on 2026-10-24) has a curve rule rewritten, which is what a new config is here. Narrower keeps a
 * coin's target closer to the deployment's in SOL and makes more configs; a config is made only when a launch asks.
 */
export const TARGET_BAND_BPS = 500n;

/** Below this a raw target loses precision to rounding and the curve trades in coarse steps: the figure LaunchLab's rules used. */
const MIN_TARGET_RAW = 10_000n;

export type Band = { min: bigint; max: bigint };

/** The targets at the latest price that leave an offered target as it is. SOL's target is a setting, so its band is the target alone. */
export const bandAround = (target: bigint, exact: boolean): Band =>
  exact ? { min: target, max: target } : { min: (target * (BPS - TARGET_BAND_BPS)) / BPS, max: (target * (BPS + TARGET_BAND_BPS)) / BPS };

const within = (b: Band, target: bigint) => b.min <= target && target <= b.max;

const noPrice = (ticker: string) => `No reliable price for ${ticker} yet, so its Graduation Target can't be set.`;

/** Why no config can pin a Graduation Target, in words for the Creator; null when one can. */
function targetProblem(ticker: string, target: bigint): string | null {
  if (target < MIN_TARGET_RAW) return `${ticker} is priced too high for a Graduation Target the curve can track precisely.`;
  try {
    // The whole of what a standard coin's config would be made with, through the SDK's own validation, with no chain
    // asked. It has no Creator Lock, so the length of a lock's day does not enter it.
    createConfigIx(builtConfig({ target, options: {}, lockDaySeconds: 86_400 }), {
      config: PublicKey.default, feeClaimer: WSOL_MINT, leftoverReceiver: WSOL_MINT, quoteMint: WSOL_MINT, payer: WSOL_MINT,
    });
    return null;
  } catch {
    return `${ticker} is priced too low for its Graduation Target to fit on-chain.`;
  }
}

/** The target a launch priced at `live` carries: the asset's offered target while `live` is within its band, `live` itself otherwise. */
function offeredTarget(asset: Pick<QuoteAssetRow, "mint" | "graduationTarget">, live: bigint): bigint {
  const offered = asset.graduationTarget ? BigInt(asset.graduationTarget) : null;
  const exact = asset.mint === WSOL;
  return offered !== null && offered > 0n && !exact && within(bandAround(offered, false), live) ? offered : live;
}

/** The config the next standard coin paired with an asset launches on, which is the one the registry's row names. */
const standardConfig = (cfg: VenueContext["cfg"], operations: Keypair, quoteMint: PublicKey, target: bigint) =>
  nextConfig(operations, { quoteMint, target, options: {}, ...configDay(cfg) }).address;

/**
 * The Quote Assets of this venue: SOL, and every mint the price source's own list offers. No account of anybody's is
 * needed to pair a coin with a mint (ADR 0031), so there is no list on chain to read, and which of these can really be
 * paired is each one's launch rule (`syncLaunchRules`). No config stands for an asset by itself: it follows the target.
 * A Creator Lock's steps are the coin's config's, so no asset limits them.
 */
export async function quoteAssets(_ctx: VenueContext, _operations: Keypair, listed: () => Promise<PublicKey[]>): Promise<VenueQuoteAsset[]> {
  const mints = new Map<string, PublicKey>([[WSOL, WSOL_MINT]]);
  for (const mint of await listed()) mints.set(mint.toBase58(), mint);
  return [...mints.values()].map((mint) => ({ mint, config: null, maxShareFeeRate: 0, creatorLockCapBps: CREATOR_LOCK_CAP_BPS }));
}

/**
 * What a coin can be paired with after a refresh, and at which Graduation Target. Nothing is written on chain: a config
 * is made when a launch first asks for it. Each asset's offered target stays where the registry has it while the target
 * at the latest price is within its band, and moves to that target once it is not; an asset the curve cannot take (a
 * Token-2022 mint without the badge it needs) is offered at no target, with the reason. A Creator Lock is the coin's
 * config's and no asset's, so every asset a coin can be paired with admits the largest step.
 */
export async function syncLaunchRules(
  { db, cfg, connection }: VenueContext, operations: Keypair, assets: { asset: VenueQuoteAsset; ticker: string; target: bigint | null; exact: boolean }[],
): Promise<{ rules: Map<string, LaunchRule>; missing: number; landed: number; failed: number }> {
  const [stored, pairings] = await Promise.all([
    db.select({ mint: registry.mint, graduationTarget: registry.graduationTarget }).from(registry),
    quotePairings(connection, assets.map((q) => ({ mint: q.asset.mint, ticker: q.ticker }))),
  ]);
  const rows = new Map(stored.map((r) => [r.mint, r]));
  const closed = (blocked: string | null, target: bigint | null): LaunchRule => ({ band: null, creatorLockCapBps: 0, target, config: null, blocked });
  const rules = new Map(assets.map((q): [string, LaunchRule] => {
    const mint = q.asset.mint.toBase58();
    const blocked = pairings.get(mint)?.blocked ?? null;
    if (blocked) return [mint, closed(blocked, null)];
    if (q.target === null || q.target <= 0n) return [mint, closed(null, null)];
    const target = q.exact ? q.target : offeredTarget(rows.get(mint) ?? { mint, graduationTarget: null }, q.target);
    // A target no config can pin is kept as the price gives it, so the asset says why it cannot be paired.
    if (targetProblem(q.ticker, target)) return [mint, closed(null, q.target)];
    return [mint, {
      band: bandAround(target, q.exact), creatorLockCapBps: CREATOR_LOCK_CAP_BPS, target, blocked: null,
      config: standardConfig(cfg, operations, q.asset.mint, target),
    }];
  }));
  return { rules, missing: 0, landed: 0, failed: 0 };
}

/**
 * Whether a coin can launch against the asset, and at which Graduation Target. The mint and Meteora's badge for it are
 * read from the chain each time: a badge can be closed and an issuer can start charging a fee between two refreshes,
 * and either would fail the launch on chain. A draft's own target is kept only while it is still the offered one.
 */
export async function launchTerms({ connection }: VenueContext, asset: QuoteAssetRow, target: bigint | null, built: boolean) {
  const ticker = quoteTicker(asset);
  const { blocked } = await quotePairing(connection, new PublicKey(asset.mint), ticker);
  if (blocked) return { blocked };
  if (target === null || target <= 0n) return { blocked: noPrice(ticker) };
  if (built && asset.graduationTarget !== target.toString()) return { blocked: `${ticker}'s price has moved, and new coins paired with it now launch at another Graduation Target.` };
  const carried = built ? target : offeredTarget(asset, target);
  const problem = targetProblem(ticker, carried);
  return problem ? { blocked: problem } : { creatorLockCapBps: CREATOR_LOCK_CAP_BPS, target: carried };
}

/** The same from the registry's row alone, as the last refresh left it. */
export function launchBlocker(asset: QuoteAssetRow): string | null {
  const ticker = quoteTicker(asset);
  if (asset.launchBlocker) return asset.launchBlocker;
  if (!asset.graduationTarget) return noPrice(ticker);
  return targetProblem(ticker, BigInt(asset.graduationTarget));
}

/**
 * Makes `target` the asset's offered target when a launch was priced outside the band of the one the registry had (the
 * row as the launch read it): the next launch makes a new config, and the old one is no longer offered. It moves only a
 * row that still stands as the launch read it, so of two launches priced at the same moment one moves the target and
 * the other is asked to try again, when it is priced within the new band and reuses the first one's config. Without
 * that, each of them would have the operations wallet pay for a config of its own.
 *
 * The row names the config a standard coin launches on too, so a launch at the target already offered writes it anew
 * when a fee or the launch shape has changed since the last refresh.
 */
export async function offerTarget({ db, cfg }: Pick<VenueContext, "db" | "cfg">, operations: Keypair, asset: QuoteAssetRow, target: bigint) {
  const globalConfig = standardConfig(cfg, operations, new PublicKey(asset.mint), target).toBase58();
  if (asset.graduationTarget === target.toString() && asset.globalConfig === globalConfig) return;
  const band = bandAround(target, asset.mint === WSOL);
  const moved = await db
    .update(registry)
    .set({ graduationTarget: target.toString(), ruleMin: band.min.toString(), ruleMax: band.max.toString(), globalConfig })
    .where(and(eq(registry.mint, asset.mint), asset.graduationTarget === null ? isNull(registry.graduationTarget) : eq(registry.graduationTarget, asset.graduationTarget)))
    .returning({ mint: registry.mint });
  if (!moved.length) throw new HTTPException(409, { message: `${quoteTicker(asset)}'s price just moved. Try again.` });
}
