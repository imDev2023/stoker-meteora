# Volume Rebates

- In one line: A trader earns back part of the Platform Fees their trades paid, week by week, in SOL, with nothing to claim.
- Venue: Any: reads indexed trades

## What it does

A trader earns back part of the Platform Fees their trades paid, week by week, in SOL, with nothing to claim.
The money is the Budget Table's `rebates` row, so the program gives nothing while that row's share is 0, which it is in version 1.

In order:

1. The operator announces a Budget Table version that gives the `rebates` row a share (`POST /v1/operator/budget-table`).
   Trades earn from the moment that version takes effect until a later version takes the share away.
2. A trade belongs to the Rebate Week its block time falls in.
   A Rebate Week is a UTC week, Monday 00:00 to the next Monday, counted from 1970-01-05.
3. Every indexed Solana trade of a coin launched here counts, on the curve and in the pool, a buy or a sell, by the Platform Fee it paid in the coin's Quote Asset.
   On the curve that is LaunchLab's Platform Fee, and in the pool it is the whole pool creator fee the trade paid (`platformFee: e.creatorFee` in the Indexer).
4. The platform's own wallets earn nothing: the operations wallet, the `PLATFORM_ADMIN` wallet and the Treasury when one is set.
5. The job `rebates` runs on the Fee Collector's cron, right after the Fee Collector and the Creator Forward.
   It first settles payments an earlier run left in flight, then settles every week that has ended and is not settled yet (oldest first, at most 8 a run), then pays.
