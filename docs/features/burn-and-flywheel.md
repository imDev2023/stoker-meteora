# The Burn, the Flywheel and the budget destinations

- In one line: The platform's own two budgets: the Burn buys the Platform Token and destroys it, the Flywheel buys the top graduated coins and burns them, and either can go to locked liquidity instead.
- Venue: CPMM, DBC, DAMM v2

## What it does

This record is about the platform's own two budgets.
The Reward Burn of a Reward Launch (`apps/api/src/rewards/burns.ts`) is a different thing: it burns part of the holders' harvested Reward Tax, is recorded as `reward_burn`, is never revenue and never a spending of any Budget Table row.

The Burn uses the `burn` row of the Budget Table to buy the Platform Token (STOKER) in its own graduated pool and destroy it.
The Flywheel uses the `flywheel` row to buy the top graduated coins and burn them.
The operator can point either budget at `liquidity` instead, and the run then adds what it buys to the coin's own pool as locked Protocol-Owned Liquidity.

One run of the job `burn`, in order (`runBurns`):

1. It runs on its own cron at minute 45 of every hour, half an hour after the Fee Collector's, under the job's lease, or by hand with `POST /v1/operator/jobs/burn`.
2. It first settles every transaction an earlier run wrote down and did not see through (`settleSpends`, since #31 of this repository): one that landed gets its Ledger entries, one that failed or expired is closed, and the summary lists each under `settled`.
   A budget one of whose transactions may still land is left alone for this run, with the reason among the skips, since what that transaction spent is not on the Ledger yet.
3. It reads the Platform Token from `platform_settings` (key `platform_token_mint`), both budgets from `budgets(db)`, and both destinations.
4. Each budget's minimum for the run is `BURN_MIN_SPEND_LAMPORTS`, or `LIQUIDITY_ADD_MIN_LAMPORTS` when that budget points at `liquidity` and that figure is the larger.
5. The Burn acts only when the Platform Token has been named and the `burn` row has at least its minimum left.
   It then spends the row's whole remainder in one buy; there is no smaller per-run cap.
6. The Flywheel picks the top `FLYWHEEL_TOP_N` graduated Solana coins by trading volume over the last 24 hours, valued in SOL at the Quote Registry's prices, ties by the later Graduation.
   The Platform Token is not left out of the picks.
7. The Flywheel acts only when there is a pick and the `flywheel` row has at least its minimum left.
   Each pick gets an equal share, the remainder divided by the number of picks; if that share is under the minimum, every pick is skipped with "the Flywheel budget is too small to split this far".
8. A pick that fails is a problem of the run and does not stop the others; a run with problems fails with its summary, which reaches the operator as a failed job.

A buy that burns (`buyAndBurn`, destination `burn`):

1. The buy is always in the coin's own market, as the coin's venue builds it (`Venue.planSolBuy`), and never a coin bought through Jupiter.
   A LaunchLab coin is bought in its graduated Raydium CPMM pool alone, never on the curve.
   A Meteora coin is bought on its DBC curve before Graduation and in its DAMM v2 pool after (#17 of this repository).
   The Flywheel picks graduated coins alone on every venue, so only the Burn ever buys on a curve: the Platform Token's, until it graduates.
2. For a coin paired with SOL: the run computes what the budget buys at the market's price now, takes 1% off (`SLIPPAGE_BPS`), and swaps for exactly that many coins, paying at most the budget.
   On a curve whose remaining coins cost less than the budget, the buy takes 1% under what is left and the rest of the budget waits.
3. For a coin paired with another Quote Asset: the route source swaps the whole budget from SOL into the Quote Asset (Jupiter on mainnet; on the local chain the named CPMM pools for LaunchLab and the named DAMM v2 pools for Meteora; nothing on devnet), and the coin's market then sells an exact number of coins (1% under what the route's least delivers) for no more than that least.
   What the route delivers beyond that stays in the operations wallet as the Quote Asset, outside the Ledger.
4. The same transaction burns exactly the coins bought and closes the wallet's coin account, unless the coin has a transfer fee or the account already held some of the coin before the buy (a Creator's share of fees collected in it, revenue not swept yet, a unit anyone sent): an account with a balance cannot be closed, so it is left as it was.
5. A coin is skipped, with the reason in the run's summary, when it cannot be bought right now.
   A LaunchLab coin's reason is always "no SOL route to ...": it is not a coin on record here, has not graduated, its pool is paused or not open, the budget buys nothing, there is no route source, the route finds nothing, or the Quote Asset itself has a transfer fee.
   A Meteora coin's reason says which: the curve sold out and the coin is moving to its pool, the pool is not open for trading, the budget buys no coins, the deployment has no SOL route source, there is no SOL route to its Quote Asset, or its Quote Asset charges a transfer fee.
