import { Connection, PublicKey, type Keypair } from "@solana/web3.js";
import { and, eq, isNull, sql } from "drizzle-orm";
import { curves, graduations, launches, operatorAlerts, type Db } from "@launchpad/db";
import { chainNow } from "./chainClock";
import type { Config } from "./env";
import { fetchRawTransaction, indexTransactions } from "./indexer";
import { JobFailure } from "./jobs";
import { pollChain, type Polled } from "./poll";
import { venueOf } from "./venues";

export type GraduationWatch = Polled & {
  /** Launches found migrated on-chain whose migration the Indexer had missed, now indexed. */
  recovered: string[];
  /** Launches newly alerted as stuck: sold out past the threshold with no migration. */
  alerted: string[];
  /** The keeper's wallet: what it holds, in lamports, and whether that is under its least (`keeper_low`). */
  keeper: { lamports: string; low: boolean };
};

// How far back through a curve's transactions to look for a migration the webhook never delivered.
const BACKFILL_SIGNATURES = 50;

/**
 * The scheduled graduation watch. Each sold-out curve is put to its venue (`Venue.graduate`): one that sends Graduation
 * itself does so on every run, as the keeper, unless the deployment's keeper is switched off (`GRADUATION_KEEPER`); on
 * LaunchLab, where Raydium's crank migrates a sold-out curve within seconds and only it can (we cannot migrate our own
 * curves), the venue is asked once a Launch has waited past the threshold, since it then needs the operator. Before
 * alerting, the chain has the last word: if the curve did graduate, by our keeper or anyone's, and only the webhook
 * missed it, the Graduation is indexed instead.
 *
 * How long a curve has waited is counted on the chain's own clock, which dated the buy that sold it out: the server's
 * may be ahead of it by more than the threshold (#89). On a run in which the chain gives no time nothing is overdue:
 * no alert is raised, and the log says so.
 *
 * The same run reads the chain for what the webhook did not deliver (`pollChain`) and looks at the keeper's balance.
 * One coin or one account that fails never stops the others: the run does everything it can, and then fails as a whole
 * with what it did in its summary, so the operator hears of it.
 */
export async function watchGraduations(db: Db, cfg: Config, operations: Keypair, now = new Date()): Promise<GraduationWatch> {
  const connection = new Connection(cfg.rpcUrl, "confirmed");
  const polled = await pollChain(db, cfg, connection, now);
  const failures = polled.unread.map((f) => `${f.address}: ${f.error}`);
  // After the poll, which may just have indexed a sold-out curve's last buy or its Graduation.
  const soldOut = await db
    .select({ mint: launches.mint, curve: launches.pool, venue: launches.venue, symbol: launches.symbol, completedAt: curves.completedAt, updatedAt: curves.updatedAt })
    .from(curves)
    .innerJoin(launches, eq(launches.mint, curves.mint))
    .leftJoin(graduations, eq(graduations.mint, curves.mint))
    // Solana's coins alone (#252): an EVM chain's are its own jobs' (#254).
    .where(and(eq(launches.chain, "solana"), eq(curves.status, "graduating"), isNull(graduations.mint)));
  const chainTime = soldOut.length ? await chainNow(connection) : null;
  if (soldOut.length && !chainTime) console.error("the chain gives no block time: the graduation watch raises no alert for a sold-out curve on this run");
  /** How long a curve has waited since the buy that sold it out, in milliseconds. */
  const waited = (w: (typeof soldOut)[number]) => (chainTime ? chainTime.getTime() - (w.completedAt ?? w.updatedAt).getTime() : 0);
  const overdue = (w: (typeof soldOut)[number]) => waited(w) >= cfg.graduationAlertAfterSeconds * 1000;
  // A venue whose Graduation is ours to send is asked at once; any other, and every alert, once the curve has waited.
  const waiting = soldOut.filter((w) => venueOf(w.venue).sendsGraduation || overdue(w));

  const result: GraduationWatch = { recovered: [], alerted: [], ...polled, keeper: { lamports: "0", low: false } };
  for (const w of waiting) {
    // A Graduation that throws (a node that refuses it, a blockhash that expires) is that coin's alone: the others are
    // still graduated, and this one is alerted like any other that waited too long.
    const state = await venueOf(w.venue)
      .graduate({ db, cfg, connection }, { mint: w.mint, pool: w.curve }, cfg.graduationKeeper ? operations : null)
      .catch((e: Error) => {
        console.error(`the Graduation of ${w.mint} failed`, e);
        failures.push(`the Graduation of ${w.mint}: ${e.message}`);
        return { graduated: false, stuck: `the keeper could not graduate it: ${e.message}` };
      });
    if (state.graduated && (await backfillMigration(db, cfg, connection, w.curve))) {
      result.recovered.push(w.mint);
      continue;
    }
    if (!overdue(w)) continue;
    const minutes = Math.max(1, Math.round(waited(w) / 60_000));
    const message = state.graduated
      ? `${w.symbol} (${w.mint}) migrated on-chain but its migration could not be found to index. Check the Indexer.`
      : `${w.symbol} (${w.mint}) sold out its curve ${minutes} min ago and ${state.stuck}`;
    const raised = await db
      .insert(operatorAlerts)
      .values({ kind: "graduation_stuck", subject: w.mint, message })
      .onConflictDoNothing()
      .returning({ subject: operatorAlerts.subject });
    if (raised.length > 0) result.alerted.push(w.mint);
  }
  result.keeper = await watchKeeperBalance(db, cfg, connection, operations.publicKey);
  await notifyPending(db, cfg);
  if (failures.length) throw new JobFailure(`${failures.length} of the watch's steps failed: ${failures.join("; ")}`, result);
  return result;
}

