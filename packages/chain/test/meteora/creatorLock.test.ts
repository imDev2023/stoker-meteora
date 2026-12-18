// A Creator Lock on Meteora: the escrow `create_locker` made on devnet for the spike's coin with a lock (read once,
// `fixtures/rpc/creator-lock.json`), how the Locker counts what has unlocked, what a config says of its lock, and the
// claim against the lock SDK's own transaction.
import { PublicKey } from "@solana/web3.js";
import { TOKEN_PROGRAM_ID } from "@solana/spl-token";
import { CancelMode, LockClient, UpdateRecipientMode } from "@meteora-ag/met-lock-sdk";
import BN from "bn.js";
import { describe, expect, it } from "vitest";
import { buildConfig, creatorLockAmount, LAUNCH_OPTIONS, LOCK_DAY_SECONDS, launchOptionsKey, readLaunchConfig } from "../../src/meteora/config";
import { claimCreatorLockInstructions, configCreatorLock, decodeLockEscrow, lockedAmount, lockReleasedAt, lockUnlockedAt } from "../../src/meteora/creatorLock";
import { meteoraPdas } from "../../src/meteora/pda";
import { dbcProgram, lockerProgram, METEORA } from "../../src/meteora/programs";
import { decodeCurveConfig } from "../../src/meteora/state";
import { devnetTransaction, landedFor, landedKey, plain, recordedConnection } from "./helpers";

const key = (s: string) => new PublicKey(s);
// The spike's coin with a Creator Lock of a tenth of the supply, released seven days after Graduation (SPK4).
const LOCKED = { pool: key("B4FyVVbo6TnsF1Qyo1Fwwk4oxbyuxfdxB1nZMGd2aXUh"), config: key("3SiCushZoPwJskXMne4MzhEE6sSHWq7XG33HSzosJcj9"), baseMint: key("724By13SGRuQA4ZkgmT4SHhBN6CefX8haUzqGL3fYkT9"), baseTokenProgram: TOKEN_PROGRAM_ID };
const WEEK = 7 * 86_400;
const connection = recordedConnection("creator-lock");
const escrowAddress = meteoraPdas.locker.escrow(LOCKED.pool);
const account = async (address: PublicKey) => (await connection.getAccountInfo(address, "confirmed"))!;

describe("the escrow create_locker made on devnet", () => {
  const made = devnetTransaction("locked-create-locker");
  const creator = landedKey(landedFor(made, METEORA.dbc)[0]!, 6);

  it("is the Locker's, in the Creator's name, and holds the config's lock: a tenth of the supply", async () => {
    const found = await account(escrowAddress);
    expect(found.owner.equals(METEORA.locker)).toBe(true);
    const escrow = decodeLockEscrow(found.data);
    expect(escrow.recipient.equals(creator)).toBe(true);
    expect(escrow.tokenMint.equals(LOCKED.baseMint)).toBe(true);
    expect(lockedAmount(escrow).toString()).toBe(creatorLockAmount({ shareBps: 1_000 }).toString());
    expect(escrow.totalClaimedAmount.isZero()).toBe(true);
    // Only the escrow's maker could cancel it, and that is DBC's own authority, which signs for nothing but DBC's
    // instructions, none of which cancels: no person can. The recipient alone may name another recipient.
    expect(escrow.creator.equals(meteoraPdas.dbc.poolAuthority)).toBe(true);
    expect([escrow.cancelMode, escrow.updateRecipientMode]).toEqual([CancelMode.CREATOR_ONLY, UpdateRecipientMode.RECIPIENT_ONLY]);
    expect(dbcProgram().idl.instructions.map((i) => i.name).filter((name) => /cancel|recipient/i.test(name))).toEqual([]);
    expect(escrow.cancelledAt.isZero()).toBe(true);
    // Its coins sit in the escrow's own account.
    const coins = await connection.getTokenAccountBalance(meteoraPdas.locker.escrowCoins(LOCKED.pool, LOCKED.baseMint, TOKEN_PROGRAM_ID), "confirmed");
    expect(coins.value.amount).toBe(lockedAmount(escrow).toString());
  });

  it("starts its clock at the buy that sold the curve out, not when it is made: the cliff ends the config's seven days after that buy's block", async () => {
    const escrow = decodeLockEscrow((await account(escrowAddress)).data);
    const config = configCreatorLock(decodeCurveConfig((await account(LOCKED.config)).data))!;
    expect(config).toMatchObject({ cliffSeconds: WEEK, releaseSeconds: WEEK + 1 });
    expect(config.amount.toString()).toBe(lockedAmount(escrow).toString());
    // The spike left the sold-out curve alone for two minutes before its keeper ran, so the two moments are apart.
    const soldOut = devnetTransaction("locked-completing-buy").blockTime!;
    expect(made.blockTime! - soldOut).toBe(128);
    expect(escrow.vestingStartTime.toNumber()).toBe(soldOut);
    expect(escrow.cliffTime.toNumber()).toBe(soldOut + WEEK);
    // The whole lock less one raw unit at the cliff and the last unit a second later, as DBC wants a lock with no period written.
    expect(lockReleasedAt(escrow)).toBe(soldOut + WEEK + 1);
    expect(lockUnlockedAt(escrow, escrow.cliffTime.toNumber() - 1).isZero()).toBe(true);
    expect(lockUnlockedAt(escrow, escrow.cliffTime.toNumber()).toString()).toBe(lockedAmount(escrow).subn(1).toString());
    expect(lockUnlockedAt(escrow, lockReleasedAt(escrow)).toString()).toBe(lockedAmount(escrow).toString());
    expect(lockUnlockedAt(escrow, lockReleasedAt(escrow) + 10 * WEEK).toString()).toBe(lockedAmount(escrow).toString());
  });

  it("is claimed by the instruction the lock SDK builds, after the recipient's coin account is opened", async () => {
    const theirs = await new LockClient(connection, "confirmed").claimV2({ escrow: escrowAddress, recipient: creator, maxAmount: new BN("18446744073709551615"), payer: creator });
    const mine = claimCreatorLockInstructions(LOCKED, { recipient: creator, payer: creator });
    expect(mine.at(-1)!.programId.equals(METEORA.locker)).toBe(true);
    expect(plain(mine.at(-1)!)).toEqual(plain(theirs.instructions.at(-1)!));
    // The SDK opens the account only when the chain has none; ours opens it idempotently, at the same address.
    expect(mine).toHaveLength(2);
    expect(mine[0]!.keys[1]!.pubkey.equals(mine[1]!.keys[4]!.pubkey)).toBe(true);
  });
});

