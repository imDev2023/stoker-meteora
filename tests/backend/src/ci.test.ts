// CI (issue #35, docs/features/ci.md): what a push must run, and the backend suite in shares.
// None of it needs the stack. It is proven here as CI uses it: the scope script against real git histories, the
// dealer on this suite's own files, and the lint's check through vitest, on a suite made wrong on purpose.
// The two verdict jobs are shell in the workflow and are proven on a pull request, not here.
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, dirname, isAbsolute, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { parseShare, shareFiles, sharePlan, split, testFiles } from "../shares";

const REPO = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
// git by its own path: under `pnpm exec` on the owner's Mac a program started by name costs 0.6 s, a failed try for
// each of PATH's forty folders before the right one (docs/agents/traps/backend-tests.md), and these tests start it
// two hundred times. The scripts start git by name, as they must, so they are given its folder first.
const GIT = (process.env.PATH ?? "").split(delimiter).map((folder) => join(folder, "git")).find((path) => isAbsolute(path) && existsSync(path)) ?? "git";

/** A script of the repository, run as CI runs it, with nothing of the run this suite is itself part of. */
function script(name: string, args: string[]) {
  const env = { ...process.env };
  for (const key of Object.keys(env)) if (key.startsWith("GITHUB_") || key.startsWith("BACKEND_")) delete env[key];
  if (isAbsolute(GIT)) env.PATH = `${dirname(GIT)}${delimiter}${env.PATH}`;
  const run = spawnSync(process.execPath, [join(REPO, "scripts", name), ...args], { encoding: "utf8", env });
  return { status: run.status, said: run.stdout + run.stderr };
}

