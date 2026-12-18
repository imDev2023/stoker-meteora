# The lint and its checks

- In one line: `pnpm lint` runs eslint and every check it finds as a file, so a new check, a history entry or a `CLAUDE.md` edit never meets another lane's on one line.
- Venue: Any: it is the repository's own tooling and names no venue

## What it does

`pnpm lint` runs eslint and then every check of the repository, one after another.
A check is a file that exits 0 or says what is wrong.
All of them run whatever failed before, and the last lines name every one that failed, so one run of CI shows all that is wrong.

A developer who adds a check adds a file to `scripts/checks/`, and nothing else.
The runner finds the file there, so two pull requests that each add a check edit no common line and merge with nothing to resolve.

No file lists the checks.
`pnpm lint --list` prints each one in the order they run, with its path and what it holds, and `pnpm lint <name>` runs one alone.

Three checks hold the places every lane used to edit, and one holds the venue:

- The lint line: the `lint` script of the root `package.json` is the runner alone, and a check chained on it again fails.
- The history log: an entry is a file of its own under `docs/agents/history/`, named by its date, and `docs/agents/history.md` takes no new line.
- `CLAUDE.md`: the file never passes its cap, and a change that grows it may add only so much and must leave room under the cap.
  The size it measures is the file's as it would stand on `main` once the checkout is merged in, against the `main` it fetches at that moment.
  In CI a pull request's checkout is that merge already, one commit made by GitHub, and it is measured against the commit it was merged with; the checkout of `main` itself is held to the cap alone.
- The venue: no file, committed or not yet ignored, names Raydium's SDK or the id of one of its programs, in its text or its name, and no feature record names the venue Meteora replaced (`raydium-gone`, #19, ADR 0031).
  The ids are kept as hashes, so the check names none itself; decisions, history and the glossary may still say what was replaced.

What a lane can rely on:

- Two pull requests that each add a check, or each add a history entry, never conflict with one another.
- Two pull requests that each keep `CLAUDE.md`'s rule on the same `main` leave it at the cap or under when both land, in either order, with neither checked again.
- A `CLAUDE.md` that an earlier merge left over the margin fails nobody who leaves it alone or shrinks it; only a change that grows it is refused.
- Run just before a squash, `pnpm lint claude-md-size` says whether what landed a moment ago still leaves room.

What it does not do: with three or more pull requests that each grow `CLAUDE.md` and land together unchecked, the cap can still be passed.
The margin's arithmetic covers two; the run before the squash is what covers more.

## The rule it follows

Issue #58 (2026-12-10), triaged by the main session the same day with the owner away: after #54 took the feature index out of the lanes' way, the lint line, the history log's last line and `CLAUDE.md`'s cap were the shared places left, and two of them were in collision between open pull requests that day.
The triage set what to build: one runner and a folder whose every file is a check; one file an entry for the history log, with `docs/agents/history.md` keeping what it has; `CLAUDE.md` brought to 18,000 bytes or under, the cap kept at 20,000, and a margin of 1,000.
The cap itself is the owner's figure of 2026-11-12, when `CLAUDE.md` was cut from 126,567 bytes to an index.

Agent's calls on #58, the owner's to overrule:

- The checks that were there before the folder stay where they are, named in the runner: the eight of that morning, and those of the pull requests open that day as each landed (`scripts/backend-shares.mjs` of #35, `apps/web/scripts/card.mjs` and `apps/web/scripts/api-reference.mjs` of #33).
  Feature records cite them by path, tests in `tests/backend` start some of them and CI starts one, so moving them would have failed every branch open that day on its next merge of `main`, in a suite and not as a conflict.
- One change may add at most the margin, as well as leaving the file a margin under the cap.
  The triage asked for the second half; without the first, two changes on a `main` under 18,000 bytes could each pass and reach more than the cap together.
- The check fetches `origin/main` on every run, so its answer is about the `main` of that moment; offline it reads the `origin/main` the checkout has.
- A checkout of `main` itself is held to the cap alone, so a direct push to `main` is not held to the margin, and CI's run of one commit of `main` never fails for what a later commit took out.
- A line of `docs/agents/history.md` dated 2026-12-10 is let through, since the pull requests open that day had theirs written; a later date fails.
- The docs no longer list the checks (`docs/agents/code-map.md` and `docs/agents/run-and-test.md` each did, and three open pull requests edited those sentences): the list is `pnpm lint --list`.

## Settings

| Setting | Where | Today | Who may change it |
|---|---|---|---|
| The folder the runner reads | `FOLDER` in `scripts/lint.mjs` | `scripts/checks` | A code change; nothing else names it but the docs |
| The checks that predate the folder | `PREDATING` in `scripts/lint.mjs` | the checks of before 2026-12-10 and of the pull requests open that day, each with what it holds | Nobody adds one; an entry leaves when its file moves into the folder |
| What a check says it holds | the first line of its file, a `// ` comment | one line each | Whoever writes the check |
| The lint line | `RUNNER` in `scripts/checks/lint-line.mjs`, held equal to `scripts.lint` in `package.json` | `node scripts/lint.mjs` | A code change to both at once |
| `CLAUDE.md`'s cap | `CAP` in `scripts/checks/claude-md-size.mjs` | 20,000 bytes | The owner |
| The margin: the most one change may add, and the room it must leave | `MARGIN` in `scripts/checks/claude-md-size.mjs` | 1,000 bytes | The owner or the main session |
| The branch and remote the size is measured against | `BRANCH` and `REMOTE` in `scripts/checks/claude-md-size.mjs` | `main` on `origin` | A code change |
| The last day an entry may be a line of the log's file | `LINES_UNTIL` in `scripts/checks/history-entries.mjs` | 2026-12-10 | Nobody; it is the day the folder began |
| An entry's name | `NAME` in `scripts/checks/history-entries.mjs` | a date, then words in lower case with hyphens, `.md` | A code change |

## Where the code lives

- `scripts/lint.mjs` owns the lint: it is the whole of the `lint` script in `package.json`.
  Its interface is its command line: no argument, `--list`, or the names of the checks to run; `--root <dir>` runs another repository's folder alone, for tests.
- `scripts/checks/` holds the checks the runner finds: `scripts/checks/claude-md-size.mjs`, `scripts/checks/history-entries.mjs`, `scripts/checks/lint-line.mjs`, `scripts/checks/raydium-gone.mjs`, `scripts/checks/cron-list.mjs`, and every check added since.
- The checks that predate the folder: `apps/web/scripts/type.mjs`, `apps/web/scripts/contrast.mjs`, `apps/web/scripts/card.mjs`, `apps/web/scripts/api-reference.mjs`, `scripts/row-security.mjs`, `scripts/evm-deployments.mjs`, `scripts/deploy-targets.mjs`, `scripts/feature-records.mjs`, `scripts/meteora-binaries.mjs`, `scripts/web-imports.mjs` and `scripts/backend-shares.mjs`.
  Each belongs to its own feature's record; this record owns only how they are started.
- `docs/agents/history/` holds the log's entries, and `docs/agents/history.md` says how to write one.
- `.github/workflows/ci.yml`: the `check` job runs `pnpm lint` on every push, whatever the push changes (`docs/features/ci.md`).

## What guards it

`tests/backend/src/lint.test.ts`, on scratch repositories with a remote of their own, none of it using the suite's stack:

- The runner runs every file of a folder, goes on past a failure, names each check that failed and exits 1; it lists each check with its first line, runs one by name and refuses a name it does not know.
- The runner refuses a folder that holds a file which is not a check or a folder, and a check with no first line.
- Two branches that each lengthen a chained `lint` line conflict, as PRs #46 and #48 did; two that each add a file to `scripts/checks/` merge, and the merged lint runs both.
- Two branches that each append to the log's file conflict, as PRs #46, #55 and #60 did; two that each add an entry file merge, and the check counts both.
- The history check refuses a line of the log's file dated after 2026-12-10, lets one of that day through, and refuses an entry with no date in its name, with a day that does not exist, or with no title.
- The size check lets a change add 1,000 bytes and reach 19,000, and refuses one byte more of either.
- It never passes a file over the cap, and passes a file an earlier merge left over the margin while nothing grows it.
- A branch that passed alone is refused once another has landed, with no merge of `main` and a remote-tracking branch that is out of date; the size it foretells is the size the merge then makes.
- Two branches that each add the margin on the same `main` leave the file at the cap, and `main`'s own lint stays green.
- In a shallow checkout of a merge commit, which is CI's of a pull request, the file is measured against the merge's first parent, fetched by its id, though `main` has moved on since.
- A shallow checkout of `main` passes under the cap whatever a later commit of `main` holds.
- With no remote to read, the file is held to the margin.
- The venue check refuses the SDK in an import or a dependency, a program's id in a file or in a file's name, committed or not: "refuses a file that names Raydium's SDK or one of its programs, in its text or its name, committed or not".
- It refuses the old venue's name in a feature record in any case, and leaves an ADR free to use it.

Each of `scripts/checks/claude-md-size.mjs` and `scripts/checks/history-entries.mjs` also holds itself on every run: it tries its own cases and fails when one goes the wrong way, and the size check proves for every size of `main` that the two largest changes it allows stay at the cap or under.
`scripts/checks/lint-line.mjs` is the guard on the line itself.

Not tested: the runner's own steps on this repository (eslint and the checks that predate the folder) have no test but `pnpm lint` itself, which CI runs on every push.
Not tested: the fetch of a commit by its id against GitHub itself; the test's remote is a folder, and the first run of CI on #58's own pull request is the proof on the real one.

## How to change it

Add a check: write `scripts/checks/<name>.mjs`.
Its first line is `// ` and what it holds, in one line; it finds the repository from its own location, prints one line when it passes and exits with another status than 0 when it does not.
Run `pnpm lint <name>`, then `pnpm lint --list` to read it as others will.
Nothing else is edited: not `package.json`, not `scripts/lint.mjs`, no list in the docs.
A helper that two checks share lives outside the folder, since every file in it is run.

Remove a check: delete its file, or its entry in `PREDATING` with its file.
Say in the feature's record what no longer guards it.

Move a check that predates the folder into it: only when no pull request is open, since records, tests (`tests/backend/src/meteora-programs.test.ts`, `tests/backend/src/ci.test.ts`) and CI (`.github/workflows/ci.yml` starts `scripts/backend-shares.mjs`) name them by path.
Move the file, change `../` to `../..` where it finds the repository, give it a first line, delete its `PREDATING` entry, and change every name of the old path in the same commit (`pnpm lint feature-records` finds the records' ones).

Change the cap or the margin: `CAP` or `MARGIN` in `scripts/checks/claude-md-size.mjs`, then the sentence of `CLAUDE.md`'s "Keeping this file small" that says both, and the figures in this record and in `tests/backend/src/lint.test.ts`, which names them once at the top of its last block.
The check's own cases follow the two constants.
A margin of zero is the plain cap again, and two pull requests can then pass it together.

Write a history entry: `docs/agents/history.md`, "Where a new entry goes".

What cannot change: a line already in `docs/agents/history.md` stays there, and stoker's history above 2026-12-09 is stoker's.
What depends on this: every feature's record that names a check as its guard, and CI's `check` job.

## History

- 2026-11-12: `CLAUDE.md` cut to an index, with a lint check holding it under 20,000 bytes (stoker's own, as copied).
- 2026-12-10, #54 (PR #57): the feature index is built from the records, the first shared place taken out of the lanes' way.
- 2026-12-10, #58 (PR #66): `scripts/lint.mjs` replaces the chained `lint` line; `scripts/checks/` begins with the size check, the history check and the check on the line; the history log becomes one file an entry; `CLAUDE.md` goes from 19,995 bytes to under 18,000 by moving its code map and its commands to the top of `docs/agents/code-map.md` and `docs/agents/run-and-test.md`.
- 2026-12-18, #19: `scripts/checks/raydium-gone.mjs`, once Meteora is the only Solana venue.
