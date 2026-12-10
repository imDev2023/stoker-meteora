// What the platform collects on LaunchLab and CPMM, as the Fee Collector claims it:
// - the Platform Fee vault of every Quote Asset our Launches trade against;
// - the creator fee of every pool our Launches graduated into, where our platform is the pool creator;
// - the LP fees of the locked positions the operations wallet holds the Fee Keys of, a bounded number of them a run:
//   those whose pool has traded since the run last looked at them.
import { PublicKey, type Connection } from "@solana/web3.js";
import { getAssociatedTokenAddressSync } from "@solana/spl-token";
import { and, eq, inArray, isNotNull, sql } from "drizzle-orm";
import {
  decodeRevenue as decode, feeKeyInstructions, findFeeKeys, platformFeeClaimInstructions, poolCreatorFeeInstructions, readPlatformFeeVaults, readPoolKeys,
  simulateFeeKeyCollection, type FeeKey, type PoolKeys, type RawTransaction, type RevenueContext,
} from "@launchpad/chain";
import { creatorBuybacks, feeKeys, graduations, launchMarkets, launches, ledgerEntries, type Db } from "@launchpad/db";
import { LIQUIDITY_KIND } from "../../burn/kinds";
import type { Config } from "../../env";
import type { FeeClaim, RevenueMovement, VenueContext } from "../venue";

/**
 * How many locked positions one run looks at. A pool has the position its migration locked and one more for every
 * liquidity addition (ADR 0011), and a look costs a simulation and, when there is something worth collecting, a
 * transaction. The run takes the positions it has not looked at for longest, so however many there are, its work stays
 * within a Cron Trigger's time and a Worker's subrequests, and every position has its turn.
 */
const FEE_KEY_POSITIONS_PER_RUN = 25;

function revenueContext(cfg: Config, operationsWallet: PublicKey): RevenueContext {
  return {
    programs: { launchlab: cfg.launchlab, cpmm: cfg.cpmm, lock: cfg.lock },
    platformConfig: cfg.platformConfig,
    operationsWallet,
    treasury: cfg.treasury,
  };
}

/** The platform revenue a confirmed transaction moved: a Platform Fee claim, a pool creator fee, a Fee Key collection, a sweep. */
export function decodeRevenue(cfg: Config, operationsWallet: PublicKey, tx: RawTransaction): RevenueMovement[] {
  return decode(tx, revenueContext(cfg, operationsWallet));
}

/** The pool's Quote Asset side: its position in the pool, its mint and the creator fee waiting on it. */
function quoteSide(pool: PoolKeys, quoteOf: Map<string, string>) {
  const mint = quoteOf.get(pool.address.toBase58())!;
  const index = pool.tokens[0].mint.toBase58() === mint ? 0 : 1;
  return { index, mint, fee: BigInt(pool.creatorFees[index].toString()) };
}

