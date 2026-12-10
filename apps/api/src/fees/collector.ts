import { Connection, PublicKey, SendTransactionError, type Keypair, type TransactionInstruction } from "@solana/web3.js";
import { and, eq, inArray, ne, or, sql } from "drizzle-orm";
import { readTokenHoldings, signedTransaction, sweepInstructions, WSOL_MINT } from "@launchpad/chain";
import { jobTransactions, ledgerEntries, type Db } from "@launchpad/db";
import type { Config } from "../env";
import { fetchRawTransaction } from "../indexer";
import { JobFailure } from "../jobs";
import { rewardPotLamports } from "../rewards/sales";
import { reservedLamports, REVENUE_KINDS } from "./budget";
import { creatorMoney, creatorPaid, unforwarded } from "./creatorShares";
import { withholdGraduationFees, type Withheld } from "./graduationFee";
import { recordCreatorTiers, type TierReached } from "./ladder";
import { recordRevenue, revenueContext, type RevenueContext } from "./ledger";
import { valuer } from "./value";
import { allVenues } from "../venues";

const JOB = "fee-collector";
const WSOL = WSOL_MINT.toBase58();

export type CollectorDeps = { db: Db; cfg: Config; operations: Keypair };

/** One transaction the run sent, and what it did. */
type Sent = { purpose: string; subject: string; signature: string; outcome: "landed" | "failed" | "expired"; entries: number; error?: string };

export type CollectorSummary = {
  /** Creator Tiers recorded this run (ADR 0020), before anything was collected: the collections below already earn them. */
  tiers: TierReached[];
  /** Transactions of earlier runs that were still unresolved, now settled. */
  settled: { signature: string; outcome: string; entries: number }[];
  sent: Sent[];
  /** Fees found but left to grow, being worth less than the collection minimum. */
  leftToGrow: number;
  /** Locked positions with something new to look at that this run did not reach; the next runs take them, the longest unseen first. */
  positionsLeftForLater: number;
  /** Graduation Fees withheld this run (ADR 0015) out of what the collections above brought in for Creators, before the sweep. */
  graduationFees: Withheld[];
  sweep: "not configured" | "nothing to sweep" | "swept";
  /** What could not even be tried, such as a Fee Key whose collection would not simulate. */
  problems: string[];
};

/**
 * The Fee Collector, run by its Cron Trigger: claims every revenue stream into the operations wallet, then sweeps the
 * wallet down to its float into the treasury (ADR 0004). Every transaction it signs is written down before it is sent
 * and recorded on the Ledger once it lands, so a run that dies half way, or is retried, never records anything twice
 * and never loses anything it moved. Before it collects, it records every Creator Tier a coin has newly reached. What
 * there is to claim is each venue's to say (`Venue.feeClaims`). On LaunchLab (`venues/launchlab/fees.ts`):
 * - the Platform Fee vault of every Quote Asset our Launches trade against;
 * - the creator fee of every pool our Launches graduated into, where our platform is the pool creator;
 * - the LP fees of the locked positions the operations wallet holds the Fee Keys of, a bounded number of them a run:
 *   those whose pool has traded since the run last looked at them.
 * A failed transaction does not stop the others; the run then fails with its summary, for the operator.
 */