describe("how the Locker counts what has unlocked", () => {
  const schedule = (cliffUnlockAmount: number, amountPerPeriod: number, numberOfPeriod: number, frequency: number) => ({
    cliffTime: new BN(1_000), frequency: new BN(frequency), cliffUnlockAmount: new BN(cliffUnlockAmount), amountPerPeriod: new BN(amountPerPeriod), numberOfPeriod: new BN(numberOfPeriod),
  });

  it("nothing before the cliff ends, the cliff's amount at it, one period's amount for each whole period after, never more than all", () => {
    const s = schedule(100, 10, 5, 60);
    expect(lockedAmount(s).toNumber()).toBe(150);
    expect(lockReleasedAt(s)).toBe(1_300);
    const at = (now: number) => lockUnlockedAt(s, now).toNumber();
    expect([at(0), at(999), at(1_000), at(1_059), at(1_060), at(1_299), at(1_300), at(9_999)]).toEqual([0, 0, 100, 100, 110, 140, 150, 150]);
  });
});

describe("a config's Creator Lock", () => {
  it("is none on a config without one, and the step's coins and cliff on each lock step", () => {
    const stored = (options: (typeof LAUNCH_OPTIONS)[number], lockDaySeconds?: number) => {
      const built = buildConfig({ target: 85_000_000_000n, ...options, ...(lockDaySeconds ? { lockDaySeconds } : {}) });
      return { lockedVestingConfig: built.params.lockedVesting } as unknown as Parameters<typeof configCreatorLock>[0];
    };
    for (const options of LAUNCH_OPTIONS) {
      const lock = configCreatorLock(stored(options));
      if (!options.creatorLock) {
        expect(lock, launchOptionsKey(options)).toBeNull();
        continue;
      }
      expect(lock!.amount.toString()).toBe(creatorLockAmount(options.creatorLock).toString());
      expect(lock).toMatchObject({ cliffSeconds: options.creatorLock.cliffDays * LOCK_DAY_SECONDS, releaseSeconds: options.creatorLock.cliffDays * LOCK_DAY_SECONDS + 1 });
    }
    // A test stack's shorter day shortens the cliff and nothing else.
    expect(configCreatorLock(stored({ creatorLock: { shareBps: 500, cliffDays: 7 } }, 5))).toMatchObject({ cliffSeconds: 35, releaseSeconds: 36 });
  });

  it("reads back as its step only in the days of the deployment that made it", async () => {
    // Devnet's config of the spike has a seven-day cliff, but took its lock out of the pool's coins, not out of the sale:
    // it is no config of ours, in anybody's days.
    // (Nor is its curve fee ours, 1.00% where ours is 1.25%, so it is read at our fee.)
    const spike = decodeCurveConfig((await account(LOCKED.config)).data);
    spike.poolFees.baseFee.cliffFeeNumerator = buildConfig({ target: 85_000_000_000n }).params.poolFees.baseFee.cliffFeeNumerator;
    expect(readLaunchConfig(spike)).toBeNull();
    const built = buildConfig({ target: 85_000_000_000n, creatorLock: { shareBps: 1_000, cliffDays: 30 }, lockDaySeconds: 5 });
    expect(built.params.lockedVesting.cliffDurationFromMigrationTime.toNumber()).toBe(150);
    // The shape does not move with the day's length: the same curve, the same coins sold.
    const real = buildConfig({ target: 85_000_000_000n, creatorLock: { shareBps: 1_000, cliffDays: 30 } });
    expect(built.curve).toEqual(real.curve);
    expect(real.params.lockedVesting.cliffDurationFromMigrationTime.toNumber()).toBe(30 * 86_400);
  });
});

describe("the Locker's program", () => {
  it("is the one DBC names, built from the IDL the lock SDK ships", () => {
    expect(lockerProgram().programId.equals(METEORA.locker)).toBe(true);
    expect(lockerProgram().idl.instructions.map((i) => i.name)).toContain("claimV2");
  });
});
