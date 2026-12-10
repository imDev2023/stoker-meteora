# Feature records

One file per feature of the product, so that changing a feature later starts from a page that says what it is, which rule it follows, every setting it reads, where its code is, which tests hold it, and what else moves when it moves.
The owner asked for this on 2026-12-10: "keep record of every feature so if we need to change anything in future it should be easy to change without breaking the whole code".

## The rule

- A change that adds a feature, or changes what one does, writes or updates its record in the same pull request.
- A record names real things: every repository path it gives must exist, and `pnpm lint` fails when one does not (`scripts/feature-records.mjs`), so a record cannot quietly rot when code moves.
- A record is listed by its own first lines, and no file holds a row per feature: see "The index" below.
- A feature's figures and switches live in one place, named in the record under "Settings"; a second copy of a figure anywhere else is a bug.
- A feature is reached through one module with a small interface, named under "Where the code lives"; other code calls that interface and nothing behind it.
- Every behaviour the record promises has a test named under "What guards it"; a promise with no test is written as "not tested", never left out.

## The template

Copy this into `docs/features/<name>.md`, the name in lower case with hyphens.
Each sentence goes on its own line.
The first five lines are the record's row of the index and stay exactly where the template has them: the title, a blank line, `- In one line:`, `- Venue:`, a blank line.
Anything else a record opens with goes under them.

```markdown
# <The feature's name, in CONTEXT.md's words>

- In one line: <what it does, in one sentence of 200 characters at most>
- Venue: <what its code runs on today: LaunchLab, CPMM, DBC, DAMM v2, or "Any:" and why it names none>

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

## The index

No file lists the records.
A table with a row per feature was the one place every pull request that added or moved a feature had to edit, and those pull requests conflicted on it, each conflict costing another run of CI (#54, 2026-12-10).
The index is built from the records themselves instead, so two branches that each add a record merge with nothing to resolve.

- `pnpm features` prints it: every record's name, its one line, its venue and its path, in alphabetical order of the file name.
  `pnpm features --markdown` prints the same as a table, for an issue or a pull request.
- The name is the record's title.
- The one line says what the feature does, for someone choosing which record to open; what it promises in full is under "What it does".
- The venue is what the record's code runs on today; a Meteora slice changes it as it moves the feature.
  A feature whose code names no venue says `Any:` and why.
- `pnpm lint` fails on a record whose first five lines are not the template's, on one that kept a placeholder, and on a one line longer than 200 characters, as it fails on a missing section or a path that does not exist.
- What the index holds is decided in `scripts/feature-records.mjs` alone (`indexRow`): a new fact is a new line there, in the template above, which the lint holds to the same shape, and in every record.