export async function collectFees({ db, cfg, operations }: CollectorDeps): Promise<CollectorSummary> {
  const connection = new Connection(cfg.rpcUrl, "confirmed");
  const ops = operations.publicKey;
  const ctx = revenueContext(cfg, ops);
  const summary: CollectorSummary = {
    tiers: [], settled: [], sent: [], leftToGrow: 0, positionsLeftForLater: 0, graduationFees: [], sweep: "nothing to sweep", problems: [],
  };

  // Anything an earlier run sent but could not see land is settled first, and nothing new is sent for it until it is.
  const { settled, busy } = await settlePending(db, connection, ctx);
  summary.settled = settled;
  // The Creator Ladder (ADR 0020): a coin whose Active Days have reached a tier is recorded on it now, so the pool fees
  // collected below, which land in a later slot, are shared at the tier the coin has earned.
  summary.tiers = await recordCreatorTiers(db, connection, cfg.activeDaySeconds);
  const worth = await valuer(db, cfg.collectMinLamports);
  // Null when an earlier transaction for the same subject may still land: nothing new is sent for it until then.
  const send = async (purpose: string, subject: string, instructions: TransactionInstruction[]) => {
    if (busy.has(subject)) return null;
    const sent = await sendAndRecord(db, connection, ctx, operations, { purpose, subject, instructions });
    summary.sent.push(sent);
    return sent;
  };

  // Each venue's claims, one at a time: a claim is sent, or left to grow, before the venue reads the next from the chain.
  for (const venue of allVenues()) {
    const claims = venue.feeClaims({ db, cfg, connection }, ops, summary.problems);
    for (let next = await claims.next(); ; next = await claims.next()) {
      if (next.done) {
        summary.positionsLeftForLater += next.value.positionsLeftForLater;
        break;
      }
      const claim = next.value;
      if (!worth(claim.quoteMint, claim.amount)) {
        if (claim.waiting) summary.leftToGrow++;
        // Seen through: what it had earned is too little yet, and is left to grow.
        claim.done?.(true);
        continue;
      }
      const sent = await send(claim.purpose, claim.subject, claim.instructions);
      claim.done?.(sent?.outcome === "landed");
    }
  }

  // With the collections on the Ledger, what each graduated coin's Creator is owed is known, and the coin's Graduation
  // Fee (ADR 0015) comes out of it before the sweep, which then takes it along with the platform's own share.
  summary.graduationFees = await withholdGraduationFees(db, connection, ops);

  if (!cfg.treasury) summary.sweep = "not configured";
  else if (await sweep(db, connection, cfg, cfg.treasury, operations, async (...t) => (await send(...t)) !== null)) summary.sweep = "swept";

  const failed = [
    ...summary.sent.filter((s) => s.outcome !== "landed").map((f) => `${f.purpose} ${f.subject}: ${f.outcome}${f.error ? ` (${f.error})` : ""}`),
    ...summary.problems,
  ];
  if (failed.length) throw new JobFailure(failed.join("; "), summary);
  return summary;
}

/**
 * Sweeps the operations wallet into the treasury: its SOL down to the float (plus what every row of the Budget Table
 * but the treasury's has not spent yet, ADR 0019) once it holds more than the threshold above that, and
 * of every other token, the revenue the Ledger shows it collected and has not swept yet. Anything else the wallet holds
 * in that token (a Reward Round's harvested tax, or a Quote Asset payout's pot, say) stays, and so does what Creators
 * are owed and have not been forwarded yet (ADR 0009, less the Graduation Fees withheld out of it, ADR 0015), in SOL or
 * any token, and the SOL that Reward Sales brought in for holders (ADR 0006). Tokens go in batches that fit a transaction.
 */
async function sweep(
  db: Db, connection: Connection, cfg: Config, treasury: PublicKey, operations: Keypair,
  send: (purpose: string, subject: string, ixs: TransactionInstruction[]) => Promise<boolean>,
) {
  const ops = operations.publicKey;
  const creators = await creatorMoney(db);
  // Revenue still in the wallet per token: collected, less what was swept and what has left for Creators (ADR 0011).
  const unswept = await db
    .select({
      mint: ledgerEntries.assetMint,
      amount: sql<string>`sum(case when ${ledgerEntries.kind} = 'sweep' or ${creatorPaid} then -${ledgerEntries.amount} else ${ledgerEntries.amount} end)::text`,
    })
    .from(ledgerEntries)
    // Solana's alone: an EVM chain's revenue is paid to its Admin on that chain, never into the operations wallet (#254).
    .where(and(eq(ledgerEntries.chain, "solana"), or(inArray(ledgerEntries.kind, [...REVENUE_KINDS, "sweep"]), creatorPaid), ne(ledgerEntries.assetMint, WSOL)))
    .groupBy(ledgerEntries.assetMint)
    .orderBy(sql`min(${ledgerEntries.slot})`, ledgerEntries.assetMint);
  const owed = new Map(
    unswept.map((r): [string, bigint] => [r.mint, BigInt(r.amount) - unforwarded(creators, r.mint)]).filter(([, amount]) => amount > 0n),
  );
  const held = await readTokenHoldings(connection, ops, [...owed.keys()].map((m) => new PublicKey(m)));
  const tokens = held
    .map((t) => ({ ...t, amount: t.amount < owed.get(t.mint.toBase58())! ? t.amount : owed.get(t.mint.toBase58())! }))
    .filter((t) => t.amount > 0n);
  // SOL the Budget Table's spending rows (the Burn, the Flywheel, a trader program once it has a share) have not spent
  // yet stays behind, on top of the float, and so do SOL owed to Creators and the SOL that Reward Sales brought in.
  const keep = cfg.sweepFloatLamports + (await reservedLamports(db)) + unforwarded(creators, WSOL) + (await rewardPotLamports(db));
  const balance = BigInt(await connection.getBalance(ops, "confirmed"));
  const lamports = balance > cfg.sweepThresholdLamports + keep - cfg.sweepFloatLamports ? balance - keep : 0n;
  if (lamports === 0n && tokens.length === 0) return false;
  // SOL goes with the first batch of tokens. A token takes two instructions (open the treasury's account, transfer), and
  // four of them fit a transaction with room to spare.
  const batches = tokens.length ? Array.from({ length: Math.ceil(tokens.length / 4) }, (_, i) => tokens.slice(i * 4, i * 4 + 4)) : [[]];
  let sent = false;
  for (const [i, batch] of batches.entries())
    sent = (await send("sweep", treasury.toBase58(), sweepInstructions(ops, treasury, i === 0 ? lamports : 0n, batch))) || sent;
  return sent;
}