/** Every claim with something waiting, in the Fee Collector's order: Platform Fee vaults, pool creator fees, Fee Keys. */
export async function* feeClaims({ db, cfg, connection }: VenueContext, ops: PublicKey, problems: string[]): AsyncGenerator<FeeClaim, { positionsLeftForLater: number }> {
  const programs = revenueContext(cfg, ops).programs;

  // The Platform Fee: one vault per Quote Asset, shared by every Launch against it.
  // LaunchLab's Launches alone: an EVM chain's coins pay their fees into its hook, never a LaunchLab vault (#252).
  const quoteMints = (await db.selectDistinct({ mint: launches.quoteMint }).from(launches).where(and(eq(launches.chain, "solana"), eq(launches.venue, "launchlab"))).orderBy(launches.quoteMint))
    .map((r) => new PublicKey(r.mint));
  for (const v of await readPlatformFeeVaults(connection, cfg.launchlab, cfg.platformConfig, quoteMints)) {
    if (v.balance === 0n) continue;
    yield {
      purpose: "platform_fee", subject: v.vault.toBase58(), quoteMint: v.quoteMint.toBase58(), amount: v.balance, waiting: true,
      instructions: platformFeeClaimInstructions({
        program: cfg.launchlab, platformConfig: cfg.platformConfig, feeWallet: ops, quoteMint: v.quoteMint, quoteTokenProgram: v.quoteTokenProgram,
      }),
    };
  }

  // After Graduation: each pool's creator fee, and the LP fees of its locked positions.
  const graduated = await db
    .select({ pool: graduations.pool, quoteMint: launches.quoteMint })
    .from(graduations)
    .innerJoin(launches, eq(launches.mint, graduations.mint))
    // LaunchLab's coins alone (#252): an EVM chain's are its own jobs' (#254).
    .where(and(eq(launches.chain, "solana"), eq(launches.venue, "launchlab")))
    .orderBy(graduations.slot, graduations.pool);
  const quoteOf = new Map(graduated.map((g) => [g.pool, g.quoteMint]));
  const pools = await readPoolKeys(connection, graduated.map((g) => new PublicKey(g.pool)));
  for (const pool of pools) {
    if (!pool.creator.equals(ops) || pool.creatorFees.every((f) => f.isZero())) continue;
    yield {
      purpose: "pool_fee", subject: pool.address.toBase58(), quoteMint: quoteOf.get(pool.address.toBase58())!, amount: quoteSide(pool, quoteOf).fee, waiting: true,
      instructions: poolCreatorFeeInstructions(cfg.cpmm, pool, ops),
    };
  }

  await findMigrationFeeKeys(db, connection, cfg, ops);
  const due = await positionsToLookAt(db, FEE_KEY_POSITIONS_PER_RUN);
  const poolAt = new Map(pools.map((p) => [p.address.toBase58(), p]));
  // The positions this run has seen through: what each had earned was collected, or is too little yet and left to grow.
  const seen: string[] = [];
  for (const position of due.positions) {
    const pool = poolAt.get(position.pool);
    if (!pool) {
      problems.push(`fee_key ${position.nftMint}: its pool ${position.pool} is not on the chain`);
      continue;
    }
    const key: FeeKey = {
      nftMint: new PublicKey(position.nftMint), nftAccount: new PublicKey(position.nftAccount), lockedLiquidity: new PublicKey(position.lockedLiquidity),
      pool: pool.address,
    };
    const amounts = await simulateFeeKeyCollection(connection, programs, pool, key, ops).catch((e: Error) => e);
    if (amounts instanceof Error) {
      problems.push(`fee_key ${position.nftMint} of pool ${position.pool}: ${amounts.message}`);
      continue;
    }
    const quote = quoteSide(pool, quoteOf);
    // The subject is the position's own Fee Key, so a collection still in flight holds back that position alone and
    // never the pool's other positions. The Ledger's entries still name the pool as their source.
    yield {
      purpose: "fee_key", subject: position.nftMint, quoteMint: quote.mint, amount: amounts[quote.index]!, waiting: amounts.some((a) => a > 0n),
      instructions: feeKeyInstructions(programs, pool, key, ops),
      done: (seenThrough) => {
        if (seenThrough) seen.push(position.nftMint);
      },
    };
  }
  // A position whose look failed, or whose collection did not land, keeps its place: the next run looks at it again
  // whether or not its pool trades in between. The time written is the one the positions were chosen at, so a trade
  // indexed while the run was at work still counts as new.
  if (seen.length) await db.update(feeKeys).set({ checkedAt: sql`${due.asOf}::timestamptz` }).where(inArray(feeKeys.nftMint, seen));
  return { positionsLeftForLater: due.waiting - due.positions.length };
}

/**
 * Puts on record the Fee Key Raydium's migration minted for each newly graduated pool, found on-chain among what the
 * operations wallet holds: looked up when a graduated pool has no position on record but those our own liquidity
 * additions opened, which are recorded as they land (ADR 0011), and remembered. Any other Fee Key the wallet holds and
 * the records lack is found by the same look.
 */
