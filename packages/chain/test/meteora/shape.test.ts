// The shape solver, held to what devnet stored for the spike's configs (`spike/meteora-dbc-devnet/README.md`, question
// 1, `out/devnet/q1_config.json` and `out/devnet/evidence.md`) and to what devnet's program said it would store for the
// ones the spike only simulated (`out/devnet_simulated.md`).
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { LAUNCH_SHAPE } from "../../src/shape";
import { launchCurve } from "../../src/meteora/config";
import { dbcProgram, METEORA } from "../../src/meteora/programs";
import { isqrt, solveCurve } from "../../src/meteora/shape";
import { devnetTransaction, landedFor } from "./helpers";

const SUPPLY = BigInt(LAUNCH_SHAPE.supply.toString());
const SOLD = BigInt(LAUNCH_SHAPE.totalBaseSell.toString());
const SPIKE = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..", "..", "..", "spike", "meteora-dbc-devnet", "out", "devnet");
const SMALL = 200_000_000n; // the spike's 0.2 SOL
const MAINNET = 85_000_000_000n; // 85 SOL

describe("the launch shape as a one-point DBC curve", () => {
  it("solves the standard coin at 0.2 SOL to what the spike solved and devnet stored", () => {
    const recorded = JSON.parse(readFileSync(resolve(SPIKE, "q1_config.json"), "utf8")) as { solved: Record<string, unknown>; stored: Record<string, string> };
    const curve = solveCurve({ target: SMALL });
    expect(JSON.parse(JSON.stringify(curve, (_, v) => (typeof v === "bigint" ? v.toString() : v)))).toEqual(recorded.solved);
    // What `create_config2` computed from the curve and stored (hex in the file).
    expect(curve.swapBaseAmount).toBe(BigInt(`0x${recorded.stored.swapBaseAmount}`));
    expect(curve.migrationBaseAmount).toBe(BigInt(`0x${recorded.stored.migrationBaseThreshold}`));
    expect(curve.migrationSqrtPrice).toBe(BigInt(`0x${recorded.stored.migrationSqrtPrice}`));
    expect(curve.sqrtStartPrice).toBe(BigInt(`0x${recorded.stored.sqrtStartPrice}`));
    // The README's table, in decimal.
    expect(curve.swapBaseAmount).toBe(793_098_450_550_981_698n);
    expect(curve.migrationBaseAmount).toBe(206_901_549_449_018_021n);
    expect(curve.migrationSqrtPrice).toBe(573_527_801_524_263n);
    expect(curve.leftover).toBe(281n);
  });

  it("solves the standard coin at 85 SOL to what devnet stored", () => {
    const curve = solveCurve({ target: MAINNET });
    expect(curve.swapBaseAmount).toBe(793_099_924_841_249_110n);
    expect(curve.migrationBaseAmount).toBe(206_900_075_158_750_854n);
    expect(curve.migrationSqrtPrice).toBe(11_823_578_524_564_102n);
    expect(curve.leftover).toBe(36n);
    // 79.31% holds to within the pool's rounding: 75,159 coins at 85 SOL.
    expect((SOLD - curve.swapBaseAmount) / 1_000_000n).toBe(75_158n);
  });

  it("gives the curve devnet's two standard configs were created with, to the byte", () => {
    for (const [name, target] of [["standard-config", SMALL], ["standard-config-85", MAINNET]] as const) {
      const landed = landedFor(devnetTransaction(name), METEORA.dbc)[0]!;
      const args = (dbcProgram().coder.instruction as unknown as { decode(b: Buffer): { data: { configParameters: { sqrtStartPrice: { toString(): string }; curve: { sqrtPrice: { toString(): string }; liquidity: { toString(): string } }[] } } } }).decode(Buffer.from(landed.data, "hex")).data.configParameters;
      const curve = solveCurve({ target });
      expect(curve.sqrtStartPrice.toString()).toBe(args.sqrtStartPrice.toString());
      expect(args.curve).toHaveLength(1);
      expect(curve.point.sqrtPrice.toString()).toBe(args.curve[0]!.sqrtPrice.toString());
      expect(curve.point.liquidity.toString()).toBe(args.curve[0]!.liquidity.toString());
    }
  });

  it("solves the spike's locked config, a tenth of the supply beside the whole sale, to what devnet stored", () => {
    // The spike left the sale whole and took the lock out of the pool's coins; devnet stored these for it at 0.2 SOL
    // (evidence.md, "stored lock") and said it would store these at 85 SOL (devnet_simulated.md).
    const small = solveCurve({ target: SMALL, locked: SUPPLY / 10n });
    expect(small.swapBaseAmount).toBe(793_099_424_557_146_284n);
    expect(small.migrationBaseAmount).toBe(106_900_575_442_849_461n);
    const mainnet = solveCurve({ target: MAINNET, locked: SUPPLY / 10n });
    expect(mainnet.swapBaseAmount).toBe(793_099_972_087_086_731n);
    expect(mainnet.migrationBaseAmount).toBe(106_900_027_912_913_126n);
    expect(mainnet.leftover).toBe(143n);
    const fifth = solveCurve({ target: MAINNET, locked: SUPPLY / 5n });
    expect(fifth.swapBaseAmount).toBe(793_099_999_542_271_951n);
    expect(fifth.migrationBaseAmount).toBe(6_900_000_457_727_656n);
    expect(fifth.leftover).toBe(393n);
  });

  it("solves the taxed coin, whose pool compounds, to what devnet stored", () => {
    const small = solveCurve({ target: SMALL, compounding: true });
    expect(small.swapBaseAmount).toBe(793_099_999_999_994_542n);
    expect(small.migrationBaseAmount).toBe(206_900_000_000_000_471n);
    expect(small.leftover).toBe(4_987n);
    const mainnet = solveCurve({ target: MAINNET, compounding: true });
    expect(mainnet.swapBaseAmount).toBe(793_099_999_999_999_970n);
    expect(mainnet.migrationBaseAmount).toBe(206_900_000_000_000_024n);
    expect(mainnet.leftover).toBe(6n);
  });

  it("takes a Creator Lock out of the sale, never out of the pool's coins (ADR 0023)", () => {
    const plainCurve = launchCurve(MAINNET);
    for (const shareBps of [500, 1_000, 2_000] as const) {
      const locked = (SUPPLY * BigInt(shareBps)) / 10_000n;
      const curve = launchCurve(MAINNET, { creatorLock: { shareBps, cliffDays: 7 } });
      // The pool takes what it takes without a lock, at the same Graduation price: the coin graduates at the same market cap.
      expect(curve.migrationBaseAmount).toBe(plainCurve.migrationBaseAmount);
      expect(curve.migrationSqrtPrice).toBe(plainCurve.migrationSqrtPrice);
      // The curve sells the shape's sale less the lock, to within the same rounding as a coin without one.
      const short = SOLD - locked - curve.swapBaseAmount;
      expect(short >= 0n && short < 100_000n * 1_000_000n).toBe(true);
      expect(curve.swapBaseAmount + curve.migrationBaseAmount + locked + curve.leftover <= SUPPLY).toBe(true);
      // It starts higher, since the same target is raised for fewer coins.
      expect(curve.sqrtStartPrice > plainCurve.sqrtStartPrice).toBe(true);
    }
  });

  it("leaves only a few raw units over at any target a Quote Asset might have", () => {
    for (const target of [1_000_000n, 15_000_000_000n, 85_000_000_000n, 12_345_678_901_234n, 10n ** 18n]) {
      for (const compounding of [false, true]) {
        const curve = solveCurve({ target, compounding });
        expect(curve.leftover >= 0n && curve.leftover < 1_000_000n, `leftover ${curve.leftover} at ${target}`).toBe(true);
        expect(curve.migrationSqrtPrice).toBe(curve.point.sqrtPrice);
      }
    }
  });

  it("refuses a target or a split that cannot be a curve", () => {
    expect(() => solveCurve({ target: 0n })).toThrow(/positive/);
    expect(() => solveCurve({ target: SMALL, sold: SUPPLY })).toThrow(/do not fit/);
    expect(() => solveCurve({ target: SMALL, locked: SUPPLY - SOLD })).toThrow(/do not fit/);
  });

  it("takes integer square roots exactly", () => {
    for (const n of [0n, 1n, 2n, 15n, 16n, 17n, 10n ** 36n, 10n ** 36n - 1n, (1n << 128n) + 12345n]) {
      const r = isqrt(n);
      expect(r * r <= n && (r + 1n) * (r + 1n) > n).toBe(true);
    }
  });
});
