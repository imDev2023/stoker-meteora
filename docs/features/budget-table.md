# The Platform Net and the Budget Table

- In one line: The Platform Net is what the platform keeps of its revenue, and the Budget Table is the one table that divides it.
- Venue: Any: divides what the Ledger shows was collected

## What it does

The Platform Net is what the platform keeps of its revenue.
The Budget Table is the one table that divides it.

The Platform Net, as computed by `netLamports` in `apps/api/src/fees/budget.ts`:

1. Take every Ledger entry of a revenue kind, `platform_fee`, `pool_fee` or `fee_key`, on one chain, summed per asset.
2. On Solana subtract, per asset, what was collected for Creators: `creatorMoney(...).accrued`, which is the Creators' curve and pool shares collected, less the Graduation Fees withheld out of them.
   Forwarded or not makes no difference.
   A Graduation Fee withheld from a Creator's share therefore stays in the net.
3. Per asset the result is never under zero.
4. Value each asset in SOL at the latest prices (`allPrices`), SOL at par; an asset without a price counts for nothing.
5. On an EVM chain nothing is subtracted, because the hook credits the Creators' share apart and what reaches the Admin is the platform's alone.
6. `chainNets` gives the net of every chain that has collected anything, Solana first, and all of them together.

The six rows, in the table's order (`BUDGET_ROWS`), and what each funds:

- `burn`: the Burn, which buys the Platform Token and burns it or adds it to its pool as Protocol-Owned Liquidity.
- `flywheel`: the Flywheel, which buys the top graduated coins and burns them or adds them to their pools.
- `rebates`: Volume Rebates to traders.
- `referrals`: the off-chain referral program for every pair; not built, nothing spends it.
- `integrators`: the integrator share; not built, nothing spends it.
- `treasury`: the remainder, which the Fee Collector's sweep moves to the Treasury.

Version 1 is 6000 / 500 / 0 / 0 / 0 / 3500 basis points, written by the migration, and it is in force from the first lamport whatever its own `effective_at` says.

How a version is added and when it takes effect:

1. The operator sends `POST /v1/operator/budget-table` with `shares` (all six rows), `effectiveAt` and an optional `note` of at most 200 characters.
2. The contract refuses, with 400, shares that do not sum to exactly 10000, a share outside 0 to 10000, and trader programs (`rebates`, `referrals`, `integrators`) above 2000 together.
3. The route refuses, with 422, an `effectiveAt` sooner than `FEE_CHANGE_LEAD_SECONDS` from now, and one not later than the latest version's `effectiveAt`.
4. Postgres itself refuses a row whose shares do not sum to 10000 or hold a negative share (two check constraints).
5. The new version gets the next number and is stored; until its time it shows as `upcoming`.
6. From `effectiveAt` on it is the version in force; no job runs to "apply" it, because every reader splits the versions by the clock (`split`).
7. No endpoint edits or deletes a version; a mistake is corrected by the next version.
   That is held by the absence of any such route, not by a database trigger (none exists on `budget_tables`).

How a row's budget is computed (`budgets` in `apps/api/src/fees/budget.ts`):

1. With the versions in effect taking effect at `e1 < e2 < ...`, compute the net from Ledger entries before each later version's start, and all of it, all at the latest prices.
2. A row's allotment is the sum over the versions of (net collected while the version was in force) times the row's share in that version, divided by 10000 once at the end.
   The first version starts from nothing, so it covers everything before the second.
3. A row's spending is the Ledger's entries of its spending kinds: on Solana `burn` and `burn_liquidity` for the Burn, `flywheel` and `flywheel_liquidity` for the Flywheel, `rebate` for the rebates, counting wrapped-SOL entries only.
4. What a row has left is its allotment less its spending, never under zero.
   For Solana's `burn` row, what the owner carried over from EVM chains (`burn_carry` entries on Solana) is added before the spending is taken off.
5. The treasury's allotment is the net less what the five spending rows were allotted, so rounding remainders fall to it.
6. The sweep leaves in the operations wallet what every spending row has left (`reservedLamports`), and for `rebates` what is owed if that is larger.

What a visitor sees:

- `GET /v1/platform` carries `budgetTable`: the version in force and any announced.
- `GET /v1/budgets` (optionally `?chain=`): the chain's net, every chain's net and their sum, every version, the version in force, and each row's share, allotment, spending and remainder (the treasury's last two are null).
- `GET /v1/revenue` carries `platformNet`, per chain and together.
- The Fees page (`/fees`) lists the six rows with their shares and what each pays for, any announced version with its date, and the 20% ceiling.
- `/announcements` lists every version after the first, each marked in force, announced or replaced.

