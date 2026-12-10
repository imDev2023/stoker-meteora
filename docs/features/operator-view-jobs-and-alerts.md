# The operator view, its jobs and alerts

- In one line: What the holder of the operator token relies on: one view of the deployment, a record of every scheduled job, an alert for what needs them, and fee changes announced ahead.
- Venue: LaunchLab and CPMM

## What it does

The operator is whoever holds the operator token: every route under `/v1/operator/` refuses a request without it, and the web page `/operator` is a form for that token and nothing else until it is given.
The operator can rely on four things.

- **One view of the deployment.**
  `GET /v1/operator/overview` answers Launches by status (live, graduating, graduated) and how many are Reward Launches, Reward Rounds paying and paid, the count of Burn and Flywheel transactions, permanent metadata uploaded and waiting, the latest run of every job, the count of open alerts and the fees as last read from the chain.
  The Launch, round and burn counts are one chain's, Solana's unless `?chain=` names another; the jobs, the alerts, the fees and the uploads are the deployment's.
- **Every scheduled job is recorded.**
  Each run of a job writes one row of `job_runs` with when it started and ended, how it ended (`running`, `succeeded`, `failed`, `skipped`), what the job reports doing (`summary`) and why it failed (`error`).
  Two runs of one job never act at the same time: a run takes the job's lease first, and a run that finds it held is recorded as `skipped` and does nothing.
  Most jobs can also be run by hand, `POST /v1/operator/jobs/<name>`, and answer with the run.
- **Something that needs the operator becomes an alert.**
  An alert is one row per kind and subject in `operator_alerts`, open until its cause goes away, listed by `GET /v1/operator/alerts`, written to the Worker's log, and posted once to the chat webhook named by `ALERT_WEBHOOK_URL` when that is set.
- **A fee change never comes as a surprise.**
  A Platform Fee or Creator Fee change is announced first (`POST /v1/operator/fees/announce`), is public from that moment (`GET /v1/announcements`), and can only be prepared for the admin key to sign once its announced time has passed (`POST /v1/operator/fees/prepare`).
  The API never holds the admin key: it hands back an unsigned transaction.

The page `/operator` shows the overview ("At a glance"), the open alerts, the latest run of each job with seven "run now" buttons, the fee-change form and list, the API keys and the region gates table.
It is `noindex`, disallowed in `robots.txt`, left out of the sitemap and linked from no public page.

### The Cron Trigger

Cloudflare fires the Worker's `scheduled` handler once per cron expression.
The handler runs the jobs of the expression that fired, in the order below, each under its lease.
A job that fails does not stop the ones after it: the failures are thrown together at the end, so the invocation shows as failed.
Every invocation ends by sending the alerts that have not been delivered yet.
An invocation with no cron (a bare `GET /__scheduled` under `wrangler dev --test-scheduled`) runs every block, in the order of this table.
The order between two expressions that fall on the same minute is Cloudflare's: not established from the code.

| Cron expression | Jobs, in order |
| --- | --- |
| `*/5 * * * *` | `quote-registry`; then `evm-quotes` where `EVM_DEPLOYMENTS` is set; then the API keys' usage rows older than their keeping time are pruned (not a recorded job) |
| `* * * * *` | `graduation-watch`, whose run first reads the Operations Wallet's SOL against its floor; `reward-tax-lock`, `metadata-upload`; then, where `EVM_DEPLOYMENTS` is set, `indexer` followed by a delivery of pending alerts |
| `15 * * * *` | `fee-collector`, `creator-forward`, `rebates`; then, where `EVM_DEPLOYMENTS` is set, `evm-ladder`, `evm-rebates` |
| `45 * * * *` | `burn` |
| `*/10 * * * *` | `reward-rounds`; then, where `EVM_DEPLOYMENTS` is set, `keeper`, `evm-rewards`; then `mentions`, only where `TWITTERAPI_API_KEY` is set |

### The jobs

The sixteen job names are the `JobName` enum.
Each job's own record covers what it does; this record covers only how it is run and recorded.

| Job | One line | Manual run |
| --- | --- | --- |
| `quote-registry` | The Quote Registry refresh and the curve rules, and the fees re-read from the chain | yes |
| `graduation-watch` | Launches sold out but not migrated, the Indexer's poll (the new pools' backfill and the followed accounts) and the keeper's balance | no endpoint |
| `reward-tax-lock` | Locks the Reward Tax of graduated Reward Launches | no endpoint |
| `metadata-upload` | The Metadata Upload to Arweave; also run right after a launch is indexed | yes |
| `fee-collector` | The Fee Collector | yes |
| `creator-forward` | The Creator Forward and every coin's earnings rule | yes |
| `rebates` | Volume Rebates; `?maxWallets=` caps one manual run | yes |
| `burn` | The Burn and the Flywheel | yes |
| `reward-rounds` | The Reward Engine; `?maxPayouts=` caps one manual run | yes |
| `mentions` | The search of X for coins that traded lately | yes |
| `indexer` | Every polled chain's Indexer (the EVM chains') | yes |
| `evm-quotes` | The EVM chains' Quote Asset prices | yes |
| `keeper` | The Keeper's calls on each EVM chain | yes |
| `evm-ladder` | The Creator Ladder's tier raises on each EVM chain | yes |
| `evm-rebates` | Each EVM chain's Volume Rebates | yes |
| `evm-rewards` | Each EVM chain's Reward Engine and Round Roots | yes |

A manual run answers 200 with the run (which may be `skipped`), or 500 with the failed run.
The run answered is the one the request made, by its id, whatever other run of the job started meanwhile.
`?fail=simulated` on any manual run makes it fail on purpose, so the operator can see the alert path work end to end.

### The alerts

