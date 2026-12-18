// The operator view (#22) and the config registry's list.
import { Hono } from "hono";
import { and, count, desc, eq, isNull, sql } from "drizzle-orm";
import type { OperatorLaunchConfigList, OperatorOverview } from "@launchpad/contract";
import { curves, graduations, jobRuns, launchConfigs, launches, ledgerEntries, operatorAlerts, quoteAssets, rewardRounds } from "@launchpad/db";
import { operationsKey, type AppEnv } from "../env";
import { chainFilter } from "../chains/filter";
import { feeModel } from "../fees/model";
import { toJobRun } from "../jobs";
import { uploadCounts } from "../metadata";
import { newLaunchVenue } from "../venues";

export const operatorViewRoutes = new Hono<AppEnv>();

/**
 * Everything at a glance, for support: Launches by status, rounds, burns, the latest run of each job, open alerts. The
 * counts are one chain's (#279), Solana's unless `?chain=` names another: a status is a chain's own notion (only
 * Solana's curve is ever "graduating"), and an EVM coin counted as a live Solana one misleads. The jobs, the alerts,
 * the fees and the uploads are the deployment's.
 */
operatorViewRoutes.get("/overview", async (c) => {
  const db = c.get("db");
  const cfg = c.get("cfg");
  const chain = chainFilter(c) ?? "solana";
  const status = sql<string>`case when ${graduations.mint} is not null then 'graduated' else coalesce(${curves.status}, 'live') end`;
  const [byStatus, rewardCount, rounds, burns, latestRuns, openAlerts, fees, metadataUploads] = await Promise.all([
    db
      .select({ status, n: count() })
      .from(launches)
      .leftJoin(curves, eq(curves.mint, launches.mint))
      .leftJoin(graduations, eq(graduations.mint, launches.mint))
      .where(eq(launches.chain, chain))
      .groupBy(status),
    db.select({ n: count() }).from(launches).where(and(eq(launches.chain, chain), eq(launches.taxKind, "reward"))),
    db.select({ status: rewardRounds.status, n: count() }).from(rewardRounds).where(eq(rewardRounds.chain, chain)).groupBy(rewardRounds.status),
    db.select({ n: sql<number>`count(distinct ${ledgerEntries.signature})::int` }).from(ledgerEntries).where(and(eq(ledgerEntries.chain, chain), sql`${ledgerEntries.kind} in ('burn', 'flywheel')`)),
    db.selectDistinctOn([jobRuns.job]).from(jobRuns).orderBy(jobRuns.job, desc(jobRuns.startedAt)),
    db.select({ n: count() }).from(operatorAlerts).where(isNull(operatorAlerts.resolvedAt)),
    feeModel(db, cfg, () => operationsKey(c.env)),
    uploadCounts(db),
  ]);
  const n = (rows: { status: string; n: number }[], s: string) => rows.find((r) => r.status === s)?.n ?? 0;
  const res: OperatorOverview = {
    launches: {
      total: byStatus.reduce((s, r) => s + r.n, 0),
      byStatus: { live: n(byStatus, "live"), graduating: n(byStatus, "graduating"), graduated: n(byStatus, "graduated") },
      reward: rewardCount[0]!.n,
    },
    rewardRounds: { paying: n(rounds, "paying"), paid: n(rounds, "paid") },
    burns: burns[0]!.n,
    metadataUploads,
    jobs: latestRuns.map(toJobRun),
    openAlerts: openAlerts[0]!.n,
    fees: { curveBps: fees.curve.platformBps, poolBps: fees.pool.platformBps },
  };
  return c.json(res);
});

/**
 * The config registry (stoker-meteora #11, `docs/features/config-registry.md`): every launch config the platform made,
 * newest first, each with the Quote Asset, the launch options and the Graduation Target it pins, its age, what it cost
 * (the Ledger's `launch_config` entry of its creating transaction) and how many coins launched on it. `offered` says
 * whether new launches are still prepared on it: its target is the one the Quote
 * Registry offers for its asset now, and its fees and launch shape are today's (`Venue.offeredConfigs`). A config that
 * is no longer offered stays on chain, and its coins trade on.
 */
operatorViewRoutes.get("/configs", async (c) => {
  const db = c.get("db");
  const cfg = c.get("cfg");
  const rows = await db
    .select({
      config: launchConfigs,
      symbol: quoteAssets.symbol,
      decimals: quoteAssets.decimals,
      cost: ledgerEntries.amount,
      launches: sql<number>`(select count(*) from ${launches} where ${launches.config} = ${launchConfigs.config})::int`,
    })
    .from(launchConfigs)
    .leftJoin(quoteAssets, eq(quoteAssets.mint, launchConfigs.quoteMint))
    .leftJoin(ledgerEntries, and(eq(ledgerEntries.signature, launchConfigs.createdSignature), eq(ledgerEntries.kind, "launch_config")))
    .orderBy(desc(launchConfigs.createdAt), launchConfigs.config);
  const offered = await newLaunchVenue.offeredConfigs({ db, cfg }, operationsKey(c.env), rows.map((r) => r.config.config));
  const now = Date.now();
  const res: OperatorLaunchConfigList = {
    configs: rows.map((r) => ({
      config: r.config.config,
      venue: r.config.venue,
      quote: { mint: r.config.quoteMint, symbol: r.symbol, decimals: r.decimals },
      options: r.config.options,
      graduationTarget: r.config.graduationTarget,
      offered: offered.has(r.config.config),
      createdAt: r.config.createdAt.toISOString(),
      ageSeconds: Math.max(0, Math.floor((now - r.config.createdAt.getTime()) / 1000)),
      createdSignature: r.config.createdSignature,
      costLamports: r.cost,
      launches: r.launches,
    })),
  };
  return c.json(res);
});
