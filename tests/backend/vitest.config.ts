import { defineConfig } from "vitest/config";
// With their extensions: vite loads this file with Node itself, which resolves no bare "./shares".
import { shareFiles } from "./shares.ts";
import { Times } from "./times.ts";

// `BACKEND_SHARE=2/5` runs the second of five shares of the suite, as each of CI's `share` jobs does (./shares.ts);
// unset, every file runs. `BACKEND_REPORT=<file>` also writes what each file took (./times.ts), which is where the
// times in shares.json come from; it names the reporters, so it names the one that annotates a failure on GitHub too.
const share = process.env.BACKEND_SHARE;
const report = process.env.BACKEND_REPORT;

export default defineConfig({
  test: {
    globalSetup: ["./src/harness.ts"],
    testTimeout: 90_000,
    hookTimeout: 180_000,
    // One chain, one database and one API are shared by every test file, so files run one after another.
    fileParallelism: false,
    ...(share ? { include: shareFiles(share) } : {}),
    ...(report ? { reporters: ["default", ...(process.env.GITHUB_ACTIONS ? ["github-actions"] : []), new Times(report)] } : {}),
  },
});
