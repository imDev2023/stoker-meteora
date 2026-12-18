import { Connection, PublicKey, type Keypair } from "@solana/web3.js";
import { getTableColumns, sql } from "drizzle-orm";
import { readQuoteMints, WSOL_MINT } from "@launchpad/chain";
import { quoteAssets, type Db } from "@launchpad/db";
import type { Config } from "../env";
import { divide, formatDecimal, graduationTargetRaw, type Decimal, type QuoteMarket } from "./pricing";
import { quoteCategory, quoteIssuer } from "./categories";
import { listLabels, mintLabels, sortLabels, tickerOf } from "./labels";
import { refreshPlatformFees } from "../routes/operator";
import { newLaunchVenue } from "../venues";

export type RefreshDeps = { db: Db; cfg: Config; market: QuoteMarket; operations: Keypair };

/** Rows in one upsert: a row binds some two dozen values, and Postgres takes 65,535 in a statement. */
const UPSERT_ROWS = 500;

/**
 * The Quote Registry refresh, run by the Cron Trigger: every Quote Asset the venue of new launches lists (on LaunchLab,
 * every GlobalConfig; on Meteora, the mints of the price source's own list) gets its mint's metadata, a price, and a
 * Graduation Target at that price, and the venue's launch rule for it is brought in line (ADR 0005; on Meteora the
 * target its launch configs pin, ADR 0031). Rule writes are signed by the operations wallet.
 * Safe to run twice at once: both write the same rules.
 *
 * A run that gets no SOL price changes nothing and fails, which raises the job's alert: every other asset's target is
 * worked out through SOL's price, so without it the run would take each of them for unpriced, close every rule and
 * stop every launch, for want of one figure (stoker-meteora #11, from the launch record's findings).
 */
export async function refreshQuoteRegistry({ db, cfg, market, operations }: RefreshDeps) {
  const connection = new Connection(cfg.rpcUrl, "confirmed");
  const venue = newLaunchVenue(cfg);
  const ctx = { db, cfg, connection };
  // The Platform Fee and Creator Fee as the chain has them, for every page that shows them.
  await refreshPlatformFees(db, cfg, connection, operations);
  const configs = await venue.quoteAssets(ctx, operations, async () => (await market.listed()).map((mint) => new PublicKey(mint)));
  const { slot: mintsSlot, mints } = await readQuoteMints(connection, configs.map((c) => c.mint));
  const quotes = configs.flatMap((config) => {
    const mint = mints.get(config.mint.toBase58());
    return mint ? [{ config, mint, isSol: config.mint.equals(WSOL_MINT) }] : [];
  });

  // SOL is asked for whether the venue lists it or not: every other asset's price in SOL is worked out through it.
  const usd = await market.usdPrices([...new Set([WSOL_MINT.toBase58(), ...quotes.map((q) => q.mint.mint.toBase58())])]);
  const solUsd = usd.get(WSOL_MINT.toBase58()) ?? null;
  if (!solUsd)
    throw new Error("the price source gave no price for SOL, so no Quote Asset's Graduation Target can be worked out: no launch rule and no row was changed");
  const lamports = BigInt(cfg.graduationTargetLamports.toString());
  const pricedAt = new Date();
  const priced = quotes.map((q) => {
    const quoteUsd = q.isSol ? solUsd : usd.get(q.mint.mint.toBase58()) ?? null;
    // SOL is worth exactly one SOL whatever the market says; everything else is priced through USD.
    const priceSol: Decimal | null = q.isSol ? { digits: 1n, scale: 0 } : quoteUsd && solUsd ? divide(quoteUsd, solUsd) : null;
    const target = q.isSol ? lamports : quoteUsd && solUsd ? graduationTargetRaw(lamports, q.mint.decimals, quoteUsd, solUsd) : null;
    return { ...q, quoteUsd, priceSol, target };
  });

  // The venue's own launch rules, brought in line with each target (on LaunchLab, our curve rules), at most
  // QUOTE_RULE_WRITES_MAX writes a run, and what the chain admits for each asset once they have landed.
  const synced = await venue.syncLaunchRules(ctx, operations, priced.map((q) => ({ asset: q.config, ticker: tickerOf(q.mint), target: q.target, exact: q.isSol })), cfg.quoteRuleWritesMax);

  const known = new Map((await db.select({ mint: quoteAssets.mint, logo: quoteAssets.logo }).from(quoteAssets)).map((r) => [r.mint, r.logo]));
  const logos = await market.logos(priced.map((q) => q.mint.mint.toBase58()).filter((m) => !known.get(m)));
  // Quote Risk Labels (#11): what each mint's authorities and extensions say, and what the token list says.
  const listings = await market.listings(priced.map((q) => q.mint.mint.toBase58()));

  const rows = priced.map((q) => {
    const mint = q.mint.mint.toBase58();
    const rule = synced.rules.get(mint);
    const band = rule?.band ?? null;
    // A venue whose config pins a target answers the one it offers; elsewhere the target at the latest price stands.
    const target = rule?.target !== undefined ? rule.target : q.target;
    const config = rule?.config !== undefined ? rule.config : q.config.config;
    const ticker = tickerOf(q.mint);
    return {
      mint,
      globalConfig: config?.toBase58() ?? null,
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
      graduationTarget: target?.toString() ?? null,
      ruleMin: band?.min.toString() ?? null,
      ruleMax: band?.max.toString() ?? null,
      // What the rule on-chain admits now, read back like the band: a write that failed leaves the cap where it was.
      creatorLockCapBps: rule?.creatorLockCapBps ?? 0,
      launchBlocker: rule?.blocked ?? null,
      maxShareFeeRate: q.config.maxShareFeeRate,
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
  // What landed and what didn't, so the summary says what the chain now has rather than what the run meant to write.
  return {
    quoteAssets: rows.length,
    priced: rows.filter((r) => r.priceSol).length,
    // Quote Assets that had no launch rule on-chain when the run began (unrestricted until this run's write landed).
    rulesMissing: synced.missing,
    ruleWrites: synced.landed,
    ruleWriteFailures: synced.failed,
  };
}
