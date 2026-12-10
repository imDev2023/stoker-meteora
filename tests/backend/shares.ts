// The backend suite in shares (issue #35; the record is docs/features/ci.md).
//
// CI runs the suite as several jobs at once, each on a runner and a stack of its own, so the wait is the slowest
// share's and not the sum. `BACKEND_SHARE=2/5` makes `pnpm test:backend` run the second of five shares; unset, it runs
// every file, as it always did. How many shares CI runs, and how long each file took on a runner, is `shares.json`.
//
// Every test file is in exactly one share by construction: the files are dealt out one at a time. The lint proves it
// against vitest's own list (scripts/backend-shares.mjs), so a file vitest would run and no share holds fails `check`.
//
// Only erasable TypeScript here: scripts/backend-shares.mjs imports this file with Node's own type stripping.
import { globSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const HERE = fileURLToPath(new URL(".", import.meta.url));

/** What vitest takes for a test file when the config names none (its default `include`), under this folder. */
const TEST_FILES = "**/*.{test,spec}.{ts,tsx,mts,cts,js,jsx,mjs,cjs}";

export interface SharePlan {
  /** How many shares CI runs the suite in. */
  shares: number;
  /** Seconds each file took on a runner, by its path under tests/backend. 0: it ran nothing there (skipped). */
  seconds: Record<string, number>;
}

export function sharePlan(): SharePlan {
  return JSON.parse(readFileSync(new URL("./shares.json", import.meta.url), "utf8")) as SharePlan;
}

/** Every test file of the suite, as a path under `dir` with forward slashes, in name order. */
export function testFiles(dir: string = HERE): string[] {
  return globSync(TEST_FILES, { cwd: dir, exclude: (name) => name === "node_modules" || name === ".git" })
    .map((path) => path.split("\\").join("/"))
    .sort();
}

/**
 * Deals `files` into `count` shares of about the same time.
 *
 * The longest file first, each to the share with the least time so far. A file with no time on record (a new one)
 * counts as the median of those that have one, so it is placed like an ordinary file until its time is recorded.
 * A file recorded at 0 seconds ran nothing where the times were taken (the EVM files, which skip without the fork):
 * those go to the share with the fewest files, so they are spread out for the day they do run and never piled on one.
 * The same files, count and times always give the same shares, which is what lets separate runners agree.
 */
export function split(files: readonly string[], count: number, seconds: Readonly<Record<string, number>>): string[][] {
  if (!Number.isInteger(count) || count < 1) throw new Error(`a suite is split into one share or more, not ${count}`);
  const known = files.map((file) => seconds[file]).filter((s): s is number => typeof s === "number" && s > 0).sort((a, b) => a - b);
  const median = known.length ? known[Math.floor(known.length / 2)]! : 1;
  const weight = (file: string) => seconds[file] ?? median;
  const shares = Array.from({ length: count }, () => ({ files: [] as string[], seconds: 0 }));
  const byWeightThenName = [...new Set(files)].sort((a, b) => weight(b) - weight(a) || (a < b ? -1 : 1));
  for (const file of byWeightThenName) {
    const w = weight(file);
    const least = shares.reduce((best, share) => {
      const [a, b] = w > 0 ? [share.seconds, best.seconds] : [share.files.length, best.files.length];
      return a < b ? share : best;
    });
    least.files.push(file);
    least.seconds += w;
  }
  return shares.map((share) => share.files.sort());
}

/** `2/5`: the second of five shares. */
export function parseShare(spec: string): { index: number; count: number } {
  const match = /^(\d+)\/(\d+)$/.exec(spec.trim());
  const index = Number(match?.[1]);
  const count = Number(match?.[2]);
  if (!match || count < 1 || index < 1 || index > count) {
    throw new Error(`BACKEND_SHARE is "${spec}": it reads <share>/<shares>, as in 2/5, with the share from 1 to the number of shares`);
  }
  return { index, count };
}

/** The files of one share of the suite, for vitest's `include`. */
export function shareFiles(spec: string, dir: string = HERE): string[] {
  const { index, count } = parseShare(spec);
  return split(testFiles(dir), count, sharePlan().seconds)[index - 1]!;
}
