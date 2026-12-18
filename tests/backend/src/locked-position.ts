// The one locked position a graduated coin's whole liquidity is (ADR 0031), read from DAMM v2 itself, for the files that
// add liquidity to a coin's pool: where it stands before and after an addition, every position there is on the pool, and
// what a landed addition must have done to all of them (`expectLocked`).
import { expect } from "vitest";
import { PublicKey } from "@solana/web3.js";
import BN from "bn.js";
import postgres from "postgres";
import { METEORA, decodeGraduatedPool, decodeLockedAddition, decodeMeteoraTransaction, decodePosition, meteoraInstructionName, type MeteoraGraduation } from "@launchpad/chain/meteora";
import { connection, env, rawTransaction } from "./client";

const big = (v: { toString(): string }) => BigInt(v.toString());

/** A graduated coin's pool, and the position its Graduation made: its account, and the NFT that collects its fees. */
export type Graduated = { pool: PublicKey; position: PublicKey; nftMint: PublicKey };

/** What a landed Graduation made, whoever sent it; the position must be the platform's. */
export async function graduatedIn(signature: string): Promise<Graduated> {
  const made = decodeMeteoraTransaction(await rawTransaction(signature)).find((e): e is MeteoraGraduation => e.kind === "meteora_graduated");
  if (!made) throw new Error(`transaction ${signature} is no Graduation`);
  expect(made.positionOwner!.toBase58()).toBe(env().platform.operationsWallet);
  return { pool: made.pool, position: made.position, nftMint: made.positionNftMint };
}

export const poolOf = async (pool: PublicKey) => decodeGraduatedPool((await connection().getAccountInfo(pool, "confirmed"))!.data);

/** A position and its pool as they stand: what is locked for good, what is not, and the pool's whole liquidity. */
export async function standing(g: Graduated) {
  const [position, pool] = [decodePosition((await connection().getAccountInfo(g.position, "confirmed"))!.data), await poolOf(g.pool)];
  return {
    locked: big(position.permanentLockedLiquidity), unlocked: big(position.unlockedLiquidity), vested: big(position.vestedLiquidity),
    poolLocked: big(pool.permanentLockLiquidity), poolLiquidity: big(pool.liquidity),
  };
}

/** Every position on a pool, anybody's, read from DAMM v2 itself: a position's account names its pool right after its discriminator. */
async function positionsOn(pool: PublicKey) {
  const accounts = await connection().getProgramAccounts(METEORA.dammV2, { commitment: "confirmed", filters: [{ memcmp: { offset: 8, bytes: pool.toBase58() } }] });
  return accounts.flatMap(({ pubkey, account }) => {
    try {
      return decodePosition(account.data).pool.equals(pool) ? [pubkey.toBase58()] : [];
    } catch {
      return [];
    }
  });
}

/** The DAMM v2 instructions a landed transaction sent, by name and in order, each with its data. */
export async function dammInstructions(signature: string) {
  const tx = await connection().getTransaction(signature, { commitment: "confirmed", maxSupportedTransactionVersion: 0 });
  if (!tx) throw new Error(`transaction ${signature} is not served`);
  const message = tx.transaction.message;
  // An addition names every account itself: it uses no lookup table.
  expect(message.addressTableLookups).toEqual([]);
  return message.compiledInstructions
    .filter((ix) => message.staticAccountKeys[ix.programIdIndex]!.equals(METEORA.dammV2))
    .map((ix) => Buffer.from(ix.data))
    .map((data) => ({ name: meteoraInstructionName(METEORA.dammV2, data), data }));
}

/** The chain's clock, which a pool's fee and its opening are judged by. */
export const chainNow = async () => new BN((await connection().getBlockTime(await connection().getSlot("confirmed"))) ?? Math.floor(Date.now() / 1000));

/** The positions on record for a pool, which are the ones the Fee Collector collects from. */
async function recorded(pool: PublicKey) {
  const db = postgres(env().databaseUrl, { max: 1, onnotice: () => {} });
  try {
    return [...(await db<{ nft_mint: string; locked_liquidity: string }[]>`select nft_mint, locked_liquidity from fee_keys where pool = ${pool.toBase58()}`)];
  } finally {
    await db.end();
  }
}

/**
 * What every landed addition must have done: raised the position's permanently locked liquidity and the pool's by
 * exactly `liquidity`, in one transaction that added and locked that much and left nothing unlocked, to the coin's one
 * position, which is still the only one on its pool and the only one on record.
 */
export async function expectLocked(signature: string, g: Graduated, before: Awaited<ReturnType<typeof standing>>, liquidity: bigint) {
  const after = await standing(g);
  expect(liquidity).toBeGreaterThan(0n);
  expect(after.locked - before.locked).toBe(liquidity);
  expect(after.poolLocked - before.poolLocked).toBe(liquidity);
  expect(after.poolLiquidity - before.poolLiquidity).toBe(liquidity);
  expect([after.unlocked, after.vested]).toEqual([0n, 0n]);
  // The whole of what the pool holds locked is this one position's.
  expect(after.poolLocked).toBe(after.locked);
  const did = decodeLockedAddition(await rawTransaction(signature), g.pool)!;
  expect(did.position.equals(g.position) && did.positionNftMint.equals(g.nftMint)).toBe(true);
  expect([big(did.liquidity), big(did.locked), big(did.totalLocked)]).toEqual([liquidity, liquidity, after.locked]);
  // The addition, then its lock, in the one transaction.
  expect((await dammInstructions(signature)).map((ix) => ix.name).filter((name) => name !== "swap2")).toEqual(["addLiquidity", "permanentLockPosition"]);
  expect(await positionsOn(g.pool)).toEqual([g.position.toBase58()]);
  expect(await recorded(g.pool)).toEqual([{ nft_mint: g.nftMint.toBase58(), locked_liquidity: g.position.toBase58() }]);
}
