# The Ledger

- In one line: The append-only public record of every movement of platform revenue, each tied to its transaction.
- Venue: Any: every venue's jobs write to it

## What it does

The Ledger is the append-only public record of every movement of platform revenue, each tied to its transaction, with Creator Forwards, Holder Dividends, Creator Buybacks, Burns, Flywheel buys, Volume Rebates, Reward Sales, Reward Burns, liquidity additions and the cost of Permanent Metadata on it too.
It is one table, `ledger_entries`, with one row per movement, keyed by the transaction's signature and a position (`event_index`).
A Postgres trigger rejects UPDATE, DELETE and TRUNCATE on the table, so a wrong entry is fixed with a new one.
Anyone can read it: `GET /v1/ledger` pages it newest first, `GET /v1/launches/:mint/ledger` pages one coin's entries, and `GET /v1/revenue` gives totals per chain and asset, daily totals for the latest 90 days with revenue, and the Platform Net.
The Stats page at `/revenue` shows the totals and the Ledger entry by entry, 25 at a time, each entry linking to its transaction on the explorer.

What an entry holds: the chain, the signature (a transaction hash on an EVM chain), the index, the kind, the asset (SOL as the wrapped SOL mint) with its decimals, the raw amount, a source, a destination, the Launch it belongs to when there is one, the slot (the block number on an EVM chain), the block time, and the moment it was recorded.

Every kind, and the module that writes it:

