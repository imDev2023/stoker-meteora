# Row-Level Security and the database's rules

- In one line: Every table of the database has Row-Level Security on with no policy: the API, the tables' owner, reads and writes as before and every other role gets nothing.
- Venue: Any: names no venue

## What it does

Each deployment keeps everything the API stores in one Postgres database, in the `public` schema: 52 tables today, declared in `packages/db/src/schema.ts`.
Every one of those tables has Row-Level Security switched on, with no policy and without being forced.
Postgres does not apply Row-Level Security to a table's owner, and the API connects as that owner, so the API reads and writes exactly as it did before.
Every other role gets nothing, whatever it was granted: a read answers zero rows without an error, an update or a delete touches zero rows, and an insert is refused with SQLSTATE `42501`.
That is what closes a hosted Postgres's own HTTP API over the same schema (Supabase's Data API, which is PostgREST, behind an anon key that is designed to be public): its `anon` and `authenticated` roles have nothing to read.
Three kinds of role still pass it: a superuser, a role with `BYPASSRLS`, and Supabase's `service_role` key, which passes by design and is a secret the project never uses or publishes.
The migrations refuse to run as either of the first two (#39): the tables belong to the role that migrates and the API connects as it, so under such a role nothing run against the database could show that Row-Level Security holds.

What each party can rely on:

- A visitor, a Creator or a trader: the site and every client read through the API alone; no second door onto the tables gives rows away.
- The operator: migrations are applied from a machine, never by the Worker; `runMigrations` begins by refusing a role that is a superuser or has `BYPASSRLS`, before it makes anything, and ends by refusing a database where any `public` table lacks Row-Level Security.
- A developer: a table declared without `.enableRLS()` fails `pnpm lint`, so it cannot reach `main` through CI.
- A test author: the test stack's database belongs to a plain role that is neither a superuser nor exempt, so a green backend suite is proof that the owner's path works under Row-Level Security.

The database's other standing rules, each detailed below:

- The schema is one Drizzle file and the migrations are generated from it, numbered in order, and applied by `runMigrations` alone.
- The API reaches Postgres only through the Hyperdrive binding `HYPERDRIVE`, with one short-lived client per request or run.
- A database is migrated before the API that needs the migration is deployed, and the API before the web.
- The Ledger's table refuses every update, delete and truncate through a trigger written by hand in a migration.

## The rule it follows

The settled verdict, in `docs/agents/settled.md` (its issue number written here as stoker#201):

> Row-Level Security (stoker#201, 2026-11-13): every table has it, with no policy and never forced, since migration `0030`.
> The API reaches Postgres through Hyperdrive as the tables' owner, whom it does not apply to, so nothing of ours changed; every other role reads and writes nothing, which is what closes Supabase's Data API over the same schema whether its dashboard switch is off (it is, in both projects, since 2026-11-12) or ever on again.
> A new table is declared with `.enableRLS()`; the lint (`scripts/row-security.mjs`) and `runMigrations` both refuse one without it.
> A policy is a decision to open a table to another role and none is planned: the site and every client read through the API alone.

The owner's decisions, as the repository records them:

- 2026-11-12, the owner switched the Data API off in both of stoker's Supabase projects; every `/rest/v1/` request answers 503 since (`docs/agents/history.md`, `docs/agents/traps/deploy-ops.md`).
- The two closures stand apart and neither rests on the other: the dashboard switch, and Row-Level Security on every table (`docs/agents/traps/deploy-ops.md`, `docs/runbooks/mainnet.md` section 4).
- Closing a new host's HTTP API and creating a managed Postgres are marked as the owner's steps in `docs/runbooks/mainnet.md` section 4.

What the building session of stoker#201 chose (PR stoker#204), as far as the repository shows:

- The mechanism: `.enableRLS()` per table in the schema, the lint check on the latest snapshot, the refusal at the end of `runMigrations`, the plain owner role on the test stack, and `tests/backend/src/row-security.test.ts`.
- The settled bullet carries a date and an issue number but no owner attribution, and the issue's own text is outside this repository.
  Which of the mechanisms the owner asked for and which the session chose is not established from the code.
- The test calls its first query "the issue's acceptance query, word for word", so that query is stoker#201's own.

The standing rules beside it, and where each is written:

- Never `FORCE ROW LEVEL SECURITY` and never a policy by habit: forcing applies it to the owner, so the API would read nothing, and a policy opens a table to a role that has no business there (`docs/agents/traps/deploy-ops.md`).
- A Hyperdrive must connect as the role that ran the migrations: to any other role every read answers empty without an error, and only a write fails (`docs/agents/traps/deploy-ops.md`).
- Migrations run from a machine, never from the Worker (`docs/runbooks/mainnet.md` section 4, and the comment on `runMigrations`).
- After a merge the database goes first when `packages/db` changed, then the API, then the web (`docs/agents/history.md`, `docs/agents/run-and-test.md`).
- A worktree never migrates the dev database under another stack; it makes a database of its own (`docs/agents/traps/dev-stacks.md`).
- The relay rule that a migration takes the next free number at merge time and that a merged migration is never edited is not written in this repository in so many words; it is not established from the code.
  What the repository does show: on 2026-11-29 stoker#307's migration "became `0039` after stoker#301's `0038`" (`docs/agents/history.md`), and none of the 40 migration files has a second commit in `git log`.

## Settings

| Name | Home | Value today | Who may change it |
| --- | --- | --- | --- |
| Row-Level Security per table | `.enableRLS()` on each `pgTable` in `packages/db/src/schema.ts` | on for 52 of 52 tables | nobody removes it; a new table takes it (settled, stoker#201) |
| Policies | none declared; the snapshot's `policies` is empty | none | the owner's decision ("none is planned") |
| Forced Row-Level Security | no table has it | never | not to be changed: the API would read nothing |
| Schema file | `schema` in `packages/db/drizzle.config.ts` | `./src/schema.ts` | a PR |
| Migrations folder | `out` in `packages/db/drizzle.config.ts` | `./migrations`, which is `packages/db/migrations` | a PR; see the copies under "How to change it" |
| Dialect | `dialect` in `packages/db/drizzle.config.ts` | `postgresql` | a PR |
| Generate command | `generate` script in `packages/db/package.json` | `drizzle-kit generate`, run as `pnpm --filter @launchpad/db generate` | a PR |
| Migrations so far | `packages/db/migrations/meta/_journal.json` | 40 entries, `0000` to `0039`, each with a snapshot | grows by one per generated migration |
| Checked relation kinds at migrate time | the query in `tablesWithoutRowSecurity`, `packages/db/src/migrate.ts` | ordinary and partitioned tables (`relkind in ('r', 'p')`) of the `public` schema | a PR |
| Snapshot the lint reads | `latestSnapshot` in `scripts/row-security.mjs` | the journal's highest `idx`, today `packages/db/migrations/meta/0039_snapshot.json`; a path given as the first argument replaces it | a PR |
| Lint wiring | `PREDATING` in `scripts/lint.mjs`, the runner behind `pnpm lint` | `scripts/row-security.mjs` is one of the checks it names and runs after `eslint .` (`docs/features/lint.md`) | a PR |
| Hyperdrive binding name | `hyperdrive[0].binding` in `apps/api/wrangler.jsonc`, top level and `env.devnet` | `HYPERDRIVE` | a PR; see the copies under "How to change it" |
| Hyperdrive id | `hyperdrive[0].id` in `apps/api/wrangler.jsonc`, top level and `env.devnet` | all zeros in both: this project has no database of its own yet | the owner, once the database exists |
| Local database for `wrangler dev` | `localConnectionString` in `apps/api/wrangler.jsonc`, top level | the dev database of `docker-compose.yml`: user `launchpad`, database `launchpad`, host port 5442 | a PR |
| The API's client | `createDb` in `packages/db/src/index.ts` | postgres.js with `max: 5`, `fetch_types: false`, `prepare: false`; `close` ends it with a 5 second timeout | a PR |
| The migration client | `runMigrations` in `packages/db/src/migrate.ts` | postgres.js with `max: 1`, notices silenced, ended in `finally` | a PR |
| A throwaway database | `throwaway` in `MigrateOptions`, the second argument of `runMigrations` in `packages/db/src/migrate.ts` | unset everywhere in the code: the stacks migrate as their plain role and need none; a developer passes `{ throwaway: true }` by hand to migrate the dev database, whose only user is a superuser | whoever calls it; never for a hosted database |
| The stack's owner role | `DATABASE_OWNER` in `tools/stack/src/index.ts` | `launchpad_stack`, created `login nosuperuser nobypassrls nocreatedb nocreaterole`, with a fixed throwaway password in the same constant | a PR |
| The stack's server | environment variable `STACK_DATABASE_URL`, read in `startPostgres` in `tools/stack/src/index.ts` | unset on the Mac (a `postgres:17-alpine` container whose user is `test`); set in CI | whoever runs the suite; its user must be a superuser |
| The stack's database name | `startPostgres` in `tools/stack/src/index.ts` | `launchpad` in the container; `launchpad_test_` plus the pid and the time on a named server | a PR |
| CI's Postgres | the `backend` job's service in `.github/workflows/ci.yml` | `postgres:17-alpine`, user `test`, named to the suite through `STACK_DATABASE_URL` | a PR |
| The test's table floor | `tests/backend/src/row-security.test.ts`, first test | more than 30 tables must exist | a PR |
| Stoker's Hyperdrives refused | `STOKER_HYPERDRIVES` in `scripts/deploy-targets.mjs` | two ids; the lint fails if a wrangler file here names either | not to be removed (Hard rules of `CLAUDE.md`) |
| The hosted host's HTTP API | the host's dashboard (Supabase: Project Settings, Data API) | off in both of stoker's projects since 2026-11-12, as the docs record; nothing in the code reads it | the owner |

The roles, as the code and the docs give them:

- The owner role is whichever role ran the migrations on a database; the API must connect as it.
  No role name is written in the API's code: the API takes whatever role the Hyperdrive's connection string names.
- On the test stack that role is `launchpad_stack`, and it is `databaseUrl` in the stack's environment.
  `databaseAdminUrl` is the server's superuser on the same database, for a test that needs a role of its own.
- On the dev stack the API connects as `launchpad`, the dev container's own user (`POSTGRES_USER` in `docker-compose.yml`).
  That user is the container's superuser (the stack uses the same image's `POSTGRES_USER` to create its plain role), so the dev database is not a place to observe Row-Level Security, and `runMigrations` migrates it only when told it is a throwaway one: `runMigrations(url, { throwaway: true })`.
- On stoker's hosted databases (Supabase `stoker-devnet` and `stoker-mainnet`) the docs say the migrations run through the session pooler as the user `postgres.<ref>`, and that the Hyperdrive connects as the role that ran them.
  Whether that hosted role is a superuser or carries `BYPASSRLS` is not established from the repository; since #39 `runMigrations` asks the database itself and refuses either.
- This project has no hosted database: `CLAUDE.md` says a Postgres of its own behind its own Hyperdrive does not exist yet.
- Supabase's `anon` and `authenticated` are granted the schema and every privilege on its tables on a new project (the test's comment), and read nothing; `service_role` passes Row-Level Security by design.

## Where the code lives

The owning module is `packages/db` (`@launchpad/db`), with two entry points:

- `packages/db/src/index.ts`: `createDb(connectionString)` returns `{ db, close }`, and the package re-exports every table of the schema and the `Db` type.
- `packages/db/src/migrate.ts` (`@launchpad/db/migrate`): `runMigrations(connectionString, opts)` first asks `roleAboveRowSecurity(client)` and throws, before anything is made, when the connection's role is a superuser or has `BYPASSRLS` (unless `opts.throwaway`); the message names the role, says why, and gives the two ways on: a plain role that owns the database, or the throwaway setting.
  It then applies `packages/db/migrations` with Drizzle's postgres.js migrator, calls `tablesWithoutRowSecurity(client)` and throws, naming the tables, when the list is not empty.
  `roleAboveRowSecurity` reads `rolsuper` and `rolbypassrls` of `current_user` from `pg_roles` and answers the role with the reason, or null for a plain role.
  `tablesWithoutRowSecurity` returns the names of the `public` schema's ordinary and partitioned tables whose `relrowsecurity` is false, in name order.
  It does not look at views, at other schemas, at policies or at whether a table is forced.

The schema and its migrations:

- `packages/db/src/schema.ts`: 52 `pgTable` declarations, each ending in `.enableRLS()`.
- `packages/db/drizzle.config.ts`: the dialect, the schema file and the migrations folder.
- `packages/db/migrations`: 40 SQL files named with a four-digit number and a name, from `0000` to `0039`.
- `packages/db/migrations/meta/_journal.json`: one entry per migration (`idx`, `tag`, `when`); the tags equal the file names, the `idx` values run 0 to 39 and the `when` values rise.
- One snapshot per migration beside the journal, such as `packages/db/migrations/meta/0039_snapshot.json`; each table in it carries `isRLSEnabled`.
- `packages/db/migrations/0030_row_level_security.sql`: 38 `ALTER TABLE ... ENABLE ROW LEVEL SECURITY` statements, one per table that existed then.
- The five later migrations that create tables (`0035` to `0039`) enable it on each new table in the same file, 14 statements for 14 tables.
- `packages/db/migrations/0007_fee_ledger.sql`: the hand-written function and trigger `ledger_entries_append_only`, which raise on every update, delete and truncate of `ledger_entries`.

The lint check:

- `scripts/row-security.mjs` reads the journal, picks the entry with the highest `idx`, and reads that snapshot (or the snapshot named as its first argument).
- It fails with exit 1 when the snapshot names no table, and when any table's `isRLSEnabled` is not exactly `true`, listing each such table.
- Otherwise it prints one line with the table count.
- It reads files only; it needs no database.
- It is one of the checks `pnpm lint` runs (`scripts/lint.mjs`), which CI's `check` job runs on every push (`.github/workflows/ci.yml`).

How the API reaches Postgres:

- `apps/api/wrangler.jsonc` declares the Hyperdrive binding `HYPERDRIVE`, at the top level and again in `env.devnet` (bindings are not inherited by an environment).
- `apps/api/src/env.ts` types it as `HYPERDRIVE: Hyperdrive` on the Worker's bindings.
- `apps/api/src/index.ts` calls `createDb(env.HYPERDRIVE.connectionString)` in four places and nowhere else: the middleware for every `/v1/` route (closed through `waitUntil` after the response), `GET /metadata/:file` (the same), `uploadAfterLaunch` (its own connection, closed in `finally`), and the `scheduled` handler for the cron jobs.
- The comment on `createDb` gives the reason: Workers must not share sockets across requests, and Hyperdrive pools for us.
- The Worker never runs a migration.

The stacks:

- `tools/stack/src/index.ts`: `createOwnedDatabase` creates the role `launchpad_stack` if no stack made it first, creates the database with that role as owner, and returns the owner's URL and the superuser's URL on the same database.
  `startPostgres` chooses the server; `startStack` calls `runMigrations` with the owner's URL before anything else starts; `startApi` gives `wrangler dev` the owner's URL through the environment variable `CLOUDFLARE_HYPERDRIVE_LOCAL_CONNECTION_STRING_HYPERDRIVE`.
  The stack's environment carries `databaseUrl` and `databaseAdminUrl` to the tests.
- `docker-compose.yml`: the dev database, a `postgres:17-alpine` container named `launchpad-postgres` on host port 5442.
- `scripts/deploy-targets.mjs`: fails the lint when a wrangler file names one of stoker's two Hyperdrives.

The docs that restate the rules: `docs/agents/settled.md`, `docs/agents/traps/deploy-ops.md` (section "The databases"), `docs/agents/traps/backend-tests.md`, `docs/agents/code-map.md`, `docs/agents/run-and-test.md` and `docs/runbooks/mainnet.md` (section 4).

## What guards it

`tests/backend/src/row-security.test.ts`, "Row-Level Security" (four tests, on the suite's shared stack):

- "is on for every table, and no table has a policy": the acceptance query counts zero ordinary `public` tables without Row-Level Security, more than 30 tables exist, and `pg_policies` holds no row for `public`.
- "leaves the API as it was: it connects as the tables' owner, a role that is neither a superuser nor exempt": the role behind `databaseUrl` has `rolsuper` and `rolbypassrls` both false, owns every `public` table, no table is forced, and it reads rows of `quote_assets`.
- "gives a role with every privilege on the tables no row of any of them": a role made for the test, granted usage on the schema and every privilege on every table, counts zero rows in each table while the owner counts more than zero across them.
- "refuses that role's writes": its insert into `job_locks` fails with `42501` and a message naming row-level security, its update and delete on `quote_assets` change zero rows, and the owner still sees its rows and no inserted lock.

Every other file of the backend suite guards the owner's path: the stack's API connects as `launchpad_stack`, so any table the API could not read under Row-Level Security would fail the test that uses it.
`tests/backend/vitest.config.ts` runs the files one after another on one database.

The same file, "the migrations refuse a role Row-Level Security does not apply to" (four tests, each on a database of its own on the stack's server, made by `ownDatabase` in `tests/backend/src/database.ts` and dropped at the end):

- "refuses a superuser, saying why and what to do, and makes nothing": as the server's superuser `runMigrations` rejects with a message naming the role, "is a superuser", the plain role to use and `{ throwaway: true }`, and the database holds no table of ours and none of the migrator's.
- "refuses a role with BYPASSRLS that is no superuser, and makes nothing": the same for a role made `nosuperuser bypassrls` that owns its database.
- "migrates as such a role only a database named a throwaway one, as the dev stack's is": with `{ throwaway: true }` the superuser's run makes the tables.
- "migrates as the plain role every stack's database belongs to, with no setting".

The same file, "the Ledger is append-only" (two tests):

- "refuses an update and a delete from the API's own role on the API's own database, whatever rows they name": on the suite's database, as the role that owns `ledger_entries`, an update and a delete that name no row are refused with `ledger_entries is append-only` (the trigger is on the statement, so it speaks before any row is looked at and the suite's Ledger is not touched).
- "keeps an entry as it was written through an update, a delete and a truncate by the tables' owner": on a database of the test's own, an entry is written, an update of it, an update of every row, a delete of it, a delete of every row and a truncate are each refused, the entry reads back unchanged, and a second entry is taken.

`scripts/row-security.mjs` guards the schema at lint time, in CI's `check` job.
The same file, "the lint's check of the schema's snapshot" (three tests): the check passes on the repository's latest snapshot, fails with exit 1 naming each table on a copy where two tables lack `isRLSEnabled`, and fails on a file that names no table.

`runMigrations` runs at the start of every backend and UI stack, so its passing path is exercised by every suite run.
Its last refusal (the throw when a `public` table lacks Row-Level Security) is not tested.
`tablesWithoutRowSecurity` is called by `runMigrations` alone and has no test of its own: not tested.

Not tested, in so many words:

- That a table made only by hand-written SQL is caught: the comment on `runMigrations` promises it, no test makes such a table.
- That a partitioned table is covered: `runMigrations` checks `relkind in ('r', 'p')`, while the test's acceptance query checks `relkind = 'r'` alone; no partitioned table exists today.
- `createDb`'s options (`max: 5`, `fetch_types: false`, `prepare: false`) and the per-request close: no test names them; the suites exercise them only by using the API.
- The order "database first, then the API, then the web" on a deploy: a procedure in the docs, with no check in code.
- The hosted databases themselves: nothing in this repository reads them; `docs/runbooks/mainnet.md` gives the query and the advisor findings to check by hand.
- `scripts/deploy-targets.mjs` refusing one of stoker's Hyperdrive ids: no automated test.

## How to change it

Add a table (the most likely change):

1. Declare it in `packages/db/src/schema.ts` with `pgTable(...)` ending in `.enableRLS()`.
2. Run `pnpm --filter @launchpad/db generate`.
   It adds the next numbered SQL file to `packages/db/migrations`, a snapshot beside the journal, and a journal entry.
   The files after `0000` carry descriptive names; how the name is given to drizzle-kit is not established from the repository (the package's script is plain `drizzle-kit generate`).
3. Read the new SQL file: it must hold `ENABLE ROW LEVEL SECURITY` for the new table.
4. Run `pnpm lint` (the Row-Level Security line must count the new table) and `pnpm typecheck`.
5. Run `pnpm test:backend`: the stack migrates a fresh database with `runMigrations`, and `tests/backend/src/row-security.test.ts` counts the new table as both roles.
6. Add the table to `docs/agents/code-map.md`, and say in the PR that each database needs the migration before the API that follows it.

Add a column, an index or a backfill:

1. Change the schema, generate, and add any hand-written statements (a data update, a trigger) to the generated file before it is merged, as `packages/db/migrations/0007_fee_ledger.sql` does for the Ledger's trigger.
2. A table created only by hand-written SQL is in no snapshot, so the lint cannot see it; `runMigrations` is the check that refuses it.
3. Do not edit a migration that has merged: the hosted databases have already applied the earlier ones (stoker's devnet database took `0038` and `0039` on 2026-11-29), and `runMigrations` is re-run only on a deploy that adds a migration (`docs/runbooks/mainnet.md` section 4).
   That this is the relay's rule is not written in this repository; no merged migration file here has ever been edited.

Two branches that each add a migration:

1. Each generates from the same latest number while they are apart.
2. The one that merges second takes the next free number, as stoker#307's became `0039` after stoker#301's `0038`.
   The steps of that renumbering are not written in the repository.
3. In the tree as it stands the journal's tags equal the file names, each snapshot's `prevId` is the `id` of the one before, and the lint reads the snapshot with the highest `idx`; a renumbered migration has to leave all three true.

Open a table to another role (a policy), or switch Row-Level Security off for a table:

1. This is the owner's decision; the settled verdict says none is planned.
2. `scripts/row-security.mjs` fails on a table without it, `runMigrations` refuses the database, and the first test of `tests/backend/src/row-security.test.ts` fails on any policy; each would have to be changed on purpose.
3. Never force it: the second test fails, and the API would read nothing.

Give this project a database of its own (owed by the owner before the first devnet deploy):

1. The owner creates a managed Postgres reachable from Cloudflare, with a password (Hyperdrive refuses a URL without one).
2. Run `runMigrations` from a machine, as the role that will own the tables; on Supabase the docs say to use the session pooler from a Mac, since the direct host is IPv6-only.
   That role must be a plain one: `runMigrations` refuses a superuser and a role with `BYPASSRLS`, and a host's own admin role may be either (ask it: `select rolsuper, rolbypassrls from pg_roles where rolname = current_user`).
   Where it is, make a role for the API first, as the host's admin: `create role <name> login password '<password>' nosuperuser nobypassrls`, then `alter database <database> owner to <name>`, and migrate as that role, as the stacks do (`createOwnedDatabase` in `tools/stack/src/index.ts`).
   Never pass `throwaway` for a hosted database.
3. Create a Hyperdrive that connects as that same role, and put its id in `env.devnet` of `apps/api/wrangler.jsonc` in place of the zeros.
4. The owner closes the host's own HTTP API; on Supabase, `/rest/v1/` must answer 503.
5. Check the acceptance query on the database (section 4 of `docs/runbooks/mainnet.md`).
6. `scripts/deploy-targets.mjs` fails the lint if the id is one of stoker's.

Migrate the dev database, or any throwaway one whose only user is a superuser: `pnpm exec tsx -e 'import("@launchpad/db/migrate").then(m => m.runMigrations("<url>", { throwaway: true }))'` from `tools/stack`.
Without the setting it stops with "Not migrated" and the reason.

Hazards: the same figure written in more than one place.

- The migrations folder: its home is `out` in `packages/db/drizzle.config.ts`; `packages/db/src/migrate.ts` builds the same folder from its own location, and `scripts/row-security.mjs` hard-codes `packages/db/migrations/meta`.
  Moving the folder means all three, plus the snapshot file-name pattern (a four-digit `idx` and `_snapshot.json`) that the lint script assumes.
- The schema file's path: its home is `schema` in `packages/db/drizzle.config.ts`; the error messages of `packages/db/src/migrate.ts` and `scripts/row-security.mjs` both name `packages/db/src/schema.ts`.
- The acceptance query: `packages/db/src/migrate.ts` checks ordinary and partitioned tables; `tests/backend/src/row-security.test.ts` and `docs/runbooks/mainnet.md` check ordinary tables only.
  The three already differ.
- The binding name `HYPERDRIVE`: twice in `apps/api/wrangler.jsonc`, once in `apps/api/src/env.ts`, four times in `apps/api/src/index.ts`, and as the suffix of the environment variable in `tools/stack/src/index.ts`; `docs/agents/traps/dev-stacks.md` and `docs/runbooks/mainnet.md` name it too.
- The role name `launchpad_stack`: its home is `DATABASE_OWNER` in `tools/stack/src/index.ts`; `docs/agents/code-map.md`, `docs/agents/run-and-test.md`, `docs/agents/traps/backend-tests.md` and `docs/agents/traps/deploy-ops.md` restate it.
- The dev database's user, name and port: their home is `docker-compose.yml`; the `localConnectionString` of `apps/api/wrangler.jsonc` repeats all three, and `docs/agents/traps/dev-stacks.md` repeats the user and the container's name.
- The Postgres image `postgres:17-alpine`: in `docker-compose.yml`, in `startPostgres` of `tools/stack/src/index.ts` and in `.github/workflows/ci.yml`; a version change means all three.
- The stack's superuser `test`: in `startPostgres` of `tools/stack/src/index.ts` and in `.github/workflows/ci.yml` (the service and the URL given to the suite).
- Table names in the test: `tests/backend/src/row-security.test.ts` writes to `job_locks` (columns `job`, `run_id`, `expires_at`) and reads `quote_assets` (column `symbol`); renaming either breaks the test, not silently.
- The table count: no file hard-codes 52; the test's floor of 30 stays true as tables are added, and would hide a loss of up to 21 tables.

What else depends on this feature:

- Every endpoint and job of the API, through `createDb`.
- Every backend and UI suite, through the stack's `runMigrations` and its plain owner role.
- The Ledger's promise of being append-only, through the trigger in `packages/db/migrations/0007_fee_ledger.sql`.
- Every deploy that follows a schema change, through the order database, API, web.

What cannot be changed:

- A migration that has merged and that a database has already applied; a correction goes into a new migration.
- The owner exemption that the whole design rests on: the API must stay the tables' owner, and the tables must stay unforced.
- Stoker's own databases and Hyperdrives, which this project never touches (Hard rules of `CLAUDE.md`).

What the Meteora rebuild will move: none of this feature's own files names LaunchLab.
The schema does hold LaunchLab-specific columns (for example `global_config` on `quote_assets`, the LaunchLab GlobalConfig); changing them is a new migration under the rules above.
Since migration `0040` (#21) a Launch and a draft carry `venue` and `config`, the venue's own config, in place of their `global_config`, and the check `launches_venue` holds every Solana Launch to a venue.

## History

- 2026-09-27, commit 813f007f: `packages/db` arrives with the Drizzle config, `createDb`, the first `runMigrations` and the dev database in `docker-compose.yml`.
- 2026-09-28, commit af3d90c3: `STACK_DATABASE_URL` first appears in `tools/stack/src/index.ts`.
- 2026-10-07: stoker's Supabase project `stoker-mainnet` created and its 18 migrations of the day applied through the session pooler (`docs/runbooks/mainnet.md`).
- 2026-11-08 or 2026-11-12: Supabase's advisor flags both of stoker's databases; `docs/agents/traps/deploy-ops.md` dates it 2026-11-08 and `docs/agents/history.md` records it under 2026-11-12.
- 2026-11-12: the owner switches the Data API off in both projects; the durable fix is filed as stoker#201.
- 2026-11-13, stoker#201, PR stoker#204 (merged as d1283a2): migration `0030` enables Row-Level Security on all 38 tables with no policy; `.enableRLS()` on every table; `scripts/row-security.mjs`; the refusal in `runMigrations`; the stack's plain owner role and `databaseAdminUrl`; `tests/backend/src/row-security.test.ts`.
- 2026-11-16: stoker's devnet database goes from `0026` to `0033`, and `runMigrations` passes its Row-Level Security check there (`docs/agents/history.md`).
- 2026-11-25 to 2026-11-29: migrations `0035` (stoker#252, PR stoker#272), `0036` (stoker#279, PR stoker#281), `0037` (stoker#254, PR stoker#293), `0038` (stoker#255, PR stoker#301) and `0039` (stoker#256, PR stoker#307) add 14 tables, each with Row-Level Security, for 52 in all; stoker#307's migration became `0039` after stoker#301's `0038`.
- 2026-12-09, #4: in this repository the Hyperdrive ids of `apps/api/wrangler.jsonc` become all zeros, and `scripts/deploy-targets.mjs` fails the lint when a wrangler file names one of stoker's Hyperdrives.
- 2026-12-10, #25: this record written, describing the code as copied from stoker at 2a3ec870; nothing changed.
- 2026-12-10, #39: `runMigrations` refuses a superuser or a role with `BYPASSRLS` unless the database is named a throwaway one; tests for that refusal, for the failure path of `scripts/row-security.mjs` and for the Ledger's append-only trigger. Policies and forcing are still not checked at migrate time (the first two tests of the suite hold them on the stack's database).
- 2026-12-10, #21: migration `0040` renamed `global_config` to `config` on `launches` and `launch_drafts` and added `venue` with the check `launches_venue`; Row-Level Security is on every table as before.
