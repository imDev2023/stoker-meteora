// How far a curve is toward its Graduation Target, the one place it is worked out and written: the board, the coin's
// page, the landing and the launch form's preview all show it, and one coin must read the same on each of them.
import type { LaunchSummary } from "@launchpad/contract";

/** What a curve has raised of its target, in percent to a hundredth, never over 100 (rounding can leave a sold-out curve a few raw units over). */
export const curveProgress = (raised: bigint, target: bigint) => (target <= 0n ? 0 : Math.min(100, Number((raised * 10_000n) / target) / 100));

/** How far a Launch's curve is; a sold-out curve is done. */
export const progressOf = (launch: Pick<LaunchSummary, "curve" | "graduationTarget">) =>
  launch.curve.status !== "live" ? 100 : curveProgress(BigInt(launch.curve.raised), BigInt(launch.graduationTarget));

/** The figure as the site writes it before its percent sign: one decimal under ten, whole above ("9.9", "37"). */
export const progressFigure = (pct: number) => pct.toFixed(pct > 0 && pct < 10 ? 1 : 0);
