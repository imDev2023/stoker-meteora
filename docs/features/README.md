# Feature records

One file per feature of the product, so that changing a feature later starts from a page that says what it is, which rule it follows, every setting it reads, where its code is, which tests hold it, and what else moves when it moves.
The owner asked for this on 2026-12-10: "keep record of every feature so if we need to change anything in future it should be easy to change without breaking the whole code".

## The rule

- A change that adds a feature, or changes what one does, writes or updates its record in the same pull request.
- A record names real things: every repository path it gives must exist, and `pnpm lint` fails when one does not (`scripts/feature-records.mjs`), so a record cannot quietly rot when code moves.
- A record cites a place inside a file by its name, never by a line number: `pnpm lint` fails on a line number, and on a name its file no longer holds, see "How a record cites" below.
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
A place inside a file is cited by its name, here and in every section: the function, the constant, the key, the section's heading or the test's title, then the file.
Never a line number: the lint refuses one, and it checks the name is in the file.

## What guards it

The test files that would fail if it broke, and what each one proves, each test cited by its file and its title.

## How to change it

The steps for the changes most likely to be asked for, what else depends on this feature, and what cannot be changed (a config already on chain, a coin already launched).

## History

Date, pull request, what changed.
```

## How a record cites

A record points at other files all the time: the constant that holds a figure, the test that proves a promise, the paragraph of a runbook that repeats a value.
It cites each by name, never by line number (#59, 2026-12-10, the owner's decision).
A line number is true only until someone adds a line above it, and nothing can check one: the records held about 580 of them, twenty-three had to be moved by hand when one pull request added notes to the docs, and about a hundred pointed at a different line a day after they were written.
A name moves with what it names, and a search for it finds the place in a file of any length.

- A file: its repository path in backticks, `apps/api/src/fees/collector.ts`.
- A place in code: its name, then the file, as in `FEE_COLLECTOR_CRON` in `tools/stack/src/index.ts`.
  The name is a function, a constant, a type, a variable, a field or an environment variable, written as the file writes it.
  A statement inside a long function is cited by the function and a few of the statement's own words.
- A test: its file, then its title in double quotes, word for word, as in `tests/backend/src/fee-collector.test.ts`, "claims a USDC vault in USDC and sweeps it on to the treasury".
- A place in a doc, an ADR, a runbook or a trap file: the file, then the heading of its section in double quotes, as in `docs/runbooks/mainnet.md`, under "1. Keys and wallets (owner)".
  Where the section is long and the record means one sentence, bullet or row of it, a few of its words follow, quoted exactly.
  An entry of `CONTEXT.md` is cited by the term it defines.
- A setting in a configuration file: the key, and the block it is in when the file has the key more than once, as in `SWEEP_FLOAT_LAMPORTS` in `env.devnet.vars` of `apps/api/wrangler.jsonc`.
  A comment is cited by the key it stands above.
- Words on a page: the component, then the words in double quotes.

What the lint refuses (`lineCitations` in `scripts/feature-records.mjs`), anywhere in a record outside a fenced block:

- a file followed by a colon or `#L` and a number, the way an editor or GitHub writes a line: a path ending `collector.ts` with `:152`, `:152-160` or `#L152` after it;
- a backticked colon and number on its own, which continued the citation before it;
- the word "line" or "lines" followed by a number.

What it lets through: a host with its port (`localhost:8791`, `http://127.0.0.1:8899`), an image's tag (`postgres:17-alpine`) and a ratio (8.26:1).
So a port is written with its host, and a count of lines with the number first ("the first five lines").

What the lint holds of a citation by name (`missingNames`), in the three forms it can read back:

- `name` in `path`: the file holds the name, as a whole word.
  The name is checked when it is one: identifiers joined by dots, as in `LAUNCH_SHAPE.ammFeeOn`, each of which the file must hold.
  A route, a call with its arguments or a line of code in the same place is left alone.
- `test file`, "title": the test file holds the title, word for word.
  A title cut short with "..." is left alone, so give it whole.
- `doc.md`, under "Heading": the doc has a heading of exactly those words, or, in `CONTEXT.md`, an entry for that term.

So a constant moved to another file, a test retitled and a section renamed each fail the lint until the record follows, and the failure names the record and the name.
Five such citations were already wrong when the check was first run, a day after the records were written.
Write a citation in one of the three forms whenever it fits, with the comma and the word "under" where they are above.
A sentence that only looks like one is reworded: "add `X` to the `vars` of the file" for a setting the file does not hold yet, never "set `X` in" it.

What the lint does not hold: a citation in any other form, the words quoted from a page or a comment, and whether the place still says what the record says it does.
A search for the name or the words finds those, which a number never allowed; code and record change in the same pull request, as "The rule" says.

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
- `pnpm lint` fails on a record whose first five lines are not the template's, on one that kept a placeholder, and on a one line longer than 200 characters, as it fails on a missing section, a path that does not exist, a citation by line number or a cited name its file does not hold.
- What the index holds is decided in `scripts/feature-records.mjs` alone (`indexRow`): a new fact is a new line there, in the template above, which the lint holds to the same shape, and in every record.
