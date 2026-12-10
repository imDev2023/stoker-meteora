# CI

- In one line: What a push runs on GitHub: the lint, the backend suite in five shares on stacks of their own, and the contracts only when the EVM side changed, under the three names a pull request waits for.
- Venue: None: it runs the lint, the backend suite on the test bed, and the contracts

## What it does

Every pull request and every push to `main` is checked by one GitHub Actions workflow, `.github/workflows/ci.yml`.
Three names are what a pull request waits for, and they never change: `check`, `backend` and `contracts`.
Each is one line in `gh pr checks`, green when its work passed or when none was due, red when any part of it failed, was cancelled or never ran.

- `check` runs `pnpm lint`, `pnpm typecheck` and `pnpm test:chain` on every push, whatever it changes.
- `backend` is the verdict on the backend suite, which runs as five jobs at once, `share (1)` to `share (5)`.
  Each share has a runner, a Postgres, a local chain and an API of its own, and runs its own part of the test files.
  Every test file is in exactly one share, and a new test file is in one from its first push, with no edit to the workflow.
- `contracts` is the verdict on the Foundry workspace, which the `foundry` job builds, tests and puts through the security gate.
- `scope` runs first and decides what the push must run.

What runs when:

| The push | `check` | The shares | `foundry` |
|---|---|---|---|
| A pull request that changes only Markdown | runs | skipped, `backend` green | skipped, `contracts` green |
| A pull request that changes anything else, none of it under `contracts/`, `packages/evm/` or CI's own files | runs | all run | skipped, `contracts` green |
| A pull request that changes a file under `contracts/` or `packages/evm/`, the workflow or `scripts/ci-scope.mjs` | runs | all run | runs |
| A push to `main` that changes more than Markdown, and a manual run | runs | all run | runs |
| A push to `main` that changes only Markdown | runs | skipped, `backend` green | skipped, `contracts` green |
| Any push whose change cannot be read | runs | all run | runs |

A line that reads `skipping` for `share` or `foundry` is this table at work, not a fault: wait for the three names.
GitHub lists a job only once the jobs it waits for have ended, so `backend` and `contracts` are absent from `gh pr checks` until the shares and `foundry` have ended: a name that is absent is pending, never passed.
A pull request's newer push ends the run of the push before it, so only the head's run goes on; every commit on `main` keeps its run.

What it reports: `gh pr checks` shows each share's time on its line.
The run's summary page shows what `scope` decided and why, each share's files with the seconds each took, and under `backend` each share's time on its runner and the wait from the start of the run to the verdict.