const POLL_MS = 400;

/**
 * Signs, writes down, sends and waits for one transaction, then records what it moved. A transaction that is rejected
 * before it reaches the chain is marked failed; one that never lands before its blockhash expires, expired.
 */
async function sendAndRecord(
  db: Db, connection: Connection, ctx: RevenueContext, signer: Keypair,
  t: { purpose: string; subject: string; instructions: TransactionInstruction[] },
): Promise<Sent> {
  const tx = await signedTransaction(connection, signer, t.instructions);
  const base = { purpose: t.purpose, subject: t.subject, signature: tx.signature };
  // The same instructions on the same blockhash sign to the same signature: a run right after a failed one meets its
  // own earlier transaction here, and settles that one instead of writing it twice.
  const written = await db
    .insert(jobTransactions)
    .values({ ...base, job: JOB, lastValidBlockHeight: tx.lastValidBlockHeight })
    .onConflictDoNothing()
    .returning({ signature: jobTransactions.signature });
  if (written.length === 0) await db.update(jobTransactions).set({ status: "pending", error: null, resolvedAt: null }).where(eq(jobTransactions.signature, tx.signature));
  try {
    await connection.sendRawTransaction(tx.serialized, { preflightCommitment: "confirmed" });
  } catch (e) {
    // Only a transaction the node refused (its preflight failed) is known not to have gone out. Anything else, such as
    // a dropped connection after the node took it, may still land, so it stays pending for the next run to settle.
    if (!(e instanceof SendTransactionError)) throw e;
    const error = e.message;
    await resolve(db, tx.signature, "failed", error);
    return { ...base, outcome: "failed", entries: 0, error };
  }
  for (;;) {
    const settled = await settle(db, connection, ctx, { signature: tx.signature, lastValidBlockHeight: tx.lastValidBlockHeight });
    if (settled) return { ...base, outcome: settled.outcome, entries: settled.entries, ...(settled.error ? { error: settled.error } : {}) };
    await new Promise((r) => setTimeout(r, POLL_MS));
  }
}

/** Settles every transaction earlier runs left pending; returns what it settled and the subjects still in flight. */
async function settlePending(db: Db, connection: Connection, ctx: RevenueContext) {
  const pending = await db.select().from(jobTransactions).where(and(eq(jobTransactions.job, JOB), eq(jobTransactions.status, "pending")));
  const settled: CollectorSummary["settled"] = [];
  const busy = new Set<string>();
  for (const p of pending) {
    const s = await settle(db, connection, ctx, p);
    if (s) settled.push({ signature: p.signature, outcome: s.outcome, entries: s.entries });
    else busy.add(p.subject);
  }
  return { settled, busy };
}

/**
 * Where one sent transaction stands: landed (and recorded on the Ledger), failed on-chain, expired unlanded, or null while
 * it may still land.
 */
async function settle(db: Db, connection: Connection, ctx: RevenueContext, t: { signature: string; lastValidBlockHeight: number }) {
  const { value: [status] } = await connection.getSignatureStatuses([t.signature], { searchTransactionHistory: true });
  if (status?.err) {
    const error = JSON.stringify(status.err);
    await resolve(db, t.signature, "failed", error);
    return { outcome: "failed" as const, entries: 0, error };
  }
  if (status?.confirmationStatus === "confirmed" || status?.confirmationStatus === "finalized") {
    const raw = await fetchRawTransaction(connection.rpcEndpoint, t.signature);
    if (!raw) return null;
    const entries = await recordRevenue(db, ctx, raw);
    await resolve(db, t.signature, "landed");
    return { outcome: "landed" as const, entries };
  }
  if (!status && (await connection.getBlockHeight("confirmed")) > t.lastValidBlockHeight) {
    await resolve(db, t.signature, "expired");
    return { outcome: "expired" as const, entries: 0 };
  }
  return null;
}

async function resolve(db: Db, signature: string, status: "landed" | "failed" | "expired", error?: string) {
  await db.update(jobTransactions).set({ status, error: error ?? null, resolvedAt: sql`now()` }).where(eq(jobTransactions.signature, signature));
}
