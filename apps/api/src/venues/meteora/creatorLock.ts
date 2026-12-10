// The Creator Lock on Meteora (ADR 0031, amending ADR 0023; stoker-meteora #13): a standard coin's lock is DBC's locked
// vesting. A lock is its config's, so a launch asks for a step, never a range, and a coin with a tax has none (DBC
// refuses the two together). The coins stay in the curve's vault, out of the sale, until Graduation, whose first step
// moves them into an escrow of the Locker (Jupiter Lock) in the Creator's name; the Creator's own wallet claims them
// there once the lock is released. `docs/features/creator-lock.md` is the record.
import { ComputeBudgetProgram, PublicKey } from "@solana/web3.js";
import { TOKEN_2022_PROGRAM_ID, TOKEN_PROGRAM_ID } from "@solana/spl-token";
import BN from "bn.js";
import { HTTPException } from "hono/http-exception";
import { unsignedTransaction } from "@launchpad/chain";
import {
  claimCreatorLockInstructions, configCreatorLock, CREATOR_LOCK_STEPS, curveStatus, decodeCurve, decodeLockEscrow, LOCK_DAY_SECONDS, lockedAmount, lockReleasedAt,
  lockUnlockedAt, meteoraPdas,
  type CreatorLockStep,
} from "@launchpad/chain/meteora";
import type { Config } from "../../env";
import type { CoinRef, CreatorLockChoice, CreatorLockRead, CreatorLockSteps, LaunchOptions, LaunchQuote, VenueContext } from "../venue";
import { loadConfig } from "./chain";

type LockDay = Pick<Config, "creatorLockDaySeconds">;

/** How long a day of a lock's cliff lasts on this deployment, in seconds: a day, unless a test stack shortened it (`CREATOR_LOCK_DAY_SECONDS`). */
export const lockDaySeconds = (cfg: LockDay) => cfg.creatorLockDaySeconds ?? LOCK_DAY_SECONDS;

/**
 * The steps a launch may ask for, in a launch request's own terms: a size in basis points of the supply (`lockBps`)
 * and how long after the curve sells out the lock is released, in seconds (`lockCliffSeconds`).
 */
export const creatorLockSteps = (cfg: LockDay): CreatorLockSteps => ({
  sizesBps: [...CREATOR_LOCK_STEPS.shareBps],
  cliffSeconds: CREATOR_LOCK_STEPS.cliffDays.map((days) => days * lockDaySeconds(cfg)),
});

/**
 * The largest lock a coin may have here: the largest step, and none where no step is offered. Any Quote Asset admits
 * it, since a lock is the coin's config's.
 */
export const CREATOR_LOCK_CAP_BPS = Math.max(0, ...CREATOR_LOCK_STEPS.shareBps);

/** The step a Creator's choice names: one of the sizes, one of the cliffs, released all at once. Null for anything else. */
export function lockStep(cfg: LockDay, lock: CreatorLockChoice): CreatorLockStep | null {
  const shareBps = CREATOR_LOCK_STEPS.shareBps.find((bps) => bps === lock.bps);
  const cliffDays = CREATOR_LOCK_STEPS.cliffDays.find((days) => days * lockDaySeconds(cfg) === lock.cliffSeconds);
  return shareBps && cliffDays && lock.unlockSeconds === 0 ? { shareBps, cliffDays } : null;
}

const list = (items: readonly (string | number)[]) => (items.length < 2 ? items.join("") : `${items.slice(0, -1).join(", ")} or ${items.at(-1)}`);

/**
 * What is wrong with a Creator Lock here, in words for the Creator; null when the coin may launch with it. A coin with
 * a tax, a Reward Launch or a Stoke Launch, has none, and a lock is one of the steps and nothing between.
 */
export function creatorLockProblem(cfg: Config, _quote: LaunchQuote, lock: CreatorLockChoice, coin: Pick<LaunchOptions, "rewardTaxBps">): string | null {
  if (coin.rewardTaxBps) return "A coin with a tax can't have a Creator Lock. Leave the lock out, or launch a standard coin.";
  if (lockStep(cfg, lock)) return null;
  if (CREATOR_LOCK_CAP_BPS === 0) return "A Creator Lock isn't offered for new coins. Launch without one.";
  const sizes = list(CREATOR_LOCK_STEPS.shareBps.map((bps) => `${bps / 100}%`));
  return `A Creator Lock is ${sizes} of the supply, released all at once ${list(CREATOR_LOCK_STEPS.cliffDays)} days after the curve sells out. Choose one of each.`;
}

/** A lock of this size on the shortest cliff of the steps: what a quote that names only the size assumes, since the cliff moves no price. */
export const shortestLock = (cfg: Config, size: number): CreatorLockChoice => ({ bps: size, cliffSeconds: creatorLockSteps(cfg).cliffSeconds[0]!, unlockSeconds: 0 });