| Kind | Chain | Writer | Indexes and meaning |
| --- | --- | --- | --- |
| `platform_fee` | Solana | `recordRevenue` in `apps/api/src/fees/ledger.ts`, from the venue's `Venue.decodeRevenue` (LaunchLab's wraps `decodeRevenue` in `packages/chain/src/revenue.ts`), called by the Fee Collector's `settle` | One per claim of a Platform Fee vault; source the vault, destination the Operations Wallet, no Launch |
| `pool_fee` | Solana | Same | A graduated pool's creator fee, per token paid; source the pool, with the Launch |
| `fee_key` | Solana | Same | A locked position's LP fees, in both of the pool's tokens; source the pool, with the Launch |
| `sweep` | Solana | Same | What left the Operations Wallet for the Treasury, per asset |
| `creator_forward` | Solana | `settle` in `apps/api/src/fees/forward.ts` | Index 0; Operations Wallet to the Creator; no Launch |
| `graduation_fee` | Solana | `withholdGraduationFees` in `apps/api/src/fees/graduationFee.ts` | Index 1000 and up on the graduation's own signature; nothing moves |
| `burn`, `flywheel` | Solana | `recordBurn` in `apps/api/src/burn/decode.ts`, called from `apps/api/src/burn/engine.ts` | Index 0 the SOL spent, index 1 the coins destroyed |
| `burn_liquidity`, `flywheel_liquidity` | Solana | `recordAddition` in `apps/api/src/burn/liquidity.ts` | Index 0 the SOL into the pool, index 1 the coins into the locked position |
| `arweave_top_up` | Solana | `apps/api/src/metadata.ts` | Index 0 on the transfer's own signature; SOL to ArDrive Turbo |
| `metadata_upload` | Solana | `apps/api/src/metadata.ts` | Index 900 (image) and 901 (metadata JSON) on the launch transaction; credits spent, no SOL moves |
| `launch_config` | Solana | `ensureConfig` in `apps/api/src/venues/meteora/configs.ts` | Index 0 on the transaction that created a launch config on Meteora; what it took from the operations wallet, rent and fee, with the config as destination |
| `reward_sale` | Solana | `apps/api/src/rewards/sales.ts` | Index 0 the coins sold, index 1 the Quote Asset received (the holders' pot) |
| `holder_dividend` | Solana | `apps/api/src/rewards/engine.ts` | Index 0 per payout transaction of an earnings round; destination the coin's mint |
| `creator_burn`, `creator_liquidity` | Solana | `settle` in `apps/api/src/fees/rules/buyback.ts` | Index 0 the Quote Asset spent, index 1 the coins burned or added |
| `rebate` | Solana and EVM | `apps/api/src/rebates/engine.ts` (Solana, one entry per wallet a payment paid) and `apps/api/src/chains/evm/rebates.ts` (EVM, index 0) | Operations Wallet or Keeper to the trader |
| `reward_burn` | Solana and EVM | `recordRewardBurn` in `apps/api/src/rewards/burns.ts` (Solana, index 0) and `writeBooks` in `apps/api/src/chains/evm/books.ts` (EVM) | Coins of a harvested Reward Tax burned |
| `reward_liquidity` | Solana | `recordAddition` in `apps/api/src/rewards/liquidity.ts` | Index 0 the coins sold, 1 the coins added, 2 the Quote Asset added; a Stoke Launch's additions use the same kind |
| `burn_carry` | EVM and Solana | `recordCarry` in `apps/api/src/routes/evm.ts` (`POST /v1/operator/burn-carries`) | One entry on the EVM chain and one on Solana, each index 0 |
| `platform_fee` (EVM), `creator_credit`, `referrer_fee` | EVM | `creditEntries` in `apps/api/src/chains/evm/books.ts` | A Payout Call's payment split; index is the log's index times 100 plus a counter |
| `support_liquidity`, `funded_liquidity`, `funded_burn`, `burn_funded`, `support_funded`, `earnings_applied` | EVM | `writeBooks` in `apps/api/src/chains/evm/books.ts` | From the Tax Vault's and the Destinations' events |
| `reward_claim`, `dividend_claim` | EVM | `recordClaim` in `apps/api/src/chains/evm/roots.ts` | A holder paid by the Distributor |

What is revenue and what is not:

- Revenue is exactly three kinds: `platform_fee`, `pool_fee` and `fee_key` (`REVENUE_KINDS`).
  `GET /v1/revenue` sums only these into `total`, and only assets with something collected appear in `totals`.
- `graduation_fee` is the platform's money but was already counted when it arrived as a `platform_fee` or `pool_fee`, so it is never added to a total; it is carried beside each asset as `graduationFee`.
- `sweep` moves revenue on; `creator_forward`, `holder_dividend`, `creator_burn` and `creator_liquidity` (their Quote Asset entry) are the Creators' share leaving; `burn`, `flywheel`, `burn_liquidity`, `flywheel_liquidity` and `rebate` are spendings of Budget Table rows; `arweave_top_up`, `metadata_upload` and `launch_config` are costs.
- `reward_sale`, `reward_burn` and `reward_liquidity` are the holders' or the coin's own tax, never revenue and never a Budget Table spending.
- The Platform Net is the revenue kinds less the Creators' share, valued in SOL at the latest prices; an unpriced asset counts for nothing.

Idempotency: the primary key is (`signature`, `event_index`) and every writer inserts with `onConflictDoNothing`, so a retried job or a replayed transaction records nothing twice.
The one writer without it is the Graduation Fee's, which picks the next free index (1000 plus the count of earlier entries on that signature) inside a database transaction with the `graduations` update.

How it ties to the chain: for every kind where something moved, `signature` is the signature of the transaction that moved it and `slot` and `block_time` are that transaction's.
Revenue coming in is recorded as what arrived at the Operations Wallet (net of any Token-2022 transfer fee); a sweep is recorded as what left it.
Two kinds name a transaction in which the amount did not move: `graduation_fee` (the graduation's migration transaction) and `metadata_upload` (the launch transaction).

Ordering: newest first by slot, then by the microsecond the Ledger recorded the entry, then by signature and index; the page cursor carries all four.

### On Meteora (ADR 0031, #12)

A `platform_fee` entry on Meteora names its coin: the fees were claimed from that coin's own curve, where LaunchLab's come from one vault for every coin of a Quote Asset and name none.
A `pool_fee` entry is the fees of the coin's one locked position, and there is no `fee_key` entry on Meteora.
One kind is new: `graduation_surplus`, the platform's part of what a coin's curve raised above its Graduation Target, claimed once after Graduation, revenue like the others and nothing a Creator has a share of.
On a config of ours it is a raw unit of rounding at most (see [the Fee Collector](fee-collector.md)), so most coins never have one.
`GET /v1/revenue` counts it with the curves' stream (`platformFee`), so the Stats page needs no new column.

## The rule it follows

- `CONTEXT.md`, "Ledger": "The append-only public record of every movement of platform revenue, each tied to its transaction signature".
- The positioning verdict in `docs/agents/settled.md`: the wedge is open plus accountable, every forward on a public Ledger, with what is owed reproducible from the indexed trades.
- ADR 0009 (Creator Earnings off-chain) and ADR 0011 (Destinations): nothing is trustless, the job applies a rule and every action is on the Ledger.
- ADR 0015: `graduation_fee` is named positively but never added to a revenue total.
- ADR 0019: the Platform Net is the Ledger's `platform_fee`, `pool_fee` and `fee_key` entries less the Creators' share.
- ADR 0025 and stoker#254: on an EVM chain every entry comes from our contracts' own events.
- Row-Level Security (stoker#201): the table has RLS enabled with no policy.
- Agent's calls: the append-only trigger, `kind` as open text rather than a database enum, the event index ranges (900, 901, 1000), and the ordering by the recorded moment (found 2026-10-27).
- On Meteora, ADR 0031 (Solana on Meteora, accepted by the owner on 2026-12-09, not built): the venue the revenue comes from changes, the Ledger does not; the slices that move a writer (issues #12, #14, #15 and #17 of this repository) book their entries as LaunchLab's are booked and update the table of writers above.

## Settings

| Setting | Home | Value today | Who changes it |
| --- | --- | --- | --- |
| The kinds | `LedgerKind` in `packages/contract/src/revenue.ts` (the column itself is open text) | 30 kinds | A code change; no migration needed |
| The revenue kinds | `REVENUE_KINDS` in `apps/api/src/fees/budget.ts` | `platform_fee`, `pool_fee`, `fee_key` | A code change |
| The kinds under which a Creator's share leaves | `CREATOR_PAID_KINDS` in `apps/api/src/fees/creatorShares.ts` | `creator_forward`, `holder_dividend`, `creator_burn`, `creator_liquidity` | A code change |
| The kinds a Budget Table row spends under | `SPENT_KINDS` and `EVM_SPENT_KINDS` in `apps/api/src/fees/budget.ts` | burn: `burn`, `burn_liquidity`; flywheel: `flywheel`, `flywheel_liquidity`; rebates: `rebate`; EVM burn: `burn_carry` | A code change |
| Page size | `LedgerQuery` in `packages/contract/src/revenue.ts` | Default 50, 1 to 100 | A code change |
| The web's page size | `listLedger` in `apps/web/src/lib/api.ts` | `"25"` | A code change |
| Days of daily revenue | `REVENUE_DAYS` in `apps/api/src/routes/revenue.ts` | `90` | A code change |
| A Graduation Fee's first index | `EVENT_INDEX_BASE` in `apps/api/src/fees/graduationFee.ts` | `1000` | A code change; never for rows already written |
| A metadata upload's indexes | `LEDGER_INDEX` in `apps/api/src/metadata.ts` | image `900`, metadata `901` | Same |
| Entries per EVM log | `PER_LOG` in `apps/api/src/chains/evm/books.ts` and again in `apps/api/src/chains/evm/roots.ts` | `100` in both | A code change, in both |
| Append-only | The trigger `ledger_entries_append_only` in `packages/db/migrations/0007_fee_ledger.sql` | BEFORE UPDATE OR DELETE OR TRUNCATE, raises | A migration |
| The context that decides which transfers are revenue | `revenueContext` in `apps/api/src/venues/launchlab/fees.ts`: the three program ids, the PlatformConfig, the Operations Wallet, the Treasury | From `apps/api/src/env.ts` | The owner |

## Where the code lives

- Table: `ledgerEntries` in `packages/db/src/schema.ts` (primary key on `signature` and `event_index`, indexes on `slot` and on `kind` with `source`); created in `packages/db/migrations/0007_fee_ledger.sql`, `chain` added in `packages/db/migrations/0035_chains.sql`, RLS in `packages/db/migrations/0030_row_level_security.sql`.
  There is no database enum: `kind` is text, and the contract's zod enum is the list.
- Contract: `packages/contract/src/revenue.ts` (`LedgerKind`, `LedgerEntry`, `LedgerPage`, `LedgerQuery`, `RevenueAsset`, `RevenueStreams`, `RevenueTotal`, `RevenueDay`, `Revenue`, and the job types `JobName`, `JobRun`, `PendingJobTransaction`, `JobRunList`).
- Revenue writer and asset display: `apps/api/src/fees/ledger.ts` (`recordRevenue`, `revenueContext`, `revenueAssets`).
- Decoder: each venue's `Venue.decodeRevenue` since #21; LaunchLab's is `apps/api/src/venues/launchlab/fees.ts` over `decodeRevenue` in `packages/chain/src/revenue.ts`, and a transaction's movements are the first venue's that finds any.
- The other writers: the table above.
- Read endpoints: `apps/api/src/routes/revenue.ts` (`GET /v1/revenue` with `?chain=`, `GET /v1/ledger` and `GET /v1/launches/:mint/ledger` with `limit`, `before`, `kind`, `chain`), mounted in `apps/api/src/index.ts`.
- Readers of the table for their own figures: `apps/api/src/fees/creatorShares.ts`, `apps/api/src/fees/budget.ts`, `apps/api/src/fees/held.ts`, `apps/api/src/fees/collector.ts`, `apps/api/src/routes/burns.ts`, `apps/api/src/routes/operator.ts`.
- Pages: `apps/web/src/app/(terminal)/revenue/page.tsx` loads the first page; `apps/web/src/components/StatsDashboard.tsx` shows totals, days and the explanation; `apps/web/src/components/LedgerList.tsx` shows the entries (a label per kind, in or out, where the money came from, "Show older entries").
  `apps/web/src/lib/api.ts` has `getRevenue` and `listLedger`.
  `apps/web/src/components/EarningsCard.tsx`, `apps/web/src/components/CreatorDashboard.tsx`, `apps/web/src/components/VolumeRebates.tsx`, `apps/web/src/app/(terminal)/burns/page.tsx` and `apps/web/src/app/(terminal)/fees/page.tsx` link to it or name it.
  The API reference (`apps/web/src/app/(terminal)/api/reference.tsx`) documents `GET /revenue` and `GET /ledger`.
- `GET /v1/launches/:mint/ledger` has no caller in `apps/web` (searched `apps/web/src` for `/ledger`) and is not in the API reference.

Since #12: a venue's revenue movement may name the curve that paid it (`curve` on `RevenueMovement` in `apps/api/src/venues/venue.ts`), and `recordRevenue` in `apps/api/src/fees/ledger.ts` ties the entry to that curve's coin; `REVENUE_KINDS` in `apps/api/src/fees/budget.ts` holds `graduation_surplus`.

## What guards it

- Each revenue entry matches what moved on chain, field by field: `tests/backend/src/fee-collector.test.ts`, "claims exactly what curve trades paid into the SOL vault, as plain SOL, and records it on the Ledger" (`platform_fee`), "claims a USDC vault in USDC and sweeps it on to the treasury" (`platform_fee`, `sweep`, `creator_forward`), "collects the pool creator fee and the Fee Key's LP fees of a SOL pool, exactly as the chain pays them" (`pool_fee`, `fee_key` in both tokens, `sweep`), "moves the operations wallet's SOL above its float to the treasury once it holds more than the threshold" (`sweep` in SOL).
- Nothing is recorded twice: same file, "records each collection exactly once, however often and however concurrently the job runs" (no signature and index appears twice over the whole Ledger).
- Paging, the cursor and the kind filter: same file, "pages newest first with a cursor, and filters by kind" (a malformed cursor answers 400).
- The totals are sums of entries: same file, "adds up to the revenue totals, per asset and per day" (streams, `swept`, `creatorForwarded` over the four Creator kinds less the coin entries, `graduationFee`, SOL first).
- `creator_forward`: `tests/backend/src/creator-forward.test.ts`, "earns half of every trade's Platform Fee once it is collected, pays it as plain SOL and records it on the Ledger", and "works for a Token-2022 Quote Asset with a transfer fee, on the curve and in the pool" (the entry records what was sent; a `pool_fee` entry is what arrived, less the issuer's fee).
- `graduation_fee`: `tests/backend/src/creator-forward.test.ts`, the two tests of "the Graduation Fee" (indexes 1000 and 1001 on the migration's signature).
- `burn`, `flywheel`: `tests/backend/src/burn.test.ts`, "burns the Platform Token with exactly the burn share of revenue, and the Flywheel's picks with theirs" (two `burn` entries read from `GET /v1/ledger?kind=burn`; `flywheel` is asserted through the burns page's events, not through the Ledger endpoint).
- `burn_liquidity`: `tests/backend/src/burn.test.ts`, "adds to the Platform Token's pool as locked liquidity once the operator points the Burn there, and the Flywheel's picks too" (indexes 0 and 1); `flywheel_liquidity` is asserted there through the burns page's additions, not through the Ledger endpoint.
- `arweave_top_up`, `metadata_upload`: `tests/backend/src/arweave.test.ts`, "pays for a large image with SOL from the operations wallet, each step on the Ledger".
- `reward_sale`: `tests/backend/src/reward-rounds.test.ts`, "sells a Quote Asset payout's tax in bounded slices, on the Ledger and in the trade history, and pays holders in SOL" (two entries, and the coin is in no revenue total).
- `holder_dividend`: `tests/backend/src/earnings-holders.test.ts`, "pays the Creator's share to the holders pro rata in SOL, round by round, each payout transaction on the Ledger, and the Creator's wallet nothing".
- `creator_burn`: `tests/backend/src/earnings-burn.test.ts`, through its `buyback` helper used by "buys the coin on its curve with the Creator's collected share and burns it, pays the wallet nothing, and compounds".
- `creator_liquidity` and `fee_key` for added positions: `tests/backend/src/earnings-liquidity.test.ts`, "adds the pot to the pool as locked liquidity once the coin has graduated, in one transaction, exactly as planned from the pool" (through its `addLiquidity` helper) and "has the Fee Collector collect the fees of the pool's positions, each under its own Fee Key".
- `rebate`: `tests/backend/src/rebates.test.ts`, "split a week's budget by the fees each trader paid, under the cap, and pay what reaches the minimum".
- `reward_burn`: `tests/backend/src/reward-burn.test.ts`, "burns its share of every harvest in the withdrawal, on the Ledger and never revenue, and pays holders the rest in the coin".
- `reward_liquidity`: `tests/backend/src/reward-liquidity.test.ts`, "adds what is kept to the pool once the coin has graduated, in one transaction, exactly as planned from the pool", and `tests/backend/src/liquidity-launch.test.ts`, "adds the kept tax to the pool once the coin has graduated, in one transaction, exactly as planned from the pool" (three entries each, and the coin is in no revenue total).
  On Meteora, `tests/backend/src/meteora-liquidity.test.ts` holds both kinds to the raw unit: `reward_liquidity` for a Stoke Launch's tax and for a Reward Liquidity share on a pool paired with USDC, whose entries 1 and 2 go to the coin's one locked position, and `creator_liquidity` for a Destination's pot, with no other entry on either transaction.
- EVM `creator_credit`, `referrer_fee`, `platform_fee`: `tests/backend/src/evm-jobs.test.ts`, "after trades and one scheduled run the Creator's wallet holds its share, and the Ledger shows each payment with its chain and transaction" (and a second run writes no second entry).
- EVM `support_liquidity`, `reward_burn`: same file, "a Reward Launch's liquidity share and a Stoke Launch's tax are Support Liquidity after a run, and the burn share has lowered the supply, each on the Ledger".
- EVM `earnings_applied`, `funded_burn`, `funded_liquidity`, no duplicate `burn_funded`, and the per-coin endpoint: same file, "a Destination's work appears on the coin's own Ledger and on the Ledger, from the chain's own events".
- Revenue per chain and the Platform Net: same file, "GET /v1/revenue and the Platform Net count the chain's collections, per chain and together".
- EVM `reward_claim`: `tests/backend/src/evm-rewards.test.ts`, "nothing is paid inside the Round Delay; after it one scheduled run pays every holder, each payment on the Ledger with its chain".
- `rebate` on both families: `tests/backend/src/evm-ladder-rebates.test.ts`, "a Rebate Week with trades on both families pays each trader on the chain of their trades".
- The chain filter: `tests/backend/src/evm-indexer.test.ts`, "every list endpoint takes a chain filter, and refuses a chain it does not know".
- The page: `tests/ui/src/visual.spec.ts`, "stats page" (the entry count equals the API's and every entry links to `/tx/<signature>`); `tests/ui/src/empty.spec.ts`, "the revenue page before anything is collected", checks an empty stack shows no Ledger region; `tests/ui/src/earnings.spec.ts` and `tests/ui/src/rewards.spec.ts` find a dividend, a buyback and a rebate entry on `/revenue`.
- The append-only trigger: `tests/backend/src/row-security.test.ts`, "refuses an update and a delete from the API's own role on the API's own database, whatever rows they name" and "keeps an entry as it was written through an update, a delete and a truncate by the tables' owner" (#39).
- `burn_carry`: not tested (no test file mentions `burn_carry` or `burn-carries`).
- EVM `dividend_claim`, `burn_funded` and `support_funded` entries being written: not seen asserted in the bodies read (`burn_funded` is asserted absent for a Destination's funding).
- Ordering by the recorded moment within a slot: covered only indirectly by the paging test and the page's baseline.

On Meteora (#12), `tests/backend/src/meteora-fees.test.ts` reads every entry a claim writes: its kind, amount, source, destination and coin.

## How to change it

- Add a kind: add it to `LedgerKind` in `packages/contract/src/revenue.ts` with its doc line, write it with `onConflictDoNothing` on the transaction's own signature and an index no other writer of that signature uses, add its label to `KIND` in `apps/web/src/components/LedgerList.tsx` (the type forces it) and decide whether it is in `OUT`, `NEITHER`, `BUYBACK` or a coin count there.
  If it is revenue, add it to `REVENUE_KINDS` and to the daily SQL literal and `StreamSums` in `apps/api/src/routes/revenue.ts`, and to `RevenueStreams` in the contract.
  If it is a Creator's share leaving, add it to `CREATOR_PAID_KINDS`; if it spends a Budget Table row, add it to `SPENT_KINDS`, or the row's spending is never counted (`docs/agents/settled.md`).
  Update the API reference text and the comment on `kind` in `packages/db/src/schema.ts`, and re-shoot the API page's baselines.
- Change what counts as revenue: `REVENUE_KINDS` drives the Platform Net, the Budget Table, the Sweep and `revenueHeld`; the revenue endpoint's daily query has its own literal.
- Change the page size or the 90 days: the constants in the Settings table; the Stats page's annualized figure reads the days.
- Fix a wrong entry: add a correcting entry; UPDATE and DELETE are refused by the trigger.
- Depends on the Ledger: what Creators are owed (`creatorShares`), the Sweep, the Budget Table and the Burn's budgets, the Graduation Fee's accounting, the creator page, the Stats, Burns and Fees pages.
- Cannot be changed: a row already written, including its `event_index`; the meaning of the index ranges 900, 901 and 1000 for rows that exist.
- Hazards from `docs/agents/traps/api-jobs.md`: every Solana read of the Ledger by kind selects `chain = 'solana'`; a `sweep` entry is what left the wallet; order by the recorded moment, never by signature alone; a burn that closes the wallet's coin account gets rent back and the "SOL spent" adds it back; the Burn's swap surplus stays in the wallet outside the Ledger; a correlated subquery inside a one-table Drizzle select compares a column with itself (stoker#315); an EVM payment is split by what the indexed trades credited, so `trades.creator_credit` must be written for every EVM trade.

A new revenue kind needs four places, as `graduation_surplus` took: `LedgerKind` in `packages/contract/src/revenue.ts`, `REVENUE_KINDS` in `apps/api/src/fees/budget.ts`, the stream it is counted under in `apps/api/src/routes/revenue.ts`, and its label in `apps/web/src/components/LedgerList.tsx`.

### Repeated figures (hazards)

- The kind list: `LedgerKind` in `packages/contract/src/revenue.ts` (the enum, 30 kinds), `KIND` in `apps/web/src/components/LedgerList.tsx` (typed against the enum), and prose in `SECTIONS` in `apps/web/src/app/(terminal)/api/reference.tsx` (the entry for `["GET /revenue", "GET /ledger"]`).
- The revenue kinds: `REVENUE_KINDS` in `apps/api/src/fees/budget.ts`, `in ('platform_fee', 'pool_fee', 'fee_key')` and `StreamSums` in `apps/api/src/routes/revenue.ts`, `tests/backend/src/fee-collector.test.ts`, "adds up to the revenue totals, per asset and per day", and prose in `docs/adr/0019-the-platform-net-and-the-budget-table.md`, under "The Platform Net".
- The Creator-paid kinds: `CREATOR_PAID_KINDS` in `apps/api/src/fees/creatorShares.ts` and `tests/backend/src/fee-collector.test.ts`, "adds up to the revenue totals, per asset and per day" (`["creator_forward", "holder_dividend", "creator_burn", "creator_liquidity"]`).
- Which kinds are money out, on the page only: `OUT`, `NEITHER` and `BUYBACK` in `apps/web/src/components/LedgerList.tsx`; the API has no such flag, so the page's sign is the web's own rule.
- Index 1000: `EVENT_INDEX_BASE` in `apps/api/src/fees/graduationFee.ts`, `tests/backend/src/creator-forward.test.ts`, "is fixed when the coin graduates, withheld from the Creator's next forward in the Quote Asset, and on the Ledger against the graduation" and "never makes a forward negative: a fee larger than the share so far takes all of it, sends nothing, and waits for the next collection", `docs/adr/0015-graduation-fee.md`, under "Decision" (the bullet that starts "Each withholding is a `graduation_fee` entry"), `docs/agents/settled.md`, under "Fees and Creator Earnings" (the bullet that starts "The Graduation Fee (owner, 2026-10-30").
- Indexes 900 and 901: `LEDGER_INDEX` in `apps/api/src/metadata.ts`, named again in the comment above `EVENT_INDEX_BASE` in `apps/api/src/fees/graduationFee.ts` and in `docs/agents/traps/api-jobs.md`, under "The Ledger, the fees and the Burn" (the sentence that starts "A `metadata_upload` entry is keyed").
- `PER_LOG = 100`: `apps/api/src/chains/evm/books.ts` and `apps/api/src/chains/evm/roots.ts`.
- Page size 25: `listLedger` in `apps/web/src/lib/api.ts` (`limit: "25"`) and `tests/ui/src/visual.spec.ts`, "stats page" (`limit=25`).
- 90 days: `apps/api/src/routes/revenue.ts` (`REVENUE_DAYS = 90`) and the doc comment on `days` in `Revenue` in `packages/contract/src/revenue.ts`.
- The wrapped SOL mint as a literal in the web app: `WSOL_MINT` in `apps/web/src/components/LedgerList.tsx` and in `apps/web/src/lib/format.ts`, beside `WSOL_MINT` in `packages/chain/src/programs.ts` (the web app may not import the chain package, ADR 0003).
- The ordering expression is written once, in `ledgerPage` in `apps/api/src/routes/revenue.ts`; the burns page orders its own Ledger reads by slot, signature and index (the `/burns` handler in `apps/api/src/routes/burns.ts`).

### Docs and copy that disagree with the code

This record changed none of them, and each is named on issue #23 of this repository.

- The comment on `kind` in `ledgerEntries` in `packages/db/src/schema.ts` listed 19 kinds "so far" while the contract's enum has 30, the EVM kinds among them; since 2026-12-10 it names the enum as the one list and repeats none (issue #53 of this repository).
- `GET /v1/launches/:mint/ledger` is served and tested (on the EVM fork alone) but has no caller in `apps/web` and no entry in the API reference.

## History

- 2026-09-28, commits cc01d3c5, 9080d4fd, 34c43f0d and 2ed3b38e (no PR numbers): the table with its append-only trigger, the kinds `platform_fee`, `pool_fee`, `fee_key` and `sweep`, the two read endpoints, the public revenue page, entries shown SOL first.
- 2026-09-28, commit af3d90c3: `burn` and `flywheel`.
- 2026-10-03, stoker#56: `creator_forward`; stoker#58 (stoker#44): `arweave_top_up` and `metadata_upload`; stoker#59 (stoker#43): `reward_sale`.
- 2026-10-04, stoker#61: a sweep is what left the wallet.
- 2026-11-02, stoker#158 (stoker#157): `graduation_fee`, `graduationFee` on the revenue totals, and the cursor's recorded moment (the ordering fault was found on 2026-10-27 per `docs/agents/traps/api-jobs.md`).
- 2026-11-10, stoker#193: `holder_dividend`, `creator_burn`, `creator_liquidity`.
- 2026-11-12, stoker#198 (stoker#196): `rebate`.
- 2026-11-13, stoker#204 (stoker#201): Row-Level Security.
- 2026-11-14, stoker#207 (stoker#183): `reward_burn`; stoker#206 (stoker#184): `burn_liquidity`, `flywheel_liquidity`.
- 2026-11-16, stoker#217 (stoker#214): `reward_liquidity`; stoker#219 (stoker#215): a Stoke Launch's additions under the same kind.
- 2026-11-25, stoker#272 (stoker#252): the `chain` column and the `?chain=` filter.
- 2026-11-28, stoker#293 (stoker#254): the EVM kinds from our contracts' events, `burn_carry`, the per-coin endpoint, revenue per chain.
- 2026-11-29, stoker#301 (stoker#255): `reward_claim`, `dividend_claim`.
- 2026-12-04, stoker#319 (stoker#315): the EVM payment split fixed (a payment went whole to the owner's oldest coin).
- 2026-12-10: this record written for issue #23 of this repository, from the code as copied at 2a3ec870: Solana on LaunchLab and CPMM, nothing of it moved to Meteora yet.
- 2026-12-10, #21: revenue is decoded through the venue (`docs/features/venue-seam.md`); every entry is unchanged.
- 2026-12-10, #12: `graduation_surplus`; on Meteora a `platform_fee` entry names its coin.
- 2026-12-10, #39: the append-only trigger has a test; the trigger itself is as it was written on 2026-09-28.
- 2026-12-10, #11: `launch_config`, what a launch config on Meteora cost the operations wallet (`docs/features/config-registry.md`); a cost, in no total and no budget. Guarded by `tests/backend/src/meteora-quotes.test.ts`.
