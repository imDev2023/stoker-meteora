import type { PublicKey } from "@solana/web3.js";
import { eq, inArray } from "drizzle-orm";
import { decodeSweep, type RawTransaction } from "@launchpad/chain";
import type { RevenueAsset } from "@launchpad/contract";
import { evmQuoteAssets, graduations, launches, launchMetadata, ledgerEntries, quoteAssets, type Db } from "@launchpad/db";
import type { Config } from "../env";
import { allVenues, type RevenueMovement } from "../venues";

/** Whose revenue the Ledger records: the deployment's, as it reaches or leaves this operations wallet. */
export type RevenueContext = { cfg: Config; operationsWallet: PublicKey };

export const revenueContext = (cfg: Config, operationsWallet: PublicKey): RevenueContext => ({ cfg, operationsWallet });

/** One entry of revenue on the Ledger: a venue's claim, or what the sweep took on to the treasury. */
type Movement = Omit<RevenueMovement, "kind"> & { kind: RevenueMovement["kind"] | "sweep" };

/**
 * The platform revenue a confirmed transaction moved: a venue's claim, as the venue decodes it (`Venue.decodeRevenue`),
 * or the sweep, a plain transfer to the treasury that is no venue's. A transaction of the Fee Collector is one or the
 * other, so the sweep is looked for only where no venue finds a claim.
 */
function decodeRevenue(raw: RawTransaction, { cfg, operationsWallet }: RevenueContext): Movement[] {
  const claims = allVenues().flatMap((venue) => venue.decodeRevenue(operationsWallet, raw));
  if (claims.length || !cfg.treasury) return claims;
  const treasury = cfg.treasury;
  return decodeSweep(raw, operationsWallet, treasury).map((s) => ({ ...s, kind: "sweep", source: operationsWallet, destination: treasury, pool: null, curve: null }));
}

const time = (blockTime: number | null) => new Date((blockTime ?? Math.floor(Date.now() / 1000)) * 1000);

/**
 * Writes the revenue a confirmed transaction moved to the Ledger. A pool's fees are tied to the graduated coin whose
 * pool paid them, and a curve's fees and its surplus to the coin whose curve it is. Idempotent: an entry already recorded is left as it is. Returns the new entries.
 */
export async function recordRevenue(db: Db, ctx: RevenueContext, raw: RawTransaction) {
  const movements = decodeRevenue(raw, ctx);
  if (movements.length === 0) return 0;
  const pools = [...new Set(movements.flatMap((m) => (m.pool ? [m.pool.toBase58()] : [])))];
  const curvesPaid = [...new Set(movements.flatMap((m) => (m.curve ? [m.curve.toBase58()] : [])))];
  // The coin a movement is tied to: the one whose graduated pool paid it, or whose curve did.
  const launchOf = new Map([
    ...(pools.length ? (await db.select({ pool: graduations.pool, mint: graduations.mint }).from(graduations).where(inArray(graduations.pool, pools))).map((g): [string, string] => [g.pool, g.mint]) : []),
    ...(curvesPaid.length ? (await db.select({ pool: launches.pool, mint: launches.mint }).from(launches).where(inArray(launches.pool, curvesPaid))).map((l): [string, string] => [l.pool, l.mint]) : []),
  ]);
  const paidBy = (m: Movement) => m.pool ?? m.curve;
  const inserted = await db
    .insert(ledgerEntries)
    .values(
      movements.map((m) => ({
        signature: m.signature,
        eventIndex: m.index,
        kind: m.kind,
        assetMint: m.mint.toBase58(),
        assetDecimals: m.decimals,
        amount: m.amount.toString(),
        source: m.source.toBase58(),
        destination: m.destination.toBase58(),
        launchMint: launchOf.get(paidBy(m)?.toBase58() ?? "") ?? null,
        slot: m.slot,
        blockTime: time(m.blockTime),
      })),
    )
    .onConflictDoNothing()
    .returning({ signature: ledgerEntries.signature });
  return inserted.length;
}

/**
 * How to show amounts in each asset revenue arrives in: a Quote Asset from the Quote Registry, a coin from its Launch
 * (with its image as the logo), and anything else by its mint and the decimals the Ledger recorded.
 */
export async function revenueAssets(db: Db, publicApiUrl: string, decimals: Map<string, number>) {
  const mints = [...decimals.keys()];
  const [quotes, coins, evmAssets] = mints.length
    ? await Promise.all([
        db.select().from(quoteAssets).where(inArray(quoteAssets.mint, mints)),
        db
          .select({ mint: launches.mint, symbol: launches.symbol, name: launches.name, decimals: launches.decimals, image: launchMetadata.id })
          .from(launches)
          .leftJoin(launchMetadata, eq(launchMetadata.id, launches.mint))
          .where(inArray(launches.mint, mints)),
        // An EVM chain's Quote Assets (#254), read from their contracts by the chain's Indexer.
        db.select().from(evmQuoteAssets).where(inArray(evmQuoteAssets.address, mints)),
      ])
    : [[], [], []];
  const known = new Map<string, RevenueAsset>([
    ...evmAssets.map((a): [string, RevenueAsset] => [a.address, { mint: a.address, symbol: a.symbol, name: a.name, decimals: a.decimals, logo: null }]),
    ...coins.map((c): [string, RevenueAsset] => [
      c.mint,
      { mint: c.mint, symbol: c.symbol, name: c.name, decimals: c.decimals, logo: c.image ? `${publicApiUrl}/metadata/${c.mint}/image` : null },
    ]),
    ...quotes.map((q): [string, RevenueAsset] => [q.mint, { mint: q.mint, symbol: q.symbol, name: q.name, decimals: q.decimals, logo: q.logo }]),
  ]);
  return (mint: string): RevenueAsset => known.get(mint) ?? { mint, symbol: null, name: null, decimals: decimals.get(mint)!, logo: null };
}
