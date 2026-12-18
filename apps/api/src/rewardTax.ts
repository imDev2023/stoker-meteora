// A coin's promise: nobody can ever change its tax. A launch config of ours creates a taxed coin with nobody able to change
// its transfer fee (ADR 0031), so there is nothing to give up; this job reads each coin's own mint to see that the chain
// agrees (`Venue.taxAuthority`) and records the launch as the transaction that fixed the tax.
import { Connection, PublicKey } from "@solana/web3.js";
import { and, eq, isNotNull, isNull, sql } from "drizzle-orm";
import { launches, operatorAlerts, type Db } from "@launchpad/db";
import type { Config } from "./env";
import { venueOf } from "./venues";

export type RewardTaxLock = {
  /** Coins whose mint was read in this run and whose tax nobody can change, now recorded as final since their launch. */
  final: string[];
  /** Coins whose tax some key can still change, which the operator is alerted about until a later run finds the tax final. */
  unexpected: string[];
};

/**
 * Records as final the tax of every coin whose mint says so and that is not recorded yet. Idempotent: it reads each
 * mint's authority from the chain and sends nothing.
 */
export async function lockRewardTaxes(db: Db, cfg: Config): Promise<RewardTaxLock> {
  const result: RewardTaxLock = { final: [], unexpected: [] };
  const due = await db
    .select({ mint: launches.mint, symbol: launches.symbol, venue: launches.venue, createdSignature: launches.createdSignature })
    .from(launches)
    // Solana's coins alone: an EVM coin's tax is fixed in its hook's terms from launch, with nothing to read (#245).
    .where(and(eq(launches.chain, "solana"), isNotNull(launches.rewardTaxBps), isNull(launches.rewardTaxLockedSignature)));
  if (due.length === 0) return result;
  const connection = new Connection(cfg.rpcUrl, "confirmed");
  for (const coin of due) {
    const holder = await venueOf(coin.venue).taxAuthority(connection, new PublicKey(coin.mint));
    if (holder === null) {
      await record(db, coin.mint, coin.createdSignature);
      result.final.push(coin.mint);
      continue;
    }
    await db
      .insert(operatorAlerts)
      .values({
        kind: "reward_tax_unlocked",
        subject: coin.mint,
        message: `${coin.symbol} (${coin.mint}) launched on a venue that fixes a coin's tax at launch, but the authority over its tax is ${holder.toBase58()}, so its tax is not final.`,
      })
      .onConflictDoNothing();
    result.unexpected.push(coin.mint);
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
