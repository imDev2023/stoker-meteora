// The one locked position a graduated coin's whole liquidity is (ADR 0031). Graduation mints it to the config's fee
// claimer, the platform's wallet, and locks it for good; every later addition joins it, so a coin never has a second.
// The position belongs to an NFT whose mint is a key made for the Graduation's own transaction, by our keeper or by
// Meteora's, so it cannot be derived: it is read once from that transaction and kept (`fee_keys`, which LaunchLab's
// Fee Keys share: a row is a locked position and what collects its fees).
import { PublicKey } from "@solana/web3.js";
import { eq } from "drizzle-orm";
import { decodeMeteoraTransaction, meteoraPdas, type MeteoraGraduation } from "@launchpad/chain/meteora";
import { feeKeys } from "@launchpad/db";
import { fetchRawTransaction } from "../../transactions";
import type { VenueContext } from "../venue";

/** A coin's locked position: the mint of the NFT it belongs to, and the position's own account. */
export type LockedPositionKeys = { nftMint: PublicKey; position: PublicKey };

/**
 * The locked position of the graduated pool at `pool`, which the Graduation in `signature` made. Null when that
 * transaction is not served yet, or gave the position to another wallet than ours, which a config of ours never does.
 */
export async function lockedPosition(
  { db, cfg }: Pick<VenueContext, "db" | "cfg">, operationsWallet: PublicKey, graduated: { pool: string; signature: string },
): Promise<LockedPositionKeys | null> {
  const [known] = await db.select({ nftMint: feeKeys.nftMint, position: feeKeys.lockedLiquidity }).from(feeKeys).where(eq(feeKeys.pool, graduated.pool)).limit(1);
  if (known) return { nftMint: new PublicKey(known.nftMint), position: new PublicKey(known.position) };
  const raw = await fetchRawTransaction(cfg.rpcUrl, graduated.signature);
  const made = raw && decodeMeteoraTransaction(raw).find((e): e is MeteoraGraduation => e.kind === "meteora_graduated" && e.pool.toBase58() === graduated.pool);
  if (!made || !made.positionOwner?.equals(operationsWallet)) return null;
  await db
    .insert(feeKeys)
    .values({
      nftMint: made.positionNftMint.toBase58(), nftAccount: meteoraPdas.damm.positionNftAccount(made.positionNftMint).toBase58(),
      lockedLiquidity: made.position.toBase58(), pool: graduated.pool,
    })
    .onConflictDoNothing();
  return { nftMint: made.positionNftMint, position: made.position };
}