## The rule it follows

- ADR 0019, `docs/adr/0019-the-platform-net-and-the-budget-table.md`, accepted by the owner on 2026-11-09 (stoker#187); it amends ADR 0006 (the Burn's and the Flywheel's shares are rows, no longer two settings).
- The owner's decisions of 2026-11-09: every new program is a row of the table, never a share taken on its own; the trader programs are paid for by the Burn alone; the three together never pass 20% (`TRADER_PROGRAMS_MAX_BPS`); the planned table is Burn 40, Flywheel 5, trader programs 20, treasury 35; a program's row stays at 0 until the program is built and running.
- Version 1 at 60 / 5 / 0 / 0 / 0 / 35 is what every deployment already ran from `BURN_SHARE_BPS` and `FLYWHEEL_SHARE_BPS`, so no budget moved.
- The lead time is the fee change's (stoker#22): a day by default, never under an hour on mainnet.
- What the Creators' share is comes from ADR 0009 and ADR 0015 (the Graduation Fee), and its size from the Creator Ladder (ADR 0020).
- Per-chain rows on EVM chains: stoker#254 and ADR 0030.
- Whether the "valued at the latest prices" rule and the single rounding were the owner's or the session's call is not stated in the ADR.
- On Meteora, ADR 0031 (Solana on Meteora, accepted by the owner on 2026-12-09, not built): the table is unchanged; the Platform Net it divides comes from what is left after Meteora's 20% of every trading fee (issue #12 of this repository), 1.00% of a trade before and after Graduation since the curve fee is 1.25% (#84): the same as on LaunchLab's curve, and less than the about 1.16% LaunchLab's pools bring.

## Settings

| Setting | Home | Value today | Who changes it |
| --- | --- | --- | --- |
| The shares in force | `budget_tables`, one row per version | Version 1: burn 6000, flywheel 500, rebates 0, referrals 0, integrators 0, treasury 3500, note "first table" (`packages/db/migrations/0025_budget_table.sql`) | The operator, by `POST /v1/operator/budget-table` |
| What the shares sum to | `BUDGET_TOTAL_BPS` in `packages/contract/src/budget.ts`, and the check `budget_tables_shares_sum` | 10000 | Not a choice |
| Ceiling of the trader programs | `TRADER_PROGRAMS_MAX_BPS` in `packages/contract/src/budget.ts` | 2000 | The owner, by an amendment of ADR 0019, then code |
| The rows and their order | `BUDGET_ROWS`, `SPENDING_ROWS`, `TRADER_PROGRAM_ROWS` in `packages/contract/src/budget.ts`, and the six columns of `budget_tables` | burn, flywheel, rebates, referrals, integrators, treasury | Code plus a migration for a new column |
| Lead time of a version | `FEE_CHANGE_LEAD_SECONDS`, default `FEE_CHANGE_LEAD_DEFAULT_SECONDS` in `apps/api/src/env.ts` | Default 86400; `apps/api/wrangler.jsonc` "86400" at the top level and on devnet; 3 on the test stack | The operator, by a deploy variable |
| Mainnet floor of the lead time | `FEE_CHANGE_LEAD_MAINNET_MIN_SECONDS` in `apps/api/src/env.ts` | 3600 | Code |
| Longest note | `AnnounceBudgetTable` in `packages/contract/src/budget.ts` | 200 characters | Code |
| Revenue kinds | `REVENUE_KINDS` in `apps/api/src/fees/budget.ts` | `platform_fee`, `pool_fee`, `fee_key` | Code |
| Spending kinds, Solana | `SPENT_KINDS` in `apps/api/src/fees/budget.ts` | burn: `burn`, `burn_liquidity`; flywheel: `flywheel`, `flywheel_liquidity`; rebates: `rebate` | Code, with the program that spends |
| Spending kinds, EVM | `EVM_SPENT_KINDS` in `apps/api/src/fees/budget.ts` | burn: `burn_carry`; rebates: `rebate` | Code |
| The carry's kind | `BURN_CARRY_KIND` in `apps/api/src/fees/budget.ts` | `burn_carry` | Code |
| Prices | `quote_assets.price_sol` and `evm_quote_assets.price_sol` | Live data | The Quote Registry and `evm-quotes` jobs |
| Who may announce | Worker secret `OPERATOR_TOKEN`, checked for every operator path | Set per deployment | The owner |

## Where the code lives

- The owner is `apps/api/src/fees/budget.ts`.
- Its interface: `budgets(db, now, chain)`, `budgetsPage(db, now, chain)`, `budgetVersions(db)`, `split(all, now)`, `publishedBudgetTable(db, now)`, `announceBudgetTable(db, shares, effectiveAt, note, now)`, `chainNets(db)`, `reservedLamports(db)`, `sharesOf(t)`, `tableVersion(t)`, the constants `REVENUE_KINDS` and `BURN_CARRY_KIND`, and the types `BudgetTable`, `Budgets`, `RowBudget`.
- `netLamports`, `SPENT_KINDS` and `EVM_SPENT_KINDS` are private to it.

- Used by:

- Routes: `apps/api/src/routes/budget.ts` (`GET /v1/budgets`, `POST /v1/operator/budget-table`); `apps/api/src/index.ts` (`GET /v1/platform` calls `publishedBudgetTable`); `apps/api/src/routes/revenue.ts` (`platformNet` from `chainNets`); `apps/api/src/routes/burns.ts` and `apps/api/src/routes/rebates.ts` (a row's figures).
- Jobs: `apps/api/src/burn/engine.ts` (the Burn and the Flywheel read `rows.burn` and `rows.flywheel`); `apps/api/src/rebates/engine.ts` and `apps/api/src/chains/evm/rebates.ts` (`rows.rebates`, and the versions for the earning spans); `apps/api/src/fees/collector.ts` (the sweep keeps `reservedLamports`); `apps/api/src/fees/held.ts` reads `REVENUE_KINDS`.
- The Creators' share: `creatorMoney` in `apps/api/src/fees/creatorShares.ts`.
- Valuation: `allPrices` and `worthOn` in `apps/api/src/fees/value.ts`.
- Contract: `packages/contract/src/budget.ts` (`BudgetShares`, `BudgetTableVersion`, `PublishedBudgetTable`, `AnnounceBudgetTable`, `RowBudget`, `BudgetsPage`, the row lists and the two constants); `platformNet` in `packages/contract/src/revenue.ts`.
- Table: `budget_tables` in `packages/db/src/schema.ts`, created and seeded by `packages/db/migrations/0025_budget_table.sql`; Row-Level Security in `packages/db/migrations/0030_row_level_security.sql`.
- The owner's record of a carry from an EVM chain: `POST /v1/operator/burn-carries` in `apps/api/src/routes/evm.ts` (`RecordBurnCarry` in `packages/contract/src/operator.ts`).
- Pages: `apps/web/src/app/(terminal)/fees/page.tsx` (the six rows and any announced version); `apps/web/src/app/(terminal)/announcements/page.tsx` (versions after the first); labels and the one-line form in `apps/web/src/lib/budget.ts`; fetcher `getBudgets` in `apps/web/src/lib/api.ts`; the reference rows in `apps/web/src/app/(terminal)/api/reference.tsx`.
- No page or operator screen announces a version: it is an API call (runbook section 14 of `docs/runbooks/mainnet.md` gives the `curl`).

## What guards it

Backend, `tests/backend/src/budget-table.test.ts`:

- "publishes the version in force: six rows summing to 100%, the trader programs waiting at nothing": `GET /v1/platform` shows version 1's shares in force and nothing upcoming; the rows sum to 10000; `GET /v1/budgets` lists the versions numbered from 1 in order and the six rows in the table's order; `GET /v1/burns` reads its two shares from the same table and its `revenueLamports` equals the budgets page's `netLamports`.
- "divides the whole net: each row its share, the treasury what the others leave, and only spending rows hold anything back": after a collection each spending row's allotment is its share of the whole net, its remainder is allotment less spending, the treasury's allotment is the net less the others with null spending and remainder, and the six allotments sum to the net to the lamport.
- "refuses a table that does not sum to 100%, one that gives the trader programs more than a fifth, and one without its lead time": 400 for a short sum, a long sum, trader programs at 2100, and a negative share; 422 inside the lead time; 401 without the operator's credential; nothing was written by any of them.
- "applies a new version only to what is collected after it takes effect, and a row keeps what it was allotted": an announced version shows as `upcoming` while the old one divides; a version dated before the latest answers 422; taking effect moves nothing by itself; after a collection the `rebates` row holds a tenth of what was collected under the version (to within one lamport of rounding) and nothing of what came before; unchanged rows keep their share of the whole net; the operations wallet holds at least every spending row's remainder; when the share goes back the row keeps its allotment.

Backend, others:

- `tests/backend/src/evm-jobs.test.ts`, "GET /v1/revenue and the Platform Net count the chain's collections, per chain and together" (needs a fork, skipped otherwise): `platformNet.lamports` is the sum of the chains' nets, the EVM chain's net is its `platform_fee` collections valued at the stack's price, `GET /v1/budgets` and `GET /v1/budgets?chain=robinhood` each answer their chain's net and the same total, and an unknown chain answers 400.
- `tests/backend/src/burn.test.ts`, "burns the Platform Token with exactly the burn share of revenue, and the Flywheel's picks with theirs": the Burn's and the Flywheel's remainders are 6000 and 500 basis points of the net before any spending.
- `tests/backend/src/burn.test.ts`, "runs on its Cron Trigger too, and the Fee Collector's sweep leaves the unspent budgets behind", and `tests/backend/src/fee-collector.test.ts`, "moves the operations wallet's SOL above its float to the treasury once it holds more than the threshold": the sweep leaves every row's remainder behind.
- `tests/backend/src/rebates.test.ts` (second test): a `rebate` payment raises the row's `spentLamports` by exactly the payment.
- `tests/backend/src/budget-minimum.test.ts`, on a stack of its own: a row's budget under the Burn's minimum stays the row's, to the lamport, through every run that leaves it waiting; the run that spends it raises the row's `spentLamports` by exactly what the buy cost and takes the same off its `availableLamports`, and the other row's figures do not move.

UI (darwin only, never in CI):

- `tests/ui/src/pages.spec.ts`, "the Fees page lists every fee from the platform facts, and the landing's footer leads to it": six rows, each with the share the API gives, summing to 10000; "Not built yet" on the referrals row; `/announcements` says "The division has not changed since the start."
- `tests/ui/src/visual.spec.ts`, "fees page": the page's screenshot.
- `tests/ui/src/rewards.spec.ts` (first Volume Rebates test): after a version takes effect the Fees page's row shows the new share.

Promises with no test:

- Postgres's own check constraints refuse a bad row written past the API: not tested.
- A version is never edited or withdrawn: not tested, and held only by there being no route.
- The first version is in force whatever its own time says (`i === 0` in `split`): not tested directly.
- The Creators' share and a withheld Graduation Fee are subtracted and kept as the ADR says: not tested in this file (the formula is exercised only through totals).
- An unpriced asset counts for nothing on Solana: not tested here (the EVM test's comment says it for a Stock Token).
- `burn_carry` adds to Solana's Burn and counts as the EVM chain's spending, and `POST /v1/operator/burn-carries` itself: not tested (no test names it).
- Three or more versions with different shares for one row: not tested beyond the 0, 1000, 0 sequence.
- The Fees page's line for an announced version (`data-upcoming`) and the `/announcements` list of a later version: not tested.
- Mainnet refuses a lead time under an hour: not tested.

## How to change it

Change a share (the usual request):

1. Decide all six shares so that they sum to 10000 and the three trader programs stay at or under 2000.
2. Announce them with `POST /v1/operator/budget-table`, `effectiveAt` at least the lead time ahead and after every earlier version.
3. Nothing else is needed: every reader follows the clock.
4. The new shares apply only to what is collected from then on; a row keeps what it was already allotted.
5. A wrong announcement cannot be withdrawn; announce a correcting version, which must take effect after the wrong one.

Add a program (a new spender for an existing row):

1. Build the job that spends, and record each payment on the Ledger under a kind of its own.
2. Add that kind to `SPENT_KINDS` (and `EVM_SPENT_KINDS` where it applies) in `apps/api/src/fees/budget.ts`, or its spending is never counted against its allotment and the sweep keeps too much.
3. If Solana's row spends anything but SOL, note that `budgets` counts wrapped-SOL entries only for Solana.
4. Announce a version that moves the share from `burn` to the program's row.

Add a seventh row:

1. A migration adds the column and both check constraints must be rewritten to include it.
2. Add it to `BUDGET_ROWS`, `SPENDING_ROWS` (and `TRADER_PROGRAM_ROWS` if it is one), `BudgetShares`, `sharesOf`, `announceBudgetTable`, and `BUDGET_ROW_LABELS` and `uses` on the web.
3. Every stored version needs a value for it.

Raise the 20% ceiling:

1. It is the owner's decision, recorded as an amendment of ADR 0019 before it is a table.
2. Change `TRADER_PROGRAMS_MAX_BPS`; the Fees page reads the constant.

Change the lead time:

1. Set `FEE_CHANGE_LEAD_SECONDS`; it is shared with fee changes and the Creator Ladder's versions, so all three move together.
2. The pages say "at least a day ahead" in fixed words (see the repeated figures below), so a lead other than a day needs the copy changed.

What depends on it:

- The Burn, the Flywheel, Volume Rebates (Solana and EVM), the sweep, `GET /v1/platform`, `GET /v1/revenue`, `GET /v1/burns`, `GET /v1/rebates`.
- The Creator Ladder changes the Creators' share and so the size of the net.
- The whole net is revalued at the latest prices on every read, so a past period's worth in SOL moves with prices (ADR 0019, Consequences).

What cannot be changed:

- A version once written: there is no route to edit or remove it.
- Version 1 on a database that has run migration `0025_budget_table`.
- What a row was allotted under past versions, other than by price movement.
- Ledger entries, which are append-only.

Hazards from the traps:

- Name revenue kinds positively, never by excluding the others (`docs/agents/traps/backend-tests.md`).
- Every Solana read of the Ledger by kind selects `chain = 'solana'`, since EVM chains use the same kinds (`docs/agents/traps/api-jobs.md`).
- A version's start is judged by the wall clock and a Ledger entry's period by its block time, so a test waits until both have passed the start (`docs/agents/traps/backend-tests.md`).
- `tests/backend/src/budget-table.test.ts` leaves the `rebates` row holding an allotment nobody spends, so a test of the sweep sums every row's remainder, and no test may move the `burn` or `flywheel` share (`docs/agents/traps/backend-tests.md`).

### Repeated figures (hazards)

- Version 1's shares, 6000 / 500 / 0 / 0 / 0 / 3500: `packages/db/migrations/0025_budget_table.sql` `VALUES (1, 6000, 500, 0, 0, 0, 3500, 'first table', now(), now());`; `FIRST` in `tests/backend/src/budget-table.test.ts` and in `tests/backend/src/rebates.test.ts`, each `const FIRST: BudgetShares = { burn: 6000, flywheel: 500, rebates: 0, referrals: 0, integrators: 0, treasury: 3500 };`; `WITH_REBATES` in `tests/backend/src/evm-ladder-rebates.test.ts` (`burn: 6000, flywheel: 500, rebates: 2000, ... treasury: 1500`); `tests/backend/src/burn.test.ts`, "stays idle until the operator names the Platform Token, and refuses a coin not launched here" `expect(page.shares).toEqual({ burnBps: 6000, flywheelBps: 500, flywheelTopN: 3 });` and the literals `6000n` and `500n` in the same file, "burns the Platform Token with exactly the burn share of revenue, and the Flywheel's picks with theirs" (`before.budgets.burn`, `before.budgets.flywheel` and `expect(spent).toBeLessThanOrEqual`); the comment that opens `apps/api/src/burn/engine.ts` ("60% of the Platform Net in its first version" and "(5%)"); prose in ADR 0019, `docs/agents/settled.md`, `CLAUDE.md` and runbook section 14.
- The total, 10000: `packages/contract/src/budget.ts` `export const BUDGET_TOTAL_BPS = 10_000;`; the check `budget_tables_shares_sum` of `budgetTables` in `packages/db/src/schema.ts` (`= 10000`) and the constraint of that name in `packages/db/migrations/0025_budget_table.sql`; the per-share bound in `packages/contract/src/budget.ts` `const bps = z.number().int().min(0).max(10_000);`; the message of `BudgetShares` in `packages/contract/src/budget.ts` ("the shares must sum to 10000 basis points (100%)"); `10_000n` in `share` in `tests/backend/src/budget-table.test.ts`; "summing to 10000 basis points" in `apps/web/src/app/(terminal)/api/reference.tsx`.
- The ceiling, 2000: one constant, `TRADER_PROGRAMS_MAX_BPS` in `packages/contract/src/budget.ts`; the Fees page reads it (`pct(TRADER_PROGRAMS_MAX_BPS)` in `FeesPage` in `apps/web/src/app/(terminal)/fees/page.tsx`); tests depend on its value in `tests/backend/src/budget-table.test.ts`, "refuses a table that does not sum to 100%, one that gives the trader programs more than a fifth, and one without its lead time" (the table `greedy`, 1000 + 600 + 500 expected to be refused) and with shares of exactly 2000 in the three rebates tests; prose "20%" and "2000" in ADR 0019, `docs/agents/settled.md` and `CLAUDE.md`.
- The row names: `BUDGET_ROWS` in `packages/contract/src/budget.ts`, the columns of `budgetTables` in `packages/db/src/schema.ts`, `sharesOf` and `announceBudgetTable` in `apps/api/src/fees/budget.ts`, `BUDGET_ROW_LABELS` in `apps/web/src/lib/budget.ts`, `uses` in `FeesPage` in `apps/web/src/app/(terminal)/fees/page.tsx`, and the list in `tests/ui/src/pages.spec.ts`, "the Fees page lists every fee from the platform facts, and the landing's footer leads to it" (the loop over `["The Burn", "burn"]` and the five after it).
- The lead time as fixed copy: "announced at least a day ahead" in `FeesPage` in `apps/web/src/app/(terminal)/fees/page.tsx` (the note that starts "The shares always sum to 100%") and "announced here at least a day ahead" in `AnnouncementsPage` in `apps/web/src/app/(terminal)/announcements/page.tsx` (the section labelled by `budget-title`), while the figure is `FEE_CHANGE_LEAD_SECONDS` (`FEE_CHANGE_LEAD_DEFAULT_SECONDS` in `apps/api/src/env.ts` default `24 * 60 * 60`, the top-level `vars` and `env.devnet.vars` of `apps/api/wrangler.jsonc` "86400", `tools/stack/src/index.ts` `const feeChangeLeadSeconds = 3;`).
- The revenue kinds: `REVENUE_KINDS` in `apps/api/src/fees/budget.ts`; prose in ADR 0019 and `docs/agents/settled.md`.
  The comment on `kind` of `ledgerEntries` in `packages/db/src/schema.ts` listed them among 19 kinds until 2026-12-10, and now names the contract's `LedgerKind` as the one list (issue #53 of this repository).
- The spending kinds: `SPENT_KINDS` in `apps/api/src/fees/budget.ts`; the same literals owned elsewhere, `LIQUIDITY_KIND` in `apps/api/src/burn/kinds.ts`, `REBATE_KIND` in `apps/api/src/rebates/engine.ts`, and the `kind` parameter `"burn" | "flywheel"` of `recordBurn` in `apps/api/src/burn/decode.ts`.
- The docs called the map `SPENT_KIND` (ADR 0021 and `docs/agents/settled.md`); the code's name is `SPENT_KINDS`.
  Corrected on 2026-12-10 (issue #53 of this repository): `settled.md` in place, the ADR by a dated note under its status.

## History

- Before 2026-11-09: two settings, `BURN_SHARE_BPS` and `FLYWHEEL_SHARE_BPS`, divided the revenue, with the treasury taking the rest (ADR 0006).
- 2026-10-08: stoker#85 (PR stoker#87) took the Creators' share out of what the budgets divide (`docs/agents/history.md` notes the devnet Burn's early October burns predate it).
- 2026-11-09: stoker#187, PR stoker#189 (commit 20e1834b), ADR 0019, migration `0025_budget_table`: one table, versions announced ahead, budgets by period.
- 2026-11-12: stoker#196 (PR stoker#198) adds `rebate` as the `rebates` row's spending kind and the owed-rebates rule in `reservedLamports`.
- 2026-11-13: Row-Level Security enabled on `budget_tables` by migration `0030_row_level_security` (stoker#201, merged as PR stoker#204).
- 2026-11-14: stoker#184 (PR stoker#206, commit 594155ee) adds `burn_liquidity` and `flywheel_liquidity` as spending kinds.
- 2026-11-28: stoker#254 (PR stoker#293, commit b855e65a) makes the net and the rows per chain (`chainNets`, the `chain` argument, `EVM_SPENT_KINDS`, `burn_carry`).
- 2026-12-10: this record written for issue #23 of this repository, from the code as copied at 2a3ec870: Solana on LaunchLab and CPMM, nothing of it moved to Meteora yet.