6. A week is over once both the wall clock and the chain's clock have passed its end (`clock` is the smaller of the two).
   On a run in which the chain gives no block time no week is settled, and the log says so (#89): a week settled early would leave its last trades out for good.
   The week the API shows as being traded is the one that same clock is in, so it holds the trades being made now.
   When the chain gives no time that read falls back to the wall clock, and the log says so.
7. A week's budget is what the `rebates` row has left (`budgets(...).rows.rebates.available`) less the Volume Rebates already given and not yet paid (`rebatesOwed`).
8. A week's fees are summed per wallet and per Quote Asset and valued in SOL at the Quote Registry's latest prices; an asset without a price counts for nothing.
9. The cap is the largest share the row had in force during the week, applied to the week's fees.
   The pot is the budget, or the cap's part of the fees where that is less.
10. A wallet's Volume Rebate is `pot * its fees / the week's fees`, rounded down to the lamport.
    A rebate of 0 lamports is not written.
11. The week (`rebate_weeks`) and its rebates (`rebates`) are written in one database transaction.
    A week with earning time and no trades is still a `rebate_weeks` row, with nothing given.
12. A wallet is paid once its waiting rebates together reach the minimum payout, all of them in one SOL transfer from the operations wallet.
    Up to 8 wallets share one transaction, the largest sums first, at most 400 wallets a run.
13. Before a payment is sent its rebates are marked `sending` with the transaction's signature and last valid block height.
    A landed payment is written to the Ledger first, one `rebate` entry per wallet, and its rebates are then marked `paid`.
    A payment that fails or expires puts its rebates back to `waiting`.
14. A payment is not sent when it would leave the operations wallet under 0.01 SOL (`FEE_RESERVE_LAMPORTS`); the run then fails with its summary, which raises the operator's alert.
15. A rebate under the minimum waits for as long as its wallet earns no more, and is never taken back.
16. A trade the Indexer records after its week was settled earns nothing (ADR 0021, Consequences).

What a visitor sees:

- `GET /v1/rebates`: the program (share in force, any announced change, week length, minimum payout, the week being traded as it would be settled now, paid and waiting totals) and the latest 52 settled weeks.
- `GET /v1/wallets/:address/rebates`: a wallet's waiting and paid totals, its fees and estimate for the week being traded, and its latest 52 rebates with status and payment.
- `GET /v1/ledger?kind=rebate`: every payment.
- The Rewards page (`/rewards`) shows the program in words, the connected wallet's rebates and the settled weeks, with no percentage on it.
- The Fees page (`/fees`) shows the row's share, the week's length, the cap in words and the minimum payout.

The EVM counterpart, briefly (`apps/api/src/chains/evm/rebates.ts`, job `evm-rebates`, same cron, after Solana's):

- Each EVM chain settles its own weeks from its own trades and from the `rebates` row of that chain's own net (`budgets(db, clock, c.chain)`), reusing `dueWeeks`, `earningSpans`, `weekIndex` and `weekStart` from Solana's engine.
- The pot is computed in lamports' worth, and each rebate is turned into the chain's native asset at the settlement's price (`evm_rebate_weeks.price_sol`).
- A week waits until the chain's Indexer has read through its end, and until the native asset has a price.
- The Keeper's key pays, one transfer per wallet, at most 100 a run, never under the Keeper's least balance, and only under the Keeper's lease.
- A wallet whose code refuses the transfer is skipped and rests (`evm_payment_refusals`), and the wallets after it are paid.
- The excluded wallets are our contracts, the Admin and the Keeper.
- No endpoint reads `evm_rebate_weeks` or `evm_rebates`: `GET /v1/rebates?chain=` of an EVM chain lists no weeks, and `GET /v1/wallets/:address/rebates` refuses an address that is not a Solana public key with 400.
  An EVM trader's rebates therefore show only as `rebate` entries on the Ledger and as the row's spending on `GET /v1/budgets?chain=`.

### On Meteora (ADR 0031, #12)

A trade earns by the Platform Fee it paid, which is the trade's own indexed figure: on Meteora what the platform collects of it, four fifths of a curve trade's fee and the part of a pool trade's fee its locked position can claim.
Nothing in the rebates' code names a venue.

## The rule it follows

- ADR 0021, `docs/adr/0021-volume-rebates.md`, accepted by the owner on 2026-11-12 (stoker#196).
- The owner's seven answers of 2026-11-12: every trade earns; a share of the period's pot by fees paid; a UTC week from Monday; paid in SOL; a 0.01 SOL minimum under which a share waits; no wallet list against wash trading beyond the platform's own wallets and a cap; the first share to propose is 10% taken from the Burn (Burn 50, Flywheel 5, rebates 10, treasury 35), announced by the operator.
- Three calls the building session made and told the owner, the owner's to overrule (`docs/agents/settled.md`, "Rewards and budgets"): the cap is the row's own share of the fees paid; a trade earns only while the row has a share in force; the admin wallet earns nothing beside the operations wallet and the Treasury.
- ADR 0019 is the rule above it: the row is one of the three trader programs, which take 2000 basis points together at most.
- The EVM counterpart follows ADR 0030 and stoker#254.
- Fee figures (owner, 2026-10-30): the Fees page is the only page with a percentage, so the Rewards page says the program in words.
- On Meteora, ADR 0031 (Solana on Meteora, accepted by the owner on 2026-12-09, not built): the rule is unchanged; a trade earns by the Platform Fee it paid on that venue, which is what the platform collects after Meteora's 20% (issue #12 of this repository).

## Settings

| Setting | Home | Value today | Who changes it |
| --- | --- | --- | --- |
| The `rebates` row's share | `budget_tables.rebates_bps`, one row per Budget Table version | 0 in version 1, the only version the repository seeds | The operator, by announcing a version; lead time applies |
| Ceiling on the share | `TRADER_PROGRAMS_MAX_BPS` in `packages/contract/src/budget.ts` | 2000, together with `referrals` and `integrators` | The owner, by an amendment of ADR 0019, then a code change |
| Rebate Week length | `REBATE_WEEK_SECONDS`, default `REBATE_WEEK_DEFAULT_SECONDS` in `apps/api/src/env.ts` | 604800 (`7 * 86_400`); not set in `apps/api/wrangler.jsonc`; 30 on the backend test stack, 60 on the UI test stack; mainnet refuses any other value | Nobody on a live deployment; a test stack's options |
| Week grid anchor | `GRID_ANCHOR_MS` in `apps/api/src/rebates/engine.ts` | `4 * 86_400_000` (1970-01-05 00:00 UTC, a Monday) | A code change; it would move every week's bounds |
| Minimum payout | `REBATE_MIN_LAMPORTS`, default `REBATE_MIN_DEFAULT_LAMPORTS` in `apps/api/src/env.ts` | Default 10000000 (0.01 SOL); `apps/api/wrangler.jsonc` top level "10000000", devnet "1000000"; test stack "1000000" | The operator, by a deploy variable |
| Floor of the minimum | `EMPTY_ACCOUNT_RENT_LAMPORTS` in `apps/api/src/env.ts` | 890880 | Not a choice: Solana's rent for an empty account |
| The cap | Derived in `planWeek`: the largest `rebates_bps` in force during the week | No setting of its own | Follows the share |
| Schedule | Cron in `apps/api/wrangler.jsonc`, matched by `CRONS.feeCollector` in `apps/api/src/index.ts` | `15 * * * *`, after `fee-collector` and `creator-forward` | A deploy |
| Paying key | Worker secret `OPERATIONS_KEY` (the operations wallet) | Set per deployment, never in the repository | The owner |
| Wallets that earn nothing | `platformWallets` in `apps/api/src/rebates/engine.ts`: the operations wallet, `PLATFORM_ADMIN`, `TREASURY_WALLET` when set | `PLATFORM_ADMIN` and `TREASURY_WALLET` are empty strings in `apps/api/wrangler.jsonc` | A deploy variable; the list itself is code |
| SOL kept back for network fees | `FEE_RESERVE_LAMPORTS` in `apps/api/src/rebates/engine.ts` | 10000000 | Code |
| Transfers per payment transaction | `PAYMENT_BATCH` in `apps/api/src/rebates/engine.ts` | 8 | Code |
| Weeks settled per run | `WEEKS_PER_RUN` in `apps/api/src/rebates/engine.ts` | 8 | Code |
| Wallets paid per run | Default of `maxWallets` in `runRebates`, and of the `maxWallets` query on the manual job | 400 | Code, or the operator per manual run |
| Rebates written per statement | `INSERT_CHUNK` in `apps/api/src/rebates/engine.ts` | 500 | Code |
| Reads of a landed payment before it is left for the next run | `LANDED_READS` and `POLL_MS` in `apps/api/src/rebates/engine.ts` | 8 reads, 400 ms apart | Code |
| Rows per page on both read routes | `PAGE` in `apps/api/src/routes/rebates.ts` | 52 | Code |
| Prices | `quote_assets.price_sol`, written by the Quote Registry refresh | Live data | The Quote Registry job |
| Web refresh of the wallet panel | `REFRESH_MS` in `apps/web/src/components/YourRebates.tsx` | 30000 | Code |
| EVM: weeks per run | `WEEKS_PER_RUN` in `apps/api/src/chains/evm/rebates.ts` | 8 | Code |
| EVM: wallets paid per run | `MAX_PAYMENTS` in `apps/api/src/chains/evm/rebates.ts` | 100 | Code |
| EVM: the Keeper's least balance | `keeperMinBalance` of a deployment in `EVM_DEPLOYMENTS`, default in `keeperMinBalanceOf` | Default 0.01 of the native asset (`10n ** (decimals - 2)`); not set in the devnet `EVM_DEPLOYMENTS` | The operator, by the deployment's JSON |
| EVM: which block's clock ends a week | `paysAtSafe` in the chain profile, `packages/evm/src/chains.ts` | true for the profile `ROBINHOOD_CHAIN` | Code |
| EVM: paying key | The Keeper's key, a Worker secret per chain (the comment in `apps/api/wrangler.jsonc` names `ROBINHOOD_KEEPER_KEY`) | Set per deployment, never in the repository | The owner |

## Where the code lives

- The owner is `apps/api/src/rebates/engine.ts`.
- The clock it counts weeks on: `chainNow` in `apps/api/src/chainClock.ts`.
- Its interface: `runRebates(deps, maxWallets)`, `currentWeek(db, cfg, operations, now)`, `earningSpans(inEffect)`, `dueWeeks(spans, lastSettled, nowMs, weekMs, limit)`, `weekIndex`, `weekStart`, `platformWallets(cfg, operations)`, `REBATE_KIND`, and the types `RebateDeps`, `WeekPlan`, `RebatesSummary`.
- `apps/api/src/rebates/owed.ts` exports `rebatesOwed(db)`, kept apart so that `apps/api/src/fees/budget.ts` can read it for the sweep.

- Used by:

- Cron and manual job: `apps/api/src/index.ts` (job `rebates` on `CRONS.feeCollector`; `POST /v1/operator/jobs/rebates`, with `?maxWallets=`).
- Read routes: `apps/api/src/routes/rebates.ts` (`GET /v1/rebates`, `GET /v1/wallets/:address/rebates`).
- Contract: `packages/contract/src/rebates.ts` (`RebatesPage`, `RebateProgram`, `RebateWeek`, `CurrentRebateWeek`, `WalletRebates`, `WalletRebate`, `RebateStatus`).
- Tables: `rebate_weeks` and `rebates` in `packages/db/src/schema.ts`, created by `packages/db/migrations/0028_rebates.sql`; `rebates.chain` added by `packages/db/migrations/0035_chains.sql`.
- The Ledger: kind `rebate` in `ledger_entries`, which `SPENT_KINDS` in `apps/api/src/fees/budget.ts` counts as the row's spending.
- The sweep: `reservedLamports` in `apps/api/src/fees/budget.ts`, called by `apps/api/src/fees/collector.ts`, leaves the row's remainder (or what is owed, if larger) in the operations wallet.
- Valuation: `quotePrices` and `lamportsWorth` in `apps/api/src/fees/value.ts`.
- Settings: `apps/api/src/env.ts` and `apps/api/wrangler.jsonc`.
- Pages: `apps/web/src/components/VolumeRebates.tsx` and `apps/web/src/components/YourRebates.tsx`, shown by `apps/web/src/app/(terminal)/rewards/page.tsx`; the figures in `apps/web/src/app/(terminal)/fees/page.tsx`; helpers in `apps/web/src/lib/rebates.ts`; fetchers `getRebates` and `getWalletRebates` in `apps/web/src/lib/api.ts`; the Ledger label in `apps/web/src/components/LedgerList.tsx`; the "Run rebates now" button comes from the `JOBS` list in `apps/web/src/components/OperatorView.tsx`; the API reference rows in `apps/web/src/app/(terminal)/api/reference.tsx`.
- EVM: `apps/api/src/chains/evm/rebates.ts` (`runEvmRebates`), tables `evm_rebate_weeks` and `evm_rebates` (`packages/db/migrations/0037_evm_jobs.sql`), `apps/api/src/chains/evm/refusals.ts`, `apps/api/src/chains/evm/sender.ts`, `apps/api/src/chains/evm/keeper.ts` (`keeperMinBalanceOf`, `perChain`).
- Test stack: `tools/stack/src/index.ts` (`rebateWeekSeconds` option, `REBATE_MIN_LAMPORTS`).
- Runbook: section 17 of `docs/runbooks/mainnet.md`.

Since #12 the week's arithmetic has one copy, in `apps/api/src/rebates/engine.ts`: `earningIn` (the stretches of a week in which trades earn, and the cap), `rebateBudget` (what the row can give) and `weekPot` (the pot and each trader's part).
Solana's `planWeek` and an EVM chain's `settleWeek` in `apps/api/src/chains/evm/rebates.ts` both call them; the EVM side then turns each part into its native asset.

## What guards it

Backend, `tests/backend/src/rebates.test.ts` (a Rebate Week is 30 seconds there; every trade in the file is a curve buy of a coin paired with SOL):

- "are published, and a trade earns nothing while the row has no share": `GET /v1/rebates` answers share 0, no upcoming, the stack's week length and minimum, and `current: null`; a buy made while the share is 0, then a collection and a run, leaves the wallet with no rebates; a bad address answers 400; the manual job without the operator's credential answers 401.
- "split a week's budget by the fees each trader paid, under the cap, and pay what reaches the minimum": an announced share shows as `upcoming`; the week being traded sums the fees without the operations wallet's own trade; a run before the week's end settles nothing; after it the week's budget is the row's remainder less what waits, the pot is the smaller of budget and cap, each rebate is `pot * fee / fees`; the larger rebate lands as exactly that many lamports, with one `rebate` Ledger entry from the operations wallet in wrapped SOL, and raises the row's `spentLamports` by the same; the smaller one stays `waiting`; the operations wallet and a wallet that traded before the share have no rebates; a second run gives and pays nothing twice.
- "keep a rebate under the minimum waiting, and pay it with a later week's in one transfer": the second week's budget leaves out the rebate still waiting; both weeks' rebates leave in one transfer under one signature as one Ledger entry; after a version takes the share away a later trade earns nothing.

Backend, `tests/backend/src/mainnet-day-lengths.test.ts`:

- On a mainnet configuration the API refuses a `REBATE_WEEK_SECONDS` other than a UTC week, and starts with 604800 written out.

Backend, `tests/backend/src/config.test.ts`:

- "refuses a rebate minimum under what an empty wallet can hold: one such rebate could never land, and would fail the rebates of every wallet in its transaction": the API refuses `REBATE_MIN_LAMPORTS` at 890879 and starts at 890880 (#76, which asked whether a rebate can meet a wallet that cannot take it: this floor is why it cannot).

Backend, `tests/backend/src/evm-ladder-rebates.test.ts` (skipped unless the stack has a fork and `ROBINHOOD_RPC_URL`, so it does not run in CI):

- "a Rebate Week with trades on both families pays each trader on the chain of their trades": a week is not settled before the chain's Indexer has read through its end; a wallet that refuses ether waits while the others are paid; the Solana trader's entry is on `solana`; the EVM trader's one entry is on `robinhood`, in the native asset, from the Keeper, and the wallet's balance rose by exactly that amount; the row's spending on `GET /v1/budgets?chain=robinhood` is above zero; a second run settles and pays nothing.

Backend, others:

- `tests/backend/src/evm-robustness.test.ts`, "every Solana job succeeds with EVM coins on the board, whatever the order of the files": `GET /v1/rebates` answers 200 with EVM coins on the board (the job itself is deliberately not run there).
- `tests/backend/src/fee-collector.test.ts`, "moves the operations wallet's SOL above its float to the treasury once it holds more than the threshold": the sweep leaves every row's `availableLamports` behind.

UI (darwin only, never in CI):

- `tests/ui/src/rewards.spec.ts`, "a Rebate Week is announced, traded, settled and paid, and its trader sees every step": the Rewards page's four states (idle, announced, running, then a settled week), no "%" in the section, the connected wallet's figures, the operator's "Run rebates now" button, the Ledger row on `/revenue`, the Fees page row showing the share and "never more than the row's own share of the fees the trader paid (20% of them now)", and four screenshots `rebates-settled-*`.
- `tests/ui/src/rewards.spec.ts`, "a rebate under the minimum payout waits, and its wallet is told what it waits for": the waiting wallet sees "Waiting for the minimum" and the minimum in SOL.
- `tests/ui/src/empty.spec.ts`, "the rewards page says Volume Rebates begin once their share is announced": the idle card, no wallet panel, no weeks, no "%".
- `tests/ui/src/pages.spec.ts`, "the Fees page lists every fee from the platform facts, and the landing's footer leads to it": the row's copy while the share is 0, the week's length from the API, the minimum from the API.
- `tests/ui/src/pages.spec.ts`, "the API page is the whole reference, answered live, and the header and footer link to it": both reads and the job are in the reference.

Backend, `tests/backend/src/chain-clock.test.ts`, on an API whose chain is dated a minute behind the wall clock, two of the stack's weeks:

- "shows the Rebate Week being traded as the one the chain is in, and settles no week while the chain gives no time": a trade just made is in the week `GET /v1/rebates` and its wallet's page show, though by the wall clock that week is over; a run with no block time settles nothing while weeks are due, and the next one settles them.

Promises with no test:

- A pool trade earns: not tested (every trade in `tests/backend/src/rebates.test.ts` asserts `venue` is `curve`).
- A sell earns: not tested (only buys).
- Fees paid in a Quote Asset other than SOL are valued at the Quote Registry's price, and an unpriced asset counts for nothing: not tested.
- The Treasury and the admin wallet earn nothing: not tested (only the operations wallet is).
- A week where the cap, not the budget, is the smaller: not tested as such (the test computes the smaller of the two and does not assert which binds).
- A week that spans two versions takes the largest share as its cap and counts only the earning time: not tested.
- Recovery of a payment left `sending` (`settlePayments`: landed, failed, expired): not tested.
- A batch the node refuses is sent again wallet by wallet: not tested.
- Too little SOL in the operations wallet stops the payments and fails the run: not tested.
- `maxWallets` and the 8-wallet batch: not tested (no test pays more than one wallet in a run).
- More than one week settled in one run after an outage (`WEEKS_PER_RUN`): not tested.
- A trade indexed after its week was settled earns nothing: not tested.

On Meteora (#12), `tests/backend/src/meteora-rebates.test.ts`: a curve buy, a curve sell and a pool trade each earn by the Platform Fee they paid; trades by the admin wallet, the treasury and the operations wallet earn nothing; and a payment an earlier run left `sending` that had landed is recorded once and never paid again.
`tests/backend/src/meteora-fees-quotes.test.ts` holds a fee paid in another Quote Asset: a USDC trade counts in the week by its worth in SOL at the registry's price, and a trade in an asset without a price counts for nothing.

## How to change it

Start the program, change its share, or stop it:

1. Announce a Budget Table version with the new `rebates` share (runbook section 17 gives the command), with `effectiveAt` at least `FEE_CHANGE_LEAD_SECONDS` ahead and after every earlier version.
2. Pick a Monday 00:00 UTC, so the first week is a whole one.
3. A version with `rebates: 0` stops the program; rebates already given are still paid, and what the row was allotted and did not give stays in the operations wallet until a later version gives the row a share again.
4. There is no faster switch: the job has no "off" flag, and it does nothing while no version in effect has a share.

Change the minimum payout:

1. Set `REBATE_MIN_LAMPORTS` in `apps/api/wrangler.jsonc` for the environment and deploy.
2. Lowering it pays everything waiting above the new minimum on the next run.
3. It can never be under 890880 lamports; `config()` throws.
4. The pages read it from `GET /v1/rebates`, so no copy needs editing.

Change the week's length:

1. It is fixed by ADR 0021, and mainnet refuses any `REBATE_WEEK_SECONDS` other than 604800, so this is a new decision of the owner's and an ADR change first.
2. Settled weeks are keyed by `week_start`; `dueWeeks` finds the next week from the latest `week_start` and the current length, so changing the length on a database that already has weeks would re-grid them (overlap or gaps).
   No migration path for that was found.
3. `apps/web/src/lib/rebates.ts` keeps its own `UTC_WEEK_SECONDS` to decide the wording, and would need the same change.

Change who earns or how the pot is split:

1. `planWeek` in `apps/api/src/rebates/engine.ts` is the one place for Solana.
2. `settleWeek` in `apps/api/src/chains/evm/rebates.ts` repeats the same arithmetic for EVM chains and must be changed with it.
3. `currentWeek` uses `planWeek`, so the pages' estimates follow.

What depends on it:

- `reservedLamports` in `apps/api/src/fees/budget.ts` (the sweep) and `budgets()` (the row's spending) read `rebates` and the Ledger's `rebate` kind.
- The valuation of a pool trade's fee as Quote Asset relies on the launch shape charging the pool creator fee on the Quote Asset (`ammFeeOn: "QuoteToken"` in `packages/chain/src/shape.ts`).
- Every Solana query filters `trades.chain = 'solana'` (`docs/agents/traps/api-jobs.md`); a new filter must say its chain.
- `tests/backend/src/rebates.test.ts` and `tests/backend/src/budget-table.test.ts` both announce versions on the shared stack, in either order, and neither may move the `burn` or `flywheel` share (`docs/agents/traps/backend-tests.md`).

What cannot be changed:

- A settled week and a rebate already written: nothing re-settles a week, and a late trade earns nothing.
- A Ledger entry: `ledger_entries` is append-only in Postgres (a trigger in `packages/db/migrations/0007_fee_ledger.sql`).
- A rebate already given is never taken back or returned to the row (ADR 0021).

Hazards from the traps:

- A job summary is stored as JSON: never put a `bigint` in `RebatesSummary` (`docs/agents/traps/api-jobs.md`).
- A Drizzle `sql` template with a `Date` parameter fails; pass `toISOString()` and cast (`docs/agents/traps/api-jobs.md`).
- An EVM payment whose receipt cannot be read is still pending, never dropped; the review of stoker#293 found a rebate paid twice that way (`docs/agents/traps/api-jobs.md`).
- The `current` week on both read routes sums the week's trades on every request; it is the first thing to cache if the Rewards page is slow (ADR 0021).

### Repeated figures (hazards)

- The week's length, 604800 seconds: `REBATE_WEEK_DEFAULT_SECONDS = 7 * 86_400` in `apps/api/src/env.ts`; `const UTC_WEEK_SECONDS = 7 * 86_400;` in `apps/web/src/lib/rebates.ts`; `opts.rebateWeekSeconds ?? 7 * 86_400` in `startStack` in `tools/stack/src/index.ts`; comments saying "604,800" above `rebateWeekSeconds` in `Config` in `apps/api/src/env.ts` and above `weekSeconds` in `RebateProgram` in `packages/contract/src/rebates.ts`.
- The week grid's anchor: `const GRID_ANCHOR_MS = 4 * 86_400_000;` in `apps/api/src/rebates/engine.ts`; `tests/backend/src/rebates.test.ts`, `tests/backend/src/evm-ladder-rebates.test.ts` and `tests/ui/src/rewards.spec.ts`, each `const ANCHOR = 4 * 86_400_000;`.
- The minimum payout, 0.01 SOL: `REBATE_MIN_DEFAULT_LAMPORTS = 10_000_000n` in `apps/api/src/env.ts`; `"REBATE_MIN_LAMPORTS": "10000000"` in the top-level `vars` of `apps/api/wrangler.jsonc`; a different value on devnet, `REBATE_MIN_LAMPORTS` in `env.devnet.vars` of `apps/api/wrangler.jsonc` (`"1000000"`), and on the test stack, `REBATE_MIN_LAMPORTS` in `tools/stack/src/index.ts` (`"1000000"`); prose "0.01 SOL" in ADR 0021, `docs/agents/settled.md` and `CLAUDE.md`.
- The empty-account rent, 890880: `EMPTY_ACCOUNT_RENT_LAMPORTS` in `apps/api/src/env.ts`; prose in ADR 0021 ("890,880 lamports") and runbook section 17 ("890880").
- Wallets per run, 400: `maxWallets = 400` in `runRebates` in `apps/api/src/rebates/engine.ts` and `c.req.query("maxWallets") ?? 400` in the `/v1/operator/jobs/rebates` handler in `apps/api/src/index.ts`.
- Weeks per run, 8: `WEEKS_PER_RUN` in `apps/api/src/rebates/engine.ts` and `WEEKS_PER_RUN` in `apps/api/src/chains/evm/rebates.ts`.
- The Ledger kind: `REBATE_KIND = "rebate"` in `apps/api/src/rebates/engine.ts`; the literal `"rebate"` again in `SPENT_KINDS` and `EVM_SPENT_KINDS` in `apps/api/src/fees/budget.ts` and in `settleOne` in `apps/api/src/chains/evm/rebates.ts` (`kind: "rebate"`); `KIND` in `apps/web/src/components/LedgerList.tsx` (`rebate: "Volume Rebate paid to a trader"`).
- The cron: `triggers` at the top level and in `env.devnet` of `apps/api/wrangler.jsonc`, `CRONS` in `apps/api/src/index.ts` and `FEE_COLLECTOR_CRON` in `tools/stack/src/index.ts`, each `15 * * * *`.
- The pot arithmetic: `planWeek` in `apps/api/src/rebates/engine.ts` (from `const cap` to `plan.shares`) and again in `settleWeek` in `apps/api/src/chains/evm/rebates.ts` (from `const cap` to `const shares`).
- Copy that states a duration the code holds as a setting: "A share is announced at least a day ahead" and "A new share would be announced at least a day ahead" in `VolumeRebates` in `apps/web/src/components/VolumeRebates.tsx` (the lead is `FEE_CHANGE_LEAD_SECONDS`); "within about an hour of its end", twice in `VolumeRebates` in `apps/web/src/components/VolumeRebates.tsx` (the cron).
- The test share, 2000: `SHARE_BPS` in `tests/backend/src/rebates.test.ts`, `WITH_REBATES` in `tests/backend/src/evm-ladder-rebates.test.ts` (`rebates: 2000`) and `SHARE_BPS` in `tests/ui/src/rewards.spec.ts` sit exactly at `TRADER_PROGRAMS_MAX_BPS`, so lowering the ceiling breaks all three.
- The owner's first share to announce, 10% from the Burn: prose only (ADR 0021, `docs/agents/settled.md`, runbook sections 14 and 17 with `"burn":5000 ... "rebates":1000`); no code constant was found (searched `rebates: 1000` and `"rebates":1000` under the `apps`, `packages` and `tools` folders with no hit; `tests/backend/src/budget-table.test.ts` announces a share of 1000, taken from the treasury).

### Docs and copy that disagree with the code

This record changed none of them, and each is named on issue #23 of this repository.

- `docs/adr/0021-volume-rebates.md`, under "Waiting and paying", names the map `SPENT_KIND`, and `docs/agents/settled.md`, under "Rewards and budgets" (the sentence that starts "A program built later"), did; in `apps/api/src/fees/budget.ts` it is `SPENT_KINDS`.
  Corrected on 2026-12-10 (issue #53 of this repository): `settled.md` in place, the ADR by a dated note under its status.
- `WalletRebate` in `packages/contract/src/rebates.ts` carries a `chain`, but no endpoint reads `evm_rebates`, and the wallet route refuses an EVM address with 400.

## History

- 2026-11-09: the `rebates` row exists at 0% in the Budget Table (stoker#187, PR stoker#189, ADR 0019).
- 2026-11-12: the owner's seven answers on stoker#196; built the same day as PR stoker#198 (commit 4bfff7ef), ADR 0021, migration `0028_rebates`.
- 2026-11-25 to 2026-11-27: stoker#252 (PR stoker#272, commit d6f5631e) adds `chain` to `rebates` (migration `0035_chains`) and scopes Solana's queries to `chain = 'solana'`.
- 2026-11-28: stoker#254 (PR stoker#293, commit b855e65a) adds the EVM counterpart, the `evm-rebates` job and migration `0037_evm_jobs`; its review fixed a rebate that could be paid twice and a refusing wallet that stopped a chain's rebates.
- 2026-12-09: as copied into this repository, no Budget Table version with a share for the row is seeded or recorded as announced in the repository; `docs/agents/history.md` says the program "pays nothing until the operator announces a Budget Table version with a share for the row".
- 2026-12-10: this record written for issue #23 of this repository, from the code as copied at 2a3ec870: Solana on LaunchLab and CPMM, nothing of it moved to Meteora yet.
- 2026-12-10, #12: one copy of the week's pot arithmetic for Solana and the EVM chains (`weekPot`); a test on DBC and DAMM v2 trades.
- 2026-12-10, #76: a test for the floor of `REBATE_MIN_LAMPORTS`, the reason a rebate never meets a wallet that cannot take it; no code changed.
- 2026-12-17, #89: the week shown as being traded is the chain's, where it was the server's, and a run with no block time settles no week, where it fell back to the server's clock without a word.