async function findMigrationFeeKeys(db: Db, connection: Connection, cfg: Config, ops: PublicKey) {
  const [missing] = await db
    .select({ pool: graduations.pool })
    .from(graduations)
    // Our own additions are a Creator's buybacks (ADR 0011) and the Burn's and the Flywheel's (#184), whose locked
    // position is the destination of the coins' entry on the Ledger.
    // LaunchLab's pools alone: an EVM coin's pool has no Fee Key (ADR 0027, #252), and a Meteora coin's locked position
    // is its own venue's to find (`venues/meteora/position.ts`).
    .where(sql`${graduations.chain} = 'solana' and exists (select 1 from ${launches} where ${launches.mint} = ${graduations.mint} and ${launches.venue} = 'launchlab') and not exists (
      select 1 from ${feeKeys} where ${feeKeys.pool} = ${graduations.pool}
        and ${feeKeys.nftMint} not in (select ${creatorBuybacks.feeKey} from ${creatorBuybacks} where ${isNotNull(creatorBuybacks.feeKey)})
        and ${feeKeys.lockedLiquidity} not in (
          select ${ledgerEntries.destination} from ${ledgerEntries}
          where ${inArray(ledgerEntries.kind, Object.values(LIQUIDITY_KIND))} and ${ledgerEntries.eventIndex} = 1))`)
    .limit(1);
  if (!missing) return;
  const known = await db.select({ nftMint: feeKeys.nftMint }).from(feeKeys);
  const found = await findFeeKeys(connection, cfg.lock, ops, new Set(known.map((k) => k.nftMint)));
  if (!found.length) return;
  await db
    .insert(feeKeys)
    .values(found.map((k) => ({
      nftMint: k.nftMint.toBase58(), nftAccount: k.nftAccount.toBase58(), lockedLiquidity: k.lockedLiquidity.toBase58(), pool: k.pool.toBase58(),
    })))
    .onConflictDoNothing();
}

/**
 * The locked positions worth a look, the ones not looked at for longest first and never looked at before those, up to
 * `limit`, with how many are waiting in all. A locked position earns only from swaps, so one is worth a look once its
 * pool has traded and, after that, whenever a trade of its coin has been indexed since the last look: `launch_markets`
 * is touched by every trade the Indexer writes, so no pool's trades are searched. A position opened after its pool's
 * last collection is new here like any other, and is looked at for itself rather than by what the pool's other
 * positions did. `asOf` is the database's clock when they were chosen.
 */
async function positionsToLookAt(db: Db, limit: number) {
  const worthALook = and(
    // LaunchLab's positions alone: the table also holds the locked position of every coin that graduated on Meteora.
    sql`exists (select 1 from ${launches} where ${launches.mint} = ${graduations.mint} and ${launches.venue} = 'launchlab')`,
    isNotNull(graduations.priceSlot),
    sql`(${feeKeys.checkedAt} is null or ${launchMarkets.updatedAt} > ${feeKeys.checkedAt})`,
  );
  const [positions, [all]] = await Promise.all([
    db
      .select({ nftMint: feeKeys.nftMint, nftAccount: feeKeys.nftAccount, lockedLiquidity: feeKeys.lockedLiquidity, pool: feeKeys.pool })
      .from(feeKeys)
      .innerJoin(graduations, eq(graduations.pool, feeKeys.pool))
      .innerJoin(launchMarkets, eq(launchMarkets.mint, graduations.mint))
      .where(worthALook)
      .orderBy(sql`${feeKeys.checkedAt} asc nulls first`, feeKeys.foundAt, feeKeys.nftMint)
      .limit(limit),
    db
      .select({ waiting: sql<number>`count(*)::int`, asOf: sql<string>`now()::text` })
      .from(feeKeys)
      .innerJoin(graduations, eq(graduations.pool, feeKeys.pool))
      .innerJoin(launchMarkets, eq(launchMarkets.mint, graduations.mint))
      .where(worthALook),
  ]);
  return { positions, waiting: all!.waiting, asOf: all!.asOf };
}

/**
 * Puts a locked position on record, so the Fee Collector collects its fees from its next run. The lock put the Fee
 * Key's NFT in the wallet's associated account of it. The Fee Collector may have found the key on-chain already, so a
 * second registration changes nothing.
 */
export async function recordPosition({ db }: Pick<VenueContext, "db">, operationsWallet: PublicKey, position: { feeKey: string; lockedLiquidity: string; pool: string }) {
  const nftAccount = getAssociatedTokenAddressSync(new PublicKey(position.feeKey), operationsWallet, true);
  await db
    .insert(feeKeys)
    .values({ nftMint: position.feeKey, nftAccount: nftAccount.toBase58(), lockedLiquidity: position.lockedLiquidity, pool: position.pool })
    .onConflictDoNothing();
}
