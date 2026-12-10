// CLAUDE.md stays under its byte cap, with a margin so that two changes landing together cannot pass it (#58).
//
// CLAUDE.md is loaded whole into every agent session, so it stays an index: the frontier, the hard rules and pointers
// into docs/agents. The cap alone did not hold it: two pull requests that each kept it could pass it together, with
// no conflict to warn either, and `main` then failed the lint on a merge that was green (the file stood at 19,995 of
// 20,000 bytes on 2026-12-10, with three open pull requests editing it). So this check measures the file as it would
// stand on `main` once this checkout is merged into it, and holds a margin:
//   - the file never passes the cap, whoever changed it;
//   - a change that grows it may add at most the margin, and must leave it at the cap less the margin or under.
// Two changes that each pass against the same `main` then stay under the cap together, whatever order they land in.
// A change that leaves the file alone, or shrinks it, passes at any size under the cap, so `main` is never red for
// what an earlier merge did: only the next change that would grow the file is told to shrink it first.
//
// `main` is read from the remote: the check fetches `origin/main` (a few bytes when nothing moved), so the answer
// holds for whatever landed a moment ago, and run just before a squash it is the check on the merge's own result.
// Offline it reads the `origin/main` the checkout has, and with none at all it holds the file to the margin.
// In CI the checkout of a pull request is the merge already, and is measured against the commit it was merged with;
// the checkout of `main` itself is held to the cap alone.
//
// `--root <dir>` checks another repository's CLAUDE.md, with these figures.
/* global console, process */
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

// The cap: what the file may never pass. The owner's figure of 2026-11-12, when the file was cut from 126,567 bytes.
const CAP = 20_000;
// The margin: the most one change may add, and the room it must leave under the cap.
const MARGIN = 1_000;
const REMOTE = "origin";
const BRANCH = "main";
const FILE = "CLAUDE.md";

const here = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const rootArg = process.argv.indexOf("--root");
const root = rootArg === -1 ? here : resolve(process.argv[rootArg + 1]);

/**
 * What the figures say of a change: `result` is the file's size once the change is on `main`, `main` its size there
 * now, or null when `main` cannot be read. A string that says what is wrong, or null.
 */
function refusal({ result, main }) {
  const fix = "Move detail to docs/agents (traps/, settled.md, code-map.md, run-and-test.md) and keep one line here.";
  if (result > CAP) return `${FILE} is ${result} bytes, over the ${CAP} byte cap.\n${fix}`;
  const ceiling = CAP - MARGIN;
  if (main === null) {
    if (result <= ceiling) return null;
    return `${FILE} is ${result} bytes, and ${REMOTE}/${BRANCH} could not be read to see whether this change grew it: without that it is held to ${ceiling}, the ${CAP} byte cap less the margin of ${MARGIN}.\n${fix}`;
  }
  if (result <= main) return null;
  const why = `two changes that land together must not pass the ${CAP} byte cap between them`;
  if (result > ceiling) {
    return `This change grows ${FILE} from ${main} to ${result} bytes: a change may grow it only while it stays at ${ceiling} or under, ${MARGIN} under the cap, since ${why}.\n${fix}`;
  }
  if (result - main > MARGIN) {
    return `This change adds ${result - main} bytes to ${FILE} (${main} to ${result}): one change may add ${MARGIN} at most, since ${why}.\n${fix}`;
  }
  return null;
}

/** The check on itself: the cases it must refuse and allow, and the promise the margin makes. A string per failure. */
function selfCheck() {
  const wrong = [];
  const cases = [
    ["a file over the cap that nothing changed", { result: CAP + 1, main: CAP + 1 }, false],
    ["a file at the cap that nothing changed", { result: CAP, main: CAP }, true],
    ["a file over the margin that a change shrank", { result: CAP - 1, main: CAP }, true],
    ["a change that grows the file to the margin", { result: CAP - MARGIN, main: CAP - MARGIN - 1 }, true],
    ["a change that grows the file past the margin", { result: CAP - MARGIN + 1, main: CAP - MARGIN }, false],
    ["a change that adds the margin", { result: CAP - 2 * MARGIN, main: CAP - 3 * MARGIN }, true],
    ["a change that adds more than the margin", { result: CAP - 2 * MARGIN + 1, main: CAP - 3 * MARGIN }, false],
    ["a file at the margin with no main to read", { result: CAP - MARGIN, main: null }, true],
    ["a file past the margin with no main to read", { result: CAP - MARGIN + 1, main: null }, false],
  ];
  for (const [what, figures, allowed] of cases) {
    if ((refusal(figures) === null) !== allowed) wrong.push(`${what} is ${allowed ? "refused" : "allowed"}`);
  }
  // The promise: from any size of main, the two largest growths that each pass leave the file at the cap or under.
  for (let main = 0; main <= CAP; main += 50) {
    let most = 0;
    for (let grown = MARGIN + 50; grown > 0; grown -= 50) {
      if (refusal({ result: main + grown, main }) === null) {
        most = grown;
        break;
      }
    }
    if (main + 2 * most > CAP) wrong.push(`two changes of ${most} bytes each pass on a main of ${main} bytes and reach ${main + 2 * most} together`);
  }
  return wrong;
}