| Kind | Subject | Raised by | Resolved by |
| --- | --- | --- | --- |
| `job_failed` | the job's name | `apps/api/src/jobs.ts`, when a run throws | the next successful run of that job (same file) |
| `graduation_stuck` | the coin's mint | `apps/api/src/graduation.ts`, for a curve sold out longer than `GRADUATION_ALERT_AFTER_SECONDS` with no migration found on chain; on Meteora that is a keeper switched off or one whose Graduation failed, and the message says which | the Indexer writing the Graduation (`apps/api/src/indexer.ts`) |
| `reward_tax_unlocked` | the coin's mint | `apps/api/src/rewardTax.ts`, when a graduated Reward Launch's tax authority is not the Operations Wallet | the same job, on the run that records the coin's tax as final: locked by the Operations Wallet once it holds the authority, or found already given up |
| `reward_round_stalled` | the round's id | `apps/api/src/rewards/engine.ts`, for a round still `paying` an hour after it opened | the same function, once the round is no longer `paying` |
| `operations_low` | `solana` | `apps/api/src/operationsWallet.ts`, at the start of a `graduation-watch` run that finds the Operations Wallet's SOL under `OPERATIONS_FLOOR_LAMPORTS`; the message carries the wallet's address, what it holds and the floor | a run that finds the balance at or above the floor |
| `indexer_skipped` | the chain | `apps/api/src/chains/evm/indexer.ts`, while any transaction is set aside and not yet written; the message carries the count | the same function, when none is left (a later run or a replay wrote them) |
| `indexer_behind` | the chain | `apps/api/src/chains/evm/indexer.ts`, when a run ends further behind the chain's head than the deployment allows | a run that ends within the limit |
| `keeper_low` | the chain | `apps/api/src/chains/evm/keeper.ts`, while the Keeper's native balance is under the deployment's least; for `solana`, `watchKeeperBalance` in `apps/api/src/graduation.ts`, while the Operations Wallet holds less than `KEEPER_MIN_LAMPORTS` (issue #16) | a run that finds the balance at or above it |
| `round_root_mismatch` | `<chain>:<round>` | `apps/api/src/chains/evm/roots.ts`, when a posted Round Root is not reproduced by the API's index | the Indexer reading the root's `RootCancelled` event (same file) |

How an alert lives:

- The table's primary key is (kind, subject), so there is one row per cause, raised once.
- `job_failed`, `indexer_skipped`, `indexer_behind`, `keeper_low`, `round_root_mismatch` and `operations_low` upsert: while the alert is open the message is kept current and neither `raised_at` nor `notified_at` moves, so it is not posted again; after it was resolved, a new raise reopens the row with a new `raised_at` and is posted again.
- `graduation_stuck`, `reward_tax_unlocked` and `reward_round_stalled` insert and do nothing on conflict: the first message stays, and a resolved row is never reopened.
- Delivery is `notifyPending` in `apps/api/src/graduation.ts`: every open alert with no `notified_at` is claimed (marked notified) first, written to the log, then posted; a post that fails or answers a non-2xx status releases the claim, and the next run tries again.
- The post is JSON with `text` and `content` (both the message, for Slack-style and Discord-style webhooks) and `alert` (`kind`, `subject`, `message`, `raisedAt`).
- Without `ALERT_WEBHOOK_URL` nothing is claimed: each delivery pass writes the open alerts to the log and leaves them owed, so the first pass after the variable is set posts every alert still open (since #34; before it they were marked notified, and a webhook named later never got them).
  An API with no webhook therefore repeats each open alert in its log on every pass, every minute on a deployed Worker.
- Delivery runs at the end of every `scheduled` invocation, after the `indexer` job on the every-minute cron, after every manual job run, after an Indexer replay, and inside the graduation watch when a Launch was waiting.
- A resolved alert stays in the table as the record; `GET /v1/operator/alerts` answers the newest 200 rows by `raised_at`, open and resolved.

### The Operations Wallet's floor

The Operations Wallet pays the network fee of every transaction a job sends and, on Meteora, the rent of every Launch Config it makes and of every pool it graduates (ADR 0031).
Until #39 a wallet that ran short showed only as a job that failed.

- Every run of `graduation-watch`, every minute, starts by reading the wallet's SOL: under the floor (`OPERATIONS_FLOOR_LAMPORTS`) the `operations_low` alert is open, and at or above it the alert is resolved.
- The run's summary carries what it read either way, as `operationsWallet`: `wallet`, `lamports`, `floorLamports` (both as text) and `low`.
- The alert stops nothing: every job goes on until the wallet cannot pay, and then fails as before, with `job_failed`.
- The floor is a warning line under the sweep's float, never over it: `config()` refuses a floor that is not under `SWEEP_FLOAT_LAMPORTS`, since a sweep leaves the wallet its float and would open the alert each time.

How the default of 0.25 SOL was sized, on the local chain on 2026-12-10 (`solana-test-validator` 2.2.20, on an API whose launches go to Meteora, by the wallet's balance before and after each step):

| What the wallet paid for | On the local chain | At mainnet's rent |
| --- | --- | --- |
| One job transaction of one signature (a sweep) | 5,000 lamports | the same |
| A Launch Config made on first use | 8,194,960 lamports: 8,184,960 of rent for its 1,048 bytes and two signatures | about 3,038,200 (`spike/meteora-dbc-devnet/README.md`) |
| A second launch on the same config, a trade on the curve, a trade in the pool | nothing | nothing |
| A Graduation of a standard coin, whole: the graduated pool's rent, whatever else the keeper's transactions open, and their fees | 24,665,360 lamports | about 9,100,000 by the rents' ratio (the spike paid 8,378,600 for the pool alone on devnet, and 10,229,875 with a Creator Lock) |
| Every job once, idle, and again with a graduated coin (no claim to make yet: the Fee Collector reaches Meteora in #12) | nothing | nothing |

- The local validator still charges the rent of before the cut, 2.70 times devnet's and mainnet's (the spike's README says so, and 8,184,960 against 3,028,200 for the same 1,048 bytes shows it), so the right-hand column is the one a deployment pays.
- A day's jobs: the five crons make 4,848 runs of the nine Solana jobs a day, so a day in which every run of every job sent a transaction would cost 24,240,000 lamports, 0.024 SOL; a real day sends far fewer.
- One top-up of Turbo is 0.05 SOL (`ARWEAVE_TOP_UP_LAMPORTS`), sent from the same wallet when an upload is refused for want of credits.
- 0.25 SOL therefore pays that day's jobs, one top-up and still nineteen Graduations at mainnet's rent (seven on the local chain's), and it is a quarter of the 1 SOL float a sweep leaves, so the alert opens when three quarters of the float are gone and well before a job fails.
- An agent's call, with the owner away: the figure, and that the floor is one figure for every deployment unless a deployment sets its own.

### Every operator endpoint

All paths are under `/v1/operator` and behind the operator token.

| Endpoint | What it does |
| --- | --- |
| `GET /overview` | Everything at a glance, described above |
| `GET /alerts` | The newest 200 alerts, open and resolved |
| `GET /jobs` | The newest 100 job runs, of one job with `?job=` (400 on an unknown name), and every job transaction still `pending` |
| `POST /jobs/<name>` | Runs one job now, for the fourteen names marked "yes" above |
| `GET /indexer/failures` | The transactions an EVM chain's Indexer is trying again or has set aside, `?chain=` to name one chain |
| `POST /indexer/replay` | Reads one transaction or a block range of an EVM chain again, under the Indexer's lease; 409 while a run holds it. With `"chain": "solana"` and a signature, indexes that transaction again and sets the rows it wrote to what the decoder gives now (issue #16, `docs/features/indexer.md`) |
| `POST /fees/announce` | Announces a Platform Fee and Creator Fee change, 422 if sooner than the lead time |
| `POST /fees/prepare` | Builds the unsigned `update_platform_config` transaction of a due announcement; 422 before its time, 409 once applied, 404 if unknown |
| `POST /rewards/rules` | Announces the next version of the Reward Round rules |
| `PUT /platform-token` | Names the Platform Token the Burn buys |
| `PUT /budget-destinations` | Points the Burn's or the Flywheel's budget at `burn` or `liquidity` |
| `POST /budget-table` | Announces the next version of the Budget Table |
| `POST /creator-ladder` | Announces the next version of the Creator Ladder |
| `POST /api-keys`, `GET /api-keys`, `DELETE /api-keys/:id` | Issues, lists and revokes integrators' API keys |
| `GET /airdrop-creators`, `POST /airdrop-creators`, `DELETE /airdrop-creators/:wallet` | The Creator wallets allowed an airdrop at launch |
| `GET /mint-keys`, `POST /mint-keys`, `DELETE /mint-keys/:mint` | Mint keys chosen for a Creator's next launch |
| `GET /region-gates`, `PUT /region-gates` | The region gate's table, read and replaced whole |
| `GET /notable-wallets`, `POST /notable-wallets`, `DELETE /notable-wallets/:wallet` | The Notable Wallets of the chart's marks |
| `GET /evm-keys` | Each EVM chain's Admin and server keys with their powers, and the Keeper's balance |
| `POST /burn-carries` | Records an EVM chain's Burn budget carried to Solana by hand |

Each row from `POST /rewards/rules` down belongs to its own feature's record; it is listed here because the operator token is what guards it.

## The rule it follows

- **stoker#22** is the issue behind the operator view, the alerts and the fee-change announcements; the code's and the tests' header comments name it.
  No bullet of `docs/agents/settled.md` and no ADR is about the operator view itself.
- **A fee change is announced first** (ADR 0001, `docs/adr/0001-fee-model.md`): "a change applies to all live curves at once, so any change must be announced first."
  `docs/agents/settled.md` repeats it: "a change is announced ahead (#22) and applied by the cold admin key", where #22 is stoker#22.
- **The admin key is cold** (ADR 0004, `docs/adr/0004-key-custody.md`, first committed 2026-09-27): the owner keeps the PlatformConfig's admin key offline and uses it only to change PlatformConfig settings, which is why the API prepares a fee change and never signs it.
- **The owner's part** (`docs/runbooks/mainnet.md`, "Only the owner can do"): "Choose the alert channel and who holds the operator token".
- **The mentions job never runs without the owner's key** (ADR 0018, `docs/adr/0018-chart-marks-and-x-mentions.md`): the handler runs `mentions` only where `TWITTERAPI_API_KEY` is set.
- **An agent's calls, not found as owner's decisions in any document:** the five cron expressions and which jobs share one, the 15 minute lease, the limits of 200 alerts and 100 runs, the page's 10 second refresh, the seven jobs the page offers, the alert thresholds' defaults (an hour for a stalled round, ten minutes for an Indexer behind, 0.01 of the native asset for the Keeper, 0.25 SOL for the Operations Wallet's floor) and the choice that a manual run has no endpoint for `graduation-watch` and `reward-tax-lock`.
  The 24 hour default lead of a fee change and its one hour floor on mainnet are constants in `apps/api/src/env.ts` with no owner's date beside them.

## Settings

| Name | Home | Value today | Who may change it |
| --- | --- | --- | --- |
| `OPERATOR_TOKEN` | A Worker secret, read in `apps/api/src/index.ts`; optional in `apps/api/src/env.ts` | Not in the repository; unset or empty refuses every operator request | The owner (a secret) |
| `ALERT_WEBHOOK_URL` | A Worker secret or variable, parsed as a URL in `apps/api/src/env.ts` | Unset in `apps/api/wrangler.jsonc`; the throwaway stack points it at its alert sink | The owner |
| The cron expressions | `triggers.crons` in `apps/api/wrangler.jsonc`, written twice (local and `env.devnet`), and the `CRONS` constant in `apps/api/src/index.ts`, which decides the jobs of each | `* * * * *`, `*/5 * * * *`, `15 * * * *`, `*/10 * * * *`, `45 * * * *` | A code change and a deploy |
| `LEASE_SECONDS` | One constant in `apps/api/src/jobs.ts` | 900 (15 minutes, the longest a Cron Trigger runs) | A code change |
| The job names | The `JobName` enum in `packages/contract/src/revenue.ts` | Sixteen, listed above | A code change |
| The alert kinds | The `kind` column's list in `packages/db/src/schema.ts` and `OperatorAlert` in `packages/contract/src/index.ts` | Nine, listed above | A code change; no migration, since the column is text |
| `OPERATIONS_FLOOR_LAMPORTS` | A Worker variable, unset in `apps/api/wrangler.jsonc`; the one default is `OPERATIONS_FLOOR_DEFAULT_LAMPORTS` in `apps/api/src/env.ts` | 250,000,000 lamports (0.25 SOL) everywhere, the throwaway stack included; `config()` refuses a floor that is not under `SWEEP_FLOAT_LAMPORTS` | A deploy |
| `GRADUATION_ALERT_AFTER_SECONDS` | A variable in `apps/api/wrangler.jsonc`, required | 300 locally and on devnet; 5 on the throwaway stack unless a test sets another | A deploy |
| `ROUND_STALL_SECONDS` | One constant in `apps/api/src/rewards/engine.ts` | 3600 | A code change |
| `behindAlertSeconds` | Per deployment in `EVM_DEPLOYMENTS`; the default `BEHIND_ALERT_SECONDS` in `apps/api/src/chains/evm/indexer.ts` | 600 by default; this project's `wrangler.jsonc` names no deployment | A deploy |
| `keeperMinBalance` | Per deployment in `EVM_DEPLOYMENTS`; the default in `keeperMinBalanceOf` in `apps/api/src/chains/evm/keeper.ts` | 0.01 of the chain's native asset by default; this project's `wrangler.jsonc` names no deployment | A deploy |
| `FEE_CHANGE_LEAD_SECONDS` | A variable in `apps/api/wrangler.jsonc`; default `FEE_CHANGE_LEAD_DEFAULT_SECONDS` in `apps/api/src/env.ts` | 86400 locally and on devnet; 3 on the throwaway stack; on mainnet `config()` refuses under 3600 | A deploy |
| `FEE_BPS_MAX` | One constant in `packages/contract/src/operator.ts` | 10000 | A code change |
| A fee announcement's note | `AnnounceFeeChange` in `packages/contract/src/operator.ts` | 500 characters at most | A code change |
| The alerts list's length | A literal in the `GET /v1/operator/alerts` handler in `apps/api/src/index.ts` | 200 | A code change |
| The runs list's length | A literal in `apps/api/src/routes/revenue.ts` | 100 | A code change |
| The announcements list's length | A literal in `apps/api/src/routes/operator.ts` | 100 | A code change |
| A manual `reward-rounds` run's cap | The default of `runRewardRounds` in `apps/api/src/rewards/engine.ts` | 200 payouts | A code change, or `?maxPayouts=` per run |
| A manual `rebates` run's cap | The default of `runRebates` in `apps/api/src/rebates/engine.ts` | 400 wallets | A code change, or `?maxWallets=` per run |
| The page's refresh | `REFRESH_MS` in `apps/web/src/components/OperatorView.tsx` | 10000 ms | A code change |
| Where the page keeps the operator token | `TOKEN_KEY` in `apps/web/src/components/OperatorView.tsx` | The browser's session storage, key `launchpad-operator-token`; a token the API refuses is removed at once, as "Forget the token" removes it | A code change |
| The jobs the page offers | `JOBS` in `apps/web/src/components/OperatorView.tsx` | `quote-registry`, `fee-collector`, `creator-forward`, `rebates`, `reward-rounds`, `burn`, `metadata-upload` | A code change |
| The fees the overview shows | Rows of `platform_settings` under the keys of `FEE_SETTINGS` in `apps/api/src/routes/operator.ts`, written by the Quote Registry refresh and the Indexer | Read from the chain | The admin key, through a fee change |

## Where the code lives

The job runner, the one module that owns runs and leases:

- `apps/api/src/jobs.ts` - `runJob(db, job, work, { exclusive })` records a run, takes and releases the lease, raises and resolves `job_failed`; `settleJob` is the same run answered in place of thrown when it fails (the run's own record beside what the work threw), which `manualJob` answers with; `withLease(db, job, work)` holds a job's lease for work that is not a run (the operator's replay holds `indexer`, an EVM chain's rebate payments hold `keeper`); `JobFailure` lets a job that did part of its work keep its summary on a failed run; `toJobRun` is the row as the contract has it.
- A lease is a row of `job_locks` keyed by the job, holding the run's id and `expires_at`; a run takes it only when no row exists or the row has run out, and deletes it at its end, by its own id.
- Callers of `runJob` outside the handler below: the metadata upload after a launch is indexed (`apps/api/src/index.ts`), and a reported EVM transaction's run of the Indexer (`apps/api/src/evm/report.ts`).

The Worker's entry:

- `apps/api/src/index.ts` - the middleware on `/v1/operator/*` (the `Authorization: Bearer` header compared with `OPERATOR_TOKEN` in constant time, 401 otherwise), `manualJob` and the fourteen `POST /v1/operator/jobs/<name>` routes, `GET /v1/operator/indexer/failures`, `POST /v1/operator/indexer/replay`, `GET /v1/operator/alerts`, the `CRONS` constant and the `scheduled` handler.
- `apps/api/src/apiKeys.ts` - `UNMETERED`: the operator's routes are never counted against an IP's rate limit or a key's, and no key is looked up there.
- `apps/api/wrangler.jsonc` - the Cron Triggers, and the comment naming the secrets.
- `apps/api/src/operationsWallet.ts` - `watchOperationsWallet(db, cfg, wallet)`, the one module of the Operations Wallet's alert: it reads the balance, raises, keeps current or resolves `operations_low`, and answers what it read; `graduationWatch` in `apps/api/src/index.ts` calls it before the watch and puts its answer in the run's summary.

The operator's own routes:

- `apps/api/src/routes/operator.ts` - `GET /v1/operator/overview`, `GET /v1/announcements` (public), `POST /v1/operator/fees/announce`, `POST /v1/operator/fees/prepare`, and `platformFees`, `recordPlatformFees` and `refreshPlatformFees`, which every page's fees come from. Since #21 the read of the chain and the fee change's transaction are the venue's (`Venue.platformFees`, `Venue.prepareFeeChange`; LaunchLab's in `apps/api/src/venues/launchlab/platform.ts`).
- `apps/api/src/routes/revenue.ts` - `GET /v1/operator/jobs`.
- `apps/api/src/graduation.ts` - `notifyPending` and `notify`, the delivery of every alert.
- `apps/api/src/indexer.ts` - `indexPlatformConfigUpdate` records the new fees and marks the earliest unapplied announcement naming those rates as applied, with the transaction's signature.
- The other operator route groups: `apps/api/src/routes/rewards.ts`, `apps/api/src/routes/burns.ts`, `apps/api/src/routes/budget.ts`, `apps/api/src/routes/ladder.ts`, `apps/api/src/routes/launchModes.ts`, `apps/api/src/routes/mintKeys.ts`, `apps/api/src/routes/region.ts`, `apps/api/src/routes/marks.ts`, `apps/api/src/routes/evm.ts`.

Contract and tables:

- `packages/contract/src/revenue.ts` - `JobName`, `JobRun`, `PendingJobTransaction`, `JobRunList`.
- `packages/contract/src/operator.ts` - `OperatorOverview`, `AnnounceFeeChange`, `FeeAnnouncement`, `PrepareFeeChange`, `PreparedFeeChange`, `FEE_BPS_MAX`.
- `packages/contract/src/index.ts` - `OperatorAlert` and `OperatorAlertList`.
- `packages/db/src/schema.ts` - `job_runs` (indexed by job and start time), `job_locks`, `job_transactions` (every transaction a job signs, written before it is sent; its `pending` rows are what `GET /v1/operator/jobs` lists), `operator_alerts`, `fee_announcements`, `indexer_failures`, `platform_settings`.

The web:

- `apps/web/src/app/(terminal)/operator/page.tsx` - the page; it reads `GET /v1/platform` on the server for the fee form's starting values and renders the client component.
- `apps/web/src/components/OperatorView.tsx` - the token form and the cards; it calls the API from the browser with the token as a bearer header and reloads the overview, the alerts, the announcements and the keys together; `forgetToken` takes the token out of the session's storage, on the button and on a 401.
- `apps/web/src/components/RegionGatesEditor.tsx` - the region gates card on the same page.
- `apps/web/src/lib/api.ts` - the operator's calls (`getOperatorOverview`, `listOperatorAlerts`, `announceFeeChange`, `prepareFeeChange`, `runOperatorJob`, the API keys' and the region gates' calls).
- `apps/web/src/app/robots.ts` - disallows `/operator`.
- `apps/web/src/app/(terminal)/api/reference.tsx` - the public reference's section "The operator's endpoints": a row for every endpoint of the table above, every job that runs by hand and every alert kind, in code.
- `apps/web/scripts/api-reference.mjs` - the lint check that holds that section to the API: it reads the routes under `/v1/operator` from `apps/api/src` (those written on the app and those of every router mounted there) and the alert kinds from `packages/contract/src/index.ts`, as text, and fails when the section names fewer or names an endpoint the API does not serve.
- The page has no screen for the job runs list, the Indexer's failures, the EVM keys, the mint keys, the airdrop list, the Notable Wallets or the announcements of rules, ladder and Budget Table: those are API only.

Tools:

- `tools/stack/src/index.ts` - the throwaway stack: the alert sink (`startAlertSink`, a local HTTP server that keeps every JSON body posted to it and lists them on `GET`; its address is `alertSinkUrl` and the API's `ALERT_WEBHOOK_URL`), the stack's fixed operator token, the five cron constants tests pass to `/__scheduled?cron=`, and `--test-scheduled`.
- `tools/stack/src/stand-ins.ts` - `pnpm stand-ins` for local development: Turbo and Jupiter only, no alert sink, so a dev API without `ALERT_WEBHOOK_URL` only logs its alerts.
- `tools/mainnet/fee-change.ts` - announces a fee change as the operator and, where the admin is a file keypair (the local chain, a devnet rehearsal), applies it.
- `scripts/checks/cron-list.mjs` - the lint check that holds the cron expressions together: `CRONS` in `apps/api/src/index.ts`, every `triggers.crons` of `apps/api/wrangler.jsonc` (an environment without one inherits the top level's) and the stack's `*_CRON` constants; `--root <dir>` checks another folder's three files.

## What guards it

Backend, `pnpm test:backend`:

- `tests/backend/src/operator.test.ts` - the overview answers the contract's shape with a live Launch and the `quote-registry` job, and 401 without the token; a `?fail=simulated` run answers 500, opens `job_failed` for that job, and the next run resolves it; an alert raised by an API with no `ALERT_WEBHOOK_URL` stays owed through its passes and is posted once, with its message, by the first pass of an API that has the webhook; a failed manual run is answered with its own run while its alert is still being posted to a slow webhook and another API has run the same job to success; a fee change is refused 422 when announced inside the lead time, is public on `GET /v1/announcements`, is refused 422 when prepared early, then builds a transaction the admin's signature lands, after which `GET /v1/platform` shows the new fees and the announcement carries the signature.
- `tests/backend/src/operator.test.ts`, "the Operations Wallet's balance" (#39), on an API with a wallet, a webhook and a database of its own - "raises one alert while the wallet is under its floor, posts it once, and resolves it once the wallet is funded": above the floor nothing is raised and the run's summary says what the wallet holds; one lamport under it `operations_low` is open with the exact message and posted once; drained further it is the same alert with the message current and no second post; funded back to the floor exactly it is resolved; short again it is raised anew and posted a second time. "refuses a floor that is not under the sweep's float": such an API answers 500 on `/health` and its log names both variables.
- `tests/backend/src/cron-list.test.ts` - the cron list check passes on the repository's files and fails, naming the list, the expression and the job's name in `CRONS`, when an environment drops the Reward Engine's cron, when the wrangler file fires an expression the handler does not know, when `CRONS` moves alone (the stack's constant is named too), when an expression is listed twice and when `CRONS` can no longer be read.
- `tests/backend/src/config.test.ts` - mainnet refuses `REWARD_RULES_LEAD_SECONDS` under a day (60 and 86,399 answer 500 on `/health`, 86,400 and 172,800 answer 200).
- `tests/backend/src/graduation.test.ts` - "alerts the operator once about a Launch stuck sold out past the threshold, and resolves it when Raydium migrates": `graduation_stuck` is raised once, reaches the alert sink exactly once with the alert's message as `text`, is resolved by the indexed migration and is not posted again; "indexes a migration the webhook missed instead of alerting"; "keeps operator alerts behind the operator token" (401 with a wrong token and with none); and a run's summary read back through `GET /v1/operator/jobs?job=graduation-watch`.
- `tests/backend/src/fee-collector.test.ts` - a Cron Trigger and a manual run at the same moment end as one `succeeded` and one `skipped` run, and collect once.
- `tests/backend/src/creator-forward.test.ts` - the Cron Trigger and two manual runs at once pay a Creator once; `job_failed` for `creator-forward`; 401 on a manual run without the token.
- `tests/backend/src/evm-provider.test.ts` - "a replay never runs beside the Indexer": 409 while a run holds the `indexer` lease, 200 once it has ended; `indexer_skipped` and its resolution by a replay.
- `tests/backend/src/evm-robustness.test.ts` - a transaction set aside under the chain's one `indexer_skipped` alert and written by a replay; a failed Indexer run opens `job_failed`; the overview's counts are one chain's; each of the five cron expressions answers 200; fourteen jobs each `succeeded` by hand and the overview lists the latest run of every job; 401 on a replay without the token.
- `tests/backend/src/evm-jobs.test.ts` - `GET /v1/operator/evm-keys`; `indexer_behind` raised behind a rate limit that lasts and resolved by a run that catches up.
- `tests/backend/src/evm-logs-rpc.test.ts` - `indexer_behind` when a logs endpoint stalls, and its wording when a rate limit is the cause.
- `tests/backend/src/evm-rewards.test.ts` - `round_root_mismatch` raised for a false root, naming the root, the coin and the cancel, resolved by the Guard's cancel; and its wording past the Round Delay.
- `tests/backend/src/arweave.test.ts` - a `metadata-upload` run read through `GET /v1/operator/jobs?job=metadata-upload`.
- `tests/backend/src/reward-engine-faults.test.ts` - `reward_round_stalled` raised once for a round still paying an hour after it opened, by a run that itself failed, posted to the webhook once, and resolved by the run that finishes the round.
- `tests/backend/src/rate-limits.test.ts` - the operator's routes answer on their own authentication past an IP's limit, and past the limit of a key the request carries.
- `tests/backend/src/reward-launch.test.ts` - `reward_tax_unlocked` is raised once, naming the holder, while a graduated coin's tax authority is someone else's, posted once, kept open by the next run, and resolved by the run that finds the authority given up and records the tax as locked.
- `tests/backend/src/region.test.ts` - a browser's preflight of the region gates' cross-origin `PUT` is allowed.
- `tests/backend/src/mainnet-tools.test.ts` - the fee-change script announces and, once due, applies.
- 401 without the token is also asserted on other groups' routes, for example in `tests/backend/src/region.test.ts`, `tests/backend/src/burn.test.ts` and `tests/backend/src/launchModes.test.ts`.

UI, `pnpm test:ui`:

- `tests/ui/src/operator.spec.ts` - the token form opens the page; "At a glance" shows the metadata counts; an API key is issued, shown once, listed and revoked; a token the API refuses says so, leaves nothing in session storage and is not sent again by a reload, while the right token is kept across one.
- `tests/ui/src/rewards.spec.ts` - the "Run rebates now" button posts to the API and the job's row then reads `succeeded`.
- `tests/ui/src/seo.spec.ts` - `/operator` is `noindex`, disallowed in `robots.txt` and absent from the sitemap.
- `tests/ui/src/pages.spec.ts` - the reference page has the section "The operator's endpoints".
- `pnpm lint`, through `apps/web/scripts/api-reference.mjs` - the reference's operator section names every operator endpoint, manual job and alert kind the API has, and nothing the API lacks.
- `pnpm lint`, through `scripts/checks/cron-list.mjs` - the Cron Triggers of every environment, `CRONS` and the stack's constants hold the same expressions (#39).
- The operator page has no pixel baseline under `tests/ui/screenshots`.

Not tested:

- That a `graduation-watch` run whose balance read fails still runs the watch: it does not, by design (the read comes first and its failure fails the run, raising `job_failed`); not tested.
- `operations_low` on the suite's own API and wallet: not tested there, since the wallet's SOL is other files' to add up; the test uses an API of its own.
- That a job after a failed one still runs in the same invocation, and that the invocation then fails: not tested.
- That a lease left by a run whose Worker died lapses after `LEASE_SECONDS`: not tested.
- An EVM chain's `keeper_low`, raised or resolved: not tested.
  Solana's `keeper_low` is, raised once and resolved, by `tests/backend/src/meteora-indexer.test.ts`, which also holds the `graduation_stuck` alert of a keeper switched off and Solana's replay (401 without the token, 400 for no signature, 404 for an unknown one).
- That a failed post to the webhook is tried again on the next run, and that an alert reopened after it was resolved is posted a second time: not tested.
- The page's alerts card, its fee-change form and prepare button, the region gates card and the 10 second refresh: not tested in the UI suite.
- `POST /v1/operator/fees/prepare` answering 409 for an applied announcement and 404 for an unknown one: not tested.
- Saving the region gates from the page: no UI test opens the card; the preflight of its `PUT` is asked by the backend suite (above).

## How to change it

Never edit `apps/api`, `packages` or `tools` while a backend run is in progress, nor `apps/web` during a UI run.

**Move a job to another schedule, or add a cron expression.**

1. Change the expression in `CRONS` in `apps/api/src/index.ts`.
2. Change it in both `triggers.crons` lists of `apps/api/wrangler.jsonc`.
3. Change the matching constant in `tools/stack/src/index.ts`.
4. Change the copies listed under "Copies of one figure" below.
5. Rerun `pnpm test:backend`.
An expression in the wrangler file that `CRONS` does not know runs nothing but the alert delivery, and one in `CRONS` that the wrangler file lacks never fires: `pnpm lint` fails on either, and on a stack constant `CRONS` does not know (`scripts/checks/cron-list.mjs`, #39), so steps 1 to 3 land together or not at all.
The tests' own literals and the docs (step 4) are still kept by hand.

**Add a job.**

1. Add its name to `JobName` in `packages/contract/src/revenue.ts`.
2. Call it in the `scheduled` handler through `runJob(db, name, work, { exclusive: true })`, inside the block of its cron.
3. Add its `POST /v1/operator/jobs/<name>` route through `manualJob` in `apps/api/src/index.ts`.
4. If the operator should run it from the page, add it to `JOBS` in `apps/web/src/components/OperatorView.tsx` and to the union in `runOperatorJob` in `apps/web/src/lib/api.ts`.
5. Add it to the reference (`apps/web/src/app/(terminal)/api/reference.tsx`), which the lint asks for as soon as the route exists (`apps/web/scripts/api-reference.mjs`), and to `docs/agents/code-map.md`.
6. Have the job throw `JobFailure` with its summary when it did part of its work, so the failed run keeps what it did.
`job_runs.job` is plain text, so no migration is needed.

**Add an alert kind.**

1. Add it to the list of `operator_alerts.kind` in `packages/db/src/schema.ts`; the column is text, so `pnpm --filter @launchpad/db generate` answers "No schema changes" and there is no migration.
2. Add it to `OperatorAlert` in `packages/contract/src/index.ts`.
3. Raise it with an insert into `operator_alerts`, choosing between the upsert that reopens (as `job_failed` does) and do-nothing-on-conflict, and write what resolves it in the same change.
4. Nothing else is needed for delivery: `notifyPending` posts every open alert that has not been notified.
   Name it in the reference's `GET /operator/alerts` row, which the lint asks for (`apps/web/scripts/api-reference.mjs`).
5. Add a backend test that reads it through `GET /v1/operator/alerts`, and through the alert sink if delivery matters.

**Change an alert threshold.**
`GRADUATION_ALERT_AFTER_SECONDS` is a variable in `apps/api/wrangler.jsonc` (both lists); `ROUND_STALL_SECONDS`, `BEHIND_ALERT_SECONDS` and the Keeper's default are single constants; an EVM deployment overrides the last two in `EVM_DEPLOYMENTS`.

**Change the Operations Wallet's floor, or switch its alert off.**
Set `OPERATIONS_FLOOR_LAMPORTS` in `apps/api/wrangler.jsonc`, once for each environment that should differ from the default, and deploy; to change it everywhere, change `OPERATIONS_FLOOR_DEFAULT_LAMPORTS` in `apps/api/src/env.ts`, the one place the figure is written.
It must stay under `SWEEP_FLOAT_LAMPORTS`, which `config()` checks: a sweep leaves the wallet its float, and a floor at or above it would open the alert at every sweep.
A floor of `1` is the nearest thing to off (`0` reads as unset and gives the default): the alert then opens only for an empty wallet.
Size it again when what the wallet pays for changes (the figures are under "The Operations Wallet's floor"): a venue whose Graduation costs more, a new job that sends many transactions, or a deployment that expects many new Launch Configs a day.
To move the read to another job or schedule, change the one call in `graduationWatch` in `apps/api/src/index.ts`; `watchOperationsWallet` takes the database, the configuration and the wallet's address and nothing of the watch.

**Change the fee-change lead time.**
Set `FEE_CHANGE_LEAD_SECONDS` in `apps/api/wrangler.jsonc`; on mainnet `config()` refuses a value under `FEE_CHANGE_LEAD_MAINNET_MIN_SECONDS`.
The Budget Table's and the Creator Ladder's announcements use the same lead time, so they move with it.

**Change where alerts go.**
Set `ALERT_WEBHOOK_URL`, the owner's to set; the body's `text` and `content` fields are in `post` in `apps/api/src/graduation.ts`.
Alerts still open when the variable is set are posted by the next delivery pass; ones resolved before it are not.

**Rotate the operator token.**
The owner writes a new `OPERATOR_TOKEN` secret; the page shows its form again when the API refuses the one it holds, and drops the refused one from the session's storage.

**Switch a job off.**
There is no switch: remove its call from the `scheduled` handler, or leave unset what it waits for (`EVM_DEPLOYMENTS` for the EVM jobs, `TWITTERAPI_API_KEY` for `mentions`).
`TWITTERAPI_API_KEY` is never set from a session, and the mentions code is never removed.

**Change the lease.**
`LEASE_SECONDS` in `apps/api/src/jobs.ts` must stay at least as long as the longest run a Worker can make, or a slow run's lease lapses under it and a second run acts beside it.

Copies of one figure (hazards, none fixed here):

- The five cron expressions: the `crons` of `triggers` in `apps/api/wrangler.jsonc` (top level and `env.devnet`); `CRONS` in `apps/api/src/index.ts`; `QUOTE_REGISTRY_CRON`, `GRADUATION_WATCH_CRON`, `FEE_COLLECTOR_CRON`, `REWARD_ROUNDS_CRON` and `BURN_CRON` in `tools/stack/src/index.ts`; the literals in `runScheduledJobs` in `tests/backend/src/graduation.test.ts`, in `tests/backend/src/reward-launch.test.ts`, "has its tax authority given up for good once it graduates, recorded on the coin" and in `tests/backend/src/marks.test.ts`, "calls nothing without TWITTERAPI_API_KEY, on the cron or by hand"; and `docs/agents/run-and-test.md`, under "The dev stack" (the bullet that starts "Scheduled jobs:").
  The first three are held together by `pnpm lint` since #39 (`scripts/checks/cron-list.mjs`); the tests' literals and the docs are not.
- The job names: the enum in `packages/contract/src/revenue.ts`, the fourteen hand-written routes in `apps/api/src/index.ts`, `JOBS` in `apps/web/src/components/OperatorView.tsx`, the union in `runOperatorJob` in `apps/web/src/lib/api.ts`, the fourteen names in the reference (`apps/web/src/app/(terminal)/api/reference.tsx`, the `POST /operator/jobs/:job` row, held to the routes by the lint) and the lists in `tests/backend/src/evm-robustness.test.ts`.
- The alert kinds: the `kind` enum of `operatorAlerts` in `packages/db/src/schema.ts` and of `OperatorAlert` in `packages/contract/src/index.ts`, and all nine in the reference's `GET /operator/alerts` row, held to the contract's by the lint.
- The manual runs' caps: 200 in `apps/api/src/index.ts` (the `maxPayouts` default) beside `runRewardRounds`' own default, and 400 (the `maxWallets` default) beside `runRebates`' own.
- `GRADUATION_ALERT_AFTER_SECONDS` 300: both lists of `apps/api/wrangler.jsonc`, the table in `docs/runbooks/mainnet.md`, and a comment in `tools/stack/src/index.ts` ("production uses 300").
- The fee change's lead "a day ahead on mainnet": the reference's `POST /operator/fees/announce` row and `docs/adr/0019-the-platform-net-and-the-budget-table.md`, beside `FEE_CHANGE_LEAD_SECONDS` and its default.
- The Keeper's least balance "0.01": `docs/agents/traps/deploy-ops.md`, `docs/runbooks/evm-mainnet.md` and a comment in `packages/evm/src/chains.ts`, beside `keeperMinBalanceOf`.
- `FEE_BPS_MAX` 10000: the fee form's `max={10000}` in `apps/web/src/components/OperatorView.tsx`.
- The note's 500 characters: `maxLength={500}` in the same form.

What depends on this feature:

- Every job's record: all sixteen run through `runJob`, and their tests drive them through `POST /v1/operator/jobs/<name>` and `/__scheduled?cron=`.
- Every other operator route group, guarded by the one middleware.
- The Budget Table's and the Creator Ladder's lead time.
- `GET /v1/platform` and every page that shows a fee, through `platformFees`.
- The go-live checklist's alert check (`docs/runbooks/mainnet.md`, section 12, item 11) and the redeploy check that reads the overview (`docs/agents/traps/deploy-ops.md`).

What cannot be changed:

- A fee change cannot be applied by the API: only the admin key signs `update_platform_config`, and the PlatformConfig's address is derived from that key (ADR 0004).
- An announcement cannot be edited or withdrawn through the API: there is no route for either.
- A `job_runs` row and a resolved alert are the record and are never deleted by the code.

What the Meteora rebuild will move, as far as the code shows: `currentPlatformInfo`, `platformFees` and `prepareFeeChange` in `apps/api/src/venues/launchlab/platform.ts` (behind the venue seam since #21) decode LaunchLab's `PlatformConfig` and `GlobalConfig` and the CPMM `AmmConfig` and build LaunchLab's `update_platform_config`, and a second venue answers the same two methods; the `FEE_SETTINGS` keys name Raydium's fees; `graduation_stuck` and its message are about Raydium's crank; the handler's comments name Raydium.
The job runner, the leases, the alerts table and the delivery name no DEX.

## History

- 2026-09-27, stoker commit 41bb35fa: `operator_alerts`, the `graduation_stuck` alert, `ALERT_WEBHOOK_URL` and `GET /v1/operator/alerts` arrive with the graduation watch.
- 2026-09-28, stoker commit cc01d3c5: the job runner, `job_runs`, `job_locks` and the `CRONS` constant arrive with the scheduled Fee Collector.
- 2026-09-28, stoker commit af3d90c3 (stoker#22): the operator view, `GET /v1/operator/overview`, the `/operator` page, fee-change announcements, `?fail=simulated`, and the `job_failed`, `reward_tax_unlocked` and `reward_round_stalled` alerts.
- 2026-10-01, stoker#35: API keys on the operator page.
- 2026-10-03, stoker#56: the `creator-forward` job, on the Fee Collector's cron.
- 2026-10-03, stoker#58 (stoker#44): the `metadata-upload` job and the overview's `metadataUploads`.
- 2026-10-14, `docs/runbooks/mainnet.md` section 12: on stoker's mainnet API a simulated failure raised `job_failed` at 06:13:40Z, the Worker posted it to the owner's chat, and a real run resolved it at 06:13:44Z.
- 2026-10-14, `docs/agents/traps/deploy-ops.md`: stoker's production Worker's five Cron Triggers did not fire for the first four hours after its first deploy.
- 2026-11-02, stoker#154: the region gates card joins the page.
- 2026-11-09, stoker#180 (stoker#160): the `mentions` job, on the ten-minute cron and only with the owner's key.
- 2026-11-12, stoker#198 (stoker#196): the `rebates` job, on the Fee Collector's cron and on the page.
- 2026-11-25, stoker#272 (stoker#252): the `indexer` job and the `indexer_skipped` alert.
- 2026-11-27, stoker#281 (stoker#279): `withLease`, `GET /v1/operator/indexer/failures`, `POST /v1/operator/indexer/replay`, one `indexer_skipped` alert per chain, and the overview's counts per chain.
- 2026-11-28, stoker#293 (stoker#254): the `keeper`, `evm-ladder`, `evm-rebates` and `evm-quotes` jobs, the `indexer_behind` and `keeper_low` alerts, `GET /v1/operator/evm-keys`.
- 2026-11-29, stoker#301 (stoker#255): the `evm-rewards` job and the `round_root_mismatch` alert.
- 2026-12-08, stoker#322 (stoker#312): a mismatched Round Root past its Round Delay is worded as past cancelling.
- 2026-12-10, #25: this record written, describing the code as copied from stoker at 2a3ec870; nothing changed.
- 2026-12-10, #21: the fees' read of the chain, the fee change's transaction and the stuck alert's last sentence come from the coin's venue (`docs/features/venue-seam.md`); every figure and message is unchanged.
- 2026-12-10, #33: the page drops a refused operator token from session storage at once; the reference's operator section gains the region gates, the EVM keys, the burn carries, the Indexer's failures and replay, the six jobs it left out and all eight alert kinds, and `apps/web/scripts/api-reference.mjs` holds it to the API in the lint.
- 2026-12-10, #39: the `operations_low` alert and `OPERATIONS_FLOOR_LAMPORTS`, read at the start of every `graduation-watch` run; `pnpm lint` holds the Cron Triggers, `CRONS` and the stack's constants together (`scripts/checks/cron-list.mjs`); mainnet refuses `REWARD_RULES_LEAD_SECONDS` under a day.
- 2026-12-10, #34: `reward_tax_unlocked` is resolved when the coin's tax is recorded as final; an alert with no webhook to go to stays owed and is posted once one is named; a manual run answers with its own run (`settleJob`); the operator's paths are never counted or refused for an API key; the CORS rule allows `PUT`.
- 2026-12-10, issue #16: `keeper_low` is raised for `solana` too, by the graduation watch, while the Operations Wallet is under `KEEPER_MIN_LAMPORTS`; `POST /v1/operator/indexer/replay` takes a Solana signature; the `graduation-watch` job's summary carries what the Indexer's poll read (`followed`, `unread`) and the keeper's balance (`keeper`), and its run fails, after doing everything else, when a step of it did.