describe("what a push must run", () => {
  /** A repository with one commit on `main`, holding a file of each kind the rules tell apart. */
  function repository() {
    const root = mkdtempSync(join(tmpdir(), "launchpad-ci-scope-"));
    const git = (...args: string[]) =>
      execFileSync(GIT, ["-c", "user.name=ci", "-c", "user.email=ci@example.invalid", "-c", "commit.gpgsign=false", ...args], { cwd: root, encoding: "utf8" }).trim();
    const write = (files: Record<string, string>) => {
      for (const [path, content] of Object.entries(files)) {
        mkdirSync(dirname(join(root, path)), { recursive: true });
        writeFileSync(join(root, path), content);
      }
    };
    const commit = (files: Record<string, string>) => {
      write(files);
      git("add", "--all");
      git("commit", "--quiet", "--message", "a commit");
      return git("rev-parse", "HEAD");
    };
    git("init", "--quiet", "--initial-branch", "main");
    commit({ "README.md": "one", "apps/api/src/index.ts": "one", "contracts/src/Hook.sol": "one", "packages/evm/src/abi.ts": "one", ".github/workflows/ci.yml": "one" });
    return { root, git, commit };
  }

  /** What the script answers for a pull request that changes `files`, on GitHub's merge commit, after `main` moved too. */
  function pullRequest(files: Record<string, string>, meanwhileOnMain: Record<string, string> = {}) {
    const { root, git, commit } = repository();
    try {
      git("checkout", "--quiet", "-b", "pr");
      commit(files);
      git("checkout", "--quiet", "main");
      if (Object.keys(meanwhileOnMain).length) commit(meanwhileOnMain);
      git("merge", "--quiet", "--no-ff", "--message", "Merge pr into main", "pr");
      return answers(script("ci-scope.mjs", ["--root", root, "--event", "pull_request"]));
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  }

  /** What the script answers for a push to `main` of one commit that changes `files`. */
  function pushToMain(files: Record<string, string>, before?: string) {
    const { root, commit, git } = repository();
    try {
      const was = git("rev-parse", "HEAD");
      commit(files);
      return answers(script("ci-scope.mjs", ["--root", root, "--event", "push", "--before", before ?? was]));
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  }

  function answers(run: { status: number | null; said: string }) {
    expect(run.status, run.said).toBe(0);
    const value = (name: string) => new RegExp(`^${name}=(.*)$`, "m").exec(run.said)?.[1];
    return { backend: value("backend"), contracts: value("contracts"), shares: value("shares"), why: run.said.split("\n")[0]! };
  }

  it("runs `check` alone for a pull request that changes only Markdown, wherever the Markdown is", () => {
    const docs = pullRequest({ "README.md": "two", "docs/features/ci.md": "new", "contracts/README.md": "new" });
    expect(docs).toMatchObject({ backend: "false", contracts: "false" });
    expect(docs.why).toContain("check alone: the 3 changed file(s) are all Markdown");
  });

  it("runs the backend suite and not the contracts for a pull request that leaves the EVM side alone", () => {
    const api = pullRequest({ "apps/api/src/index.ts": "two" });
    expect(api).toMatchObject({ backend: "true", contracts: "false" });
    // Markdown starts nothing, under contracts/ either: the Foundry job reads none of it.
    expect(pullRequest({ "apps/api/src/index.ts": "two", "contracts/GATE.md": "new" })).toMatchObject({ backend: "true", contracts: "false" });
    // What `main` changed meanwhile is not the pull request's change: GitHub's merge commit is read against its base.
    expect(pullRequest({ "apps/api/src/index.ts": "two" }, { "contracts/src/Hook.sol": "two" })).toMatchObject({ backend: "true", contracts: "false" });
    expect(pullRequest({ "README.md": "two" }, { "apps/api/src/index.ts": "two" })).toMatchObject({ backend: "false", contracts: "false" });
  });

  it("runs the contracts too when a pull request changes the contracts, the EVM package or CI itself", () => {
    for (const path of ["contracts/src/Hook.sol", "contracts/test/fork/Fork.t.sol", "packages/evm/src/abi.ts", ".github/workflows/ci.yml", "scripts/ci-scope.mjs"]) {
      expect(pullRequest({ [path]: "two" }), path).toMatchObject({ backend: "true", contracts: "true" });
    }
  });

  it("runs everything on a push to `main` that changes more than Markdown, and `check` alone when it does not", () => {
    expect(pushToMain({ "apps/api/src/index.ts": "two" })).toMatchObject({ backend: "true", contracts: "true" });
    expect(pushToMain({ "README.md": "two" })).toMatchObject({ backend: "false", contracts: "false" });
  });

  it("runs everything whenever the change cannot be read", () => {
    // A branch's first push names no commit before it, and a commit git cannot find or fetch is no base either.
    const first = pushToMain({ "README.md": "two" }, "0".repeat(40));
    expect(first).toMatchObject({ backend: "true", contracts: "true" });
    expect(first.why).toContain("the push names no commit before it");
    expect(pushToMain({ "README.md": "two" }, "1".repeat(40))).toMatchObject({ backend: "true", contracts: "true" });
    const { root } = repository();
    try {
      // A pull request's run that is not on a merge commit, and a manual run.
      expect(answers(script("ci-scope.mjs", ["--root", root, "--event", "pull_request"]))).toMatchObject({ backend: "true", contracts: "true" });
      expect(answers(script("ci-scope.mjs", ["--root", root, "--event", "workflow_dispatch"]))).toMatchObject({ backend: "true", contracts: "true" });
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("names one share for each the plan counts, from 1", () => {
    const { shares } = sharePlan();
    expect(JSON.parse(pullRequest({ "apps/api/src/index.ts": "two" }).shares!)).toEqual(Array.from({ length: shares }, (_, i) => i + 1));
  });
});

describe("the backend suite in shares", () => {
  const files = testFiles();
  const { shares: count, seconds } = sharePlan();
  const timeOf = (share: string[]) => share.reduce((sum, file) => sum + (seconds[file] ?? 0), 0);

  it("finds this suite's test files, this one among them", () => {
    expect(files).toContain("src/ci.test.ts");
    expect(files).toContain("src/launch.test.ts");
    expect(files.every((file) => /\.test\.ts$/.test(file))).toBe(true);
  });

  it("deals every file into exactly one share, however many shares there are", () => {
    for (const n of [1, 2, 3, count, 8, files.length]) {
      const shares = split(files, n, seconds);
      expect(shares).toHaveLength(n);
      expect(shares.flat().sort(), `${n} shares`).toEqual(files);
      expect(shares.every((share) => share.length > 0), `${n} shares`).toBe(true);
    }
    // More shares than files leaves shares empty, which the lint refuses; no file is lost or dealt twice even so.
    expect(split(files, files.length + 3, seconds).flat().sort()).toEqual(files);
  });

  it("deals the same shares whatever order the files come in, so separate runners agree", () => {
    expect(split([...files].reverse(), count, seconds)).toEqual(split(files, count, seconds));
    expect(Array.from({ length: count }, (_, i) => shareFiles(`${i + 1}/${count}`))).toEqual(split(files, count, seconds));
  });

  it("keeps the shares within one file's time of each other", () => {
    const longest = Math.max(...files.map((file) => seconds[file] ?? 0));
    const times = split(files, count, seconds).map(timeOf);
    expect(Math.max(...times) - Math.min(...times)).toBeLessThanOrEqual(longest);
    // As recorded, far closer than that: the slowest share is within a tenth of an even split.
    expect(Math.max(...times)).toBeLessThanOrEqual((timeOf(files) / count) * 1.1);
  });

  it("places a file with no time on record as an ordinary one, and spreads the files that took no time", () => {
    const known = { "a.test.ts": 100, "b.test.ts": 60, "c.test.ts": 40, "d.test.ts": 20 };
    // The median of the four is 60: the new file is dealt third, after `b` and before `c`, and opens the third share.
    expect(split(["new.test.ts", ...Object.keys(known)], 3, known)).toEqual([["a.test.ts"], ["b.test.ts", "c.test.ts"], ["d.test.ts", "new.test.ts"]]);
    // Six files recorded at 0 (skipped where the times were taken) even out the shares' sizes, never all to the lightest.
    const skipped = Object.fromEntries(Array.from({ length: 6 }, (_, i) => [`evm-${i}.test.ts`, 0]));
    const spread = split([...Object.keys(known), ...Object.keys(skipped)], 3, { ...known, ...skipped });
    expect(spread.map((share) => share.filter((file) => file.startsWith("evm-")).length).sort()).toEqual([1, 2, 3]);
    expect(spread.map((share) => share.length)).toEqual([4, 3, 3]);
  });

  it("refuses a share that is not one of the shares", () => {
    expect(parseShare("2/5")).toEqual({ index: 2, count: 5 });
    for (const spec of ["0/5", "6/5", "2", "2/0", "two/five", ""]) expect(() => parseShare(spec), spec).toThrow("BACKEND_SHARE");
  });

  it("passes the lint on this suite: vitest runs every file in exactly one of CI's shares", () => {
    const run = script("backend-shares.mjs", []);
    expect(run.said).toContain(`${files.length} test files, each in exactly one of ${count} shares`);
    expect(run.status).toBe(0);
  });

  it("fails the lint when a file is in no share, in two shares, or a share is empty", () => {
    // A suite whose config deals its files wrongly on purpose: `a` to the first two shares, `b` to the third, `c` to
    // none, and nothing to the rest. The check reads what vitest would run, so it sees all three faults.
    const suite = mkdtempSync(join(tmpdir(), "launchpad-ci-shares-"));
    try {
      for (const name of ["a", "b", "c"]) writeFileSync(join(suite, `${name}.test.ts`), "");
      writeFileSync(
        join(suite, "vitest.config.mjs"),
        `const share = Number((process.env.BACKEND_SHARE ?? "").split("/")[0]);
         export default { test: { include: !share ? ["*.test.ts"] : share <= 2 ? ["a.test.ts"] : share === 3 ? ["b.test.ts"] : ["none.test.ts"] } };`,
      );
      const run = script("backend-shares.mjs", ["--suite", suite]);
      expect(run.status, run.said).toBe(1);
      expect(run.said).toContain(`a.test.ts is in shares 1/${count} and 2/${count}: CI would run it 2 times`);
      expect(run.said).toContain("c.test.ts is in no share: CI would never run it");
      if (count > 3) expect(run.said).toContain(`share ${count}/${count} has no test file`);
      expect(run.said).not.toContain("b.test.ts");
    } finally {
      rmSync(suite, { recursive: true, force: true });
    }
  });
});
