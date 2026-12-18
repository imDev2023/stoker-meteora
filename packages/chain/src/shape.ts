import BN from "bn.js";

/**
 * The launch shape every new Launch on our platform has (ADR 0005, ADR 0031): supply 1T at 6 decimals (owner,
 * 2026-11-02, #166), 793.1B of it sold on a constant-product curve and the rest paired with the Graduation Target in
 * the pool, with no vesting unless the Creator locks coins for themselves (a Creator Lock, below). Every launch config
 * carries it (`./meteora/config`), so the chain holds each coin to it.
 */
export const LAUNCH_SHAPE = {
  decimals: 6,
  supply: new BN("1000000000000000000"),
  totalBaseSell: new BN("793100000000000000"),
};

/**
 * A Creator Lock (ADR 0023, ADR 0031): coins kept out of the curve's sale for the Creator at launch and released to the
 * Creator's wallet after the curve sells out. Nothing unlocks for `cliffSeconds` after that, then the coins unlock
 * evenly over `unlockSeconds`; with no unlock time they all unlock when the cliff ends, which is every lock we offer.
 */
export type CreatorLock = { lockedAmount: BN; cliffSeconds: number; unlockSeconds: number };

/** `bps` of the launch shape's supply, raw units. */
export const supplyShare = (bps: number) => LAUNCH_SHAPE.supply.muln(bps).divn(10_000);

/** The Reward Tax rates a Reward Launch may choose, in basis points: 1%, 2%, 3%, 4% or 5%. */
export const REWARD_TAX_BPS = [100, 200, 300, 400, 500] as const;
export type RewardTaxBps = (typeof REWARD_TAX_BPS)[number];
