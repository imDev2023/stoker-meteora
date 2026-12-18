// Announced changes of the fees new coins launch with (#22). A coin keeps the fees of the launch config it launched on
// for good (ADR 0031), so nothing here changes a fee: the operator announces the new figures ahead, public at once, and
// releases the API with them when their time comes (`METEORA_FEES` in `packages/chain`). What each announcement says of
// where it stands is read against the fees new coins really launch with (`feeModel`), never taken on its word.
import { Hono } from "hono";
import { desc } from "drizzle-orm";
import { AnnounceFeeChange, type FeeAnnouncement, type FeeAnnouncementList, type FeeModel } from "@launchpad/contract";
import { feeAnnouncements } from "@launchpad/db";
import { operationsKey, type AppEnv } from "../env";
import { feeModel } from "./model";

/** How many announcements the list holds, newest first. */
const LISTED = 100;

type Row = typeof feeAnnouncements.$inferSelect;

/** Where each announcement stands, given them newest effective time first. */
function standing(rows: Row[], model: FeeModel, now: number): FeeAnnouncement[] {
  const latest = rows.find((r) => r.effectiveAt.getTime() <= now);
  const inForce = (r: Row) => r.curveBps === model.curve.traderBps && r.poolBps === model.pool.traderBps;
  return rows.map((r) => ({
    id: r.id, curveBps: r.curveBps, poolBps: r.poolBps, note: r.note, announcedAt: r.announcedAt.toISOString(), effectiveAt: r.effectiveAt.toISOString(),
    // One that was in force and is no longer has had other fees follow it, announced or not: it is never due again.
    state: r.effectiveAt.getTime() > now ? "announced" : r !== latest ? "replaced" : inForce(r) ? "in_force" : r.inForceAt ? "replaced" : "due",
  }));
}

/** Public: every announced fee change, newest first. */
export const announcementRoutes = new Hono<AppEnv>();

announcementRoutes.get("/announcements", async (c) => {
  const db = c.get("db");
  // One query after the other: every page asks this beside `GET /v1/platform`, and each query in flight is a connection.
  const rows = await db.select().from(feeAnnouncements).orderBy(desc(feeAnnouncements.effectiveAt)).limit(LISTED);
  const res: FeeAnnouncementList = { announcements: rows.length ? standing(rows, await feeModel(db, c.get("cfg"), () => operationsKey(c.env)), Date.now()) : [] };
  return c.json(res);
});

/** Operator: announces new fees, no sooner than the lead time ahead. */
export const operatorFeeRoutes = new Hono<AppEnv>();

operatorFeeRoutes.post("/fees/announce", async (c) => {
  const body = AnnounceFeeChange.safeParse(await c.req.json().catch(() => null));
  if (!body.success) return c.json({ error: "invalid fee change", details: body.error.issues }, 400);
  const cfg = c.get("cfg");
  const db = c.get("db");
  const now = new Date();
  const effectiveAt = new Date(body.data.effectiveAt);
  const lead = cfg.feeChangeLeadSeconds;
  if (effectiveAt.getTime() < now.getTime() + lead * 1000)
    return c.json({ error: `New fees are announced ahead, so they take effect no sooner than ${lead} seconds after they are announced.` }, 422);
  const [row] = await db
    .insert(feeAnnouncements)
    .values({ id: crypto.randomUUID(), curveBps: body.data.curveBps, poolBps: body.data.poolBps, note: body.data.note ?? null, announcedAt: now, effectiveAt })
    .returning();
  const [announced] = standing([row!], await feeModel(db, cfg, () => operationsKey(c.env)), now.getTime());
  return c.json(announced!, 201);
});
