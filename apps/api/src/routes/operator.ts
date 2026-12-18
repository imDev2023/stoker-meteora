// The operator view and fee-change announcements (#22).
import { Hono } from "hono";
import { Connection, type Keypair } from "@solana/web3.js";
import { and, count, desc, eq, inArray, isNull, sql } from "drizzle-orm";
import {
  AnnounceFeeChange, PrepareFeeChange, type FeeAnnouncement, type FeeAnnouncementList, type OperatorLaunchConfigList, type OperatorOverview,
  type PreparedFeeChange,
} from "@launchpad/contract";
import {
  curves, feeAnnouncements, graduations, jobRuns, launchConfigs, launches, ledgerEntries, operatorAlerts, platformSettings, quoteAssets, rewardRounds, type Db,
} from "@launchpad/db";
import { operationsKey, type AppEnv, type Bindings, type Config } from "../env";
import { chainFilter } from "../chains/filter";
import { toJobRun } from "../jobs";
import { uploadCounts } from "../metadata";
import { newLaunchVenue, type PlatformFees } from "../venues";

/** Where the fees as last read from the chain are kept, so every page can show them without an RPC call. */
export const FEE_SETTINGS = {
  platform: "platform_fee_bps", creator: "creator_fee_bps", poolCreator: "pool_creator_fee_bps",
  // The share of the pool creator fee Raydium keeps when it is collected, in basis points of that fee (5% on mainnet).
  poolCreatorShare: "pool_creator_fee_share_bps",
  // Raydium's own fee on a trade: the GlobalConfig's trade fee on the curve, the CPMM config's trade fee after Graduation.
  raydiumCurve: "raydium_curve_fee_bps", raydiumPool: "raydium_pool_fee_bps",
  // The share of the CPMM config's trade fee that stays with the liquidity providers (what is left after its protocol and fund rates), in basis points of the fee.
  raydiumPoolLp: "raydium_pool_lp_share_bps",
  // What the venue of new launches keeps beside its part of each trade, and its referral (`PlatformFees`): an empty value is "none".
  venueFeeShare: "venue_fee_share_bps", graduationLiquidityFee: "graduation_liquidity_fee_bps", graduationSurplusShare: "graduation_surplus_share_bps",
  taxedRaiseShare: "taxed_raise_share", referral: "referral_bps", referralPaidBy: "referral_paid_by",
} as const;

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
    platformFees(db, cfg, c.env),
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
    fees,
  };
  return c.json(res);
});

/**
 * The config registry (stoker-meteora #11, `docs/features/config-registry.md`): every launch config the platform made,
 * newest first, each with the Quote Asset, the launch options and the Graduation Target it pins, its age, what it cost
 * (the Ledger's `launch_config` entry of its creating transaction) and how many coins launched on it. `offered` says
 * whether new launches are still prepared on it: its venue is the one new launches use, its target is the one the Quote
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
  const offered = await newLaunchVenue(cfg).offeredConfigs({ db, cfg }, operationsKey(c.env), rows.filter((r) => r.config.venue === cfg.launchVenue).map((r) => r.config.config));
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

const announcement = (a: typeof feeAnnouncements.$inferSelect): FeeAnnouncement => ({
  id: a.id,
  platformFeeBps: a.platformFeeBps,
  creatorFeeBps: a.creatorFeeBps,
  note: a.note,
  announcedAt: a.announcedAt.toISOString(),
  effectiveAt: a.effectiveAt.toISOString(),
  appliedSignature: a.appliedSignature,
  appliedAt: a.appliedAt?.toISOString() ?? null,
});

/** Public: every announced fee change, newest first, so a change to every live curve never comes as a surprise. */
export const announcementRoutes = new Hono<AppEnv>();

announcementRoutes.get("/announcements", async (c) => {
  const rows = await c.get("db").select().from(feeAnnouncements).orderBy(desc(feeAnnouncements.effectiveAt)).limit(100);
  const res: FeeAnnouncementList = { announcements: rows.map(announcement) };
  return c.json(res);
});

/**
 * Operator: announces a Platform Fee or Creator Fee change, and once its lead time has passed prepares the transaction
 * that applies it on the venue of new launches (`Venue.prepareFeeChange`; LaunchLab's `update_platform_config`) for the
 * cold admin key to sign (ADR 0004). Rates are in basis points.
 */
export const operatorFeeRoutes = new Hono<AppEnv>();

operatorFeeRoutes.post("/fees/announce", async (c) => {
  const body = AnnounceFeeChange.safeParse(await c.req.json().catch(() => null));
  if (!body.success) return c.json({ error: "invalid fee change", details: body.error.issues }, 400);
  const cfg = c.get("cfg");
  const now = new Date();
  const effectiveAt = new Date(body.data.effectiveAt);
  const lead = cfg.feeChangeLeadSeconds;
  if (effectiveAt.getTime() < now.getTime() + lead * 1000)
    return c.json({ error: `A fee change applies to every live curve at once, so it takes effect no sooner than ${lead} seconds after it is announced.` }, 422);
  const [row] = await c
    .get("db")
    .insert(feeAnnouncements)
    .values({ id: crypto.randomUUID(), platformFeeBps: body.data.platformFeeBps, creatorFeeBps: body.data.creatorFeeBps, note: body.data.note ?? null, announcedAt: now, effectiveAt })
    .returning();
  return c.json(announcement(row!), 201);
});

