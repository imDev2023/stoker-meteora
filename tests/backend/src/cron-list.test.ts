// The Cron Triggers are written in apps/api/wrangler.jsonc, once for each environment, and again in `CRONS`
// (apps/api/src/index.ts), which picks a run's jobs by comparing the expression that fired as text. Until
// stoker-meteora #39 nothing compared the two: a list that differed would have stopped the Reward Engine, the Fee
// Collector or the Burn on a deployed Worker with no test failing, since the suites pass their own copies of the
// expressions to `/__scheduled?cron=`. `scripts/checks/cron-list.mjs` holds them together in the lint; proven here on the
// repository's own files and on copies that differ.
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const REPO = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
const WRANGLER = "apps/api/wrangler.jsonc";
const HANDLER = "apps/api/src/index.ts";
const STACK = "tools/stack/src/index.ts";

/** Changes a file's text in exactly one place, or says the file no longer reads as this test expects. */
function once(text: string, from: string, to: string) {
  expect(text.split(from).length - 1, `"${from}" once in the file`).toBe(1);
  return text.replace(from, to);
}

/** Runs the check on a copy of the three files it reads, each changed by its own function. */
function lint(change: { wrangler?: (text: string) => string; handler?: (text: string) => string; stack?: (text: string) => string } = {}) {
  const root = mkdtempSync(join(tmpdir(), "launchpad-cron-list-"));
  try {
    for (const [file, edit] of [[WRANGLER, change.wrangler], [HANDLER, change.handler], [STACK, change.stack]] as const) {
      mkdirSync(dirname(join(root, file)), { recursive: true });
      const text = readFileSync(join(REPO, file), "utf8");
      writeFileSync(join(root, file), edit ? edit(text) : text);
    }
    const run = spawnSync(process.execPath, [join(REPO, "scripts", "checks", "cron-list.mjs"), "--root", root], { encoding: "utf8" });
    return { status: run.status, said: run.stdout + run.stderr };
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

const FIVE = '["* * * * *", "*/5 * * * *", "15 * * * *", "*/10 * * * *", "45 * * * *"]';
/** The devnet environment's list is the second of the two in the file. */
const inDevnet = (to: string) => (text: string) => {
  const at = text.lastIndexOf(FIVE);
  expect(at, "the devnet environment's list").toBeGreaterThan(text.indexOf(FIVE));
  return text.slice(0, at) + to + text.slice(at + FIVE.length);
};
const inTopLevel = (to: string) => (text: string) => {
  expect(text.split(FIVE).length - 1, "two lists of the five expressions").toBe(2);
  return text.replace(FIVE, to);
};

describe("the lint that holds the Cron Triggers to the handler's list", () => {
  it("passes on the repository's own files", () => {
    const clean = lint();
    expect(clean.said).toContain("Cron list: 5 expressions, the same in CRONS, in 2 lists of apps/api/wrangler.jsonc and in the stack's 5 constants.");
    expect(clean.status).toBe(0);
  });

  it("fails when an environment no longer fires the Reward Engine's cron", () => {
    const found = lint({ wrangler: inDevnet('["* * * * *", "*/5 * * * *", "15 * * * *", "45 * * * *"]') });
    expect(found.status).toBe(1);
    expect(found.said).toContain('apps/api/wrangler.jsonc, devnet: nothing fires "*/10 * * * *" (CRONS.rewardRounds in apps/api/src/index.ts), so its jobs would never run');
    // The top level still fires all five, and is not blamed.
    expect(found.said).not.toContain("(top level)");
  });

  it("fails when the wrangler file fires an expression the handler does not know, which would run no job", () => {
    const found = lint({ wrangler: inTopLevel('["* * * * *", "*/5 * * * *", "20 * * * *", "*/10 * * * *", "45 * * * *"]') });
    expect(found.status).toBe(1);
    expect(found.said).toContain('apps/api/wrangler.jsonc, (top level): "20 * * * *" fires, and CRONS in apps/api/src/index.ts has no such expression, so it would run no job');
    expect(found.said).toContain('apps/api/wrangler.jsonc, (top level): nothing fires "15 * * * *" (CRONS.feeCollector in apps/api/src/index.ts), so its jobs would never run');
    expect(found.said).not.toContain("devnet");
  });

  it("fails when the handler's list moves alone, for every list and for the stack's constant", () => {
    const found = lint({ handler: (text) => once(text, 'burn: "45 * * * *"', 'burn: "50 * * * *"') });
    expect(found.status).toBe(1);
    for (const block of ["(top level)", "devnet"]) {
      expect(found.said).toContain(`apps/api/wrangler.jsonc, ${block}: "45 * * * *" fires, and CRONS in apps/api/src/index.ts has no such expression, so it would run no job`);
      expect(found.said).toContain(`apps/api/wrangler.jsonc, ${block}: nothing fires "50 * * * *" (CRONS.burn in apps/api/src/index.ts), so its jobs would never run`);
    }
    expect(found.said).toContain('tools/stack/src/index.ts: BURN_CRON is "45 * * * *", and CRONS in apps/api/src/index.ts has no such expression, so a suite\'s run of it would run no job');
  });

  it("fails on an expression listed twice, and on a file it can no longer read", () => {
    const twice = lint({ wrangler: inDevnet('["* * * * *", "* * * * *", "*/5 * * * *", "15 * * * *", "*/10 * * * *", "45 * * * *"]') });
    expect(twice.status).toBe(1);
    expect(twice.said).toContain('apps/api/wrangler.jsonc, devnet: "* * * * *" is listed twice');

    const renamed = lint({ handler: (text) => once(text, "const CRONS = {", "const SCHEDULES = {") });
    expect(renamed.status).toBe(1);
    expect(renamed.said).toContain("apps/api/src/index.ts no longer declares `const CRONS = { ... } as const;`");
  });
});
