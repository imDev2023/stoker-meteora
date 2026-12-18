// The places every lane used to edit are files of their own (#58, docs/features/lint.md): a lint check is a file in
// scripts/checks that the runner finds, a history entry is a file under docs/agents/history, and CLAUDE.md's cap is
// measured as the file would stand on `main`, with a margin. Proven here on scratch repositories, each with a remote of
// its own: the old layouts conflict as they did between the pull requests open on 2026-12-10, the new ones merge with
// nothing to resolve, and a branch that kept the cap alone is refused once another has landed.
// And Raydium stays gone (stoker-meteora #19): a file that names its SDK or a program of its is refused.
// Nothing here uses the suite's stack: the checks are started as `pnpm lint` starts them, on another repository.
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, dirname, isAbsolute, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, describe, expect, it } from "vitest";

const REPO = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
const RUNNER = join(REPO, "scripts", "lint.mjs");
const SIZE_CHECK = join(REPO, "scripts", "checks", "claude-md-size.mjs");
const HISTORY_CHECK = join(REPO, "scripts", "checks", "history-entries.mjs");
const RAYDIUM_CHECK = join(REPO, "scripts", "checks", "raydium-gone.mjs");

// Git's own folder goes first on the PATH, for this file's two hundred starts of it and for the checks, which start
// it by name: a program found late on the PATH is slow to start on the owner's Mac (docs/agents/traps/backend-tests.md),
// and this file took four minutes there before, thirty seconds since.
const GIT_FOLDER = (process.env.PATH ?? "").split(delimiter).find((folder) => isAbsolute(folder) && existsSync(join(folder, "git")));
// Git as a runner has it: no configuration of the machine's, no hook, no signing, no prompt.
const GIT_ENV = {
  ...process.env,
  ...(GIT_FOLDER ? { PATH: `${GIT_FOLDER}${delimiter}${process.env.PATH}` } : {}),
  GIT_CONFIG_GLOBAL: "/dev/null",
  GIT_CONFIG_NOSYSTEM: "1",
  GIT_TERMINAL_PROMPT: "0",
  GIT_AUTHOR_NAME: "Lint test",
  GIT_AUTHOR_EMAIL: "lint@test.invalid",
  GIT_COMMITTER_NAME: "Lint test",
  GIT_COMMITTER_EMAIL: "lint@test.invalid",
};

const scratch = mkdtempSync(join(tmpdir(), "launchpad-lint-"));
afterAll(() => rmSync(scratch, { recursive: true, force: true }));
let repositories = 0;

type Files = Record<string, string>;

