import { Connection, PublicKey } from "@solana/web3.js";
import { eq } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import { WSOL_MINT } from "@launchpad/chain";
import type { GraduationTarget, QuoteAsset, QuoteRef } from "@launchpad/contract";
import { quoteAssets, type Db } from "@launchpad/db";
import type { Config } from "../env";
import { quoteMarket } from "./markets";
import { graduationTargetRaw, type QuoteMarket } from "./pricing";
import { quoteTicker as ticker } from "./ticker";
import { newLaunchVenue, type LaunchQuote, type Venue } from "../venues";

type Row = typeof quoteAssets.$inferSelect;

const WSOL = WSOL_MINT.toBase58();

/** A Solana Quote Asset as every coin carries it; Solana has no ERC-8056 multiplier, so `multiplier` is null. */
export function toQuoteRef(r: Pick<Row, "mint" | "symbol" | "name" | "decimals" | "logo" | "category" | "issuer">): QuoteRef {
  return { chain: "solana", multiplier: null, mint: r.mint, symbol: r.symbol, name: r.name, decimals: r.decimals, logo: r.logo, category: r.category, issuer: r.issuer };
}

/**
 * A registry row as the API shows it: launchable only if the latest price and what the venue of new launches admits
 * on-chain agree, as the last refresh stored them.
 */
export function toQuoteAsset(cfg: Config, r: Row): QuoteAsset {
  const target = r.graduationTarget ? BigInt(r.graduationTarget) : null;
  const venue = newLaunchVenue(cfg);
  const reason = venue.launchBlocker(r);
  return {
    ...toQuoteRef(r),
    globalConfig: r.globalConfig,
    tokenProgram: r.tokenProgram,
    price: r.priceSol && r.pricedAt ? { sol: r.priceSol, usd: r.priceUsd, at: r.pricedAt.toISOString() } : null,
    graduationTarget: target === null ? null : { raw: target.toString(), lamports: cfg.graduationTargetLamports.toString() },
    launchable: reason === null,
    reason,
    referralShare: venue.referralShare(cfg, r.maxShareFeeRate),
    creatorLockCapBps: r.creatorLockCapBps,
    liquidityUsd: r.liquidityUsd,
    labels: r.labels ?? null,
    market: quoteMarket(r),
  };
}

/**
 * SOL first, then what can be launched against, then the rest; within each, the deepest market first (an asset the
 * token list doesn't know last), and alphabetically by ticker among equals. With hundreds of Quote Assets, the first
 * cards a Creator sees are the ones most coins are paired with.
 */
export function byPickerOrder(a: QuoteAsset, b: QuoteAsset) {
  const rank = (q: QuoteAsset) => (q.mint === WSOL ? 0 : q.launchable ? 1 : 2);
  return rank(a) - rank(b) || (b.liquidityUsd ?? -1) - (a.liquidityUsd ?? -1) || ticker(a).localeCompare(ticker(b), "en", { sensitivity: "base" });
}

/** A registry row as a launch pairs with it, at a Graduation Target the venue has accepted. */
const launchQuote = (row: Row, graduationTarget: GraduationTarget, creatorLockCapBps: number): LaunchQuote => ({
  asset: row,
  mint: new PublicKey(row.mint),
  tokenProgram: new PublicKey(row.tokenProgram),
  decimals: row.decimals,
  ticker: ticker(row),
  graduationTarget,
  creatorLockCapBps,
});

/**
 * Fixes a Launch's Graduation Target from the Quote Asset's live price, and checks that the venue accepts it on-chain,
 * so the Creator is never handed a transaction the chain will refuse.
 */
export async function priceLaunch(db: Db, cfg: Config, venue: Venue, market: QuoteMarket, quoteMint: string): Promise<LaunchQuote> {
  const [row] = await db.select().from(quoteAssets).where(eq(quoteAssets.mint, quoteMint)).limit(1);
  if (!row) throw new HTTPException(400, { message: "That mint isn't a Quote Asset. Choose one from the Quote Asset list." });
  const lamports = BigInt(cfg.graduationTargetLamports.toString());
  let target: bigint | null = lamports;
  if (row.mint !== WSOL) {
    const usd = await market.usdPrices([row.mint, WSOL]).catch((e: unknown) => {
      console.error("price source failed", e);
      throw new HTTPException(503, { message: "Prices are unavailable right now, so no Graduation Target can be set. Try again in a minute." });
    });
    const quoteUsd = usd.get(row.mint);
    const solUsd = usd.get(WSOL);
    target = quoteUsd && solUsd ? graduationTargetRaw(lamports, row.decimals, quoteUsd, solUsd) : null;
  }
  const connection = new Connection(cfg.rpcUrl, "confirmed");
  const terms = await venue.launchTerms({ db, cfg, connection }, row, target);
  if ("blocked" in terms) throw new HTTPException(422, { message: terms.blocked });
  // A venue refuses a missing target, so there is one here.
  return launchQuote(row, { raw: target!.toString(), lamports: lamports.toString() }, terms.creatorLockCapBps);
}

/**
 * The Quote Asset of a launch prepared earlier, with the Graduation Target it was prepared with, if the venue still
 * accepts that target. Blocked when it has moved on since (the price drifted): the launch can't land as it was built.
 */
export async function launchQuoteAsBuilt(db: Db, cfg: Config, venue: Venue, quoteMint: string, target: GraduationTarget): Promise<LaunchQuote | { blocked: string }> {
  const [row] = await db.select().from(quoteAssets).where(eq(quoteAssets.mint, quoteMint)).limit(1);
  if (!row) throw new Error(`launch pairs with ${quoteMint}, which is no longer in the Quote Registry`);
  const connection = new Connection(cfg.rpcUrl, "confirmed");
  const terms = await venue.launchTerms({ db, cfg, connection }, row, BigInt(target.raw));
  if ("blocked" in terms) return terms;
  return launchQuote(row, target, terms.creatorLockCapBps);
}
