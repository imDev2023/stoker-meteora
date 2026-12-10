# 2026-12-10: the lint line, the history log's last line and `CLAUDE.md`'s cap stop being places every lane edits (#58, PR #66, lane `index`)

After #54 took the feature index out of the lanes' way, three more places were shared by every lane, and two of them were in collision between open pull requests that day.
PRs #46 and #48 each added a check to the `lint` line of `package.json`; PRs #46, #55, #60 and #63 each appended to the last line of `docs/agents/history.md`; and `CLAUDE.md` stood at 19,995 of its 20,000 bytes with three open pull requests editing it.
A fourth turned up on the way: the sentences of `docs/agents/code-map.md` and `docs/agents/run-and-test.md` that listed the checks, which PRs #46, #48 and #63 each edited.

- `pnpm lint` is `scripts/lint.mjs`: eslint, then every check, all of them run and every failure named at the end.
  A new check is a new file in `scripts/checks/`; `pnpm lint --list` prints what runs and `pnpm lint <name>` runs one.
- A history entry is a file of its own under `docs/agents/history/`, this one the first; `docs/agents/history.md` keeps every line it had and takes no new one.
- `CLAUDE.md` went from 19,995 to under 18,000 bytes: its code map and its commands moved, whole, to the top of `docs/agents/code-map.md` and `docs/agents/run-and-test.md`, the SessionStart hook's line to `docs/agents/traps/shell-tools.md`, and the frontier's Done line was dropped, since the log already held it.
  No hard rule and no settled line was touched.
- The cap's check measures `CLAUDE.md` as it would stand on `main`, fetched at that moment: the cap stays 20,000, and a change that grows the file may add 1,000 at most and must leave it at 19,000 or under, so two that land together keep the cap.

Calls made with the owner away, each on the ticket: the checks that were there before the folder stay where records, tests and CI name them, listed once in the runner, with those of #33 and #35, which landed while this was built and were carried over with nothing asked of either; one change may add no more than the margin; a line of `docs/agents/history.md` dated 2026-12-10 is still let through, for the pull requests open that day.
The record is `docs/features/lint.md`, and `tests/backend/src/lint.test.ts` holds the three acceptance criteria on scratch repositories.
