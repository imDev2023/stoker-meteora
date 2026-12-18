# The Fee Collector and the Sweep to the Treasury

- In one line: The scheduled job that claims the platform's revenue on Solana into the Operations Wallet and then sweeps the wallet into the Treasury.
- Venue: DBC and DAMM v2 (ADR 0031); none on EVM chains, where the hook pays by itself

## What it does

The Fee Collector is the scheduled job that claims the platform's revenue on Solana into the Operations Wallet and then sweeps the wallet into the Treasury.
It runs on the Cron Trigger `15 * * * *` (once an hour, at a quarter past), and the operator can run it by hand with `POST /v1/operator/jobs/fee-collector`.
One run does these steps, in this order (`collectFees` in `apps/api/src/fees/collector.ts`).

1. It settles every transaction an earlier run sent and could not see land (`job_transactions` rows of job `fee-collector` with status `pending`), and marks the subject of any that may still land as busy, so nothing new is sent for that subject in this run.
2. It records every Creator Tier a graduated coin has newly reached (`recordCreatorTiers`), so the pool fees collected below are shared at the tier the coin has earned.
3. The curves: for each coin whose curve holds enough unclaimed Platform Fee, it claims all of it (`claim_trading_fee`), and with the last of it a Graduation's surplus (`partner_withdraw_surplus`).
4. The pools: for each graduated coin whose pool has earned enough since the last claim, it claims the fees of the coin's one locked position (`claim_position_fee`).
5. It withholds Graduation Fees out of what the collections brought in for Creators (see [the Graduation Fee](graduation-fee.md)).
6. The Sweep: when `TREASURY_WALLET` is set, it moves SOL and tokens to the Treasury (rule below).
7. If any transaction failed or expired, or anything could not be tried, the run ends as failed with its summary kept; otherwise it succeeds.

DBC has no vault that serves many coins: a curve keeps the platform's part of its fees in itself, so there is a claim for every coin that trades, and the Ledger records each under its coin:

- `platform_fee`, a curve's trading fees, which is how a Creator's share of that coin's curve trades becomes owed;
- `graduation_surplus`, the platform's four fifths of what the curve raised above its Graduation Target, once per coin;
- `pool_fee`, the fees of the coin's locked position.

Meteora's fifth of every fee never arrives: it stays with the programs.
Which coins have a claim worth sending is known before the chain is asked.
An indexed trade says what it paid the platform, and the Ledger says what has been claimed since, so the run reads the chain only for the coins whose unclaimed fees are worth `COLLECT_MIN_LAMPORTS` at the Quote Registry's latest price, the largest first, and sends at most 25 claims of each kind.
The rest wait for the next run and are counted in `claimsLeftForLater`; coins known to hold too little yet are counted in `leftToGrow`.
SOL is valued at par, and an asset the Quote Registry cannot price is always collected when there is any of it.
A claim takes everything the curve or the position has earned by the time it lands, so a trade's fee counts as claimed once a claim of its own coin landed in its slot or later.
SOL arrives as wrapped SOL in an account that lives inside the claim's transaction, so the wallet ends with plain SOL; the account for the coin that both programs insist on, though no coin is claimed, lives inside the transaction too and costs the wallet nothing.

