import { Connection, PublicKey, type Keypair } from "@solana/web3.js";
import { getTableColumns, sql } from "drizzle-orm";
import { readQuoteMints, WSOL_MINT } from "@launchpad/chain";
import { quoteAssets, type Db } from "@launchpad/db";
import type { Config } from "../env";
import { divide, formatDecimal, graduationTargetRaw, type Decimal, type QuoteMarket } from "./pricing";
import { quoteCategory, quoteIssuer } from "./categories";
import { listLabels, mintLabels, sortLabels, tickerOf } from "./labels";
import { refreshFeeModel } from "../fees/model";
import { newLaunchVenue } from "../venues";

export type RefreshDeps = { db: Db; cfg: Config; market: QuoteMarket; operations: Keypair };

/** Rows in one upsert: a row binds some two dozen values, and Postgres takes 65,535 in a statement. */
const UPSERT_ROWS = 500;

/**
 * The Quote Registry refresh, run by the Cron Trigger: every Quote Asset the venue lists (the mints of the price
 * source's own list) gets its mint's metadata, a price, and the launch rule at that price: the Graduation Target its
 * launch configs pin (ADR 0031). Nothing is written on chain. Safe to run twice at once: both write the same rows.
 *
 * A run that gets no SOL price changes nothing and fails, which raises the job's alert: every other asset's target is
 * worked out through SOL's price, so without it the run would take each of them for unpriced, close every asset and
 * stop every launch, for want of one figure (stoker-meteora #11, from the launch record's findings).
 */
export async function refreshQuoteRegistry({ db, cfg, market, operations }: RefreshDeps) {
  const connection = new Connection(cfg.rpcUrl, "confirmed");
  const ctx = { db, cfg, connection };
  // The fees as the chain has them, for every page that shows them.
  await refreshFeeModel(db, cfg, connection, operations);
  const listed = await newLaunchVenue.quoteAssets(async () => (await market.listed()).map((mint) => new PublicKey(mint)));
  const { slot: mintsSlot, mints } = await readQuoteMints(connection, listed);
  const quotes = listed.flatMap((address) => {
    const mint = mints.get(address.toBase58());
    return mint ? [{ mint, isSol: address.equals(WSOL_MINT) }] : [];
  });

  // SOL is asked for whether the venue lists it or not: every other asset's price in SOL is worked out through it.
  const usd = await market.usdPrices([...new Set([WSOL_MINT.toBase58(), ...quotes.map((q) => q.mint.mint.toBase58())])]);
  const solUsd = usd.get(WSOL_MINT.toBase58()) ?? null;
  if (!solUsd)
    throw new Error("the price source gave no price for SOL, so no Quote Asset's Graduation Target can be worked out: no row was changed");
  const lamports = BigInt(cfg.graduationTargetLamports.toString());
  const pricedAt = new Date();
  const priced = quotes.map((q) => {
    const quoteUsd = q.isSol ? solUsd : usd.get(q.mint.mint.toBase58()) ?? null;
    // SOL is worth exactly one SOL whatever the market says; everything else is priced through USD.
    const priceSol: Decimal | null = q.isSol ? { digits: 1n, scale: 0 } : quoteUsd && solUsd ? divide(quoteUsd, solUsd) : null;
    const target = q.isSol ? lamports : quoteUsd && solUsd ? graduationTargetRaw(lamports, q.mint.decimals, quoteUsd, solUsd) : null;
    return { ...q, quoteUsd, priceSol, target };
  });

  // What the venue admits for each asset at its target: the target new launches carry, or why there is none.
  const rules = await newLaunchVenue.launchRules(ctx, operations, priced.map((q) => ({ mint: q.mint.mint, ticker: tickerOf(q.mint), target: q.target, exact: q.isSol })));

  const known = new Map((await db.select({ mint: quoteAssets.mint, logo: quoteAssets.logo }).from(quoteAssets)).map((r) => [r.mint, r.logo]));
  const logos = await market.logos(priced.map((q) => q.mint.mint.toBase58()).filter((m) => !known.get(m)));
  // Quote Risk Labels (#11): what each mint's authorities and extensions say, and what the token list says.
  const listings = await market.listings(priced.map((q) => q.mint.mint.toBase58()));

  const rows = priced.map((q) => {
    const mint = q.mint.mint.toBase58();
    const rule = rules.get(mint);
    const ticker = tickerOf(q.mint);
    return {
      mint,
      launchConfig: rule?.config?.toBase58() ?? null,
      tokenProgram: q.mint.tokenProgram.toBase58(),
      decimals: q.mint.decimals,
      symbol: q.mint.symbol,
      name: q.mint.name,
      logo: logos.get(mint) ?? known.get(mint) ?? null,
      category: quoteCategory(q.mint, listings.get(mint)),
      issuer: quoteIssuer(q.mint),
      priceUsd: q.quoteUsd ? formatDecimal(q.quoteUsd) : null,
      priceSol: q.priceSol ? formatDecimal(q.priceSol) : null,
      pricedAt: q.priceSol ? pricedAt : null,
      graduationTarget: rule?.target?.toString() ?? null,
      ruleMin: rule?.band?.min.toString() ?? null,
      ruleMax: rule?.band?.max.toString() ?? null,
      creatorLockCapBps: rule?.creatorLockCapBps ?? 0,
      launchBlocker: rule?.blocked ?? null,
      liquidityUsd: listings.get(mint)?.liquidityUsd ?? null,
      labels: sortLabels([...mintLabels(q.mint, ticker), ...listLabels(listings.get(mint), ticker, market.listName)]),
      labelsSlot: mintsSlot,
      labelsCheckedAt: pricedAt,
      refreshedAt: pricedAt,
    };
  });
  if (rows.length) {
    const labelColumns = new Set(["labels", "labelsSlot", "labelsCheckedAt"]);
    const columns = Object.entries(getTableColumns(quoteAssets)).filter(([key]) => key !== "mint" && !labelColumns.has(key));
    // The Indexer may have re-read a mint at a later slot than this refresh did; the newer read wins.
    const newer = sql`coalesce(${quoteAssets.labelsSlot}, 0) <= excluded.labels_slot`;
    for (let i = 0; i < rows.length; i += UPSERT_ROWS)
      await db.insert(quoteAssets).values(rows.slice(i, i + UPSERT_ROWS)).onConflictDoUpdate({
        target: quoteAssets.mint,
        set: {
          ...Object.fromEntries(columns.map(([key, column]) => [key, sql.raw(`excluded.${column.name}`)])),
          labels: sql`case when ${newer} then excluded.labels else ${quoteAssets.labels} end`,
          labelsSlot: sql`case when ${newer} then excluded.labels_slot else ${quoteAssets.labelsSlot} end`,
          labelsCheckedAt: sql`case when ${newer} then excluded.labels_checked_at else ${quoteAssets.labelsCheckedAt} end`,
        },
      });
  }
  // The quote mints are not added to the Helius webhook: watching a mint delivers every transaction that names it,
  // which for SOL or USDC is much of the chain. This refresh re-reads every mint's labels instead (runbook, section 7).
  return {
    quoteAssets: rows.length,
    priced: rows.filter((r) => r.priceSol).length,
    // Those a coin can be paired with now; the rest say why on their row.
    launchable: rows.filter((r) => r.launchConfig).length,
  };
}
