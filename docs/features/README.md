# Feature records

One file per feature of the product, so that changing a feature later starts from a page that says what it is, which rule it follows, every setting it reads, where its code is, which tests hold it, and what else moves when it moves.
The owner asked for this on 2026-12-10: "keep record of every feature so if we need to change anything in future it should be easy to change without breaking the whole code".

## The rule

- A change that adds a feature, or changes what one does, writes or updates its record in the same pull request.
- A record names real things: every repository path it gives must exist, and `pnpm lint` fails when one does not (`scripts/feature-records.mjs`), so a record cannot quietly rot when code moves.
- A feature's figures and switches live in one place, named in the record under "Settings"; a second copy of a figure anywhere else is a bug.
- A feature is reached through one module with a small interface, named under "Where the code lives"; other code calls that interface and nothing behind it.
- Every behaviour the record promises has a test named under "What guards it"; a promise with no test is written as "not tested", never left out.

## The template

Copy this into `docs/features/<name>.md`, the name in lower case with hyphens, and list it in the index below.
Each sentence goes on its own line.

```markdown
# <The feature's name, in CONTEXT.md's words>

## What it does

What a visitor, a Creator, a trader or the operator sees and can rely on.

## The rule it follows

The ADR, the settled verdict or the owner's word behind it, and the date.
What is the owner's decision and what was an agent's call.

## Settings

Every figure and switch: its name, where it is set (a config field on chain, an environment variable, one constant in one file, a database row), its value today, and who may change it.

## Where the code lives

The one module that owns it and its interface, then the endpoints, jobs, tables and pages that use it, as repository paths.

## What guards it

The test files that would fail if it broke, and what each one proves.

## How to change it

The steps for the changes most likely to be asked for, what else depends on this feature, and what cannot be changed (a config already on chain, a coin already launched).

## History

Date, pull request, what changed.
```

## Index

| Feature | Record | Venue |
|---|---|---|
| Advanced Charts | [advanced-charts.md](advanced-charts.md) | LaunchLab as copied (no venue code: candles come from the `trades` table) |
| API keys and rate limits | [api-keys-and-rate-limits.md](api-keys-and-rate-limits.md) | LaunchLab as copied (no venue code) |
| EVM chain family | [evm-chain-family.md](evm-chain-family.md) | Uniswap v4 on EVM chains; untouched by the Meteora rebuild |
| Keys and their custody | [keys-and-custody.md](keys-and-custody.md) | LaunchLab |
| Operator view, its jobs and alerts | [operator-view-jobs-and-alerts.md](operator-view-jobs-and-alerts.md) | LaunchLab |
| Region gate and the disclaimer | [region-gate-and-disclaimer.md](region-gate-and-disclaimer.md) | LaunchLab as copied (no venue code; the legal copy names it) |
| Row-Level Security and the database's rules | [row-level-security-and-database-rules.md](row-level-security-and-database-rules.md) | LaunchLab as copied (no venue code) |
| Site's shell | [site-shell.md](site-shell.md) | LaunchLab as copied (no venue code; the site's description names it) |
| Test bed: the local chain, the throwaway stack and the stand-ins | [test-bed.md](test-bed.md) | LaunchLab |