/** A repository of `files` on `main`, pushed to a bare `origin` beside it; with `remote: false` it has no remote. */
function repository(files: Files, { remote = true } = {}) {
  const root = join(scratch, `repository-${++repositories}`);
  mkdirSync(root);
  const git = (...args: string[]) => execFileSync("git", args, { cwd: root, env: GIT_ENV, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
  /** A merge of `branch` into what is checked out: whether git made it, and what it said. */
  const merge = (branch: string) => {
    const run = spawnSync("git", ["merge", "--no-edit", branch], { cwd: root, env: GIT_ENV, encoding: "utf8" });
    return { clean: run.status === 0, said: run.stdout + run.stderr };
  };
  const write = (changed: Files) => {
    for (const [path, content] of Object.entries(changed)) {
      mkdirSync(dirname(join(root, path)), { recursive: true });
      writeFileSync(join(root, path), content);
    }
  };
  /** Writes `changed` and commits it on the branch that is checked out. */
  const commit = (changed: Files) => {
    write(changed);
    git("add", "--all");
    git("commit", "--quiet", "--message", "a change");
  };
  /** A new branch from `main` that holds `changed`, with `main` checked out again afterwards. */
  const branch = (name: string, changed: Files) => {
    git("checkout", "--quiet", "-b", name, "main");
    commit(changed);
    git("checkout", "--quiet", "main");
  };
  /** Lands `name` on `main`, here and on the remote, as a merged pull request does. */
  const land = (name: string) => {
    git("checkout", "--quiet", "main");
    const landed = merge(name);
    git("push", "--quiet", "origin", "main");
    return landed;
  };
  const read = (path: string) => readFileSync(join(root, path), "utf8");
  const run = (script: string, ...args: string[]) => {
    const ran = spawnSync(process.execPath, [script, "--root", root, ...args], { env: GIT_ENV, encoding: "utf8" });
    return { status: ran.status, said: ran.stdout + ran.stderr };
  };

  git("init", "--quiet", "--initial-branch", "main");
  commit(files);
  if (remote) {
    const origin = `${root}-origin.git`;
    execFileSync("git", ["init", "--quiet", "--bare", "--initial-branch", "main", origin], { env: GIT_ENV });
    git("remote", "add", "origin", origin);
    git("push", "--quiet", "--set-upstream", "origin", "main");
  }
  return { root, git, merge, write, commit, branch, land, read, run };
}

const PASSES = (says: string) => `// ${says}\nconsole.log("ran: ${says}");\n`;
const FAILS = (says: string) => `// ${says}\nconsole.error("ran and failed: ${says}");\nprocess.exit(1);\n`;

describe("pnpm lint's runner", () => {
  it("runs every file of scripts/checks, goes on past one that fails and names each that failed", () => {
    const failing = repository({
      "scripts/checks/alpha.mjs": FAILS("Alpha holds."),
      "scripts/checks/beta.mjs": PASSES("Beta holds."),
      "scripts/checks/gamma.mjs": FAILS("Gamma holds."),
    }).run(RUNNER);
    expect(failing.said).toContain("ran and failed: Alpha holds.");
    expect(failing.said).toContain("ran: Beta holds.");
    expect(failing.said).toContain("ran and failed: Gamma holds.");
    expect(failing.said).toContain("lint: 2 of 3 failed (alpha, gamma)");
    expect(failing.status).toBe(1);

    const passing = repository({ "scripts/checks/alpha.mjs": PASSES("Alpha holds."), "scripts/checks/beta.mjs": PASSES("Beta holds.") }).run(RUNNER);
    expect(passing.said).toContain("lint: all 2 checks passed.");
    expect(passing.status).toBe(0);
  });

  it("lists each check with what its first line says it holds, and runs one alone by its name", () => {
    const repo = repository({ "scripts/checks/alpha.mjs": FAILS("Alpha holds."), "scripts/checks/beta.mjs": PASSES("Beta holds.") });
    const listed = repo.run(RUNNER, "--list");
    expect(listed.said).toContain("alpha - scripts/checks/alpha.mjs\n  Alpha holds.");
    expect(listed.said).toContain("beta - scripts/checks/beta.mjs\n  Beta holds.");
    expect(listed.said).not.toContain("ran");
    expect(listed.status).toBe(0);

    const one = repo.run(RUNNER, "beta");
    expect(one.said).toContain("ran: Beta holds.");
    expect(one.said).not.toContain("Alpha");
    expect(one.status).toBe(0);

    const unknown = repo.run(RUNNER, "delta");
    expect(unknown.said).toContain("no check is named delta. The names: alpha, beta.");
    expect(unknown.status).toBe(2);
  });

  it("refuses a folder that holds anything but checks, and a check that does not say what it holds", () => {
    const helper = repository({ "scripts/checks/alpha.mjs": PASSES("Alpha holds."), "scripts/checks/shared.json": "{}\n" }).run(RUNNER);
    expect(helper.said).toContain("ran: Alpha holds.");
    expect(helper.said).toContain("scripts/checks/shared.json is not a check");
    expect(helper.status).toBe(1);

    const folder = repository({ "scripts/checks/alpha.mjs": PASSES("Alpha holds."), "scripts/checks/lib/shared.mjs": PASSES("A helper.") }).run(RUNNER);
    expect(folder.said).toContain("scripts/checks/lib is not a check");
    expect(folder.status).toBe(1);

    const silent = repository({ "scripts/checks/alpha.mjs": 'console.log("ran with no first line");\n' }).run(RUNNER);
    expect(silent.said).toContain("scripts/checks/alpha.mjs does not open with a `// ` line that says what it holds");
    expect(silent.status).toBe(1);
  });
});

describe("two branches that each add a lint check", () => {
  it("conflicted on the one line that chained the checks", () => {
    const line = (checks: string[]) => `${JSON.stringify({ scripts: { lint: ["eslint .", ...checks.map((check) => `node scripts/${check}.mjs`)].join(" && ") } }, null, 2)}\n`;
    const repo = repository({ "package.json": line(["alpha"]) });
    repo.branch("one", { "package.json": line(["alpha", "one"]), "scripts/one.mjs": PASSES("One holds.") });
    repo.branch("two", { "package.json": line(["alpha", "two"]), "scripts/two.mjs": PASSES("Two holds.") });
    expect(repo.land("one").clean).toBe(true);
    const second = repo.merge("two");
    expect(second.clean).toBe(false);
    expect(second.said).toContain("CONFLICT (content): Merge conflict in package.json");
  });

  it("merge with nothing to resolve now that a check is a file, and the merged lint runs both", () => {
    const repo = repository({ "scripts/checks/alpha.mjs": PASSES("Alpha holds.") });
    repo.branch("one", { "scripts/checks/one.mjs": PASSES("One holds.") });
    repo.branch("two", { "scripts/checks/two.mjs": PASSES("Two holds.") });
    expect(repo.land("one").clean).toBe(true);
    expect(repo.land("two").clean).toBe(true);
    const lint = repo.run(RUNNER);
    expect(lint.said).toContain("ran: One holds.");
    expect(lint.said).toContain("ran: Two holds.");
    expect(lint.said).toContain("lint: all 3 checks passed.");
    expect(lint.status).toBe(0);
  });
});

describe("two branches that each add a history entry", () => {
  const LOG = "# History\n\n## Log\n\n- 2026-12-09: the repository was made.\n- 2026-12-10: the spike landed.\n";

  it("conflicted on the log's last line", () => {
    const repo = repository({ "docs/agents/history.md": LOG });
    repo.branch("one", { "docs/agents/history.md": `${LOG}- 2026-12-10: one landed.\n` });
    repo.branch("two", { "docs/agents/history.md": `${LOG}- 2026-12-10: two landed.\n` });
    expect(repo.land("one").clean).toBe(true);
    const second = repo.merge("two");
    expect(second.clean).toBe(false);
    expect(second.said).toContain("CONFLICT (content): Merge conflict in docs/agents/history.md");
  });

  it("merge with nothing to resolve now that an entry is a file, and the log holds both", () => {
    const repo = repository({ "docs/agents/history.md": LOG });
    repo.branch("one", { "docs/agents/history/2026-12-11-101-one.md": "# 2026-12-11: one landed\n\nWhat it did.\n" });
    repo.branch("two", { "docs/agents/history/2026-12-11-102-two.md": "# 2026-12-11, later: two landed\n" });
    expect(repo.land("one").clean).toBe(true);
    expect(repo.land("two").clean).toBe(true);
    const check = repo.run(HISTORY_CHECK);
    expect(check.said).toContain("History: 2 entries under docs/agents/history");
    expect(check.status).toBe(0);
  });

  it("the lint refuses a new line in the log's file and an entry that is not named by its date", () => {
    const line = repository({ "docs/agents/history.md": `${LOG}- 2026-12-11: a line where the lanes used to meet.\n` }).run(HISTORY_CHECK);
    expect(line.said).toContain("docs/agents/history.md: line 7 is an entry of 2026-12-11: since 2026-12-10 an entry is a file of its own");
    expect(line.status).toBe(1);

    // A line of the day the folder began is let through: the pull requests open that day had theirs written.
    expect(repository({ "docs/agents/history.md": `${LOG}- 2026-12-10, later: the last line of the old kind.\n` }).run(HISTORY_CHECK).status).toBe(0);

    const named = repository({
      "docs/agents/history.md": LOG,
      "docs/agents/history/what-landed.md": "# 2026-12-11: what landed\n",
      "docs/agents/history/2026-12-11-untitled.md": "What landed.\n",
      "docs/agents/history/2026-13-01-no-such-day.md": "# 2026-13-01: what landed\n",
    }).run(HISTORY_CHECK);
    expect(named.said).toContain("docs/agents/history/what-landed.md: its name is not");
    expect(named.said).toContain("docs/agents/history/2026-12-11-untitled.md: its first line is not `# 2026-12-11` and what happened");
    expect(named.said).toContain("docs/agents/history/2026-13-01-no-such-day.md: its name starts with 2026-13-01, which is no day of the calendar");
    expect(named.status).toBe(1);
  });
});

describe("CLAUDE.md's cap", () => {
  const CAP = 20_000;
  const MARGIN = 1_000;
  const LINE = 100;
  /** A file of `bytes` bytes in lines of a hundred, each line its own, so changes at two places merge. */
  const sized = (bytes: number) => {
    const lines = Array.from({ length: Math.floor(bytes / LINE) }, (_, i) => `${String(i).padStart(4, "0")} ${"x".repeat(LINE - 6)}\n`);
    const rest = bytes % LINE;
    return lines.join("") + (rest ? `${"r".repeat(rest - 1)}\n` : "");
  };
  /** `text` with `bytes` more bytes after its line `at`. */
  const grown = (text: string, at: number, bytes: number) => {
    const lines = text.split("\n");
    lines.splice(at, 0, "g".repeat(bytes - 1));
    return lines.join("\n");
  };
  const bytesOf = (root: string) => statSync(join(root, "CLAUDE.md")).size;
  /** A repository whose main holds a file of `bytes` bytes, on a branch of its own: where a change is made. */
  const onBranch = (bytes: number, options?: { remote: boolean }) => {
    const repo = repository({ "CLAUDE.md": sized(bytes) }, options);
    repo.git("checkout", "--quiet", "-b", "change");
    return repo;
  };

  it("lets a change add the margin at most and leave the file a margin under the cap, and refuses a byte more of either", () => {
    const repo = onBranch(CAP - 2 * MARGIN);
    repo.write({ "CLAUDE.md": grown(repo.read("CLAUDE.md"), 10, MARGIN) });
    const most = repo.run(SIZE_CHECK);
    expect(most.said).toContain(`CLAUDE.md: ${CAP - MARGIN} of ${CAP} bytes`);
    expect(most.status).toBe(0);

    const far = onBranch(CAP - 3 * MARGIN);
    far.write({ "CLAUDE.md": grown(far.read("CLAUDE.md"), 10, MARGIN + 1) });
    const tooMuch = far.run(SIZE_CHECK);
    expect(tooMuch.said).toContain(`This change adds ${MARGIN + 1} bytes to CLAUDE.md (${CAP - 3 * MARGIN} to ${CAP - 2 * MARGIN + 1}): one change may add ${MARGIN} at most`);
    expect(tooMuch.status).toBe(1);

    const near = onBranch(CAP - MARGIN - 500);
    near.write({ "CLAUDE.md": grown(near.read("CLAUDE.md"), 10, 501) });
    const tooHigh = near.run(SIZE_CHECK);
    expect(tooHigh.said).toContain(`This change grows CLAUDE.md from ${CAP - MARGIN - 500} to ${CAP - MARGIN + 1} bytes: a change may grow it only while it stays at ${CAP - MARGIN} or under`);
    expect(tooHigh.status).toBe(1);
  });

  it("never passes the cap, and fails nobody for a file an earlier merge left over the margin", () => {
    // What two merges at once could leave on main before the margin: over it, under the cap.
    const repo = onBranch(CAP - 500);
    const untouched = repo.run(SIZE_CHECK);
    expect(untouched.said).toContain("the next change to it must shrink it");
    expect(untouched.status).toBe(0);
    repo.write({ "CLAUDE.md": sized(CAP - 600) });
    expect(repo.run(SIZE_CHECK).status).toBe(0);
    repo.write({ "CLAUDE.md": grown(sized(CAP - 500), 10, 1) });
    expect(repo.run(SIZE_CHECK).status).toBe(1);

    const over = onBranch(CAP + 100).run(SIZE_CHECK);
    expect(over.said).toContain(`CLAUDE.md is ${CAP + 100} bytes, over the ${CAP} byte cap.`);
    expect(over.status).toBe(1);
  });

  it("measures the file as main would hold it: a branch that passed alone is refused once another has landed", () => {
    const base = sized(CAP - 2 * MARGIN);
    const repo = repository({ "CLAUDE.md": base });
    repo.branch("one", { "CLAUDE.md": grown(base, 10, 900) });
    repo.branch("two", { "CLAUDE.md": grown(base, 150, 900) });

    // Each keeps the cap and the margin on the main it was cut from.
    repo.git("checkout", "--quiet", "one");
    expect(repo.run(SIZE_CHECK).status).toBe(0);
    repo.git("checkout", "--quiet", "two");
    expect(repo.run(SIZE_CHECK).status).toBe(0);

    // One lands. Two has not merged main in, conflicts with nothing, and GitHub would squash it as it is.
    expect(repo.land("one").clean).toBe(true);
    repo.git("checkout", "--quiet", "two");
    // Two's checkout last heard of main before one landed, as a lane's does: the check asks the remote itself.
    repo.git("update-ref", "refs/remotes/origin/main", "main~1");
    const refused = repo.run(SIZE_CHECK);
    expect(refused.said).toContain(`This change grows CLAUDE.md from ${CAP - 2 * MARGIN + 900} to ${CAP - 2 * MARGIN + 1800} bytes`);
    expect(refused.said).toContain(`${CAP - 2 * MARGIN + 900} bytes here, ${CAP - 2 * MARGIN + 1800} merged into origin/main`);
    expect(refused.status).toBe(1);

    // Two gives up 800 of its bytes and passes, and the size the check foretold is the size the merge makes.
    repo.commit({ "CLAUDE.md": grown(base, 150, 100) });
    const allowed = repo.run(SIZE_CHECK);
    expect(allowed.said).toContain(`CLAUDE.md: ${CAP - 2 * MARGIN + 100} here, ${CAP - MARGIN} merged into origin/main, of ${CAP} bytes`);
    expect(allowed.status).toBe(0);
    expect(repo.land("two").clean).toBe(true);
    expect(bytesOf(repo.root)).toBe(CAP - MARGIN);
    expect(repo.run(SIZE_CHECK).status).toBe(0);
  });

  it("keeps the cap between two changes that each passed on the same main and landed unchecked", () => {
    const base = sized(CAP - 2 * MARGIN);
    const repo = repository({ "CLAUDE.md": base });
    repo.branch("one", { "CLAUDE.md": grown(base, 10, MARGIN) });
    repo.branch("two", { "CLAUDE.md": grown(base, 150, MARGIN) });
    for (const name of ["one", "two"]) {
      repo.git("checkout", "--quiet", name);
      expect(repo.run(SIZE_CHECK).status, name).toBe(0);
    }
    expect(repo.land("one").clean).toBe(true);
    expect(repo.land("two").clean).toBe(true);
    expect(bytesOf(repo.root)).toBe(CAP);
    // main is at the cap and not over it, so its own lint stays green; the next change to the file must shrink it.
    const main = repo.run(SIZE_CHECK);
    expect(main.said).toContain("the next change to it must shrink it");
    expect(main.status).toBe(0);
  });

  it("in CI's checkout of a pull request, one commit, measures the merge against the main it was made with", () => {
    const base = sized(CAP - MARGIN - 100);
    const repo = repository({ "CLAUDE.md": base });
    repo.branch("one", { "CLAUDE.md": grown(base, 10, 200) });
    // The merge GitHub makes for a pull request, under a name of its own on the remote.
    repo.git("checkout", "--quiet", "-b", "pull-merge", "main");
    repo.git("merge", "--quiet", "--no-ff", "--no-edit", "one");
    repo.git("push", "--quiet", "origin", "pull-merge");
    // Another pull request lands before the run reads main: main's tip is now larger than this merge's file.
    repo.git("checkout", "--quiet", "main");
    repo.commit({ "CLAUDE.md": grown(base, 150, 300) });
    repo.git("push", "--quiet", "origin", "main");

    const ci = `${repo.root}-ci`;
    execFileSync("git", ["clone", "--quiet", "--depth", "1", "--branch", "pull-merge", `file://${repo.root}-origin.git`, ci], { env: GIT_ENV });
    const run = spawnSync(process.execPath, [SIZE_CHECK, "--root", ci], { env: GIT_ENV, encoding: "utf8" });
    const said = run.stdout + run.stderr;
    // Against main's tip (19,200 bytes) this merge's 19,100 would look like no growth at all.
    expect(said).toContain(`This change grows CLAUDE.md from ${CAP - MARGIN - 100} to ${CAP - MARGIN + 100} bytes`);
    expect(said).toContain("this checkout is the merge into main at ");
    expect(run.status).toBe(1);
  });

  it("holds main's own checkout to the cap alone, whatever landed after the commit it is at", () => {
    // main was left over the margin, and a later commit shrank the file: CI's run of the earlier commit stays green.
    const repo = repository({ "CLAUDE.md": sized(CAP - 500) });
    const ci = `${repo.root}-ci`;
    execFileSync("git", ["clone", "--quiet", "--depth", "1", "--branch", "main", `file://${repo.root}-origin.git`, ci], { env: GIT_ENV });
    repo.commit({ "CLAUDE.md": sized(CAP - 3 * MARGIN) });
    repo.git("push", "--quiet", "origin", "main");
    const run = spawnSync(process.execPath, [SIZE_CHECK, "--root", ci], { env: GIT_ENV, encoding: "utf8" });
    expect(run.stdout + run.stderr).toContain(`CLAUDE.md: ${CAP - 500} of ${CAP} bytes (this checkout is main itself)`);
    expect(run.status).toBe(0);
  });

  it("holds the file to the margin where there is no main to read", () => {
    const within = onBranch(CAP - MARGIN, { remote: false }).run(SIZE_CHECK);
    expect(within.said).toContain("no origin/main to read");
    expect(within.status).toBe(0);
    const past = onBranch(CAP - MARGIN + 1, { remote: false }).run(SIZE_CHECK);
    expect(past.said).toContain(`origin/main could not be read to see whether this change grew it: without that it is held to ${CAP - MARGIN}`);
    expect(past.status).toBe(1);
  });
});

describe("Meteora is the only Solana venue", () => {
  // In halves, since the check reads this file too and no file may name either.
  const SDK = ["@raydium", "io/raydium-sdk-v2"].join("-");
  const PROGRAM = ["LanMV9sAd7wArD4vJFi2q", "DdfnVhFxYSUg6eADduJ3uj"].join("");

  it("refuses a file that names Raydium's SDK or one of its programs, in its text or its name, committed or not", () => {
    const repo = repository({ "package.json": "{}\n", "docs/features/launch.md": "A coin launches on Meteora.\n" });
    expect(repo.run(RAYDIUM_CHECK)).toMatchObject({ status: 0 });
    for (const [path, content, says] of [
      ["packages/chain/src/launch.ts", `import { x } from "${SDK}";\n`, /launch\.ts names Raydium's SDK/],
      ["packages/chain/package.json", `{ "dependencies": { "${SDK}": "1.0.0" } }\n`, /package\.json names Raydium's SDK/],
      ["packages/chain/src/programs.ts", `export const CURVE = "${PROGRAM}";\n`, /programs\.ts names LaunchLab's program on mainnet/],
      [`tools/localnet/fixtures/programs/${PROGRAM}.so`, "bytes", /names LaunchLab's program on mainnet/],
    ] as const) {
      repo.write({ [path]: content });
      const ran = repo.run(RAYDIUM_CHECK);
      expect(ran.status, path).toBe(1);
      expect(ran.said, path).toMatch(says);
      rmSync(join(repo.root, path));
    }
    expect(repo.run(RAYDIUM_CHECK)).toMatchObject({ status: 0 });
  });

  it("refuses a feature record that names LaunchLab, and leaves the decisions free to", () => {
    const repo = repository({ "docs/features/launch.md": "A coin launches on Meteora.\n", "docs/adr/0031.md": "In place of LaunchLab.\n" });
    expect(repo.run(RAYDIUM_CHECK)).toMatchObject({ status: 0 });
    repo.write({ "docs/features/launch.md": "A coin launches on launchlab.\n" });
    const ran = repo.run(RAYDIUM_CHECK);
    expect(ran.status).toBe(1);
    expect(ran.said).toMatch(/docs\/features\/launch\.md names LaunchLab/);
  });
});
