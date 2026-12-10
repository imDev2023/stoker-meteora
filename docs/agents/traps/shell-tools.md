# Traps: the shell, git, CI and the tools

Read before writing a shell or perl one-liner, driving `agent-browser`, publishing an artifact page, or merging a stacked branch.
Moved out of `CLAUDE.md` on 2026-11-12 so it is read on demand; `CLAUDE.md` keeps the index.
The text is the original's, one sentence a line.

## Shell and editing

- `grep` in this shell is aliased to ugrep with different flags; use `/usr/bin/grep` in scripts.
- Editing traps met on the rework (2026-10-28 and 2026-10-29): a `perl -0pi` replacement containing `$/` writes a NUL byte (`-0` sets `$/` to NUL; escape it as `\$\/`); a `perl` substitution delimited by `|` turns an escaped `\|` in its pattern into an alternation and matches every line that ends like the second half (`env.ts` took eight insertions that way); `tsx` adds `__name` helpers to functions, so a Playwright `addInitScript` run through `tsx` throws `__name is not defined` in the page (run such scripts through Playwright's own runner with a throwaway config); zsh does not word-split `$files` in a `for` loop (use `find -exec` or `$(...)`).
  Exact-string edits through a short Python script that asserts one match per replacement are safer than any of them.
- TypeScript is pinned to 6.0 because typescript-eslint doesn't support 7. pnpm 11 needs `allowBuilds` in `pnpm-workspace.yaml` for native deps.
- Adding `@meteora-ag/dynamic-bonding-curve-sdk` 2.0.1 to a package changes about 200 lines of `pnpm-lock.yaml` (#8, 2026-12-10): it brings `@coral-xyz/anchor` 0.31.1 beside our 0.32.1 and re-resolves the `utf-8-validate` peer through wrangler, react-native and the wallet adapters.
  Two lanes that each add it conflict in the lockfile, so the SDKs are `packages/chain`'s alone (#9) and nothing else depends on them; a test outside it that needs one instruction replays recorded bytes (`tests/backend/src/fixtures/dbc-standard-config.json`) or takes the builder from `@launchpad/chain`.
  After merging a branch that touched the lockfile, `pnpm install` rewrites it from the manifests; never pick sides by hand.
- A shell that waits for the Mac's suites to end and then starts one counts itself when the suite's command is on its own command line: `until [ "$(ps ... | grep -c '[p]npm test:backend')" -eq 0 ]; do sleep 30; done; ... pnpm test:backend` never ends, since the waiting shell's line holds `pnpm test:backend` (lane `evm-site` waited 54 minutes for nothing, 2026-11-27).
  Put the wait and the run in a script file, whose line is only `sh <file>`, and count real suites alone: `'[c]affeinate -i pnpm test:backend'` for a backend suite (a suite is three or four processes) and `'[@]playwright/test/cli.js test'` for a UI run.

## Git and CI

- A squash-merged PR conflicts with a branch stacked on it; when main equals a commit the branch already contains, `git merge -s ours origin/main` records it without touching files; but `-s ours` silently drops every commit of the merged PR the branch was cut before (api-curated was cut before #117's last commit and lost its 132 baselines that way, 2026-10-25), so check `git diff --name-only origin/main` lists only the branch's own files afterwards and cherry-pick what is missing.
  Force pushes are blocked for agents here, so merge main in rather than rebasing a pushed branch.
- A file that holds one row or one line for every lane is where parallel pull requests collide (#54, 2026-12-10): the feature index was a table in `docs/features/README.md`, PR #27 was green four times and refused three times on it, and each merge of `main` cost another run of CI.
  The index is built from the records now (`pnpm features`), so a new record touches no shared file.
  Four more went the same way on #58 (2026-12-10), each in collision between open pull requests that day: the `lint` line of the root `package.json`, which every new check lengthened (PRs #46 and #48); the sentence of `run-and-test.md` and the one of `code-map.md` that listed the checks (PRs #46, #48 and #63); the last line of `docs/agents/history.md`, where every lane appended (PRs #46, #55, #60 and #63); and `CLAUDE.md`'s 20,000-byte cap, which two pull requests could each keep and still break together, with no conflict to warn either.
  Now a check is a file in `scripts/checks/` that `pnpm lint` finds and `pnpm lint --list` lists, a history entry is a file under `docs/agents/history/`, and the cap's check measures `CLAUDE.md` as it would stand on `main` and holds a margin (`docs/features/lint.md`).
  The rule behind all five: where every lane adds one thing, each thing is a file of its own and any list is built from the files.
  Before opening a pull request, read `gh pr list` and each open one's `gh pr diff <n> --name-only`, and where one touches the same line keep yours away from it or expect to merge `main` in once more.
- A check that moves breaks what names it by path (#58): feature records cite the checks (the lint fails on a path that does not exist), tests in `tests/backend` start some of them, and CI starts one, so a branch open across the move fails on its next merge of `main`, in a suite and not as a conflict.
  That is why the checks that predate `scripts/checks/` were left where they are; move one only when no pull request is open, and change every name of it in the same commit.
- GitHub reads close, fix or resolve in any tense, then an optional colon and an issue list, as closing keywords wherever they stand: PR #314's squash body "Filed, not fixed: #311, #312, #313" closed all three on its merge (2026-12-02, reopened the next day).
  List open follow-ups as "Filed: #N" or "Still open: #N", and after a merge check that every issue the message names is in the state you meant.
- Actions was off from 2026-10-07 (the owner's GitHub account flagged "ineligible for transactions", GitHub Support ticket #4832216) and runs again since 2026-11-05 at the latest (`sign-in`, `dark-default`, #173): CI's `check` (lint and typecheck) and `backend` jobs run on every push, and the UI suite never runs there (darwin baselines), so wait for CI on a PR's head and still run the suite its change touches locally, saying so in the PR.
- Since #35 (2026-12-10) the names to wait for are still `check`, `backend` and `contracts`, and `gh pr checks` lists more lines than those: `scope`, `share (1)` to `share (5)` and `foundry`.
  `backend` and `contracts` are verdicts that report last, and GitHub lists a job only once the jobs it waits for have ended: for most of a run the list holds neither name, and a name that is absent is pending, never passed.
  So a list with every share green and no `backend` line is not green yet, and a `share` or `foundry` line that reads `skipping` is not a fault: a push of Markdown alone skips both, and `foundry` runs only when the EVM side or CI itself changed (`docs/features/ci.md`).
  A script that waits should read the three names by exact match, never a line that merely starts with one, and never ask that every line passed.
  A newer push cancels the run of the push before it, so a red or cancelled run on an older commit of a pull request means nothing.
  The repository is public since 2026-10-07; StonkFun's saved pages and social material are in the private `imDev2023/Stoker-Markets-research` and must never come back.
- A SessionStart hook (`.claude/hooks/ff-main.sh`) fast-forwards the main checkout when it is clean and nothing runs from it, and says so when it could not (`CLAUDE.md` said so until #58).
  It reads the checkout from `CLAUDE_PROJECT_DIR` and exits silently without it, so run by hand as `bash .claude/hooks/ff-main.sh` it does nothing and looks like "already up to date" (2026-11-12, a check that proved nothing).
  Test it as a session start runs it: `CLAUDE_PROJECT_DIR="$PWD" bash .claude/hooks/ff-main.sh`, which then says what it fast-forwarded or why it could not.

## The browser and artifacts

- `agent-browser screenshot` needs absolute paths.
  The nvm `agent-browser` is a symlink into another project's `node_modules` and is now and then "command not found" from a script; `/usr/local/bin/agent-browser` (Homebrew) always works.
  In zsh wrap it in a function (`b() { agent-browser --session x "$@"; }`), never a variable (no word-splitting), and never name a variable `path` in a zsh script: it is tied to `PATH`, and `path=/` left `sleep` and `agent-browser` unfound (2026-10-10).
  Firecrawl is out of credits.
  Robinhood Chain's testnet faucet (`faucet.testnet.chain.robinhood.com`) takes an address from an `agent-browser` window, validates it and sends nothing, with no error on the page (2026-11-27, #251): its claim needs a person, and its endpoints are not to be probed.
  The owner holds testnet ETH and the TSLA stand-in in a wallet of their own and had the rehearsal's trader funded from it (2026-11-28): ask the owner which wallet before asking for a claim, send from it on chain 46630 alone with the chain id pinned, and read its key inside one process, never as an argument.
  Google sign-in fails in an agent-browser window: for a site behind the owner's Google login use a Browser Use cloud browser with a saved profile (`BROWSERUSE_API_KEY` in `.env`, spelled without the second underscore), driven with `agent-browser connect <cdpUrl>`, and stop it through the API or it keeps billing.
- An `agent-browser screenshot --full` of a page taller than about 16,000px comes back scrambled (a 32k page showed the top's content at offsets 16k down); capture a long page one section at a time with a tall viewport (`set viewport 1440 5200`, open `file.html#section`, plain `screenshot`).
  A local HTML fragment without a doctype renders in quirks mode (tables stop inheriting colour), so screenshot a doctype-wrapped copy of an artifact page, which is how the artifact serves it.
- An artifact page cannot load images from other hosts, so download them and publish them as the artifact's `files`.
  Image generation (the fal.ai routes, their costs, `FAL_KEY`) is the marketing folder's concern and documented in its `CLAUDE.md`.

## Met on 2026-12-09 and 10 (stoker-meteora's setup and spike)

- A background command written as `run > log 2>&1; echo "exit $?" >> log` always ends with code 0, so its completion notice says "exit code 0" when the run failed: the first devnet run of the spike was reported that way and had stopped at a rate limit. Read the log's own last line, or let the command's status through.
- Issues and pull requests share one number space, and `gh pr create` takes the next number: `CLAUDE.md` said "the PRD is #6" before the PRD was filed, and the ADR's pull request took #6. Create the issue first, then write its number.
- A blocker the relay can see is a GitHub issue dependency, not a line in the body: `gh api -X POST repos/imDev2023/stoker-meteora/issues/<n>/dependencies/blocked_by -F issue_id=<the blocking issue's id, from gh api repos/.../issues/<m> --jq .id>`.
- zsh does not word-split `$VAR` into arguments (`bun script.ts $POOLS` passed one argument); pass the values themselves.
- `grep -c '[v]itest'` counts process lines, not suites (#34): a backend suite is several lines, and another project's `wrangler dev` under a pnpm folder named `vitest@...` matched for eleven days, so the count never fell under three. One line a backend suite is `'[v]itest/vitest.mjs'`, and one a UI run `'[@]playwright/test/cli.js test'`.