6. The transaction is written to `job_transactions` before it is sent (job `burn`, the Ledger kind as its purpose, the coin's mint as its subject), and its row is closed only once its Ledger entries are written (`sendWritten`).
7. After the transaction lands it is read back and two Ledger entries are written under kind `burn` or `flywheel`: the SOL spent (index 0, wrapped SOL, from the operations wallet to the coin's mint) and the coins destroyed (index 1, to the system program's address).
   The SOL spent is the wallet's balance change less the network fee, with rent refunds added back and the rent of a newly opened, kept coin account left out.

A buy that adds liquidity (`addLiquidity`, destination `liquidity`):

1. Only for a coin whose Quote Asset is SOL; any other coin is skipped and its share waits.
2. One transaction, the one a Creator's `liquidity` destination sends, as the coin's venue builds it (`planLiquidityAdd`): it buys the coin in the pool with about half the SOL, deposits the coins with the matching SOL, and locks what it added for good.
   On LaunchLab the lock is Raydium's lock program, which opens a position of its own and mints the position's Fee Key to the operations wallet.
   On Meteora the addition joins the coin's one locked position, the one its Graduation made, by `add_liquidity` then `permanent_lock_position` of exactly that much: a coin never has a second position ([locked liquidity additions on Meteora](locked-liquidity-meteora.md), #15 of this repository).
3. It is skipped, with the reason, before Graduation, when the pool is paused or not open, when the amount adds nothing, and on LaunchLab while the Platform Lookup Table lacks addresses the addition names (the run adds them and the addition runs later).
4. The transaction is written to `job_transactions` before it is sent, with its pool and its position (`detail`), since a run that settles it later has only that row to go by.
5. A landed addition is two Ledger entries under `burn_liquidity` or `flywheel_liquidity`: the SOL that went into the pool (index 0, to the pool) and the coins (index 1, to the locked position).
   The buy is indexed as a trade of the coin.
6. On LaunchLab the Fee Key is recorded in `fee_keys`, so the Fee Collector collects the position's fees as `fee_key` revenue, the platform's alone.
   On Meteora there is no new key and no new revenue kind: the position's fees are the pool's own, which the Fee Collector already claims as `pool_fee` and the coin's Creator has a share of ([the Fee Collector](fee-collector.md)).

How each budget is computed is in [the Budget Table](budget-table.md): the row's allotment (its share of the Platform Net collected under each version) less the SOL its Ledger entries show it spent, plus, for the Burn, what the owner carried over from EVM chains.

What a visitor sees:

- `GET /v1/burns`: the Platform Token, the two shares and `flywheelTopN`, both destinations, the rule in words, the net and each budget's spending and remainder, coins burned per coin, the Flywheel's next picks, the latest burns (up to 400 Ledger entries) and Protocol-Owned Liquidity (totals and the latest 100 additions).
- The Burns page (`/burns`), the Stats page (`/revenue`, which shows Protocol-Owned Liquidity as its own figure), the Ledger, and two rows of the Fees page.

What the operator can do:

- `PUT /v1/operator/platform-token` names the Platform Token; it must be a coin launched here (422 otherwise).
  Until then the Burn does nothing.
- `PUT /v1/operator/budget-destinations` sets `burn`, `flywheel` or both to `burn` or `liquidity`; the next run follows it, with no lead time.
- `POST /v1/operator/jobs/burn` runs the job now; the operator's page has a button for it.
- No operator screen sets the Platform Token or a destination: both are API calls.

On an EVM chain there is no Burn and no Flywheel job.
A chain's `burn` row builds up at its Admin's address until the owner carries it to Solana by hand and records it with `POST /v1/operator/burn-carries`; the chain's `flywheel` row is spent by nothing yet (the comment above `EVM_SPENT_KINDS` in `apps/api/src/fees/budget.ts`).

## The rule it follows

- ADR 0006, `docs/adr/0006-reward-rounds-and-burn-budgets.md`: budgets come from the Ledger, each buy is an exact-output swap with a 1% slippage allowance followed by a burn of exactly that many coins in the same transaction, the buy is always in the coin's own graduated pool, and the Flywheel rule is the top N graduated coins by 24-hour volume with equal shares (stoker#17, stoker#18; the two-step buy is stoker#64).
- The shares are rows of the Budget Table since ADR 0019 (owner, 2026-11-09, stoker#187): `burn` 60% and `flywheel` 5% in version 1.
- The budgets are net of the Creators' share since ADR 0009 (stoker#85).
- Budget destinations: ADR 0006's amendment of 2026-11-13 (stoker#184), from the owner's rewards roadmap of 2026-11-09; a destination says where a budget's buys go, never how big the budget is; liquidity only into pools paired with SOL.
  The ADR records the SOL-only rule as a consequence of the transaction's size; it does not say whether the owner or the building session chose it.
- CONTEXT.md defines the Flywheel as "Using the Flywheel's row of the Budget Table to buy the top Launches by an announced rule and burn them, or add them to their pools as Protocol-Owned Liquidity when the operator points it there."
- The runbook's section 5 marks `FLYWHEEL_TOP_N` 10 and `BURN_MIN_SPEND_LAMPORTS` 10000000 as the PRD's figures.
- Who chose the 1% slippage allowance is not stated in the ADR.
- EVM: ADR 0030 (the Platform Token lives on Solana only; an EVM chain's Burn budget is carried by the owner).
- On Meteora, ADR 0031 (Solana on Meteora, accepted by the owner on 2026-12-09): the budgets are unchanged; issue #17 of this repository moved the buys to a coin's DBC curve or DAMM v2 pool, and a `liquidity` destination adds to a SOL-paired coin's one locked position.
- Buying on the curve before Graduation is issue #17's own criterion ("buy DBC coins before and after Graduation"), where ADR 0006 says "always in the coin's own graduated pool"; the note of 2026-12-17 under ADR 0006 records it.
  Keeping the Flywheel's picks to graduated coins on Meteora too is the building session's call, the owner's to overrule: the published rule is ADR 0006's and nothing in ADR 0031 changes it.
- Writing each transaction down before it is sent is issue #31 of this repository, triaged into #17 by the main session on 2026-12-10.
  Skipping a budget while one of its transactions may still land is the building session's call: the alternative, waiting inside the run, can outlast a Worker.

## Settings

| Setting | Home | Value today | Who changes it |
| --- | --- | --- | --- |
| The Burn's and the Flywheel's shares | `budget_tables.burn_bps` and `flywheel_bps` | 6000 and 500 in version 1 | The operator, by announcing a Budget Table version |
| The Platform Token | `platform_settings` row `platform_token_mint` (`PLATFORM_TOKEN_SETTING` in `apps/api/src/burn/engine.ts`) | No row is seeded; null until the operator names it | The operator, `PUT /v1/operator/platform-token` |
| The Burn's destination | `platform_settings` row `burn_destination` (`DESTINATION_SETTING` in `apps/api/src/burn/liquidity.ts`) | No row is seeded; reads as `burn` | The operator, `PUT /v1/operator/budget-destinations` |
| The Flywheel's destination | `platform_settings` row `flywheel_destination` | No row is seeded; reads as `burn` | The operator, same endpoint |
| The allowed destinations | `BUDGET_DESTINATIONS` in `packages/contract/src/burns.ts` | `burn`, `liquidity` | Code |
| What an addition is, in the rule's words | `POSITION_WORDS` in `apps/api/src/routes/burns.ts`, by `LAUNCH_VENUE` | A position of its own on LaunchLab, the coin's one locked position on Meteora | Code |
| How many coins the Flywheel picks | `FLYWHEEL_TOP_N`, default literal in `config()` in `apps/api/src/env.ts` | Default 10; `apps/api/wrangler.jsonc` "10" at the top level and on devnet; "3" on the test stack | The operator, by a deploy variable; no lead time |
| The Flywheel's volume window | SQL literal in `flywheelPicks`, `apps/api/src/burn/engine.ts` | `interval '24 hours'` | Code |
| Least budget worth a buy | `BURN_MIN_SPEND_LAMPORTS`, default `BURN_MIN_SPEND_DEFAULT_LAMPORTS` in `apps/api/src/env.ts` | Default 10000000 (0.01 SOL); wrangler top level "10000000", devnet "1000000"; test stack "100000" | The operator, by a deploy variable |
| Least budget worth a liquidity addition | `LIQUIDITY_ADD_MIN_LAMPORTS`, default `LIQUIDITY_ADD_MIN_DEFAULT_LAMPORTS` in `apps/api/src/env.ts` | Default 250000000 (0.25 SOL); wrangler top level "250000000", devnet "5000000"; test stack "100000" | The operator, by a deploy variable; shared with the Creator's `liquidity` destination and the Reward Liquidity |
| Slippage allowance of a burn's buy | `SLIPPAGE_BPS` in `apps/api/src/burn/engine.ts` | 100 | Code |
| Where a venue buys | `planSolBuy` of the coin's venue: `apps/api/src/venues/launchlab/market.ts`, `apps/api/src/venues/meteora/market.ts` | LaunchLab: the graduated pool alone. Meteora: the curve before Graduation, the pool after | Code |
| The name its transactions are written down under | `BURN_JOB` in `apps/api/src/burn/sent.ts` | `burn`, the job's own name; the purpose is the Ledger kind | Code |
| Compute units of a Meteora buy beside its swaps | `SOL_BUY_ACCOUNTS_COMPUTE_UNITS` in `apps/api/src/venues/meteora/market.ts`, on top of `TRADE_COMPUTE_UNITS` there and the route's own | 60000 | Code |
| Tolerance of the SOL route | `ROUTE_TOLERANCE_BPS` in `packages/chain/src/route.ts` | 30 | Code; shared with buys paid with SOL |
| Slippage of a liquidity addition's buy | `LIQUIDITY_BUY_SLIPPAGE_BPS` in `packages/chain/src/liquidity.ts` | 100 | Code; shared with the Creator's rule |
| Slack of a liquidity addition's deposit | `LIQUIDITY_DEPOSIT_SLACK_BPS` in `packages/chain/src/liquidity.ts` | 100 | Code; shared with the Creator's rule |
| Per-run cap | None found | A run may spend a row's whole remainder | - |
| Route source | `SOL_ROUTE_SOURCE` (and `SOL_ROUTE_POOLS`) in `apps/api/src/env.ts` | wrangler top level "raydium-cpmm" with two pools; devnet "none"; "jupiter" is the mainnet value per the file's comment, and mainnet refuses "raydium-cpmm" and "meteora-damm-v2", the local chain's pools | The operator, by a deploy variable |
| Jupiter host | `JUPITER_API` in `packages/chain/src/jupiter.ts`, overridden by `JUPITER_API_URL` locally | `https://api.jup.ag`; local `http://127.0.0.1:8798`; refused on mainnet | Code, or the local variable |
| Jupiter key | Worker secret `JUPITER_API_KEY`, optional | Set per deployment | The owner |
| Jupiter's account budget and compute units | `JUPITER_MAX_ACCOUNTS`, `JUPITER_COMPUTE_UNITS` in `packages/chain/src/jupiter.ts` | 36 and 400000 | Code |
| Schedule | Cron in `apps/api/wrangler.jsonc`, matched by `CRONS.burn` in `apps/api/src/index.ts` | `45 * * * *` | A deploy |
| Paying and signing key | Worker secret `OPERATIONS_KEY` (the operations wallet) | Set per deployment | The owner |
| Programs and the lookup table | `CPMM_PROGRAM`, `LOCK_PROGRAM`, `PLATFORM_LOOKUP_TABLE` | Devnet program ids in `apps/api/wrangler.jsonc`; the lookup table is empty there | A deploy |
| Burns listed | `.limit(400)` on Ledger entries in `apps/api/src/routes/burns.ts` | 400 entries, two per burn | Code |
| Additions listed | `ADDITIONS_SHOWN` in `apps/api/src/routes/burns.ts` | 100 | Code |
| Wait between status polls | `POLL_MS` in `apps/api/src/burn/sent.ts` | 400 ms | Code |
| Lookup table settle time | `LOOKUP_SETTLE_SLOTS` in `apps/api/src/venues/launchlab/liquidity.ts` | 64 slots | Code |

## Where the code lives

- The owner is `apps/api/src/burn/engine.ts`.
- Its interface: `runBurns(deps)`, `flywheelPicks(db, n)`, `platformToken(db)`, `budgetsView(b)`, `PLATFORM_TOKEN_SETTING`, and the types `BurnDeps`, `BurnSummary`, `BudgetsView`.
- `buyAndBurn` is private to it; how and where the coin is bought with SOL is its venue's since #21 (`Venue.planSolBuy`; LaunchLab's `planSolBuy` in `apps/api/src/venues/launchlab/market.ts`, which was `planSwap` here; Meteora's `planSolBuy` in `apps/api/src/venues/meteora/market.ts` since #17, on `buyingMarket` there, which a Creator Earnings Destination's `planExactBuy` shares).

- Beside it:

- `apps/api/src/burn/decode.ts`: `decodeBurn(raw, operationsWallet, mint)`, `recordBurn(db, cfg, signature, kind, mint, operationsWallet)`, `BURN_DESTINATION`.
- `apps/api/src/burn/liquidity.ts`: `budgetDestinations(db)`, `setBudgetDestinations(db, change)`, `addLiquidity(...)`, `recordAddition(...)`, `LIQUIDITY_KIND` (whose home is `apps/api/src/burn/kinds.ts`), and the types `BuyingBudget`, `Destinations`, `LiquidityAdded`.
- `apps/api/src/burn/sent.ts` (#31): `sendWritten(...)`, which writes a signed transaction to `job_transactions`, sends it, waits and closes its row once `record` has written the Ledger; `settleSpends(db, connection, record)`, which a run calls first; `BURN_JOB`, and the types `SpendPurpose`, `AdditionDetail`, `WrittenSpend`, `SettledSpend`.
  A liquidity addition's pool and locked position are written with its row (`job_transactions.detail`, migration `packages/db/migrations/0045_job_transaction_detail.sql`), since the transaction's own subject, the coin, does not say them.

- Used by and using:

- Cron and manual job: `apps/api/src/index.ts` (job `burn` on `CRONS.burn`; `POST /v1/operator/jobs/burn`).
- Routes: `apps/api/src/routes/burns.ts` (`GET /v1/burns`, `PUT /v1/operator/platform-token`, `PUT /v1/operator/budget-destinations`); the operator's overview in `apps/api/src/routes/operator.ts` counts burn transactions.
- Budgets: `budgets` in `apps/api/src/fees/budget.ts`.
- The addition's plan: `planLiquidityAdd` in `apps/api/src/fees/rules/liquidity.ts`, which asks the coin's venue (`Venue.planLiquidityAdd`, `Venue.decodeLiquidityAdd`, `Venue.recordPosition`; LaunchLab's in `apps/api/src/venues/launchlab/liquidity.ts`), `quoteSpent` in `apps/api/src/fees/rules/buyback.ts`, and behind the venue `planLiquidityAddition`, `liquidityAddInstructions`, `decodeLiquidityAddition` in `packages/chain/src/liquidity.ts`.
- Pool math and instructions, all called from `apps/api/src/venues/launchlab/market.ts` since #21: `poolSwap`, `poolSwapExactOut`, `cpmmSolSwap`, `swapBaseOutputIx`, `loadPool`, `loadCurve`, `graduationPoolAddress`, `routedQuoteAccount`, `transferFeeBps`, `signedTransaction` from `packages/chain`.
- Routes into a Quote Asset: `apps/api/src/solRoutes.ts` (`jupiterSolRoutes`) and the local chain's pools, a venue's own (`apps/api/src/venues/launchlab/solRoute.ts`), `packages/chain/src/jupiter.ts` (`jupiterSwapIn`), `packages/chain/src/route.ts`; chosen by `solRoutes` in `apps/api/src/env.ts`.
- The Fee Collector: LaunchLab's claims (`apps/api/src/venues/launchlab/fees.ts`) read `LIQUIDITY_KIND` to leave these positions out of the search for a migration's Fee Key, and `apps/api/src/fees/collector.ts` collects their fees.
- Contract: `packages/contract/src/burns.ts` (`BurnsPage`, `BurnEvent`, `LiquidityAdditionEvent`, `BudgetDestination`, `BUDGET_DESTINATIONS`, `SetPlatformToken`, `SetBudgetDestinations`); `OperatorOverview.burns` and `RecordBurnCarry` in `packages/contract/src/operator.ts`.
- Tables: `platform_settings` (`packages/db/migrations/0010_platform_settings.sql`), `ledger_entries`, `job_transactions`, `fee_keys`, `graduations`, `launches`, `trades`, `quote_assets` in `packages/db/src/schema.ts`.
- The Platform Token's own launch is any launch with a mint key the operator chose (`apps/api/src/mintKeys.ts`, `POST /v1/operator/mint-keys`): the venue signs the launch with the key it is handed, so the path is the same on both venues.
- Pages: `apps/web/src/app/(terminal)/burns/page.tsx`; `apps/web/src/components/StatsDashboard.tsx` with `apps/web/src/lib/stats.ts`; the two rows' copy in `apps/web/src/app/(terminal)/fees/page.tsx`; `apps/web/src/lib/landing.ts` (the landing's burned figure); `apps/web/src/components/LedgerList.tsx` (labels); `apps/web/src/components/OperatorView.tsx` (the job button and the burn count); fetcher `getBurns` in `apps/web/src/lib/api.ts`; the reference in `apps/web/src/app/(terminal)/api/reference.tsx`.
- Mainnet's route is simulated, not run locally, by `tools/mainnet/jupiter-route.ts`.
- Runbook: sections 5, 10 and 14 of `docs/runbooks/mainnet.md`.

## What guards it

Backend, `tests/backend/src/burn.test.ts` (the stack picks 3 coins and has minimums of 0.0001 SOL):

- "stays idle until the operator names the Platform Token, and refuses a coin not launched here": the page's shares are 6000, 500 and `flywheelTopN` 3 and the rule's words say 60%; naming a mint not launched here answers 422; the endpoint without the operator's credential answers 401.
  The test does not run the job, so idleness itself is not asserted.
- "burns the Platform Token with exactly the burn share of revenue, and the Flywheel's picks with theirs": before any spending the two remainders are exactly 6000 and 500 basis points of the net; the busier coin ranks before the Platform Token among the picks; one run burns the Platform Token and every pick with nothing skipped; each coin's supply falls by exactly what the run says it burned; the Burn spent at most its share and more than 98% of it, and the remainder is the share less the spending; `GET /v1/ledger?kind=burn` has two entries; a second run spends at most what was left.
- "burns a graduated Reward Launch too, and leaves the coin account that holds its harvested Reward Tax open": the wallet's coin account is opened by the burn, stays open and empty, the Ledger's spend is at most the budget and above 98% of it, and a later burn leaves the harvested Reward Tax in that account untouched.
- "buys a coin paired with USDC in two steps: SOL into USDC through the route, then the coin in its own pool": no problem and no skip; the supply falls by what was burned; the SOL spent equals the budget exactly; the wallet's coin account is closed; the wallet's own USDC is not reduced.
  The route here is the local CPMM pools, standing in for Jupiter.
- "adds to the Platform Token's pool as locked liquidity once the operator points the Burn there, and the Flywheel's picks too": the endpoint answers 401 without the credential and 400 for an unknown value, an empty body and an unknown budget; destinations default to burn; after setting both to liquidity the page and the rule say so; the run burns nothing (supply unchanged), adds coins, spends at most the budget and above 95% of it, and the row's spending rises by exactly that; the addition is not among the burn events; the locked position exists and its Fee Key is in the operations wallet; `liquidity` on the page and the two `burn_liquidity` Ledger entries match; after the next Fee Collector run `fee_keys` holds the migration's key and the addition's.
- "runs on its Cron Trigger too, and the Fee Collector's sweep leaves the unspent budgets behind": `/__scheduled` answers OK for the burn's cron and the Fee Collector's, and the operations wallet holds at least every row's remainder.

Backend on Meteora, `tests/backend/src/meteora-burn.test.ts` (#17), on a Meteora API, a database and an operations wallet of its own, with the local chain's DAMM v2 pools as the SOL route:

- "launches the Platform Token on the venue with the mint key the operator chose": the Creator's next launch takes the stored key's address, a retry rebuilds the same one, the coin is a DBC curve at the address DBC derives for that mint on a config of ours, the wallet's next launch derives its address again, and naming a mint that is no coin here answers 422.
- "buys the Platform Token on its curve before Graduation and burns exactly what it bought": with no coin graduated the Flywheel has no pick; the Burn's row is exactly 6000 basis points of the net; the buy is one DBC trade; the supply falls by exactly what the run says it burned; the wallet's coin account is closed; the two `burn` entries are LaunchLab's; the row spent at most its share and more than 98% of it; the transaction's row of `job_transactions` is closed as landed; the buy is indexed as a trade of the coin.
- "buys in the pool after Graduation, and the Flywheel buys the top graduated coins, one of them through the SOL route": the Burn's buy is one DAMM v2 swap; the three picks are ranked by volume, each bought with an equal share, burned and recorded under `flywheel` with its coin; each supply falls by exactly what was burned; the coin paired with USDC is bought in two DAMM v2 swaps in one transaction for exactly its share of SOL, and the wallet's own USDC is not reduced.
- "settles a run that died between its landed buy and the Ledger, once, and spends nothing twice (#31)": a second API on the same database sends the Burn's buy through the Solana RPC stand-in and is stopped once the buy has landed; the spend is on chain and not on the Ledger, with its row pending; the next run lists it under `settled` as landed and writes its two entries; that run's own buy has only what the dead run left; the two together spent no more than the row had; every coin that left the supply is on the Ledger; the run after it settles nothing and writes nothing more.
- "closes a transaction that failed or never landed, and leaves a budget alone while one of its transactions may still land": a row whose transaction never landed is closed as expired and one that failed on chain as failed, with no Ledger entry; while a row of the Burn's may still land the Burn buys nothing and says so among the skips, the Flywheel is spent as usual, and with the row gone the Burn buys again.
- "adds to the coin's one locked position and locks the addition in the same transaction, once the operator points a budget at liquidity": with both budgets at `liquidity` the rule's words say an addition joins the coin's one locked position; the run burns nothing; the pick paired with USDC is skipped with the reason; each of the three additions is one transaction that sends `addLiquidity` then `permanentLockPosition` of exactly what it added; each position's permanently locked liquidity and its pool's rise by exactly that, with nothing free; the position stays the only one on its pool and in `fee_keys`; the two entries are under `burn_liquidity` or `flywheel_liquidity` and the row's spending rises by the SOL that went in, above 95% of the budget; the page counts three additions to two pools; the transaction's row holds its pool and its position.
- "settles an addition whose run died after it landed, from what was written down with it, once (#31)": the addition is on chain with no Ledger entry and its row pending; the next run settles it as landed with both entries to the pool and the position; the two runs together spend no more than the row had; the run after settles nothing and the page lists the addition once.
- "spends what the owner carried over from an EVM chain's Burn budget, recorded by POST /v1/operator/burn-carries" (runs only where the stack forks Robinhood Chain, so not in CI): the endpoint answers 401 without the credential and 400 for a figure the Solana transaction did not pay; a carry is one entry on each chain, once however often it is sent; the Burn's row gains exactly the lamports carried; the next run buys the Platform Token with it in its DAMM v2 pool.

Backend, others:

- `tests/backend/src/budget-table.test.ts`, first test: `GET /v1/burns` reads its shares from the Budget Table and its `revenueLamports` equals the net.
- `tests/backend/src/budget-minimum.test.ts`, on a stack of its own, "waits and grows, is spent by the run after it passes the minimum, and each row waits on its own": with the Platform Token named and the Burn's budget under `BURN_MIN_SPEND_LAMPORTS`, a run buys nothing, writes nothing, sends nothing and calls nothing skipped; a collection that leaves the budget under the minimum grows it and it still waits; the run after it passes the minimum buys and burns with all of it but the slippage allowance; and the Flywheel's budget, still under the same minimum, is left alone by that run.
- `tests/backend/src/budget-minimum.test.ts`, "burns what it bought and leaves alone what the operations wallet already held of the coin": with a thousand units of the Platform Token sent to the operations wallet by a holder, the Burn and the Flywheel buy, the supply falls by exactly what they bought, and the wallet's account still holds the thousand units.
- `tests/backend/src/evm-robustness.test.ts`, "every Solana job succeeds with EVM coins on the board, whatever the order of the files": the Flywheel's picks hold no EVM coin (the job itself is deliberately not run there).
- `tests/backend/src/operator.test.ts`, "shows every Launch, round, burn and job run at a glance, and answers where a wallet's rewards are": parses the overview, which carries the burn count, and asserts nothing about burns.
- `tests/backend/src/operator.test.ts`, "raises an alert when a scheduled job fails, and resolves it when the job succeeds again": the failed-job alert path, shown with the Fee Collector, not the Burn.

UI (darwin only, never in CI):

- `tests/ui/src/visual.spec.ts`, "stats page": the Protocol-Owned Liquidity figure reads "None yet: the Burn and the Flywheel burn what they buy."
- `tests/ui/src/pages.spec.ts`, "the header: six words in the pill with the current one marked, Developers in the footer, and no search of its own": `/burns` marks Stats as current and has no horizontal overflow.
- `tests/ui/src/seo.spec.ts`: `/burns` is in the sitemap.
- `tests/ui/src/operator.spec.ts`, "the operator issues an API key, sees it once, and revokes it": proves nothing about the Burn, the Flywheel or the destinations.

Promises with no test:

- The Burn does nothing until the Platform Token is named: not tested by a run.
- A budget under `BURN_MIN_SPEND_LAMPORTS` waits when its destination is liquidity: not tested (`tests/backend/src/budget-minimum.test.ts` covers a burn).
- "the Flywheel budget is too small to split this far": not tested.
- A liquidity addition waits under `LIQUIDITY_ADD_MIN_LAMPORTS`: not tested for these budgets.
- A coin paired with another Quote Asset is skipped when the budget points at liquidity: not tested (the test only checks that any skip has a reason).
- A Quote Asset with a transfer fee is skipped: not tested.
- The Jupiter route itself: not run by any backend test (the local chain has no Jupiter).
- A run with a problem fails and raises the operator's alert: not tested for the Burn.
- The content of the Burns page: not tested, and it has no screenshot.
- A run that dies between a landed liquidity addition and its Ledger entry on LaunchLab: tested on Meteora alone; the settlement is the same code on both.
- A send that the node neither refuses nor accepts (a timeout): the row stays pending and the next run settles it, by the same code as a dead run; not tested apart from it.

## How to change it

Change a share:

1. Announce a Budget Table version (see [the Budget Table](budget-table.md)); the new share applies only to what is collected afterwards.
2. `tests/backend/src/burn.test.ts` asserts 6000 and 500 as shares of the whole net, so no test on the shared stack may move them.

Point a budget at liquidity or back:

1. `PUT /v1/operator/budget-destinations` with `{"burn":"liquidity"}`, `{"flywheel":"liquidity"}` or both; a budget left out keeps its destination.
2. The next run follows it; nothing is announced and there is no lead time.
3. The Burns page's rule and the Stats page follow the setting; the Fees page's two rows do not (see the repeated figures below).

Name or rename the Platform Token:

1. `PUT /v1/operator/platform-token` with the mint; the coin must be in `launches`.
2. A later call overwrites it; what was burned of the earlier coin stays on the Ledger under `burn`.
3. No endpoint clears it.

Change how many coins the Flywheel picks, or its window:

1. `FLYWHEEL_TOP_N` in `apps/api/wrangler.jsonc`, then deploy; it must be a whole number above zero.
2. The 24-hour window is a SQL literal in `flywheelPicks`, repeated in the rule's words and on the Burns page.
3. Neither figure has a version or a lead time; a change takes effect at the deploy.
   `CONTEXT.md` called the Flywheel's rule "announced" until 2026-12-10 and calls it published since, naming both figures as unversioned (issue #53 of this repository).

Change the minimums:

1. `BURN_MIN_SPEND_LAMPORTS` and `LIQUIDITY_ADD_MIN_LAMPORTS` in `apps/api/wrangler.jsonc`.
2. The second is shared with the Creator's `liquidity` destination and the Reward Liquidity, so all three move together.

Change the slippage:

1. `SLIPPAGE_BPS` in `apps/api/src/burn/engine.ts` for a burn's buy.
2. `LIQUIDITY_BUY_SLIPPAGE_BPS` and `LIQUIDITY_DEPOSIT_SLACK_BPS` in `packages/chain/src/liquidity.ts` for an addition, shared with the Creator's rule.
3. `ROUTE_TOLERANCE_BPS` in `packages/chain/src/route.ts` for the SOL route, shared with every buy paid with SOL.
4. `tests/backend/src/burn.test.ts` expects a burn to spend more than 98% of its budget and an addition more than 95%.

Change where a venue buys:

1. The Burn off a Meteora curve: in `planSolBuy` in `apps/api/src/venues/meteora/market.ts`, answer a skip while `market.venue` is `"curve"`; the budget then waits for Graduation, as on LaunchLab.
2. `tests/backend/src/meteora-burn.test.ts` asserts the buy on the curve, so its second test changes with it.
3. The Flywheel onto curves is a change of the published rule, not of the buy: `flywheelPicks` joins `graduations`, and the rule's words in `ruleText` in `apps/api/src/routes/burns.ts` and on the Burns page say "graduated".

Change how a dead run is settled:

1. `apps/api/src/burn/sent.ts` is the whole of it: `sendWritten` for a run's own transaction, `settleSpends` for an earlier run's.
2. A new kind of transaction of this job (a third destination, say) needs a purpose in `SpendPurpose` and a branch in `recordSpend` in `apps/api/src/burn/engine.ts`, or a landed one of an earlier run cannot be put on the Ledger.
3. Rows written before #17 landed (2026-12-17) do not exist: a run that died before then left nothing to settle.

Switch it off:

1. The Burn: announce a version with `burn` at 0 (the remainder already allotted would still be spent), or raise `BURN_MIN_SPEND_LAMPORTS` above any budget; there is no flag.
2. The Flywheel: a version with `flywheel` at 0; `FLYWHEEL_TOP_N` cannot be 0.
3. Removing the cron `45 * * * *` from `apps/api/wrangler.jsonc` stops both; `CRONS.burn` in `apps/api/src/index.ts` and `BURN_CRON` in `tools/stack/src/index.ts` name the same string.

What depends on it:

- `SPENT_KINDS` in `apps/api/src/fees/budget.ts` must name every kind a budget spends under, or the row is never drawn down.
- The Fee Collector's search for a migration's Fee Key leaves out positions named by `burn_liquidity` and `flywheel_liquidity` entries.
- The Stats page, the landing's burned figure and the Ledger's labels read `GET /v1/burns` and the kinds.
- The sweep leaves both remainders in the operations wallet, the one hot key.

What cannot be changed:

- A burn: the coins are destroyed.
- An addition: the liquidity is locked for good; on LaunchLab its Fee Key is in the operations wallet, on Meteora it is part of the coin's one position.
- Ledger entries, which are append-only.

Hazards from the traps (`docs/agents/traps/api-jobs.md`, `docs/agents/traps/backend-tests.md`, `docs/agents/traps/chain.md`):

- Job summaries are stored as JSON: never a `bigint` in `BurnSummary`; `budgetsView` converts to strings.
- A burn that closes the wallet's coin account gets its rent back; the Ledger's "SOL spent" adds the refund back, or a tiny buy shows as negative.
- A coin with a transfer fee keeps its account open (it holds the harvested Reward Tax and the buy's own withheld tax), and the rent of an account the burn opens is kept out of the spend.
- Until the Platform Token has graduated every run skips it with "no SOL route to the Platform Token", which also covers a paused pool or a taxed Quote Asset.
- The two-step buy leaves surplus Quote Asset in the operations wallet, outside the Ledger; `tests/backend/src/fee-collector.test.ts` subtracts it before asserting the wallet's balance.
- The addition alone takes up to 1,226 of a transaction's 1,232 bytes (ADR 0006), which is why a route cannot ride with it.
- `tests/backend/src/burn.test.ts`'s graduated Reward Launch flow takes about 80 seconds alone and has a 180-second timeout.
- Until #31 of this repository `buyAndBurn` and `addLiquidity` wrote nothing before they sent, so a run that died after its transaction landed left the spend off the Ledger and the row's remainder too high, and the next run spent it again.
  Both now go through `sendWritten` in `apps/api/src/burn/sent.ts`, and a run settles first.
- A pending row whose transaction can still land stops its budget for the run: a row left behind by hand, with a block height far ahead, stops that budget until the height passes.
- A run that is killed keeps the job's lease for fifteen minutes (`LEASE_SECONDS` in `apps/api/src/jobs.ts`), so the run that settles it is the next one after that.
- On Meteora the Burn's buys on the curve move the Platform Token towards its Graduation like anyone's; a buy never completes a curve by itself, since it takes 1% under what the budget buys.

### Repeated figures (hazards)

- The shares 6000 and 500: see [the Budget Table](budget-table.md); here also the comment at the top of `apps/api/src/burn/engine.ts` and the test header at the top of `tests/backend/src/burn.test.ts` ("60% of revenue ... 5%").
- The slippage allowance, 1%: `const SLIPPAGE_BPS = 100;` in `apps/api/src/burn/engine.ts`; `export const LIQUIDITY_BUY_SLIPPAGE_BPS = 100;` in `packages/chain/src/liquidity.ts`; the test bounds `98n` in `tests/backend/src/burn.test.ts`, "burns the Platform Token with exactly the burn share of revenue, and the Flywheel's picks with theirs" and "burns a graduated Reward Launch too, and leaves the coin account that holds its harvested Reward Tax open"; prose "1% slippage allowance" in ADR 0006.
- The Flywheel's count: default `10` as a bare literal in `flywheelTopN` in `config` in `apps/api/src/env.ts`; `FLYWHEEL_TOP_N` in the top-level `vars` and in the `devnet` environment's `vars` in `apps/api/wrangler.jsonc` "10"; `FLYWHEEL_TOP_N` in `startStack` in `tools/stack/src/index.ts` "3", mirrored by `flywheelTopN: 3` in `tests/backend/src/burn.test.ts`, "stays idle until the operator names the Platform Token, and refuses a coin not launched here"; "10" in runbook section 5.
- The Flywheel's window, 24 hours: `flywheelPicks` in `apps/api/src/burn/engine.ts` (`interval '24 hours'`); the rule's words in `ruleText` in `apps/api/src/routes/burns.ts` ("over the last 24 hours"); `BurnsPage` in `apps/web/src/app/(terminal)/burns/page.tsx` ("over the last 24 hours"); prose in ADR 0006.
- The least buy, 0.01 SOL: `BURN_MIN_SPEND_DEFAULT_LAMPORTS = 10_000_000n` in `apps/api/src/env.ts`; `BURN_MIN_SPEND_LAMPORTS` in the top-level `vars` in `apps/api/wrangler.jsonc` "10000000"; other values in the `devnet` environment's `vars` in `apps/api/wrangler.jsonc` ("1000000") and as `BURN_MIN_SPEND_LAMPORTS` in `startStack` in `tools/stack/src/index.ts` ("100000"); the test's funding threshold `SOL(0.012)` in `fund` in `tests/backend/src/burn.test.ts`, "burns a graduated Reward Launch too, and leaves the coin account that holds its harvested Reward Tax open".
- The least addition, 0.25 SOL: `LIQUIDITY_ADD_MIN_DEFAULT_LAMPORTS = 250_000_000n` in `apps/api/src/env.ts`; `LIQUIDITY_ADD_MIN_LAMPORTS` in the top-level `vars` in `apps/api/wrangler.jsonc` "250000000"; other values in the `devnet` environment's `vars` in `apps/api/wrangler.jsonc` ("5000000") and as `LIQUIDITY_ADD_MIN_LAMPORTS` in `startStack` in `tools/stack/src/index.ts` ("100000").
- The cron: `crons` in the top-level `triggers` and in the `devnet` environment's `triggers` in `apps/api/wrangler.jsonc`, `CRONS` in `apps/api/src/index.ts` and `BURN_CRON` in `tools/stack/src/index.ts`, each `45 * * * *`.
- The Ledger kinds `burn` and `flywheel` as bare strings: `SPENT_KINDS` in `apps/api/src/fees/budget.ts`, the `/burns` handler of `burnRoutes` in `apps/api/src/routes/burns.ts` (`inArray(ledgerEntries.kind, ["burn", "flywheel"])`), the `/overview` handler of `operatorViewRoutes` in `apps/api/src/routes/operator.ts` (`in ('burn', 'flywheel')`), the `kind` parameter of `recordBurn` in `apps/api/src/burn/decode.ts`, `kind` in `BurnEvent` in `packages/contract/src/burns.ts`, and the labels in `KIND` in `apps/web/src/components/LedgerList.tsx`.
- The destination names: `BUDGET_DESTINATIONS = ["burn", "liquidity"]` in `packages/contract/src/burns.ts`; the literal `"liquidity"` compared in `budgetDestinations` in `apps/api/src/burn/liquidity.ts` and, in `runBurns` in `apps/api/src/burn/engine.ts`, in `minSpend`, `destinations.burn === "liquidity"` and `destinations.flywheel === "liquidity"`.
- Copy that does not follow the destination: the Fees page always says "Buys the Platform Token on the market and burns it" (the `burn` entry of `uses` in `FeesPage` in `apps/web/src/app/(terminal)/fees/page.tsx`) and "... and burns them." (the `flywheel` entry of `uses` there), whatever `platform_settings` says; the Burns page's metadata description (`description` in `metadata` in `apps/web/src/app/(terminal)/burns/page.tsx`) says the same.
- A label that names the wrong thing: `budgets.revenueLamports` on `GET /v1/burns` is the Platform Net (revenue less the Creators' share), while the comment on `revenueLamports` in `BurnsPage` in `packages/contract/src/burns.ts` documents it as "Every revenue entry on the Ledger" and `BurnsPage` in `apps/web/src/app/(terminal)/burns/page.tsx` labels it "Revenue so far, in SOL".
- The decimals fallback `6` when a transaction does not say: `recordBurn` in `apps/api/src/burn/decode.ts` (`decoded.decimals ?? 6`) and `coinDecimals` in `apps/api/src/burn/liquidity.ts` (`?? 6`).
- "every hour" as fixed copy for the sweep: the `treasury` entry of `uses` in `FeesPage` in `apps/web/src/app/(terminal)/fees/page.tsx`.

## History

- 2026-09-28: the Burn and the Flywheel are built with Reward Launches and the operator view (commit af3d90c3, stoker#17 and stoker#18 per ADR 0006; the commit names no pull request).
- 2026-10-03: stoker#56 (the Creator Forward, stoker#53 and stoker#42) touches the engine.
- 2026-10-04: stoker#61 (for stoker#23) makes the Burn work on a Reward Launch and keeps its coin account open.
- 2026-10-04: stoker#68 (for stoker#64) adds the two-step buy for a coin paired with another Quote Asset, through Jupiter's Swap API v2.
- 2026-10-08: stoker#87 (for stoker#85) takes the Creators' share out of what the budgets divide.
- 2026-11-02: stoker#158 (for stoker#157) makes the Stats page the Platform Token's page, with `/burns` under it.
- 2026-11-09: stoker#189 (for stoker#187, ADR 0019) turns `BURN_SHARE_BPS` and `FLYWHEEL_SHARE_BPS` into rows of the Budget Table.
- 2026-11-13: ADR 0006 amended for budget destinations; built in lane `budget-liquidity` as PR stoker#206, with no migration.
- 2026-11-14: stoker#206 merged as 594155e (stoker#184's open half): the operator setting, `apps/api/src/burn/liquidity.ts`, Protocol-Owned Liquidity on the Stats page.
- 2026-11-25 to 2026-11-27: stoker#272 (for stoker#252) scopes the Flywheel's picks and the page's events to a chain.
- 2026-11-28: stoker#293 (for stoker#254) adds the EVM chains' `burn_carry`.
- `docs/agents/history.md` records that the devnet Burn reads nothing available, because its early October burns were made before stoker#85 and already passed 60% of today's net.
- 2026-12-10: this record written for issue #23 of this repository, from the code as copied at 2a3ec870: Solana on LaunchLab and CPMM, nothing of it moved to Meteora yet.
- 2026-12-10, #21: the buy with SOL and the liquidity addition are planned by the coin's venue (`docs/features/venue-seam.md`); what the Burn and the Flywheel buy, burn, add and record is unchanged.
- 2026-12-17, #17 with #31: every buy and addition is written to `job_transactions` before it is sent and settled by the next run (`apps/api/src/burn/sent.ts`, migration `0045`); the buy with SOL is built on Meteora, on the DBC curve before Graduation and in the DAMM v2 pool after, through the SOL route for another Quote Asset; a Meteora coin that cannot be bought is skipped with its venue's reason; a budget pointed at `liquidity` adds to a Meteora coin's one locked position, on #15's addition, and the rule's words say so; `tests/backend/src/meteora-burn.test.ts`, with the first tests of the Platform Token's chosen mint key on Meteora and of `POST /v1/operator/burn-carries`.
- 2026-12-10, #52 (PR #65): a test of a budget waiting under `BURN_MIN_SPEND_LAMPORTS` and spent once past it; and a fix: the buy closed the wallet's coin account whatever it held, so the whole buy failed (`Non-native account can only be closed if its balance is zero`) on every run for any coin the wallet held a unit of, which anyone could bring about for the Platform Token with one transfer. Found when CI dealt `burn.test.ts` into a share behind `earnings-burn.test.ts`, whose coin the Flywheel then picked.
- 2026-12-10, #40: a `FLYWHEEL_TOP_N` that is no whole number above zero is refused in those words; it was refused as "a whole number of seconds".
- 2026-12-17, #18: the Fees page's Burn and Flywheel rows follow the operator's budget destination (`destinations` on `GET /v1/burns`), the Burns page calls its key figure "The platform's share so far" (it is the Platform Net), and its note on additions is the venue's (`addition` in `apps/web/src/lib/venue.ts`).
