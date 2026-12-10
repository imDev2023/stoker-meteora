// The four accounts this venue reads, decoded from their bytes with the IDLs' own coders, and what a curve's account
// says about where it stands. Every field of a curve is under `poolState` (the spike's first gotcha).
import type { PoolConfig, VirtualPool } from "@meteora-ag/dynamic-bonding-curve-sdk";
import type { PoolState, PositionState } from "@meteora-ag/cp-amm-sdk";
import type { CurveStatus } from "../trade";
import { dammProgram, dbcProgram } from "./programs";

/** A coin's curve: DBC's `VirtualPool`. */
export const decodeCurve = (data: Buffer): VirtualPool => dbcProgram().coder.accounts.decode("virtualPool", data);
/** A DBC config. */
export const decodeCurveConfig = (data: Buffer): PoolConfig => dbcProgram().coder.accounts.decode("poolConfig", data);
/** A graduated coin's DAMM v2 pool. */
export const decodeGraduatedPool = (data: Buffer): PoolState => dammProgram().coder.accounts.decode("pool", data);
/** A DAMM v2 position. */
export const decodePosition = (data: Buffer): PositionState => dammProgram().coder.accounts.decode("position", data);

/**
 * What Graduation still owes a curve, from its `migration_progress`: nothing while the curve sells, then the Creator
 * Lock's escrow on a config that has one (`create_locker`), then the migration itself, then nothing again.
 */
export type GraduationStep = "selling" | "locker" | "migration" | "done";

export function graduationStep(curve: VirtualPool): GraduationStep {
  const s = curve.poolState;
  if (s.isMigrated) return "done";
  return s.migrationProgress === 0 ? "selling" : s.migrationProgress === 1 ? "locker" : s.migrationProgress === 2 ? "migration" : "done";
}

/** A curve's status in the words the rest of the code uses: live, sold out and waiting for Graduation, or graduated. */
export function curveStatus(curve: VirtualPool): CurveStatus {
  const step = graduationStep(curve);
  return step === "selling" ? "live" : step === "done" ? "graduated" : "graduating";
}
