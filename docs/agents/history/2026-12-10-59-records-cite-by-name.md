# 2026-12-10: the feature records cite by name, never by line number, and the lint holds it (#59, PR #67, lane `papers`, with #64's four sentences)

583 citations by line number in 17 records (`file:12`, a bare `:12`, "line 12") became the name of what they meant, each checked against its file; about a hundred already pointed at another line a day after they were written.
`scripts/feature-records.mjs` fails on a line number and holds three forms of citation by name to their file (`name` in `path`, a test's title, a doc's heading under "under"), which caught six citations by name that had moved with the venue seam and #34; `docs/features/README.md`, "How a record cites", is the rule.
`contracts/README.md` says CI's job is `foundry`, its verdict `contracts`, run when the EVM side or CI changed and on `main`.