A curve of ours ends at its Graduation price, so the buy that completes it raises the target to within the raw unit DBC rounds by, and DBC refuses a buy that asks the curve for more (`InsufficientLiquidity`, 6033).
So no surplus is ever claimed for itself: when rounding leaves one, it rides in the transaction that claims the curve's last fees.
When the index shows fees unclaimed and the curve holds none, and no transaction of the collector is in flight for it, the run fails with "a claim the Ledger has not recorded": somebody claimed with the operations key outside the collector, and the operator must look.
A coin whose config pays another wallet than the Operations Wallet is not collected either: the run names it among its problems and fails, which is what every coin on an old config does after a change of `OPERATIONS_KEY` ([the platform's keys](keys-and-custody.md)).
The locked position is found once, in the Graduation's own transaction (its NFT's mint is a key made for that transaction), and kept in `fee_keys`.

The Sweep's rule (`sweep` in `apps/api/src/fees/collector.ts`):

- SOL: the wallet keeps `SWEEP_FLOAT_LAMPORTS`, plus what every spending row of the Budget Table has not spent yet (and the Volume Rebates owed when those are more than the rebates row has left), plus SOL owed to Creators and not forwarded yet (net of Graduation Fees), plus the SOL that Reward Sales brought in for holders and no round has paid yet.
  SOL is swept only when the balance is more than `SWEEP_THRESHOLD_LAMPORTS` above those reserves (the float itself not counted twice), and then everything above the kept amount goes.
- Every other token: per asset, what the Ledger shows was collected as revenue on Solana, less what was already swept, less what has left for Creators, less what Creators are still owed in that asset; capped at what the wallet's account actually holds.
  There is no threshold for tokens.
  Anything else the wallet holds in that token (a Reward Round's pot, a harvested Reward Tax, the Burn's swap surplus) stays.
- Tokens go four to a transaction; SOL goes with the first batch.
- Without `TREASURY_WALLET` the summary says `not configured` and revenue stays in the Operations Wallet.

Every transaction is signed by the Operations Wallet alone (the `OPERATIONS_KEY` secret); the Treasury is only an address, and no server holds its key.
Every transaction is written to `job_transactions` with its signature before it is sent, and recorded on the Ledger once it lands, so a run that dies half way, or is retried, records nothing twice and loses nothing it moved.
A failed transaction does not stop the others.
The run takes the job's lease (15 minutes), so a Cron Trigger and a manual run never act at the same time; the second is recorded as `skipped`.
A failed run raises one `job_failed` operator alert for `fee-collector`, which the next successful run resolves.
The same Cron Trigger then runs the Creator Forward, the Volume Rebates and, where `EVM_DEPLOYMENTS` is set, the EVM ladder and rebates jobs, each even if the one before it failed.

On an EVM chain there is no Fee Collector, no Operations Wallet and no Treasury: the hook keeps Credits, a Payout Call pays the platform's share to the Admin, and the chain's Indexer writes the Ledger (`apps/api/src/chains/evm/books.ts`).

## The rule it follows

- ADR 0004 (`docs/adr/0004-key-custody.md`, committed 2026-09-27): one hot Operations Wallet for every day-to-day role, and "Revenue should be swept out of the operations wallet regularly so its balance stays small".
  The owner chose one hot wallet for operational simplicity.
- ADR 0031 (`docs/adr/0031-solana-on-meteora-dbc-and-damm-v2.md`, owner, 2026-12-09): the platform is the fee claimer of every config, it collects what is left after Meteora's 20% of every trading fee, and a graduated coin's whole liquidity is the platform's as one permanently locked position.
- ADR 0009 and ADR 0020: the Creators' share is forwarded off-chain, so the Sweep leaves it behind.
- ADR 0019 (owner, 2026-11-09): the Sweep leaves what the Budget Table's spending rows have not spent.
- ADR 0006 and stoker#43: SOL pots of Reward Sales are the holders' and are never swept.
- ADR 0015 (owner, 2026-10-30): Graduation Fees are withheld before the Sweep, which then takes them with the platform's own share.
- Settled (`docs/agents/settled.md`): the Treasury is a file keypair kept offline or a Squads vault (owner, 2026-10-06); the Treasury is an eligible holder in Reward Rounds (owner, 2026-10-04).
- The threshold, the float and the collection minimum are settings whose mainnet values stand "unless the owner decides otherwise" (`docs/runbooks/mainnet.md`, under "5. The API Worker: production configuration checklist").
- Agent's calls, recorded in code comments and traps: the 25 claims of a kind a run, the claims' compute-unit limit of 250,000 (stoker#282), four tokens a sweep transaction, the 15 minute lease, and recording a sweep as what left the wallet rather than what arrived.

## Settings

| Setting | Home | Value today | Who changes it |
| --- | --- | --- | --- |
| The schedule | `apps/api/wrangler.jsonc` `triggers.crons` (top level and `env.devnet`), matched by name in `CRONS.feeCollector` in `apps/api/src/index.ts` | `15 * * * *` in all three places | The owner, by a deploy; both files must change together |
| `TREASURY_WALLET` | Wrangler var, parsed in `apps/api/src/env.ts` | `""` locally and in `env.devnet`; required on mainnet (`config()` throws); the test stack uses a fresh address per stack | The owner |
| `SWEEP_THRESHOLD_LAMPORTS` | Wrangler var, no default in code | `5000000000` locally, `2100000000` in `env.devnet`, 5 SOL on the test stack | The owner |
| `SWEEP_FLOAT_LAMPORTS` | Wrangler var, no default in code | `1000000000` locally, `1900000000` in `env.devnet`, 2 SOL on the test stack | The owner; must be below the threshold and at least 10,157,120 lamports |
| The float's floor | `SWEEP_FLOAT_MIN_LAMPORTS` in `apps/api/src/env.ts` | `2_039_280 * 4 + 2_000_000` = 10,157,120 lamports | A code change |
| `COLLECT_MIN_LAMPORTS` | Wrangler var, no default in code | `1000000` locally (0.001 SOL), `100000` in `env.devnet`, `100000` on the test stack | The owner |
| `OPERATIONS_KEY` | Worker secret (a JSON array of the secret key bytes) | Not in the repository | The owner only |
| Claims sent per run, of each kind | `CLAIMS_PER_RUN` in `apps/api/src/venues/meteora/fees.ts` | `25` curve claims and `25` position claims | A code change |
| Tokens per sweep transaction | The literal `4` in `sweep` in `apps/api/src/fees/collector.ts`, and `SWEEP_ACCOUNTS_PER_TRANSACTION` in `apps/api/src/env.ts` | `4` and `4n` | A code change, in both places |
| A claim's compute-unit limit | `CLAIM_COMPUTE_UNITS` in `packages/chain/src/meteora/claims.ts` | `250_000` | A code change |
| The job's lease | `LEASE_SECONDS` in `apps/api/src/jobs.ts` | `15 * 60` seconds | A code change |
| Poll interval while a transaction lands | `POLL_MS` in `apps/api/src/fees/collector.ts` | `400` ms | A code change |
| What the Sweep leaves for the Budget Table | The `budget_tables` rows, read by `reservedLamports` in `apps/api/src/fees/budget.ts` | Version 1 is 60 / 5 / 0 / 0 / 0 / 35 per `docs/agents/settled.md` | The operator, by an announced version |
| The fee claimer and the position's holder | On chain: each config's `fee_claimer` (`createConfigIx` in `packages/chain/src/meteora/instructions.ts`), and the position NFT Graduation mints to it | The Operations Wallet | Nobody: a config cannot be changed (ADR 0031) |
| The programs | `METEORA` in `packages/chain/src/meteora/programs.ts`, the same two ids on every cluster | DBC and DAMM v2 | Nobody; they are Meteora's |

## Where the code lives

- Owner module: `apps/api/src/fees/collector.ts`, exporting `collectFees({ db, cfg, operations })`, `CollectorDeps` and `CollectorSummary`.
- Valuing: `apps/api/src/fees/value.ts` (`valuer`, `lamportsWorth`, `rawWorth`, `quotePrices`, `allPrices`, `worthOn`, `priceKey`, `evmRawFor`).
- What the wallet holds as revenue per token: `revenueHeld` in `apps/api/src/fees/held.ts`, the one copy of the unswept-revenue sum, which the Sweep, the Creator Forward and the Earnings Rules read.
- What Creators are owed: `apps/api/src/fees/creatorShares.ts` (`creatorMoney`, `unforwarded`, `creatorPaid`).
- What the Budget Table reserves: `apps/api/src/fees/budget.ts` (`reservedLamports`, `REVENUE_KINDS`).
- The SOL pots the Sweep leaves: `rewardPotLamports` in `apps/api/src/rewards/sales.ts`.
- What there is to claim: the venue's `Venue.feeClaims`, one claim at a time, which the collector sends or leaves to grow ([the venue seam](venue-seam.md)); `apps/api/src/venues/meteora/fees.ts` holds `feeClaims` (which coins are due, from the index and the Ledger, and their claims), `decodeRevenue` (a landed claim as Ledger movements) and `CLAIMS_PER_RUN`.
- The locked position: `lockedPosition` in `apps/api/src/venues/meteora/position.ts`, read from the coin's Graduation and kept in `fee_keys`.
- Chain side: `packages/chain/src/meteora/claims.ts` (what a curve and a position hold for the platform, and each claim as a whole transaction), `packages/chain/src/meteora/revenue.ts` (`decodeMeteoraClaims`, a landed claim read back from the event its program emits), and for the Sweep `packages/chain/src/transfers.ts` (`readTokenHoldings`, `sweepInstructions`) and `packages/chain/src/transaction.ts` (`signedTransaction`).
- Recording: `recordRevenue` and `revenueContext` in `apps/api/src/fees/ledger.ts`, which take a transaction's movements from the venue that decodes it (`Venue.decodeRevenue`).
- Job runner: `apps/api/src/jobs.ts` (`runJob`, `withLease`, `JobFailure`, `toJobRun`).
- Scheduling and the manual endpoint: `apps/api/src/index.ts` (`CRONS`, `scheduled`, `manualJob`, `POST /v1/operator/jobs/fee-collector` with `?fail=simulated`).
- Operator view: `GET /v1/operator/jobs` in `apps/api/src/routes/revenue.ts` (`operatorJobRoutes`), and the overview in `apps/api/src/routes/operator.ts`.
- Public view: `GET /v1/revenue` carries `operationsWallet`, `treasury`, `sweepThresholdLamports`, `sweepFloatLamports` and `swept` per asset.
- Tables (`packages/db/src/schema.ts`): `job_transactions`, `job_runs`, `job_locks`, `fee_keys`, `ledger_entries`, `operator_alerts`, and it reads `launches`, `graduations`, `launch_markets`, `quote_assets`, `creator_buybacks`.
- Configuration: `apps/api/src/env.ts` (`config`, `operationsKey`) and `apps/api/wrangler.jsonc`.
- Pages: the Stats page (`apps/web/src/components/StatsDashboard.tsx`, served at `/revenue`) shows the two wallets, the swept totals and the sweep rule in words; `apps/web/src/components/Holders.tsx` badges the Treasury and the Operations Wallet among a coin's holders.
- Test stack settings: `tools/stack/src/index.ts` (`FEE_COLLECTOR_CRON`, the `fees` block).

## What guards it

All in `tests/backend/src/fee-collector.test.ts` unless another file is named.

- Claims exactly what a coin's trades paid, as plain SOL, with one Ledger entry under the coin: "claims exactly what a coin's trades paid into its curve, as plain SOL, and records it on the Ledger under the coin".
- Fees in a token are claimed in the token and swept on, less the Creator's share: "claims the fees of a coin paired with USDC in USDC and sweeps them on to the treasury".
- A claim that must open an account with an unlucky address fits its compute-unit limit: "claims its fees like any other, opening the account in the claim".
- A failed transaction does not stop the others, the run fails with its summary, and nothing is lost: "goes on to every other collection when its claim fails, and claims it once it can".
  It freezes the wallet's account, sees the run `failed` with `platform_fee <curve>: failed`, the other coin's fees claimed and on the Ledger, the Creator Forward still run, the fee still in its curve, and the next run claim it.
- The locked position's fees after Graduation, the order of a run, the Graduation Fee before the Sweep, every lamport on the Ledger, the Treasury badged among holders: "collects the fees of a graduated coin's locked position in SOL, exactly as the chain pays them, and withholds its Graduation Fee".
- The same in a token Quote Asset: "collects the fees of a graduated coin paired with USDC in USDC, and sweeps all but the Creator's share".
- The collection minimum: "leaves a pool fee worth less than the collection minimum to grow, and collects it once it is worth it".
- The SOL sweep's amount, to the lamport, leaving the float, the Budget Table's unspent rows, what Creators are owed and the Reward Sales' pots: "moves the operations wallet's SOL above its float to the treasury once it holds more than the threshold".
- Tokens: "sweeps only a token's revenue, leaving anything else the wallet holds in it".
- Nothing to do: "leaves the wallet alone below the threshold" (the summary reads `nothing to sweep`).
- Idempotency and the lease: "records each collection exactly once, however often and however concurrently the job runs" (one run `succeeded`, one `skipped`, then two more runs, and no signature and index twice).
- The operator's view: "is behind the operator token" and "lists every run with what it did, and nothing left pending".
- The alert: `tests/backend/src/operator.test.ts`, "raises an alert when a scheduled job fails, and resolves it when the job succeeds again".
- The Treasury is required on mainnet and the float has a floor: `tests/backend/src/config.test.ts`, "is refused without a treasury, since revenue would pile up in the hot operations wallet (ADR 0004)" and "refuses a sweep float too small to pay for the token accounts a sweep opens".
- The last of the curve's fees after Graduation, and a coin's Ledger entries summing to what its trades paid less Meteora's fifth: `tests/backend/src/meteora-fees.test.ts`, "claims the last of the curve's fees and the locked position's fees after Graduation, and the Ledger sums to what the trades paid less Meteora's fifth".
- A surplus of two raw units at most, claimed with the curve's last fees under its own kind: `tests/backend/src/meteora-fees.test.ts`, "finds no surplus to speak of on a config of ours: DBC refuses a buy that would take a curve past its target, and what rounding leaves is claimed with the curve's last fees".
- A transaction a run that died left `pending`, and the `expired` outcome: `tests/backend/src/meteora-fees.test.ts`, "settles a claim a run that died left pending, landed and on the Ledger once, and one whose transaction never landed as expired, then claimed again".
- The bound a run: `tests/backend/src/meteora-fees.test.ts`, "takes the largest claims first when there are more than one run sends, leaves the rest for the next run, and never reads the chain for fees too small to claim" (26 coins due).
- A claim in another Quote Asset, priced and unpriced: `tests/backend/src/meteora-fees-quotes.test.ts`, "are claimed and forwarded in the asset: a priced one once worth the minimum, one the registry cannot price however small".
- An addition's leftover coins are never collected or swept: `tests/backend/src/earnings-liquidity.test.ts`, "puts the coins the first addition left into the next one, and no collection or sweep takes them meanwhile".
- The claim decoder: `packages/chain/test/meteora/revenue.test.ts` holds it to the spike's recorded devnet claims.
- Creator Tiers recorded before collecting: `tests/backend/src/creator-ladder.test.ts`, "climbs by its Active Days: each pool fee collection is shared at the tier the coin held then, and a tier never falls".
- Solana's jobs still succeed with EVM coins on the board: `tests/backend/src/evm-robustness.test.ts`, "a coin that holds its Graduation Target for the Graduation Hold is graduated, and Solana's pages and jobs are what they were without it".
- `sweep: "not configured"` without a Treasury: not tested.
- A config that pays another wallet, and a claim the Ledger has not recorded, failing the run: not tested.
- `SWEEP_FLOAT_LAMPORTS` at or above the threshold is refused: not tested.
- The Stats page's wallets and sweep copy: `tests/ui/src/visual.spec.ts`, "stats page" (a pixel baseline with the swept figures masked); the copy's wording is otherwise not tested.

## How to change it

- Change the threshold, the float or the minimum: edit the var in `apps/api/wrangler.jsonc` for the environment (and `tools/stack/src/index.ts` only if tests should see it), keep the float below the threshold and above 10,157,120 lamports, and deploy; `GET /v1/revenue` and the Stats page read the threshold and float from the API.
- Change the schedule: change the cron in `apps/api/wrangler.jsonc` (both `triggers` blocks), `CRONS.feeCollector` in `apps/api/src/index.ts`, and `FEE_COLLECTOR_CRON` in `tools/stack/src/index.ts`; a cron that matches no entry of `CRONS` runs nothing.
  Then fix the copy that says "every hour" (hazards below), and remember the Creator Forward, the rebates and the Burn (at `45 * * * *`, "half an hour after") hang off the same clock.
- Change the Treasury: set `TREASURY_WALLET` to the new address; `decodeRevenue` only recognises sweeps to the configured Treasury, and the unswept sum counts every earlier `sweep` entry whatever its destination, so nothing is swept twice.
- Switch the Sweep off: leave `TREASURY_WALLET` empty (refused on mainnet).
- Switch collecting off: there is no switch; removing the cron or the job call is a code change, and the Creator Forward pays only what was collected.
- Add a revenue stream (a pool creation fee, say): build its transaction in `packages/chain/src/meteora/claims.ts`, decode it in `packages/chain/src/meteora/revenue.ts`, say when it is due in `claimsDue` and name its Ledger kind in `decodeRevenue`, both in `apps/api/src/venues/meteora/fees.ts`; then the kind joins `RevenueKind` in `apps/api/src/venues/venue.ts`, `REVENUE_KINDS` in `apps/api/src/fees/budget.ts`, `LedgerKind` in `packages/contract/src/revenue.ts`, `StreamSums` in `apps/api/src/routes/revenue.ts` and `apps/web/src/components/LedgerList.tsx`.
- More or fewer claims a run: `CLAIMS_PER_RUN`; a claim is a transaction sent and waited for, so the number bounds a run's subrequests and time.
- Depends on this feature: the Creator Forward and the Earnings Rules (a curve trade's share counts as collected only once a `platform_fee` claim landed at or after it), the Graduation Fee, the Creator Ladder (tiers are recorded here), the Budget Table and the Burn (budgets are shares of what was collected), the Volume Rebates, the Stats page and the Reward Rounds (the Treasury holds swept coins).
- Cannot be changed: a Ledger row (append-only by trigger); a config's fee claimer, and so who may claim its coins' fees and who holds their locked positions, fixed when the config is made.
- Hazards from `docs/agents/traps/chain.md` and `docs/agents/traps/api-jobs.md`: a compute-unit limit sized on the transactions seen is enough only by luck (stoker#282), so a new collection takes a limit with room for unlucky addresses; none of these transactions sets a compute-unit price, and with one the limit should come from a simulation.
  A `sweep` entry is what left the wallet, not what reached the Treasury, or a taxed coin's sweep eats the holders' harvested tax.
  Every Solana read of the Ledger by kind must select `chain = 'solana'`, since EVM entries share kinds.
- Test hazard (`docs/agents/traps/backend-tests.md`): the cron runs two jobs, other files leave pots and surplus in the wallet, and only `tests/backend/src/fee-collector.test.ts` may launch against the unlucky Quote Asset.

### Repeated figures (hazards)

- The cron `15 * * * *`: `crons` in the top-level `triggers` and in the `devnet` environment's `triggers` in `apps/api/wrangler.jsonc` (`"15 * * * *"`), `CRONS` in `apps/api/src/index.ts` (`feeCollector: "15 * * * *"`), `tools/stack/src/index.ts` (`FEE_COLLECTOR_CRON = "15 * * * *"`), and in prose in `docs/agents/run-and-test.md`, under "The dev stack" (the bullet that starts "Scheduled jobs"), and `docs/agents/traps/backend-tests.md`, under "The shared stack" (the bullet that starts "The Fee Collector's cron").
- "At 15 and 45 past the hour" in prose: the comment above the top-level `triggers` in `apps/api/wrangler.jsonc`; the pages read the period from `schedule` on `GET /v1/platform`.
- Four tokens a sweep transaction: `batches` in `sweep` in `apps/api/src/fees/collector.ts` (`Math.ceil(tokens.length / 4)` and `tokens.slice(i * 4, i * 4 + 4)`) and `apps/api/src/env.ts` (`SWEEP_ACCOUNTS_PER_TRANSACTION = 4n`); the float's floor is only right while the two agree.
- The revenue kinds: `REVENUE_KINDS` in `apps/api/src/fees/budget.ts` (`platform_fee`, `pool_fee`, `graduation_surplus`), `RevenueKind` in `apps/api/src/venues/venue.ts`, `StreamSums` in `apps/api/src/routes/revenue.ts`, and `LedgerKind` in `packages/contract/src/revenue.ts`.
- The threshold and float values: `SWEEP_THRESHOLD_LAMPORTS` and `SWEEP_FLOAT_LAMPORTS` in `apps/api/wrangler.jsonc`, in the top-level `vars` (`"5000000000"`, `"1000000000"`) and in the `devnet` environment's `vars` (`"2100000000"`, `"1900000000"`), the comments there above `TREASURY_WALLET` in the top-level `vars` ("more than 5 SOL, down to 1 SOL") and above `GRADUATION_TARGET_LAMPORTS` in the `devnet` environment's `vars` ("above 2.1 SOL down to 1.9"), `sweepThresholdLamports` and `sweepFloatLamports` in `startStack` in `tools/stack/src/index.ts` (5 SOL and 2 SOL), and in words in `docs/runbooks/mainnet.md`, under "5. The API Worker: production configuration checklist" ("`SWEEP_THRESHOLD_LAMPORTS` (5 SOL), `SWEEP_FLOAT_LAMPORTS` (1 SOL)").
- The collection minimum: `COLLECT_MIN_LAMPORTS` in `apps/api/wrangler.jsonc`, in the top-level `vars` (`"1000000"`) and in the `devnet` environment's `vars` (`"100000"`), `collectMinLamports` in `startStack` in `tools/stack/src/index.ts` (`"100000"`), the comment above `TREASURY_WALLET` in the top-level `vars` in `apps/api/wrangler.jsonc` ("under 0.001 SOL"), and the test comment in `tests/backend/src/fee-collector.test.ts`, "leaves a pool fee worth less than the collection minimum to grow, and collects it once it is worth it" ("under the 100,000 minimum").
- How a claim's compute-unit limit is sized is repeated in prose in `docs/agents/traps/chain.md`, under "Transactions and web3.js" (the bullet that starts "A compute-unit limit sized on the transactions seen").
- The 25 claims of a kind a run are repeated in prose in `docs/agents/traps/backend-tests.md`, under "The shared stack".
- The poll interval `POLL_MS = 400` is declared separately in `apps/api/src/fees/collector.ts` and `apps/api/src/fees/forward.ts`, and again in every other file under `apps/api/src` that waits for a transaction to confirm (search for `POLL_MS`).
- The token account rent `2_039_280n` appears once (`TOKEN_ACCOUNT_RENT_LAMPORTS` in `apps/api/src/env.ts`); searched for `2_039_280` and `2039280` across `apps`, `packages` and `tools`.

### Docs and copy that disagree with the code

- `CONTEXT.md` says the Fee Collector sweeps "less what is owed to Creators"; the code also leaves the float, the Budget Table's unspent rows and the Reward Sales' SOL pots (an omission, not a contradiction).

## History

- 2026-09-27, commit b5ead182: ADR 0004, one hot Operations Wallet.
- 2026-09-28: the scheduled job with the Ledger and migration `packages/db/migrations/0007_fee_ledger.sql`; the Sweep narrowed to a token's unswept revenue; the Treasury and the Operations Wallet named among a coin's holders.
- 2026-10-03, stoker#56 (stoker#53, stoker#42): the Creator Forward joins the same cron, and the Sweep leaves the Creators' share behind.
- 2026-10-03, stoker#59 (stoker#43): the Sweep leaves the SOL pots of Reward Sales (`rewardPotLamports`).
- 2026-10-04, stoker#61: sweeps of a taxed coin leave the holders' coins alone; a sweep is recorded as what left the wallet.
- 2026-11-02, stoker#158 (stoker#157): Graduation Fees withheld before the Sweep.
- 2026-11-09, stoker#189 (stoker#187, ADR 0019): the Sweep keeps what every spending row of the Budget Table has not spent.
- 2026-11-10, stoker#192 (stoker#188, ADR 0020): Creator Tiers recorded before the collections.
- 2026-11-25, stoker#272 (stoker#252): every query selects Solana's rows alone.
- 2026-11-27, stoker#284 (stoker#282): the compute-unit limits raised to 250,000 after the Platform Fee claim failed on every run at 100,000; the unlucky Quote Asset joins the test stack.
- 2026-11-28, stoker#293 (stoker#254): the unswept sums select `chain = 'solana'`; revenue is reported per chain.
- 2026-12-10: this record written for issue #23 of this repository.
- 2026-12-10, #12: the collector on Meteora: a curve's fees, a Graduation's surplus and the locked position's fees, claimed coin by coin from what the index and the Ledger say is due; `revenueHeld` is the one copy of the unswept sum.
- 2026-12-17, #18: the Stats page says what the Sweep keeps behind (the float, what is owed to Creators and holders, the budgets' unspent rows).
- 2026-12-18, #19: Meteora is the only Solana venue; the feature ran on another venue before. The summary counts `claimsLeftForLater`, and every revenue entry names its coin.
