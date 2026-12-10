// Every transaction the Burn and the Flywheel sign is written down before it is sent (stoker-meteora #31), as every
// other job's that moves money is: a row of `job_transactions` with its signature and the last block it can land in.
// A run that dies between the send and the Ledger write leaves that row for the next run, which settles it first: a
// transaction that landed gets its Ledger entries, once, and one that failed or expired is closed. Until then the SOL it
// spent would be missing from the Ledger, the row's remainder too high by it, and the next run would spend it again.
import { SendTransactionError, type Connection } from "@solana/web3.js";
import { and, asc, eq, sql } from "drizzle-orm";
import { jobTransactions, type Db } from "@launchpad/db";
import { LIQUIDITY_KIND } from "./kinds";

/** The job these rows are written under, which is the job's own name. */
export const BURN_JOB = "burn";
const POLL_MS = 400;

/** What a transaction of the job spends on, which is the Ledger kind its entries are recorded under. */
export type SpendPurpose = "burn" | "flywheel" | (typeof LIQUIDITY_KIND)[keyof typeof LIQUIDITY_KIND];

/** What settling a liquidity addition needs beyond its coin, written down with it: the pool, and the locked position it went to. */
export type AdditionDetail = { pool: string; feeKey: string; lockedLiquidity: string };

/** A transaction as it was written down: `subject` is the coin's mint. */
export type WrittenSpend = { signature: string; purpose: SpendPurpose; subject: string; lastValidBlockHeight: number; detail: AdditionDetail | null };

type Signed = { serialized: Uint8Array; signature: string; lastValidBlockHeight: number };

async function resolve(db: Db, signature: string, status: "landed" | "failed" | "expired", error?: string) {
  await db.update(jobTransactions).set({ status, error: error ?? null, resolvedAt: sql`now()` }).where(eq(jobTransactions.signature, signature));
}

/** Where a sent transaction stands on the chain: landed, failed there, expired unlanded, or still able to land. */
async function stateOf(connection: Connection, t: { signature: string; lastValidBlockHeight: number }) {
  const { value: [status] } = await connection.getSignatureStatuses([t.signature], { searchTransactionHistory: true });
  if (status?.err) return { state: "failed" as const, error: JSON.stringify(status.err) };
  if (status?.confirmationStatus === "confirmed" || status?.confirmationStatus === "finalized") return { state: "landed" as const };
  if ((await connection.getBlockHeight("confirmed")) > t.lastValidBlockHeight) return { state: "expired" as const };
  return { state: "pending" as const };
}

/**
 * Writes a signed transaction down, sends it and waits for it: `record` puts a landed one on the Ledger, and only then
 * is its row closed. Throws when the node refuses it, when it fails on-chain or when it expires unlanded, each with its
 * row closed; anything else that goes wrong (a send that may have gone out, a Ledger write that failed, the run dying)
 * leaves the row pending for `settleSpends`.
 */
export async function sendWritten<T>(
  db: Db, connection: Connection, tx: Signed, spend: Pick<WrittenSpend, "purpose" | "subject" | "detail">, what: string, record: () => Promise<T>,
): Promise<T> {
  await db
    .insert(jobTransactions)
    .values({ signature: tx.signature, job: BURN_JOB, purpose: spend.purpose, subject: spend.subject, detail: spend.detail, lastValidBlockHeight: tx.lastValidBlockHeight })
    .onConflictDoNothing();
  try {
    await connection.sendRawTransaction(tx.serialized, { preflightCommitment: "confirmed" });
  } catch (e) {
    // Only a transaction the node refused is known not to have gone out; anything else may still land and stays pending.
    if (!(e instanceof SendTransactionError)) throw e;
    await resolve(db, tx.signature, "failed", e.message);
    throw e;
  }
  for (;;) {
    const at = await stateOf(connection, tx);
    if (at.state === "landed") {
      const recorded = await record();
      await resolve(db, tx.signature, "landed");
      return recorded;
    }
    if (at.state === "failed") {
      await resolve(db, tx.signature, "failed", at.error);
      throw new Error(`${what} failed on-chain: ${at.error}`);
    }
    if (at.state === "expired") {
      await resolve(db, tx.signature, "expired");
      throw new Error(`${what} expired unlanded`);
    }
    await new Promise((r) => setTimeout(r, POLL_MS));
  }
}

/** One transaction an earlier run left, as this run settled it. */
export type SettledSpend = { signature: string; purpose: SpendPurpose; mint: string; outcome: "landed" | "failed" | "expired" };

/**
 * Settles every transaction an earlier run wrote down and did not close, oldest first, before this run reads a budget:
 * `record` puts a landed one on the Ledger (writing nothing twice: the Ledger's key is the signature). Answers what it
 * settled and what may still land, which this run must not spend around: its SOL is not on the Ledger yet.
 */
export async function settleSpends(db: Db, connection: Connection, record: (spend: WrittenSpend) => Promise<void>) {
  const pending = await db
    .select()
    .from(jobTransactions)
    .where(and(eq(jobTransactions.job, BURN_JOB), eq(jobTransactions.chain, "solana"), eq(jobTransactions.status, "pending")))
    .orderBy(asc(jobTransactions.createdAt));
  const settled: SettledSpend[] = [];
  const inFlight: WrittenSpend[] = [];
  const problems: string[] = [];
  for (const row of pending) {
    const spend: WrittenSpend = {
      signature: row.signature, purpose: row.purpose as SpendPurpose, subject: row.subject, lastValidBlockHeight: row.lastValidBlockHeight,
      detail: (row.detail as AdditionDetail | null) ?? null,
    };
    try {
      const at = await stateOf(connection, spend);
      if (at.state === "pending") {
        inFlight.push(spend);
        continue;
      }
      if (at.state === "landed") await record(spend);
      await resolve(db, spend.signature, at.state, at.state === "failed" ? at.error : undefined);
      settled.push({ signature: spend.signature, purpose: spend.purpose, mint: spend.subject, outcome: at.state });
    } catch (e) {
      // Landed and not recorded: its spend is still missing from the Ledger, so its budget waits like one in flight.
      inFlight.push(spend);
      problems.push(`settling ${spend.purpose} ${spend.signature}: ${(e as Error).message}`);
    }
  }
  return { settled, inFlight, problems };
}
