// What each test file of a run took, written as the run ends (issue #35): `BACKEND_REPORT=<file> pnpm test:backend`.
//
// CI's `share` jobs each keep one, and `node scripts/backend-shares.mjs record <folder>` turns a run's reports into the
// times in shares.json that the shares are dealt by. A file's time is its own: importing it, its hooks and its tests;
// the stack's start is the run's, not a file's, and is in `seconds` of the whole report alone.
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import type { Reporter, TestModule } from "vitest/node";

export interface TimesReport {
  /** `BACKEND_SHARE` of the run, or null for the whole suite. */
  share: string | null;
  /** From the first line of the run to the report, the stack's start included. */
  seconds: number;
  files: Record<string, { state: string; tests: number; skipped: number; seconds: number }>;
}

export class Times implements Reporter {
  private readonly file: string;
  private readonly started = Date.now();

  constructor(file: string) {
    this.file = resolve(file);
  }

  onTestRunEnd(modules: ReadonlyArray<TestModule>): void {
    const files: TimesReport["files"] = {};
    for (const module of [...modules].sort((a, b) => (a.relativeModuleId < b.relativeModuleId ? -1 : 1))) {
      const took = module.diagnostic();
      const tests = [...module.children.allTests()];
      files[module.relativeModuleId] = {
        state: module.state(),
        tests: tests.length,
        skipped: tests.filter((test) => test.result().state === "skipped").length,
        seconds: Math.round((took.collectDuration + took.setupDuration + took.duration) / 100) / 10,
      };
    }
    const report: TimesReport = { share: process.env.BACKEND_SHARE ?? null, seconds: Math.round((Date.now() - this.started) / 1000), files };
    mkdirSync(dirname(this.file), { recursive: true });
    writeFileSync(this.file, JSON.stringify(report, null, 2) + "\n");
  }
}