/**
 * The coin's Creator Lock as the chain has it, and `wallet`'s share of it; null for a coin whose config holds none.
 *
 * The clock starts at the buy that sells the curve out (DBC counts a config's cliff from the curve's own finish time,
 * whatever the field's name says of the migration), so the release is known from that buy on, before the keeper has made
 * the escrow. Until the escrow is made the lock is the Creator's as the curve names them; from then on it is the
 * escrow's recipient's, which the recipient alone may hand to another wallet. A config of ours frees the whole lock at
 * once: DBC wants that written as all but one raw unit at the cliff and the last unit a second later, so the moment
 * named here is that second, and a claim always pays the whole lock.
 */
export async function creatorLock({ connection }: VenueContext, coin: CoinRef, wallet: PublicKey): Promise<CreatorLockRead | null> {
  const pool = new PublicKey(coin.pool);
  const [curveAccount, escrowAccount] = await connection.getMultipleAccountsInfo([pool, meteoraPdas.locker.escrow(pool)], "confirmed");
  if (!curveAccount) return null;
  const curve = decodeCurve(curveAccount.data);
  const config = await loadConfig(connection, curve.poolState.config);
  if (!config) throw new Error(`the curve ${coin.pool} names a config that does not exist, ${curve.poolState.config.toBase58()}`);
  const lock = configCreatorLock(config);
  if (!lock) return null;
  const status = curveStatus(curve);

  if (escrowAccount) {
    const escrow = decodeLockEscrow(escrowAccount.data);
    const releasedAt = lockReleasedAt(escrow);
    return {
      status,
      lockedAmount: lockedAmount(escrow),
      unlockStartsAt: releasedAt,
      unlockEndsAt: releasedAt,
      claimed: escrow.totalClaimedAmount,
      share: wallet.equals(escrow.recipient)
        ? { amount: lockedAmount(escrow), claimed: escrow.totalClaimedAmount, unlockedAt: (now) => (now < releasedAt ? new BN(0) : lockUnlockedAt(escrow, now)) }
        : null,
    };
  }
  // No escrow yet: the coins are in the curve's vault, and nothing has been claimed. A curve that still sells has no
  // finish time, and a coin that never sells out never unlocks.
  const soldOutAt = curve.poolState.finishCurveTimestamp.toNumber();
  const releasedAt = soldOutAt > 0 ? soldOutAt + lock.releaseSeconds : null;
  return {
    status,
    lockedAmount: lock.amount,
    unlockStartsAt: releasedAt,
    unlockEndsAt: releasedAt,
    claimed: new BN(0),
    share: wallet.equals(curve.poolState.creator)
      ? { amount: lock.amount, claimed: new BN(0), unlockedAt: (now) => (releasedAt !== null && now >= releasedAt ? lock.amount : new BN(0)) }
      : null,
  };
}

/**
 * The claim's compute-unit limit. A claim that opens the wallet's coin account used 43,321 units on Surfpool, which
 * meters as devnet does (`LOCK_REPORT` in `tests/backend/src/meteora-lock.test.ts`, 2026-12-10). The transaction
 * derives the wallet's account address where it opens it and the Locker checks the escrow's own, and what such a
 * search costs moves with the addresses (`docs/agents/traps/chain.md`): the limit leaves room for over a hundred more
 * tries at 1,500 units a try, and for over thirty at 4,500, the steepest any program here has shown. No transaction of
 * ours sets a price, so the room costs nothing.
 */
const CLAIM_COMPUTE_UNITS = 200_000;

/**
 * The Locker's claim of everything that has unlocked, for the escrow's recipient to sign and pay for (ADR 0003):
 * nothing here goes through the operations key. The caller decides whether anything is claimable (`creatorLock`).
 */
export async function prepareCreatorLockClaim({ connection }: VenueContext, coin: CoinRef, wallet: PublicKey) {
  const pool = new PublicKey(coin.pool);
  const account = await connection.getAccountInfo(pool, "confirmed");
  const curve = account && decodeCurve(account.data);
  const config = curve && (await loadConfig(connection, curve.poolState.config));
  if (!curve || !config || !configCreatorLock(config)) throw new HTTPException(404, { message: "This coin has no Creator Lock." });
  const keys = { pool, baseMint: curve.poolState.baseMint, baseTokenProgram: config.tokenType === 1 ? TOKEN_2022_PROGRAM_ID : TOKEN_PROGRAM_ID };
  return unsignedTransaction(connection, wallet, [
    ComputeBudgetProgram.setComputeUnitLimit({ units: CLAIM_COMPUTE_UNITS }),
    ...claimCreatorLockInstructions(keys, { recipient: wallet, payer: wallet }),
  ]);
}

/** Where a coin's Creator Lock sits once the coin has graduated: the escrow the keeper made for it, a holder of its own. */
export const lockHolder = (coin: { pool: string }) => meteoraPdas.locker.escrow(new PublicKey(coin.pool)).toBase58();