operatorFeeRoutes.post("/fees/prepare", async (c) => {
  const body = PrepareFeeChange.safeParse(await c.req.json().catch(() => null));
  if (!body.success) return c.json({ error: "invalid request", details: body.error.issues }, 400);
  const db = c.get("db");
  const cfg = c.get("cfg");
  const [a] = await db.select().from(feeAnnouncements).where(eq(feeAnnouncements.id, body.data.id)).limit(1);
  if (!a) return c.json({ error: "no such announcement" }, 404);
  if (a.appliedSignature) return c.json({ error: "this change has already been applied", details: { signature: a.appliedSignature } }, 409);
  if (a.effectiveAt.getTime() > Date.now())
    return c.json({ error: `This change takes effect at ${a.effectiveAt.toISOString()}; it can't be prepared before then.` }, 422);
  const connection = new Connection(cfg.rpcUrl, "confirmed");
  const prepared = await newLaunchVenue(cfg).prepareFeeChange({ db, cfg, connection }, { platformFeeBps: a.platformFeeBps, creatorFeeBps: a.creatorFeeBps });
  const res: PreparedFeeChange = {
    id: a.id,
    admin: cfg.platformAdmin.toBase58(),
    platformFeeBps: a.platformFeeBps,
    creatorFeeBps: a.creatorFeeBps,
    transaction: prepared.transaction,
    lastValidBlockHeight: prepared.lastValidBlockHeight,
  };
  return c.json(res);
});

export type { PlatformFees };

/** The fees as the chain has them now, as the venue of new launches reads them (`Venue.platformFees`). */
const feesOnChain = (db: Db, connection: Connection, cfg: Config, operations: Keypair): Promise<PlatformFees> =>
  newLaunchVenue(cfg).platformFees({ db, cfg, connection }, operations);

/**
 * The Platform Fee and Creator Fee in basis points, and the pool creator fee after Graduation, as last read from the
 * chain: the Quote Registry refresh reads them every run and the Indexer records every change as it lands, so they are
 * served from the database; the chain is only asked when one has not been recorded yet.
 */
export async function platformFees(db: Db, cfg: Config, env: Bindings): Promise<PlatformFees> {
  const keys = Object.values(FEE_SETTINGS);
  const rows = await db.select().from(platformSettings).where(inArray(platformSettings.key, keys));
  const value = (key: string) => rows.find((r) => r.key === key)?.value;
  const of = (setting: keyof typeof FEE_SETTINGS) => value(FEE_SETTINGS[setting]);
  // Every figure, or the chain is read again: a database from before a figure was kept lacks its row.
  if (keys.every((key) => value(key) !== undefined))
    return {
      platformFeeBps: Number(of("platform")), creatorFeeBps: Number(of("creator")), poolCreatorFeeBps: Number(of("poolCreator")),
      poolCreatorFeeShareBps: Number(of("poolCreatorShare")), raydiumCurveFeeBps: Number(of("raydiumCurve")), raydiumPoolFeeBps: Number(of("raydiumPool")),
      raydiumPoolLpShareBps: Number(of("raydiumPoolLp")), venueFeeShareBps: of("venueFeeShare") === "" ? null : Number(of("venueFeeShare")),
      graduationLiquidityFeeBps: Number(of("graduationLiquidityFee")), graduationSurplusShareBps: Number(of("graduationSurplusShare")),
      taxedRaiseShare: of("taxedRaiseShare") === "true", referralBps: Number(of("referral")), referralPaidBy: of("referralPaidBy") === "venue" ? "venue" : "trader",
    };
  const fees = await feesOnChain(db, new Connection(cfg.rpcUrl, "confirmed"), cfg, operationsKey(env));
  await recordPlatformFees(db, fees);
  return fees;
}

/** Writes the fees as the chain has them, from a fresh read or a change the Indexer saw land (which names the curve's two). */
export async function recordPlatformFees(db: Db, fees: { platformFeeBps: number; creatorFeeBps: number } & Partial<PlatformFees>) {
  const optional = <K extends keyof PlatformFees>(key: string, field: K, write: (v: NonNullable<PlatformFees[K]>) => string = String) =>
    fees[field] === undefined ? [] : [[key, fees[field] === null ? "" : write(fees[field] as NonNullable<PlatformFees[K]>)] as const];
  const values = [
    [FEE_SETTINGS.platform, String(fees.platformFeeBps)] as const, [FEE_SETTINGS.creator, String(fees.creatorFeeBps)] as const,
    ...optional(FEE_SETTINGS.poolCreator, "poolCreatorFeeBps"), ...optional(FEE_SETTINGS.poolCreatorShare, "poolCreatorFeeShareBps"),
    ...optional(FEE_SETTINGS.raydiumCurve, "raydiumCurveFeeBps"), ...optional(FEE_SETTINGS.raydiumPool, "raydiumPoolFeeBps"),
    ...optional(FEE_SETTINGS.raydiumPoolLp, "raydiumPoolLpShareBps"), ...optional(FEE_SETTINGS.venueFeeShare, "venueFeeShareBps"),
    ...optional(FEE_SETTINGS.graduationLiquidityFee, "graduationLiquidityFeeBps"), ...optional(FEE_SETTINGS.graduationSurplusShare, "graduationSurplusShareBps"),
    ...optional(FEE_SETTINGS.taxedRaiseShare, "taxedRaiseShare"), ...optional(FEE_SETTINGS.referral, "referralBps"), ...optional(FEE_SETTINGS.referralPaidBy, "referralPaidBy"),
  ];
  for (const [key, value] of values)
    await db
      .insert(platformSettings)
      .values({ key, value })
      .onConflictDoUpdate({ target: platformSettings.key, set: { value, updatedAt: new Date() } });
}

/** Reads the fees from the chain and records them; the Quote Registry refresh does this every run. */
export async function refreshPlatformFees(db: Db, cfg: Config, connection: Connection, operations: Keypair) {
  await recordPlatformFees(db, await feesOnChain(db, connection, cfg, operations));
}
