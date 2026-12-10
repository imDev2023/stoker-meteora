// A Reward Launch's promise: nobody can ever change its Reward Tax. Once a coin's Graduation is indexed, this job has
// its venue make the tax final (`Venue.lockTax`) and records it. On LaunchLab the program's own authority holds the
// coin's transfer-fee-config authority until Graduation, the migration hands it to our operations wallet, and the wallet
// gives it up for good here (`venues/launchlab/tax.ts`).
import { Connection, PublicKey, type Keypair } from "@solana/web3.js";
import { and, eq, isNotNull, isNull, sql } from "drizzle-orm";
import { graduations, launches, operatorAlerts, type Db } from "@launchpad/db";
import type { Config } from "./env";
import { venueOf } from "./venues";

export type RewardTaxLock = {
  /** Coins whose tax authority the operations wallet gave up in this run, with the transaction. */
  locked: { mint: string; signature: string }[];
  /** Coins whose tax authority was already gone: locked as of their Graduation. */
  alreadyLocked: string[];
  /** Coins whose tax authority is held by someone else, which the operator is alerted about until a later run finds the tax final. */
  unexpected: string[];
};

/**
 * Locks the Reward Tax of every graduated Reward Launch that isn't locked yet. Idempotent: it reads each mint's
 * authority from the chain, so a run that dies after sending finds the authority gone next time and records it.
 */
export async function lockRewardTaxes(db: Db, cfg: Config, operations: Keypair): Promise<RewardTaxLock> {
  const result: RewardTaxLock = { locked: [], alreadyLocked: [], unexpected: [] };
  const due = await db
    .select({ mint: launches.mint, symbol: launches.symbol, venue: launches.venue, graduatedSignature: graduations.signature })
    .from(launches)
    .innerJoin(graduations, eq(graduations.mint, launches.mint))
    // Solana's coins alone: an EVM coin's tax is fixed in its hook's terms from launch, with nothing to lock (#245).
    .where(and(eq(launches.chain, "solana"), isNotNull(launches.rewardTaxBps), isNull(launches.rewardTaxLockedSignature)));
  if (due.length === 0) return result;
  const connection = new Connection(cfg.rpcUrl, "confirmed");
  for (const coin of due) {
    // What "locked" takes is the coin's venue's (`Venue.lockTax`): on LaunchLab, giving up the authority the migration
    // handed us; on a venue that fixes the tax at launch, nothing.
    const locked = await venueOf(coin.venue).lockTax({ db, cfg, connection }, operations, new PublicKey(coin.mint));
    if ("alreadyLocked" in locked) {
      await record(db, coin.mint, coin.graduatedSignature);
      result.alreadyLocked.push(coin.mint);
      continue;
    }
    if ("heldBy" in locked) {
      await db
        .insert(operatorAlerts)
        .values({
          kind: "reward_tax_unlocked",
          subject: coin.mint,
          message: `${coin.symbol} (${coin.mint}) graduated but its Reward Tax authority is ${locked.heldBy.toBase58()}, not the operations wallet, so it cannot be locked.`,
        })
        .onConflictDoNothing();
      result.unexpected.push(coin.mint);
      continue;
    }
    await record(db, coin.mint, locked.locked);
    result.locked.push({ mint: coin.mint, signature: locked.locked });
  }
  return result;
}

/** Records a coin's tax as final, which ends the alert that someone else held its authority, if one was raised. */
async function record(db: Db, mint: string, signature: string) {
  await db
    .update(launches)
    .set({ rewardTaxLockedSignature: signature, rewardTaxLockedAt: sql`now()` })
    .where(and(eq(launches.mint, mint), isNull(launches.rewardTaxLockedSignature)));
  await db
    .update(operatorAlerts)
    .set({ resolvedAt: sql`now()` })
    .where(and(eq(operatorAlerts.kind, "reward_tax_unlocked"), eq(operatorAlerts.subject, mint), isNull(operatorAlerts.resolvedAt)));
}
