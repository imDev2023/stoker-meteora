// A coin's promise: nobody can ever change its tax. This job has each coin's venue make its tax final (`Venue.lockTax`)
// and records it, from the moment the venue says a tax can be final (`Venue.taxFinalFrom`). On LaunchLab the program's
// own authority holds the coin's transfer-fee-config authority until Graduation, the migration hands it to our operations
// wallet, and the wallet gives it up for good here once the Graduation is indexed (`venues/launchlab/tax.ts`). On
// Meteora a config of ours creates the coin with nobody able to change its tax, so there is nothing to give up: the job
// reads the mint and records the launch itself as the transaction that fixed it (`venues/meteora/tax.ts`, ADR 0031).
import { Connection, PublicKey, type Keypair } from "@solana/web3.js";
import { and, eq, inArray, isNotNull, isNull, or, sql } from "drizzle-orm";
import { graduations, launches, operatorAlerts, type Db } from "@launchpad/db";
import type { Config } from "./env";
import { allVenues, venueOf } from "./venues";

export type RewardTaxLock = {
  /** Coins whose tax authority the operations wallet gave up in this run, with the transaction. */
  locked: { mint: string; signature: string }[];
  /** Coins whose tax authority was already gone: final as of their launch or their Graduation, by their venue. */
  alreadyLocked: string[];
  /** Coins whose tax authority is held by someone else, which the operator is alerted about until a later run finds the tax final. */
  unexpected: string[];
};

/**
 * Records as final the tax of every coin whose venue says it can be by now and that is not recorded yet: a graduated
 * coin anywhere, and a coin from its launch where the venue fixes a tax at launch. Idempotent: it reads each mint's
 * authority from the chain, so a run that dies after sending finds the authority gone next time and records it.
 */
export async function lockRewardTaxes(db: Db, cfg: Config, operations: Keypair): Promise<RewardTaxLock> {
  const result: RewardTaxLock = { locked: [], alreadyLocked: [], unexpected: [] };
  const fromLaunch = allVenues().filter((v) => v.taxFinalFrom === "launch").map((v) => v.name);
  const due = await db
    .select({ mint: launches.mint, symbol: launches.symbol, venue: launches.venue, createdSignature: launches.createdSignature, graduatedSignature: graduations.signature })
    .from(launches)
    .leftJoin(graduations, eq(graduations.mint, launches.mint))
    // Solana's coins alone: an EVM coin's tax is fixed in its hook's terms from launch, with nothing to lock (#245).
    .where(and(
      eq(launches.chain, "solana"), isNotNull(launches.rewardTaxBps), isNull(launches.rewardTaxLockedSignature),
      or(isNotNull(graduations.mint), fromLaunch.length ? inArray(launches.venue, fromLaunch) : undefined),
    ));
  if (due.length === 0) return result;
  const connection = new Connection(cfg.rpcUrl, "confirmed");
  for (const coin of due) {
    // What "final" takes is the coin's venue's (`Venue.lockTax`): on LaunchLab, giving up the authority the migration
    // handed us; on a venue that fixes the tax at launch, nothing but the chain's own word that it did.
    const venue = venueOf(coin.venue);
    const fixedAtLaunch = venue.taxFinalFrom === "launch";
    const locked = await venue.lockTax({ db, cfg, connection }, operations, new PublicKey(coin.mint));
    if ("alreadyLocked" in locked) {
      // The transaction that fixed it: the launch where the venue creates the coin so, the Graduation otherwise.
      await record(db, coin.mint, fixedAtLaunch ? coin.createdSignature : coin.graduatedSignature!);
      result.alreadyLocked.push(coin.mint);
      continue;
    }
    if ("heldBy" in locked) {
      const holder = locked.heldBy.toBase58();
      await db
        .insert(operatorAlerts)
        .values({
          kind: "reward_tax_unlocked",
          subject: coin.mint,
          message: fixedAtLaunch
            ? `${coin.symbol} (${coin.mint}) launched on a venue that fixes a coin's tax at launch, but the authority over its tax is ${holder}, so its tax is not final.`
            : `${coin.symbol} (${coin.mint}) graduated but its Reward Tax authority is ${holder}, not the operations wallet, so it cannot be locked.`,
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