The times, measured on 2026-12-10.
Before: the whole suite as one job took 28 to 30 minutes on a runner, and the contracts 22 to 28, on every push.
In shares (pull request #48, run 48501423544): the five shares took 6m02s to 7m40s each on their runners, and `backend` was green 7m54s after the run started.
A share's job is about a minute of setup, 40 seconds for the stack to start, then its tests.
When runners are short a share waits for one: on run 48501646883 two shares started a minute late and `backend` took 9m10s.
A push of Markdown alone had all three names green after 75 seconds (run 48501639622).
A push that changes the EVM side or CI itself still waits for `foundry`: 28m10s on pull request #48.

The UI suite never runs in CI: its pixel baselines exist for `darwin` only (`docs/features/test-bed.md`).

## The rule it follows

Issue #35, 2026-12-10, on the owner's word that the project be completed as soon as possible: every lane waits for CI on its pull request's head, and again after `main` is merged in.
The relay's runbook fixes the three names, and that `main` is never left with a red or a missing one.
ADR 0031 and `docs/features/local-chain-meteora-programs.md` fix that Meteora's programs are fetched from devnet at every start in CI and are never cached there: a cache on GitHub would be a copy of the binaries held by a public repository, and keeping one is the owner's call.

Agent's calls, issue #35, 2026-12-10, the owner's to overrule:

- A share's time limit is 20 minutes (issue #61, on the main session's triage of issue #68, 2026-12-10: "about twice the slowest share").
  A share that hangs runs to its limit, and one way to hang is known: Surfpool's start never returns when it loses a port before its own check (issue #68, `docs/features/test-bed.md`).
  The limit is therefore what such a hang costs, and it was 30 minutes.
  It was sized from every share that had run by then, 136 of them over 26 runs: the fastest took 2m41s, the median 6m50s and the slowest 10m13s (run 48525825831, `share (5)`).
  Twice the slowest is 20m26s, so 20; the triage expected a quarter of an hour from the six to eight minutes of issue #35's day, and the shares have grown since.
  The time a share waits for a runner does not count against it.
- Five shares.
  The files' recorded times add up to 28 minutes of tests; five shares put about five and a half minutes of tests on each runner, and the account's limit on jobs running at once is shared by every lane's pull request.
  Eleven shares brought the wait from eight minutes to five and a half, for eleven runners a push: with several lanes pushing at once the shares would wait for runners longer than they save.
- Markdown starts nothing, wherever it is: a file ending in `.md` under `contracts/` does not start `foundry`, since the build, the tests and the security gate read no Markdown of the repository's.
- A push to `main` that changes only Markdown runs `check` alone, like a pull request's.
  The contracts run on every other push to `main`, so `main` proves the whole of what landed even when the pull request skipped them.
- A pull request's change is read from GitHub's merge commit against its first parent, the base branch: what the pull request would land, not what `main` did meanwhile.
- In doubt everything runs: no base commit, a failing `git`, an empty change, an event that is neither a push nor a pull request.
- "The fork tests" of the ticket are the files under `contracts/test/fork`, which `contracts/` covers; the backend suite's `evm-*` tests are the shares' and start `foundry` no more than any other test file.
- A newer push cancels the older run of the same pull request, so runners go to the head that is waited for.
- The shares are dealt by time, not by vitest's own `--shard`, which deals by a hash of the path: the files run from under a second to two and a half minutes, and an even count of files is not an even wait.

## Settings

| Setting | Where it is set | Today | Who may change it |
|---|---|---|---|
| How many shares the backend suite runs in | `shares` in `tests/backend/shares.json` | 5 | A session |
| What each test file took on a runner, by which the shares are dealt | `seconds` in `tests/backend/shares.json` | Recorded on 2026-12-10 from a run without the fork: the EVM files skipped and are at 0 | A session, with `record` (below) |
| What starts `foundry` | `EVM_PATHS` in `scripts/ci-scope.mjs` | `contracts/`, `packages/evm/`, `.github/`, `scripts/ci-scope.mjs` | A session |
| What starts nothing | The Markdown test in `scripts/ci-scope.mjs` | A path ending in `.md` | A session |
| One share of the suite, by hand | `BACKEND_SHARE` in the environment | Unset locally (the whole suite); `<share>/<shares>` in CI | Whoever runs it |
| A report of what each file took | `BACKEND_REPORT` in the environment | Unset locally; a file under the runner's temp folder in CI | Whoever runs it |
| A share's time limit | `timeout-minutes` on `share` in the workflow | 20, about twice the slowest share (below) | A session |
| The contracts' time limit | `timeout-minutes` on `foundry` in the workflow | 60 | A session |
| How long a share's report is kept | `retention-days` on the artifact in the workflow | 14 | A session |
| The fork's RPC, for the EVM tests and the fork tests | The repository secret `ROBINHOOD_RPC_URL` | Not set: the EVM tests skip by name | The owner |

## Where the code lives

- The workflow is `.github/workflows/ci.yml`: the jobs `scope`, `check`, `share`, `backend`, `foundry` and `contracts`.
- `scripts/ci-scope.mjs` decides what a push must run.
  Its interface is three answers, `backend`, `contracts` and `shares`, written to the job's outputs, with the reason on its first line; it runs on the runner's own Node with no dependency.
- `tests/backend/shares.ts` deals the suite's files into shares.
  Its interface is `shareFiles("<share>/<shares>")`, which `tests/backend/vitest.config.ts` gives vitest as `include` when `BACKEND_SHARE` is set; `split` is the dealer and `testFiles` the list it deals.
- `tests/backend/shares.json` holds the number of shares and the recorded times.
- `tests/backend/times.ts` is the reporter that writes what each file took, when `BACKEND_REPORT` names a file.
- `scripts/backend-shares.mjs` is the lint's check that the shares are the whole suite, and has three more commands: `show`, `summary` and `record`.
- The stack each share starts is the test bed's (`docs/features/test-bed.md`), unchanged.

## What guards it

`tests/backend/src/ci.test.ts`, in the backend suite:

- The scope script against real git histories: a pull request of Markdown alone runs `check` alone; one that leaves the EVM side alone runs the shares and not the contracts, Markdown under `contracts/` included; what `main` changed meanwhile is not counted as the pull request's; a change under `contracts/`, `contracts/test/fork`, `packages/evm/`, `.github/` or to the script itself runs the contracts; a push to `main` runs everything unless it is Markdown alone; and everything runs when the base cannot be read.
- The dealer on this suite's own files: every file in exactly one share for any number of shares, the same shares whatever order the files come in, the shares within one file's time of each other, a file with no recorded time placed as an ordinary one, and files recorded at 0 spread out.
- `BACKEND_SHARE` refused when it is not one of the shares.
- The lint's check passes on this suite, and fails on a suite whose config puts one file in two shares, one in none and nothing in the last.

`pnpm lint`, in `check` on every push: `scripts/backend-shares.mjs` asks vitest which files the whole suite runs and which each share runs, and fails when they are not the same files, each once.

Proven on pull requests on 2026-12-10, not by a test:

- The two verdict jobs, which are shell in the workflow: green when every share and `foundry` passed (pull request #48, run 48501423544), green when nothing was due (run 48501639622), and red when one share failed while the other four passed (run 48503156028, a test failing on purpose, then reverted).
- A pull request of one Markdown file, #49, closed unmerged: all three names green 75 seconds after the push, no share and no build run.
- A pull request of one file under `apps/api`, #50, closed unmerged: every share ran, `foundry` was skipped and `contracts` green.
- Adding a share is one number: the same pull request with `shares` set to 11 and nothing else ran eleven shares, all green, `backend` 5m24s after the push (run 48504580754).
  It is also a second, different dealing of the files, and no file missed another.

Not tested: `tests/backend/times.ts` has no test of its own; every share in CI writes a report with it and prints it in its summary.
Not tested: the cancelling of an older run by a newer push.

## How to change it

- Add or remove a share: change `shares` in `tests/backend/shares.json`.
  Nothing else: `scope` reads it for the jobs to start, the config for the files of each, and the lint proves the new split.
  `node scripts/backend-shares.mjs show` prints what each share would hold.
- Record the times again, after test files were added or grew, or once the repository has the `ROBINHOOD_RPC_URL` secret and the EVM files run: take a green run of all the shares, `gh run download <run id> --pattern 'backend-share-*' --dir <a folder>`, then `node scripts/backend-shares.mjs record <that folder>`, and commit `tests/backend/shares.json`.
  A file no report names keeps its time, and a file that no longer exists leaves the record.
- A new test file needs nothing: it is dealt as a file of median time until its time is recorded.
- Change what starts the contracts: `EVM_PATHS` in `scripts/ci-scope.mjs`, and a case in `tests/backend/src/ci.test.ts`.
  The script is on that list itself, so the pull request that changes it runs everything.
- Change what skips everything: the Markdown test in the same script.
  Before adding a kind of file, check that no job reads it: `check` always runs, so a file only the lint reads is safe to add.
- Make a job run always again: have `scripts/ci-scope.mjs` answer `true` for it.
  Never remove or rename `backend` or `contracts`: every session, runbook and note waits for those names.
- A share's time limit: `timeout-minutes` on `share` in the workflow, about twice the slowest share.
  Size it again when the shares grow or once the EVM files run with the secret: `gh run view <run id> --json jobs` gives each share's start and end, and the summary of `backend` prints the same times.
  A limit under the slowest share's time on a slow runner fails every lane's pull request, so in doubt it is the roomier figure.
- Run one share by hand: `BACKEND_SHARE=2/5 pnpm test:backend`; unset, the whole suite runs as it always did.
- A new job that a pull request must wait for: give it a verdict of its own under a new name, and add the name to `CLAUDE.md`, the relay's runbook and `docs/agents/run-and-test.md`.

What else depends on it: every lane's landing loop waits for the three names; the relay's runbook names them; `docs/features/test-bed.md` describes the stack each share starts.

What cannot change without the owner: caching Meteora's programs between runs (`docs/features/local-chain-meteora-programs.md`), and the `ROBINHOOD_RPC_URL` secret.

## History

- 2026-12-10, issue #35: the backend suite in five shares dealt by recorded time, `scope`, the contracts only when the EVM side or CI changed, the two verdict jobs under the old names, and a newer push cancelling the older run.
  Before it the workflow was three jobs, `check`, `backend` and `contracts`, each running in full on every push: 29 minutes of waiting on a pull request that changed no contract.
- 2026-12-10, issue #61: a share's time limit from 30 minutes to 20, about twice the slowest share, so a share stuck in Surfpool's start (issue #68) costs 20 minutes and a rerun.
