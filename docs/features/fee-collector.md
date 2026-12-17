# The Fee Collector and the Sweep to the Treasury

- In one line: The scheduled job that claims the platform's revenue on Solana into the Operations Wallet and then sweeps the wallet into the Treasury.
- Venue: LaunchLab and CPMM; DBC and DAMM v2 since #12 (ADR 0031)

## What it does

The Fee Collector is the scheduled job that claims the platform's revenue on Solana into the Operations Wallet and then sweeps the wallet into the Treasury.
It runs on the Cron Trigger `15 * * * *` (once an hour, at a quarter past), and the operator can run it by hand with `POST /v1/operator/jobs/fee-collector`.
One run does these steps, in this order (`collectFees` in `apps/api/src/fees/collector.ts`).

1. It settles every transaction an earlier run sent and could not see land (`job_transactions` rows of job `fee-collector` with status `pending`), and marks the subject of any that may still land as busy, so nothing new is sent for that subject in this run.
2. It records every Creator Tier a graduated coin has newly reached (`recordCreatorTiers`), so the pool fees collected below are shared at the tier the coin has earned.
3. The Platform Fee: for every Quote Asset a Solana Launch is paired with, it reads LaunchLab's platform fee vault of our PlatformConfig and, when the balance is worth the collection minimum, claims the whole vault with `claim_platform_fee_from_vault`.
4. The pool creator fee: for every graduated Solana coin's CPMM pool whose creator is the Operations Wallet, when the creator fee waiting on the Quote Asset side is worth the minimum, it collects both tokens' creator fees with `collect_creator_fee`.
5. The Fee Keys: it finds any Fee Key the Operations Wallet holds that is not on record yet, then looks at up to 25 locked positions whose pool has traded since the last look (longest unseen first), simulates each collection, and collects with `collect_cp_fees` when the Quote Asset side is worth the minimum.
6. It withholds Graduation Fees out of what the collections brought in for Creators (see [the Graduation Fee](graduation-fee.md)).
7. The Sweep: when `TREASURY_WALLET` is set, it moves SOL and tokens to the Treasury (rule below).
8. If any transaction failed or expired, or anything could not be tried, the run ends as failed with its summary kept; otherwise it succeeds.

SOL revenue arrives as wrapped SOL and every collection closes the wrapped SOL account in the same transaction, so SOL lands as plain SOL in the Operations Wallet.
A fee worth less than `COLLECT_MIN_LAMPORTS` at the Quote Registry's latest price is left to grow and counted in the run's `leftToGrow`.
SOL is valued at par, and an asset the Quote Registry cannot price is always collected when there is any of it.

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

### On Meteora (ADR 0031, #12)

DBC has no vault that serves every coin of a Quote Asset: a curve keeps the platform's part of its fees in itself, so there is a claim for every coin that trades.
The run claims, coin by coin:

- a curve's trading fees (`claim_trading_fee`), recorded as `platform_fee` with the coin named, which is how a Creator's share of that coin's curve trades becomes owed;
- with the last of them, a Graduation's surplus (`partner_withdraw_surplus`), recorded as `graduation_surplus`: the platform's four fifths of what the curve raised above its Graduation Target, once per coin, which on a config of ours is a raw unit of rounding where it is anything;
- the fees of the one locked position a graduated coin's liquidity is (`claim_position_fee`), recorded as `pool_fee` with the coin named.