const git = (...args) => spawnSync("git", args, { cwd: root, env: { ...process.env, GIT_TERMINAL_PROMPT: "0" }, timeout: 30_000 });
const text = (run) => (run.status === 0 ? run.stdout.toString().trim() : null);

/**
 * What this checkout would do to `main`'s copy of the file: `result`, the file's size once the checkout is merged in,
 * `main`, its size there now (null when `main` cannot be read), and `said`, how the two were found.
 */
function measure(ours) {
  const asItIs = { result: ours.length, main: ours.length };
  // main's own checkout, as CI has it when it runs a push to main: nothing is being landed, so only the cap holds.
  // Without this a commit of main would be measured against a later one, and fail for what that one took out.
  if (text(git("symbolic-ref", "--short", "--quiet", "HEAD")) === BRANCH) return { ...asItIs, said: `this checkout is ${BRANCH} itself` };

  // A shallow checkout (CI's) stays shallow; a whole one must never be given a depth, which would cut its history.
  const shallow = text(git("rev-parse", "--is-shallow-repository")) === "true";
  if (shallow) {
    // CI's checkout of a pull request is one commit, the merge of the branch into main that GitHub made. Its first
    // parent is the main it was merged with, and that commit is the one to measure against: main's tip of a minute
    // later may hold another landing, which this merge does not.
    const header = (text(git("cat-file", "commit", "HEAD")) ?? "").split("\n\n")[0];
    const parents = [...header.matchAll(/^parent ([0-9a-f]+)$/gm)].map((match) => match[1]);
    if (parents.length === 2 && git("fetch", "--quiet", "--no-tags", "--depth=1", REMOTE, parents[0]).status === 0) {
      const file = git("cat-file", "blob", `${parents[0]}:${FILE}`);
      const main = file.status === 0 ? file.stdout.length : 0;
      return { result: ours.length, main, said: `this checkout is the merge into ${BRANCH} at ${parents[0].slice(0, 8)}: ${main} bytes there` };
    }
  }

  const ref = `refs/remotes/${REMOTE}/${BRANCH}`;
  const fetched = git("fetch", "--quiet", "--no-tags", ...(shallow ? ["--depth=1"] : []), REMOTE, `+refs/heads/${BRANCH}:${ref}`).status === 0;
  const commit = text(git("rev-parse", "--verify", "--quiet", `${ref}^{commit}`));
  if (!commit) return { result: ours.length, main: null, said: `no ${REMOTE}/${BRANCH} to read` };
  const file = git("cat-file", "blob", `${commit}:${FILE}`);
  const main = file.status === 0 ? file.stdout.length : 0;
  const said = `${REMOTE}/${BRANCH} at ${commit.slice(0, 8)}${fetched ? "" : ", not fetched now"}: ${main} bytes`;

  // The checkout holds all of main, or main has no such file, or the history between them cannot be read: as it is.
  const head = text(git("rev-parse", "--verify", "--quiet", "HEAD^{commit}"));
  const base = head && text(git("merge-base", head, commit));
  if (!base || base === commit || file.status !== 0) return { result: ours.length, main, said };
  // main has moved since: the three-way merge of the file here with main's, which is what a merge would leave.
  const baseFile = git("cat-file", "blob", `${base}:${FILE}`);
  const folder = mkdtempSync(join(tmpdir(), "claude-md-size-"));
  try {
    writeFileSync(join(folder, "base"), baseFile.status === 0 ? baseFile.stdout : "");
    writeFileSync(join(folder, "main"), file.stdout);
    const merge = git("merge-file", "-p", "--quiet", resolve(root, FILE), join(folder, "base"), join(folder, "main"));
    if (merge.status === 0) return { result: merge.stdout.length, main, said, how: `${merge.stdout.length} merged into ${REMOTE}/${BRANCH}` };
    // A conflict: the pull request cannot land until main is merged in, and the check runs again on that merge.
    return { result: ours.length, main, said, how: `in conflict with ${REMOTE}/${BRANCH}'s, so measured as it is here until ${BRANCH} is merged in` };
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
}

const problems = selfCheck().map((what) => `scripts/checks/claude-md-size.mjs: the check no longer holds, ${what}`);
const ours = readFileSync(resolve(root, FILE));
const measured = measure(ours);
const refused = refusal(measured);
if (refused) problems.push(refused);

if (problems.length > 0) {
  for (const problem of problems) console.error(problem);
  console.error(`(${FILE}: ${ours.length} bytes here${measured.how ? `, ${measured.how}` : ""}; ${measured.said}.)`);
  process.exit(1);
}
const room = Math.max(0, Math.min(CAP - MARGIN - measured.result, MARGIN));
const size = measured.how ? `${ours.length} here, ${measured.how},` : `${ours.length}`;
console.log(`${FILE}: ${size} of ${CAP} bytes (${measured.said}); ${room > 0 ? `a change may add ${room}` : "the next change to it must shrink it"}.`);
