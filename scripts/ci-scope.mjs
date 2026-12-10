// What a push must run in CI (issue #35; the record is docs/features/ci.md).
//
// The workflow's `scope` job runs this first, and the other jobs read its three answers:
//   backend    whether the backend suite's shares run;
//   contracts  whether the Foundry workspace is built and tested;
//   shares     the shares to run, a JSON list from 1 to `shares` in tests/backend/shares.json.
// The rules, in order:
//   1. Markdown starts nothing: a push whose every changed file ends in `.md` runs `check` alone.
//   2. Anything else runs the backend suite.
//   3. The contracts run when a changed file, Markdown apart, is under one of EVM_PATHS, and on every push that is
//      not a pull request's (a push to `main`, a manual run), so `main` proves the whole of what landed.
// Whenever the change cannot be read (no base commit, a failing git, an empty list) everything runs: a doubt never
// skips a job. `backend` and `contracts` stay the names of the two verdict jobs, green when nothing was due.
//
// A pull request's run checks out GitHub's merge commit, whose first parent is the base branch: `HEAD^1..HEAD` is
// what the pull request would land. A push names the commit it replaced (`--before`).
//
// `--root <dir>` reads another repository's change (the backend suite uses it); `--event` and `--before` stand in
// for GITHUB_EVENT_NAME and the push's `before`. Runs on the runner's own Node, with no dependency.
/* global console, process */
import { execFileSync } from "node:child_process";
import { appendFileSync, readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const here = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const arg = (name) => {
  const at = process.argv.indexOf(name);
  return at === -1 ? undefined : process.argv[at + 1];
};
const root = resolve(arg("--root") ?? here);
const event = arg("--event") ?? process.env.GITHUB_EVENT_NAME ?? "";
const before = arg("--before") ?? "";

/** What the `foundry` job reads: the contracts, the package its build is checked against, and CI's own files. */
const EVM_PATHS = ["contracts/", "packages/evm/", ".github/", "scripts/ci-scope.mjs"];

const git = (...args) => execFileSync("git", args, { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], maxBuffer: 64 * 1024 * 1024 });
const isCommit = (rev) => {
  try {
    git("cat-file", "-e", `${rev}^{commit}`);
    return true;
  } catch {
    return false;
  }
};

/** The files the push changed, or the reason they cannot be read. */
function changed() {
  let base;
  if (event === "pull_request") {
    if (!isCommit("HEAD^2")) return { unknown: "HEAD is not a pull request's merge commit" };
    base = "HEAD^1";
  } else if (event === "push") {
    if (!/^[0-9a-f]{40}$/.test(before) || /^0+$/.test(before)) return { unknown: "the push names no commit before it" };
    if (!isCommit(before)) {
      try {
        git("fetch", "--quiet", "--depth=1", "origin", before);
      } catch {
        return { unknown: `the commit before the push, ${before.slice(0, 8)}, cannot be fetched` };
      }
    }
    base = before;
  } else {
    return { unknown: event ? `a ${event} run` : "no event is named" };
  }
  try {
    const files = git("diff", "--name-only", "-z", "--no-renames", base, "HEAD").split("\0").filter(Boolean);
    return files.length ? { files } : { unknown: "the push changes no file" };
  } catch (e) {
    return { unknown: `git could not compare ${base} with HEAD (${String(e.stderr ?? e.message).trim().split("\n")[0]})` };
  }
}

const change = changed();
const code = (change.files ?? []).filter((file) => !/\.md$/i.test(file));
const evm = code.filter((file) => EVM_PATHS.some((path) => (path.endsWith("/") ? file.startsWith(path) : file === path)));

let backend, contracts, why;
if (change.unknown) {
  [backend, contracts, why] = [true, true, `everything runs: ${change.unknown}`];
} else if (code.length === 0) {
  [backend, contracts, why] = [false, false, `check alone: the ${change.files.length} changed file(s) are all Markdown`];
} else if (event !== "pull_request") {
  [backend, contracts, why] = [true, true, `everything runs: a ${event} outside a pull request, ${code.length} file(s) changed besides Markdown`];
} else if (evm.length) {
  [backend, contracts, why] = [true, true, `everything runs: the EVM side or CI itself changed (${evm.slice(0, 3).join(", ")}${evm.length > 3 ? ", ..." : ""})`];
} else {
  [backend, contracts, why] = [true, false, `the backend suite runs and the contracts do not: none of the ${code.length} changed file(s) besides Markdown is under ${EVM_PATHS.join(", ")}`];
}

const { shares } = JSON.parse(readFileSync(resolve(here, "tests/backend/shares.json"), "utf8"));
if (!Number.isInteger(shares) || shares < 1) {
  console.error(`tests/backend/shares.json: "shares" is ${JSON.stringify(shares)}, and the suite runs in one share or more`);
  process.exit(1);
}
const answers = { backend, contracts, shares: JSON.stringify(Array.from({ length: shares }, (_, i) => i + 1)) };

console.log(why);
for (const [name, value] of Object.entries(answers)) console.log(`${name}=${value}`);
if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, Object.entries(answers).map(([name, value]) => `${name}=${value}\n`).join(""));
if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `**What this push runs:** ${why}.\n`);