Meteora's fifth of every fee never arrives: it stays with the programs.
Which coins have a claim worth sending is known before the chain is asked.
An indexed trade says what it paid the platform, and the Ledger says what has been claimed since, so the run reads the chain only for the coins whose unclaimed fees are worth the collection minimum, the largest first, and sends at most 25 claims of each kind.
The rest wait for the next run and are counted in `positionsLeftForLater`; coins known to hold too little yet are counted in `leftToGrow` without a read of the chain.
A claim takes everything the curve or the position has earned by the time it lands, so a trade's fee counts as claimed once a claim of its own coin landed in its slot or later.
SOL arrives as wrapped SOL in an account that lives inside the claim's transaction, so the wallet ends with plain SOL; the account for the coin that both programs insist on, though no coin is claimed, lives inside the transaction too and costs the wallet nothing.
A curve of ours ends at its Graduation price, so the buy that completes it raises the target to within the raw unit DBC rounds by, and DBC refuses a buy that asks the curve for more (`InsufficientLiquidity`, 6033, seen on the local chain; devnet's three Graduations left surpluses of 0, 0 and 1 lamport).
So no surplus is ever claimed for itself: when rounding leaves one, it rides in the transaction that claims the curve's last fees, at no cost of its own.
When the index shows fees unclaimed and the curve holds none, and no transaction of the collector is in flight for it, the run fails with "a claim the Ledger has not recorded": somebody claimed with the operations key outside the collector, and the operator must look.
The position is found once, in the Graduation's own transaction (its NFT's mint is a key made for that transaction, by our keeper or Meteora's), and kept in `fee_keys`, which LaunchLab's Fee Keys share.

## The rule it follows

- ADR 0004 (`docs/adr/0004-key-custody.md`, committed 2026-09-27): one hot Operations Wallet for every day-to-day role, one cold admin key, and "Revenue should be swept out of the operations wallet regularly so its balance stays small".
  The owner chose one hot wallet for operational simplicity.
- ADR 0001 (`docs/adr/0001-fee-model.md`, superseded by ADR 0007 on 2026-10-02 for the rates): what still holds is that the platform is every graduated pool's creator (`platform_cp_creator`) and holds 100% of the locked-liquidity Fee Keys, fixed at migration.
- ADR 0009 and ADR 0020: the Creators' share is forwarded off-chain, so the Sweep leaves it behind.
- ADR 0019 (owner, 2026-11-09): the Sweep leaves what the Budget Table's spending rows have not spent.
- ADR 0006 and stoker#43: SOL pots of Reward Sales are the holders' and are never swept.
- ADR 0015 (owner, 2026-10-30): Graduation Fees are withheld before the Sweep, which then takes them with the platform's own share.
- Settled (`docs/agents/settled.md`): the Treasury is a file keypair kept offline or a Squads vault (owner, 2026-10-06); the Treasury is an eligible holder in Reward Rounds (owner, 2026-10-04).
- The threshold, the float and the collection minimum are settings whose mainnet values are "unless the owner decides otherwise" (`docs/runbooks/mainnet.md`, the open question of stoker#14).
- Agent's calls, recorded in code comments and traps: the 25 positions a run, the three compute-unit limits of 250,000 (stoker#282), four tokens a sweep transaction, the 15 minute lease, and recording a sweep as what left the wallet rather than what arrived.
- On Meteora, ADR 0031 (Solana on Meteora, accepted by the owner on 2026-12-09, not built): the platform is DBC's partner in place of LaunchLab's PlatformConfig, it collects what is left after Meteora's 20% of every trading fee, and a graduated coin's whole liquidity is the platform's as one permanently locked position.
  Issue #12 of this repository rebuilds the collections on DBC and DAMM v2 and updates this record.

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
| Locked positions looked at per run | `FEE_KEY_POSITIONS_PER_RUN` in `apps/api/src/venues/launchlab/fees.ts` | `25` | A code change |
| Tokens per sweep transaction | The literal `4` in `sweep` in `apps/api/src/fees/collector.ts`, and `SWEEP_ACCOUNTS_PER_TRANSACTION` in `apps/api/src/env.ts` | `4` and `4n` | A code change, in both places |
| Compute-unit limits | `PLATFORM_FEE_CLAIM_COMPUTE_UNITS`, `POOL_CREATOR_FEE_COMPUTE_UNITS`, `FEE_KEY_COMPUTE_UNITS` in `packages/chain/src/revenue.ts` | `250_000` each | A code change |
| The job's lease | `LEASE_SECONDS` in `apps/api/src/jobs.ts` | `15 * 60` seconds | A code change |
| Poll interval while a transaction lands | `POLL_MS` in `apps/api/src/fees/collector.ts` | `400` ms | A code change |
| What the Sweep leaves for the Budget Table | The `budget_tables` rows, read by `reservedLamports` in `apps/api/src/fees/budget.ts` | Version 1 is 60 / 5 / 0 / 0 / 0 / 35 per `docs/agents/settled.md` | The operator, by an announced version |
| The fee wallet, the Fee Key wallet and the pool creator | On chain in the PlatformConfig: `platform_fee_wallet`, `platform_nft_wallet`, `platform_cp_creator`, and `migrate_nft_info` with `platform_scale` 1,000,000 | The Operations Wallet for all three; set by `createPlatformConfigIx` in `packages/chain/src/instructions.ts` and by `tools/mainnet/platform-config.ts` | The cold admin key only |
| Raydium's share of a pool creator fee | On chain in the CPMM config (`creator_fee_share_rate`), shown as `poolCreatorFeeShareBps` on `GET /v1/platform` | 5% on mainnet per `CONTEXT.md` | Raydium |
| Programs and accounts | Wrangler vars `LAUNCHLAB_PROGRAM`, `CPMM_PROGRAM`, `LOCK_PROGRAM`, `PLATFORM_CONFIG`, `RPC_URL` | Devnet program ids in both environments; `PLATFORM_CONFIG` empty | The owner |

On Meteora:

| Setting | Home | Value today | Who changes it |
| --- | --- | --- | --- |
| Claims sent per run, of each kind | `CLAIMS_PER_RUN` in `apps/api/src/venues/meteora/fees.ts` | `25` curve claims and `25` position claims | A code change |
| A claim's compute-unit limit | `CLAIM_COMPUTE_UNITS` in `packages/chain/src/meteora/claims.ts` | `250_000` | A code change |
| The fee claimer and the position's holder | On chain: each config's `fee_claimer` (`createConfigIx` in `packages/chain/src/meteora/instructions.ts`), and the position NFT Graduation mints to it | The Operations Wallet | Nobody: a config cannot be changed (ADR 0031) |
| `COLLECT_MIN_LAMPORTS` | The same variable as above | Decides which coins are read and claimed at all | The owner |

## Where the code lives

- Owner module: `apps/api/src/fees/collector.ts`, exporting `collectFees({ db, cfg, operations })`, `CollectorDeps` and `CollectorSummary`.
- Valuing: `apps/api/src/fees/value.ts` (`valuer`, `lamportsWorth`, `rawWorth`, `quotePrices`, `allPrices`, `worthOn`, `priceKey`, `evmRawFor`).
- What the wallet holds as revenue per token: `apps/api/src/fees/held.ts` (`revenueHeld`), used by the Creator Forward and the Earnings Rules; the Sweep carries its own copy of the same sum.
- What Creators are owed: `apps/api/src/fees/creatorShares.ts` (`creatorMoney`, `unforwarded`, `creatorPaid`).
- What the Budget Table reserves: `apps/api/src/fees/budget.ts` (`reservedLamports`, `REVENUE_KINDS`).
- The SOL pots the Sweep leaves: `rewardPotLamports` in `apps/api/src/rewards/sales.ts`.
- What there is to claim, since #21: each venue's `Venue.feeClaims`, one claim at a time, which the collector sends or leaves to grow (`docs/features/venue-seam.md`); LaunchLab's three streams, its turns over the Fee Keys and the search for a migration's Fee Key are `apps/api/src/venues/launchlab/fees.ts`.
- Chain side, called from there and from the Sweep: `packages/chain/src/revenue.ts` (`readPlatformFeeVaults`, `platformFeeClaimInstructions`, `poolCreatorFeeInstructions`, `findFeeKeys`, `simulateFeeKeyCollection`, `feeKeyInstructions`, `readTokenHoldings`, `sweepInstructions`, `signedTransaction`, `decodeRevenue`) and `packages/chain/src/vaults.ts` (`readFeeVaults`).
- Recording: `recordRevenue` and `revenueContext` in `apps/api/src/fees/ledger.ts`, which take a transaction's movements from the venue that decodes it (`Venue.decodeRevenue`).
- Job runner: `apps/api/src/jobs.ts` (`runJob`, `withLease`, `JobFailure`, `toJobRun`).
- Scheduling and the manual endpoint: `apps/api/src/index.ts` (`CRONS`, `scheduled`, `manualJob`, `POST /v1/operator/jobs/fee-collector` with `?fail=simulated`).
- Operator view: `GET /v1/operator/jobs` in `apps/api/src/routes/revenue.ts` (`operatorJobRoutes`), and the overview in `apps/api/src/routes/operator.ts`.
- Public view: `GET /v1/revenue` carries `operationsWallet`, `treasury`, `sweepThresholdLamports`, `sweepFloatLamports` and `swept` per asset.
- Tables (`packages/db/src/schema.ts`): `job_transactions`, `job_runs`, `job_locks`, `fee_keys`, `ledger_entries`, `operator_alerts`, and it reads `launches`, `graduations`, `launch_markets`, `quote_assets`, `creator_buybacks`.
- Configuration: `apps/api/src/env.ts` (`config`, `operationsKey`) and `apps/api/wrangler.jsonc`.
- Pages: the Stats page (`apps/web/src/components/StatsDashboard.tsx`, served at `/revenue`) shows the two wallets, the swept totals and the sweep rule in words; `apps/web/src/components/Holders.tsx` badges the Treasury and the Operations Wallet among a coin's holders.
- Test stack settings: `tools/stack/src/index.ts` (`FEE_COLLECTOR_CRON`, the `fees` block).

On Meteora (#12):

- `apps/api/src/venues/meteora/fees.ts`: `feeClaims` (which coins are due, from the index and the Ledger, and their claims) and `decodeRevenue` (a landed claim as Ledger movements); `CLAIMS_PER_RUN`.
- `apps/api/src/venues/meteora/position.ts`: `lockedPosition`, the one locked position of a graduated coin, read from its Graduation and kept in `fee_keys`.
- `packages/chain/src/meteora/claims.ts`: what a curve and a position hold for the platform, read from their accounts, and each claim as a whole transaction.
- `packages/chain/src/meteora/revenue.ts`: `decodeMeteoraClaims`, a landed claim read back from the event its program emits.
- `apps/api/src/fees/held.ts`: `revenueHeld`, since #12 the one copy of the unswept-revenue sum, which the Sweep and the Creator Forward both read.

## What guards it

All in `tests/backend/src/fee-collector.test.ts` unless another file is named.

- Claims exactly what curve trades paid, as plain SOL, with one Ledger entry: "claims exactly what curve trades paid into the SOL vault, as plain SOL, and records it on the Ledger".
  It checks the vault's balance before and after, that the wrapped SOL account is closed, the wallet's lamports to the lamport, and the entry's fields.
- A token vault is claimed in the token and swept on, less the Creator's share: "claims a USDC vault in USDC and sweeps it on to the treasury".
- A claim that must open an account with an unlucky address fits its compute-unit limit: "claims its vault like any other, opening the account in the claim".
- A failed transaction does not stop the others, the run fails with its summary, and nothing is lost: "goes on to every other collection when its claim fails, and claims it once it can".
  It freezes the wallet's account, sees the run `failed` with `platform_fee <vault>: failed`, the other vault claimed and on the Ledger, the Creator Forward still run, the fee still in its vault, and the next run claim it.
- Pool creator fee and Fee Key after Graduation, the order of a run, the Graduation Fee before the Sweep, the coins a Fee Key pays swept to the Treasury, the Treasury badged among holders: "collects the pool creator fee and the Fee Key's LP fees of a SOL pool, exactly as the chain pays them".
- The same in a token Quote Asset: "collects a USDC pool's creator fee and Fee Key in USDC".
- The collection minimum: "leaves a fee worth less than the collection minimum to grow, and collects it once it is worth it".
- The SOL sweep's amount, to the lamport, leaving the float, the Budget Table's unspent rows, what Creators are owed and the Reward Sales' pots: "moves the operations wallet's SOL above its float to the treasury once it holds more than the threshold".
- Tokens: "sweeps only a token's revenue, leaving anything else the wallet holds in it".
- Nothing to do: "leaves the wallet alone below the threshold" (the summary reads `nothing to sweep`).
- Idempotency and the lease: "records each collection exactly once, however often and however concurrently the job runs" (one run `succeeded`, one `skipped`, then two more runs, and no signature and index twice).
- The operator's view: "is behind the operator token" and "lists every run with what it did, and nothing left pending".
- The alert: `tests/backend/src/operator.test.ts`, "raises an alert when a scheduled job fails, and resolves it when the job succeeds again".
- The Treasury is required on mainnet and the float has a floor: `tests/backend/src/config.test.ts`, "is refused without a treasury, since revenue would pile up in the hot operations wallet (ADR 0004)" and "refuses a sweep float too small to pay for the token accounts a sweep opens".
- Many locked positions in one pool, each under its own Fee Key, and nothing sent when nothing traded: `tests/backend/src/earnings-liquidity.test.ts`, "has the Fee Collector collect the fees of the pool's positions, each under its own Fee Key".
- Creator Tiers recorded before collecting: `tests/backend/src/creator-ladder.test.ts`, "climbs by its Active Days: each pool fee collection is shared at the tier the coin held then, and a tier never falls".
- Solana's jobs still succeed with EVM coins on the board: `tests/backend/src/evm-robustness.test.ts`, "a coin that holds its Graduation Target for the Graduation Hold is graduated, and Solana's pages and jobs are what they were without it".
- A transaction left `pending` by a run that died is settled by the next run: not tested for the Fee Collector.
- The `expired` outcome of a Fee Collector transaction: not tested.
- A run deferring positions beyond 25 (`positionsLeftForLater` above zero by design): not tested; tests only loop until it is zero.
- `sweep: "not configured"` without a Treasury: not tested.
- An unpriced asset is always collected: not tested.
- `SWEEP_FLOAT_LAMPORTS` at or above the threshold is refused: not tested.
- The Stats page's wallets and sweep copy: `tests/ui/src/visual.spec.ts`, "stats page" (a pixel baseline with the swept figures masked); the copy's wording is otherwise not tested.

On Meteora (#12), `tests/backend/src/meteora-fees.test.ts`:

- a curve's fees are claimed from the coin's own curve, land on the Ledger as `platform_fee` under the coin, arrive as plain SOL and leave the wallet no account, with Meteora's fifth still in the curve;
- after Graduation the last of the curve's fees and the locked position's fees are claimed, and the coin's Ledger entries sum to what its trades paid less Meteora's fifth;
- an exact-in buy for more than a curve has left is refused by DBC, so a Graduation leaves a surplus of two raw units at most, and whatever it leaves is claimed with the curve's last fees under its own kind, never as a fee;
- a claim a run that died left pending is settled as landed and recorded once, and one that never landed is settled as `expired` and claimed again by the same run;
- with 26 coins due the run sends 25, the largest first, and the next run the last; a coin with too little is never claimed or read.

`packages/chain/test/meteora/revenue.test.ts` holds the claim decoder to the spike's recorded devnet claims.
`tests/backend/src/meteora-fees-quotes.test.ts` holds a claim in another Quote Asset: a USDC coin's fees are claimed in USDC under the coin once worth the minimum, a JTO coin's small fee is left to grow while JTO has a price, and claimed at once when the registry has none for it.

## How to change it

- Change the threshold, the float or the minimum: edit the var in `apps/api/wrangler.jsonc` for the environment (and `tools/stack/src/index.ts` only if tests should see it), keep the float below the threshold and above 10,157,120 lamports, and deploy; `GET /v1/revenue` and the Stats page read the threshold and float from the API.
- Change the schedule: change the cron in `apps/api/wrangler.jsonc` (both `triggers` blocks), `CRONS.feeCollector` in `apps/api/src/index.ts`, and `FEE_COLLECTOR_CRON` in `tools/stack/src/index.ts`; a cron that matches no entry of `CRONS` runs nothing.
  Then fix the copy that says "every hour" (hazards below), and remember the Creator Forward, the rebates and the Burn (at `45 * * * *`, "half an hour after") hang off the same clock.
- Change the Treasury: set `TREASURY_WALLET` to the new address; `decodeRevenue` only recognises sweeps to the configured Treasury, and the unswept sum counts every earlier `sweep` entry whatever its destination, so nothing is swept twice.
- Switch the Sweep off: leave `TREASURY_WALLET` empty (refused on mainnet).
- Switch collecting off: there is no switch; removing the cron or the job call is a code change, and the Creator Forward pays only what was collected.
- Add a revenue stream: add its instruction builders and its decoding to `packages/chain/src/revenue.ts`, its kind to `REVENUE_KINDS` in `apps/api/src/fees/budget.ts`, to `LedgerKind` in `packages/contract/src/revenue.ts`, to the SQL literal in `apps/api/src/routes/revenue.ts`, and to `apps/web/src/components/LedgerList.tsx`.
- Depends on this feature: the Creator Forward and the Earnings Rules (a curve trade's share counts as collected only once a `platform_fee` claim landed at or after it), the Graduation Fee, the Creator Ladder (tiers are recorded here), the Budget Table and the Burn (budgets are shares of what was collected), the Volume Rebates, the Stats page and the Reward Rounds (the Treasury holds swept coins).
- Cannot be changed: a Ledger row (append-only by trigger); a pool's creator and a Fee Key's holder, fixed at each migration (ADR 0001); the PlatformConfig's address, which derives from the admin key (ADR 0004).
  The fee wallet and the Fee Key wallet of future claims and migrations can be re-pointed with the admin key.
- Hazards from `docs/agents/traps/chain.md` and `docs/agents/traps/api-jobs.md`: a compute-unit limit sized on the transactions seen is enough only by luck (stoker#282), so a new collection takes a limit with room for unlucky addresses; none of these transactions sets a compute-unit price, and with one the limit should come from a simulation.
  A `sweep` entry is what left the wallet, not what reached the Treasury, or a taxed coin's sweep eats the holders' harvested tax.
  Every Solana read of the Ledger by kind must select `chain = 'solana'`, since EVM entries share kinds.
  The deployed CPMM program wants the creator fee share account last in `collect_creator_fee`, beyond the published IDL.
  A locked position whose fees are under one unit makes the pool refuse with `ZeroTradingTokens`, which `simulateFeeKeyCollection` reads as nothing to collect.
- Test hazard (`docs/agents/traps/backend-tests.md`): the cron runs two jobs, other files leave pots and surplus in the wallet, and only `tests/backend/src/fee-collector.test.ts` may launch against the unlucky Quote Asset.

On Meteora:

- More or fewer claims a run: `CLAIMS_PER_RUN`. A claim is a transaction sent and waited for, so the number bounds a run's subrequests and time.
- A new kind of claim (a creator's surplus, a pool creation fee): build its transaction in `packages/chain/src/meteora/claims.ts`, decode it in `packages/chain/src/meteora/revenue.ts`, say when it is due in `claimsDue` in `apps/api/src/venues/meteora/fees.ts`, and name its Ledger kind in `decodeRevenue` there.
- What cannot change: a config's fee claimer, and so who may claim a coin's fees, is fixed when the config is made.

### Repeated figures (hazards)

- The cron `15 * * * *`: `crons` in the top-level `triggers` and in the `devnet` environment's `triggers` in `apps/api/wrangler.jsonc` (`"15 * * * *"`), `CRONS` in `apps/api/src/index.ts` (`feeCollector: "15 * * * *"`), `tools/stack/src/index.ts` (`FEE_COLLECTOR_CRON = "15 * * * *"`), and in prose in `docs/agents/run-and-test.md`, under "The dev stack" (the bullet that starts "Scheduled jobs"), and `docs/agents/traps/backend-tests.md`, under "The shared stack" (the bullet that starts "The Fee Collector's cron").
- "Every hour" as copy: `StatsDashboard` in `apps/web/src/components/StatsDashboard.tsx` ("The Fee Collector runs every hour" and "Fees are collected into the operations wallet every hour"), `FeesPage` in `apps/web/src/app/(terminal)/fees/page.tsx` ("for the treasury every hour" in the `treasury` entry of `uses`, "before each hourly collection" and "within about an hour"), `Earnings` in `apps/web/src/components/CreatorDashboard.tsx` ("within about an hour"), and the comment above the top-level `triggers` in `apps/api/wrangler.jsonc` ("at 15 and 45 past the hour").
- Four tokens a sweep transaction: `batches` in `sweep` in `apps/api/src/fees/collector.ts` (`Math.ceil(tokens.length / 4)` and `tokens.slice(i * 4, i * 4 + 4)`) and `apps/api/src/env.ts` (`SWEEP_ACCOUNTS_PER_TRANSACTION = 4n`); the float's floor is only right while the two agree.
- The unswept-revenue sum is written twice, identically: `unswept` in `sweep` in `apps/api/src/fees/collector.ts` and `rows` in `revenueHeld` in `apps/api/src/fees/held.ts`.
- The revenue kinds: `REVENUE_KINDS` in `apps/api/src/fees/budget.ts` (`["platform_fee", "pool_fee", "fee_key"]`), the `/revenue` handler of `revenueRoutes` (`in ('platform_fee', 'pool_fee', 'fee_key')`) and `StreamSums` in `apps/api/src/routes/revenue.ts`, `RevenueKind` in `packages/chain/src/revenue.ts`, and `tests/backend/src/fee-collector.test.ts`, "adds up to the revenue totals, per asset and per day".
- The threshold and float values: `SWEEP_THRESHOLD_LAMPORTS` and `SWEEP_FLOAT_LAMPORTS` in `apps/api/wrangler.jsonc`, in the top-level `vars` (`"5000000000"`, `"1000000000"`) and in the `devnet` environment's `vars` (`"2100000000"`, `"1900000000"`), the comments there above `TREASURY_WALLET` in the top-level `vars` ("more than 5 SOL, down to 1 SOL") and above `GRADUATION_TARGET_LAMPORTS` in the `devnet` environment's `vars` ("above 2.1 SOL down to 1.9"), `sweepThresholdLamports` and `sweepFloatLamports` in `startStack` in `tools/stack/src/index.ts` (5 SOL and 2 SOL), and `docs/runbooks/mainnet.md`, under "1. Keys and wallets (owner)" (the row that starts "Fee vault and token account rents") and under "5. The API Worker: production configuration checklist" (the row for `SWEEP_THRESHOLD_LAMPORTS`).
- The collection minimum: `COLLECT_MIN_LAMPORTS` in `apps/api/wrangler.jsonc`, in the top-level `vars` (`"1000000"`) and in the `devnet` environment's `vars` (`"100000"`), `collectMinLamports` in `startStack` in `tools/stack/src/index.ts` (`"100000"`), the comment above `TREASURY_WALLET` in the top-level `vars` in `apps/api/wrangler.jsonc` ("under 0.001 SOL"), and the test comment in `tests/backend/src/fee-collector.test.ts`, "leaves a fee worth less than the collection minimum to grow, and collects it once it is worth it" ("under the 100,000 minimum").
- The compute-unit limits and their measurements are repeated in prose in `docs/agents/traps/chain.md`, under "Transactions and web3.js" (the bullet that starts "A compute-unit limit sized on the transactions seen").
- The 25 positions a run is repeated in prose in `docs/agents/traps/backend-tests.md`, under "The shared stack" (the bullet that starts "Creator Earnings Destinations (ADR 0011, 2026-11-10)").
- The poll interval `POLL_MS = 400` is declared separately in `apps/api/src/fees/collector.ts` and `apps/api/src/fees/forward.ts`, and again in every other file under `apps/api/src` that waits for a transaction to confirm (search for `POLL_MS`).
- The token account rent `2_039_280n` appears once (`TOKEN_ACCOUNT_RENT_LAMPORTS` in `apps/api/src/env.ts`); searched for `2_039_280` and `2039280` across `apps`, `packages` and `tools`.

### Docs and copy that disagree with the code

This record changed none of them, and each is named on issue #23 of this repository.

- The Stats page (`StatsDashboard` in `apps/web/src/components/StatsDashboard.tsx`) says that above the threshold "everything above" the float moves on and "every other token moves on whole"; the Sweep also keeps the Budget Table's unspent rows, what Creators are owed and the Reward Sales' SOL pots, and moves of a token only its unswept revenue less what Creators are owed.
- `docs/runbooks/mainnet.md`, under "1. Keys and wallets (owner)" (the row that starts "Fee vault and token account rents"), called the float "1 SOL by default"; `SWEEP_FLOAT_LAMPORTS` has no default in `apps/api/src/env.ts`, and 1 SOL is only the value in `apps/api/wrangler.jsonc`, which is what the runbook says since 2026-12-10 (issue #53 of this repository).
- `CONTEXT.md` says the Fee Collector sweeps "less what is owed to Creators"; the code also leaves the float, the Budget Table's unspent rows and the Reward Sales' SOL pots (an omission, not a contradiction).

## History

- 2026-09-27, commit b5ead182: ADR 0004, one hot Operations Wallet and one cold admin key.
- 2026-09-28, commits 255ffd2a, cc01d3c5, 2ed3b38e, 34bfd5d8 and 215cf30c (no PR numbers in the log): the chain side of the Fee Collector and the revenue decoder; the scheduled job with the Ledger and migration `packages/db/migrations/0007_fee_ledger.sql`; the Sweep narrowed to a token's unswept revenue; the First Buy's fee checked; the Treasury and the Operations Wallet named among a coin's holders.
- 2026-10-03, stoker#56 (stoker#53, stoker#42): the Creator Forward joins the same cron, and the Sweep leaves the Creators' share behind.
- 2026-10-03, stoker#59 (stoker#43): the Sweep leaves the SOL pots of Reward Sales (`rewardPotLamports`).
- 2026-10-04, stoker#61: sweeps of a taxed coin leave the holders' coins alone; a sweep is recorded as what left the wallet.
- 2026-10-08, stoker#87 (stoker#85): 1.00% Platform Fee and 0% Creator Fee on chain, everything forwarded.
- 2026-11-02, stoker#158 (stoker#157): Graduation Fees withheld before the Sweep.
- 2026-11-09, stoker#189 (stoker#187, ADR 0019): the Sweep keeps what every spending row of the Budget Table has not spent.
- 2026-11-10, stoker#192 (stoker#188, ADR 0020): Creator Tiers recorded before the collections.
- 2026-11-10, stoker#193 (stoker#113, stoker#184, ADR 0011): many Fee Keys a pool, 25 positions a run, the `fee_key` subject becomes the Fee Key's own mint, `apps/api/src/fees/held.ts`, and `ZeroTradingTokens` read as nothing to collect.
- 2026-11-14, stoker#206 (stoker#184): the Burn's and the Flywheel's liquidity positions are left out of the search for a migration's Fee Key.
- 2026-11-25, stoker#272 (stoker#252): every query selects Solana's rows alone.
- 2026-11-27, stoker#284 (stoker#282): the three compute-unit limits raised to 250,000 after the Platform Fee claim failed on every run at 100,000; the unlucky Quote Asset joins the test stack.
- 2026-11-28, stoker#293 (stoker#254): the unswept sums select `chain = 'solana'`; revenue is reported per chain.
- 2026-12-10: this record written for issue #23 of this repository, from the code as copied at 2a3ec870: Solana on LaunchLab and CPMM, nothing of it moved to Meteora yet.
- 2026-12-10, #21: the collector asks each venue for its claims (`docs/features/venue-seam.md`); the streams, the minimum, the turns and the Sweep are unchanged.
- 2026-12-10, #12: the collector on Meteora: a curve's fees, a Graduation's surplus and the locked position's fees, claimed coin by coin from what the index and the Ledger say is due; `revenueHeld` is the one copy of the unswept sum.
- 2026-12-17, #18: the Stats page says what the Sweep keeps behind (the float, what is owed to Creators and holders, the budgets' unspent rows) where it said "everything above" the float moves on, names a venue's two streams in its words, and shows the Fee Keys stream only where there is one.