/**
 * The keeper's one alert (`keeper_low`, subject `solana`): raised while the operations wallet holds less than
 * `KEEPER_MIN_LAMPORTS`, and resolved by the run that finds it funded again. The wallet sends and pays for every
 * Graduation and every config (ADR 0031), so an empty one stops coins graduating: this says so before it does.
 * While it is open the message is kept current and it is not posted again; raised again after it was resolved, it is.
 */
export async function watchKeeperBalance(db: Db, cfg: Config, connection: Connection, keeper: PublicKey): Promise<GraduationWatch["keeper"]> {
  const lamports = BigInt(await connection.getBalance(keeper, "confirmed"));
  const alert = and(eq(operatorAlerts.kind, "keeper_low"), eq(operatorAlerts.subject, KEEPER_SUBJECT));
  if (lamports >= cfg.keeperMinLamports) {
    await db.update(operatorAlerts).set({ resolvedAt: sql`now()` }).where(and(alert, isNull(operatorAlerts.resolvedAt)));
    return { lamports: lamports.toString(), low: false };
  }
  const message = `The operations wallet ${keeper.toBase58()} holds ${lamports} lamports, under the ${cfg.keeperMinLamports} it needs: it pays for every Graduation and every launch config, and they stop when it runs out. Fund it.`;
  await db
    .insert(operatorAlerts)
    .values({ kind: "keeper_low", subject: KEEPER_SUBJECT, message })
    .onConflictDoUpdate({
      target: [operatorAlerts.kind, operatorAlerts.subject],
      set: {
        message,
        raisedAt: sql`case when ${operatorAlerts.resolvedAt} is null then ${operatorAlerts.raisedAt} else now() end`,
        notifiedAt: sql`case when ${operatorAlerts.resolvedAt} is null then ${operatorAlerts.notifiedAt} else null end`,
        resolvedAt: null,
      },
    });
  return { lamports: lamports.toString(), low: true };
}

/** The subject of Solana's `keeper_low` alert: the chain, as an EVM chain's Keeper alert names its own. */
const KEEPER_SUBJECT = "solana";

/**
 * Sends every open alert that has not reached the alert webhook yet; one that fails is tried again next run. An alert is
 * claimed (marked notified) before it is posted and released if the post fails, so two runs never post it twice.
 * While no webhook is named (`ALERT_WEBHOOK_URL`) there is nowhere to post: each pass writes the open alerts to the
 * Worker's log and marks nothing, so they stay owed and the first pass after the variable is set posts them
 * (stoker-meteora #34: they were marked notified, and a webhook named later never heard of them).
 */
export async function notifyPending(db: Db, cfg: Config) {
  const pending = await db
    .select()
    .from(operatorAlerts)
    .where(and(isNull(operatorAlerts.notifiedAt), isNull(operatorAlerts.resolvedAt)));
  for (const a of pending) {
    if (!cfg.alertWebhookUrl) {
      console.error(`operator alert: ${a.message}`);
      continue;
    }
    const claimed = await db
      .update(operatorAlerts)
      .set({ notifiedAt: sql`now()` })
      .where(and(eq(operatorAlerts.kind, a.kind), eq(operatorAlerts.subject, a.subject), isNull(operatorAlerts.notifiedAt)))
      .returning({ subject: operatorAlerts.subject });
    if (claimed.length === 0) continue;
    if (await post(cfg.alertWebhookUrl, a)) continue;
    await db
      .update(operatorAlerts)
      .set({ notifiedAt: null })
      .where(and(eq(operatorAlerts.kind, a.kind), eq(operatorAlerts.subject, a.subject)));
  }
}

/** Looks through a curve's recent transactions for its migration and indexes it; true if the Launch is now graduated. */
async function backfillMigration(db: Db, cfg: Config, connection: Connection, curve: string) {
  const signatures = await connection.getSignaturesForAddress(new PublicKey(curve), { limit: BACKFILL_SIGNATURES }, "confirmed");
  for (const s of signatures) {
    if (s.err) continue;
    const raw = await fetchRawTransaction(cfg.rpcUrl, s.signature);
    if (raw && (await indexTransactions(db, cfg, [raw])).graduated > 0) return true;
  }
  return false;
}

/** An alert goes to the Worker's logs and to the alert webhook; true once the webhook has taken it. */
async function post(webhookUrl: string, alert: { kind: string; subject: string; message: string; raisedAt: Date }) {
  console.error(`operator alert: ${alert.message}`);
  const body = { kind: alert.kind, subject: alert.subject, message: alert.message, raisedAt: alert.raisedAt.toISOString() };
  const res = await fetch(webhookUrl, {
    method: "POST",
    headers: { "content-type": "application/json" },
    // `text` and `content` are what Slack-style and Discord webhooks display.
    body: JSON.stringify({ text: alert.message, content: alert.message, alert: body }),
  }).catch((e: Error) => e);
  if (res instanceof Error || !res.ok) {
    console.error(`operator alert webhook failed: ${res instanceof Error ? res.message : res.status}`);
    return false;
  }
  return true;
}
