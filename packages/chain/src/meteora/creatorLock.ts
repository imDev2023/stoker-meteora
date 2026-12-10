// A Creator Lock on Meteora (ADR 0031, amending ADR 0023): DBC's locked vesting. The lock is the config's: its coins
// stay in the curve's vault, out of the sale, until Graduation, whose first step (`create_locker`) moves them into an
// escrow of the Locker (Jupiter Lock) in the Creator's name. The escrow keeps the schedule and every claim, and the
// Creator's own wallet claims from it. Everything here is pure: an account's bytes in, an instruction out.
import BN from "bn.js";
import type { PublicKey, TransactionInstruction } from "@solana/web3.js";
import { ASSOCIATED_TOKEN_PROGRAM_ID, createAssociatedTokenAccountIdempotentInstruction, getAssociatedTokenAddressSync } from "@solana/spl-token";
import type { PoolConfig } from "@meteora-ag/dynamic-bonding-curve-sdk";
import type { Escrow } from "@meteora-ag/met-lock-sdk";
import type { CurveKeys } from "./instructions";
import { programInstruction } from "./ix";
import { meteoraPdas } from "./pda";
import { lockerProgram } from "./programs";

/** The Locker's escrow of a Creator Lock: who may claim it, its schedule, and what has been claimed. */
export type LockEscrow = Escrow;

export const decodeLockEscrow = (data: Buffer): LockEscrow => lockerProgram().coder.accounts.decode("vestingEscrow", data);

/** A lock's schedule as the Locker counts it: an amount free at the cliff, then an amount each period for a number of periods. */
type Schedule = Pick<LockEscrow, "cliffUnlockAmount" | "amountPerPeriod" | "numberOfPeriod">;

/** The coins a schedule locks in all, raw units. */
export const lockedAmount = (s: Schedule): BN => s.cliffUnlockAmount.add(s.amountPerPeriod.mul(s.numberOfPeriod));

/**
 * The Creator Lock a config holds, or null for a config with none: the coins it keeps out of the curve's sale, and how
 * long after the escrow is made the whole of them is free. A config of ours writes a lock released whole at its cliff
 * as the amount less one raw unit at the cliff and the last unit one second later (DBC refuses a lock with no period),
 * so the whole lock is free `releaseSeconds` after the escrow is made, one second after `cliffSeconds`.
 */
export function configCreatorLock(config: PoolConfig): { amount: BN; cliffSeconds: number; releaseSeconds: number } | null {
  const v = config.lockedVestingConfig;
  const amount = lockedAmount(v);
  if (amount.isZero()) return null;
  const cliffSeconds = v.cliffDurationFromMigrationTime.toNumber();
  return { amount, cliffSeconds, releaseSeconds: cliffSeconds + v.frequency.mul(v.numberOfPeriod).toNumber() };
}

/** When the last coin of an escrow is free, in Unix seconds: its cliff's end and every period after it. */
export const lockReleasedAt = (e: Pick<LockEscrow, "cliffTime" | "frequency" | "numberOfPeriod">): number => e.cliffTime.add(e.frequency.mul(e.numberOfPeriod)).toNumber();

/**
 * How many of an escrow's coins have unlocked at `now` (Unix seconds), as the Locker counts them: none before the cliff
 * ends, then the cliff's amount and one period's amount for every whole period gone by, up to all of them. What a claim
 * pays is this less what was claimed before.
 */
export function lockUnlockedAt(e: Schedule & Pick<LockEscrow, "cliffTime" | "frequency">, now: number): BN {
  if (now < e.cliffTime.toNumber()) return new BN(0);
  const periods = e.frequency.isZero() ? e.numberOfPeriod : BN.min(new BN(now).sub(e.cliffTime).div(e.frequency), e.numberOfPeriod);
  return e.cliffUnlockAmount.add(periods.mul(e.amountPerPeriod));
}

const U64_MAX = new BN("18446744073709551615");

/**
 * The claim of everything that has unlocked of a coin's Creator Lock: the Locker's `claim_v2`, signed by the escrow's
 * recipient, after opening the recipient's account for the coin when it has none (a Creator who never bought their own
 * coin). It asks for as much as there is, and the Locker pays what has unlocked and was not claimed. A caller decides
 * beforehand whether anything has (`lockUnlockedAt`): what the Locker answers a claim of nothing was not tried.
 */
export function claimCreatorLockInstructions(c: Pick<CurveKeys, "pool" | "baseMint" | "baseTokenProgram">, a: { recipient: PublicKey; payer: PublicKey }): TransactionInstruction[] {
  const recipientToken = getAssociatedTokenAddressSync(c.baseMint, a.recipient, true, c.baseTokenProgram, ASSOCIATED_TOKEN_PROGRAM_ID);
  return [
    createAssociatedTokenAccountIdempotentInstruction(a.payer, recipientToken, a.recipient, c.baseMint, c.baseTokenProgram),
    programInstruction(lockerProgram(), "claimV2", { maxAmount: U64_MAX, remainingAccountsInfo: null }, {
      escrow: meteoraPdas.locker.escrow(c.pool),
      tokenMint: c.baseMint,
      escrowToken: meteoraPdas.locker.escrowCoins(c.pool, c.baseMint, c.baseTokenProgram),
      recipient: a.recipient,
      recipientToken,
      tokenProgram: c.baseTokenProgram,
    }),
  ];
}
