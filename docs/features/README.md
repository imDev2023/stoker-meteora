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

Rows are in alphabetical order of the record's file name.
The venue is what the record's code runs on today; a Meteora slice changes it as it moves the feature.

| Feature | Record | Venue |
|---|---|---|
| Advanced Charts on the coin page | [advanced-charts.md](advanced-charts.md) | Any: candles come from indexed trades |
| API keys and rate limits | [api-keys-and-rate-limits.md](api-keys-and-rate-limits.md) | Any: names no venue |
| Chart Marks and Mentions | [chart-marks.md](chart-marks.md) | Any: reads indexed trades |
| Copy Protection | [copy-protection.md](copy-protection.md) | Any: reads the index alone |
| Trading on the curve | [curve-trading.md](curve-trading.md) | LaunchLab |
| The EVM chain family | [evm-chain-family.md](evm-chain-family.md) | Uniswap v4 on EVM chains; not touched by the Meteora rebuild |
| Graduation | [graduation.md](graduation.md) | LaunchLab and CPMM |
| The Indexer | [indexer.md](indexer.md) | LaunchLab and CPMM |
| The keys and their custody | [keys-and-custody.md](keys-and-custody.md) | LaunchLab |
| A Launch | [launch.md](launch.md) | LaunchLab |
| The operator view, its jobs and alerts | [operator-view-jobs-and-alerts.md](operator-view-jobs-and-alerts.md) | LaunchLab and CPMM |
| Permanent Metadata | [permanent-metadata.md](permanent-metadata.md) | Any: the launch transaction carries the address |
| Quote Assets | [quote-assets.md](quote-assets.md) | LaunchLab |
| The Region gate and the disclaimer | [region-gate-and-disclaimer.md](region-gate-and-disclaimer.md) | Any: no venue in its code; the legal pages' copy names Raydium |
| Row-Level Security and the database's rules | [row-level-security-and-database-rules.md](row-level-security-and-database-rules.md) | Any: names no venue |
| The site's shell | [site-shell.md](site-shell.md) | Any: no venue in its code; the site's description names Raydium |
| The test bed | [test-bed.md](test-bed.md) | LaunchLab and CPMM; Uniswap v4 on the EVM fork |
