// A Creator Lock on LaunchLab (ADR 0023): the curve keeps the schedule and every claim, so nothing is stored.
import { PublicKey } from "@solana/web3.js";
import { prepareCreatorLockClaim as buildClaim, readCreatorLock, unlockedAmount, unlockEndsAt } from "@launchpad/chain";
import type { CoinRef, CreatorLockRead, VenueContext } from "../venue";

/** The lock the curve holds, and `wallet`'s share of it; null when the curve holds none. */
export async function creatorLock({ cfg, connection }: VenueContext, coin: CoinRef, wallet: PublicKey): Promise<CreatorLockRead | null> {
  const lock = await readCreatorLock(connection, cfg.launchlab, new PublicKey(coin.pool), wallet);
  if (!lock) return null;
  return {
    status: lock.status,
    lockedAmount: lock.lockedAmount,
    unlockStartsAt: lock.unlockStartsAt,
    unlockEndsAt: unlockEndsAt(lock),
    share: lock.share && { amount: lock.share.amount, claimed: lock.share.claimed, unlockedAt: (now) => unlockedAmount(lock.share!.amount, lock, now) },
  };
}

/** LaunchLab's `claim_vested_token`, for the wallet that holds a share of the lock to sign. */
export const prepareCreatorLockClaim = ({ cfg, connection }: VenueContext, coin: CoinRef, wallet: PublicKey) =>
  buildClaim(connection, { program: cfg.launchlab, pool: new PublicKey(coin.pool), wallet });
