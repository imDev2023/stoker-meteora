# The Graduation Fee

- In one line: A set worth in SOL charged once per coin at Graduation, withheld from the Creator's share on the Ledger; nothing moves on chain.
- Venue: Any: withheld on the Ledger, nothing moves on chain

## What it does

When a coin graduates on Solana, the platform charges a set worth in SOL, `GRADUATION_FEE_LAMPORTS`, once per coin.
It is never a transfer: nothing is taken from the Creator's wallet and nothing moves on chain.
The Creator's share and the platform's revenue sit in the same Operations Wallet, and the fee is a change of which is which, written on the Ledger.

In order:

1. The fee's size is fixed when the Indexer records the Graduation: the `graduations` row takes `fee_lamports` from the setting as it stands at that moment (`indexGraduation` in `apps/api/src/indexer.ts`).
   A later change of the setting never touches a coin already graduated, and a row with `fee_lamports` of 0 is never charged and shows no fee.
2. `withholdGraduationFees` runs in every Fee Collector run after the collections and before the Sweep, and again at the start of every Creator Forward run before anything is sent.
3. For each graduated Solana coin whose fee is not settled, it works out what is available: for a coin that pays its Creator's wallet, the smaller of what that Creator is owed in that Quote Asset right now (collected, less forwards paid or in flight, less fees already withheld) and the coin's own collected earnings less what this coin has already had withheld; for a coin with an Earnings Rule, what its own pot has available.
4. It prices what is still owed at the Quote Registry's latest price, SOL at par, rounding the raw amount up so the last piece covers the fee; a Quote Asset without a price waits.
5. It withholds the smaller of what is available and what is still owed, writes one `graduation_fee` Ledger entry, and adds to `fee_withheld` and `fee_paid_lamports` on the `graduations` row in the same database transaction; when the fee is covered it sets `fee_settled_at`.
6. A share smaller than the fee is taken whole and the rest waits for the next collection, so a forward is never negative.

Because only the Creator's share of that coin's own earnings is ever looked at, the fee cannot come out of a wallet, out of another coin's earnings, or out of the holders' Reward Tax.
The withheld amount lowers what Creators are owed (`creatorMoney`), so the Sweep takes it to the Treasury and the Platform Net counts it as the platform's.

Where it shows:

- `GET /v1/platform` carries `graduationFeeLamports` (the setting today).
- `GET /v1/launches/:mint` carries `graduation.fee` (`lamports`, `withheld`, `paidLamports`, `settledAt`), null when the row's fee is 0.
- `GET /v1/creators/:address/earnings` carries `withheld` per Quote Asset and `graduationFee` per coin; a coin's earnings endpoint carries `withheld` for a coin with a rule.
- `GET /v1/revenue` carries `graduationFee` per asset, never added to `total`.
- The Fees page lists it as a row ("<amount> SOL's worth, once") when the setting is not 0; the coin's page shows it as a fact with what has been withheld; the Creator's own page shows "Graduation Fee due" or "Graduation Fee paid" per coin, "Kept as Graduation Fees" per asset and a paragraph; the launch form's review shows "<amount> SOL from earnings"; the coin's earnings card shows "Kept as Graduation Fee"; the Stats page shows "Kept as Graduation Fees" and the Ledger row "Graduation Fee, kept from a Creator's share".

On an EVM chain there is no Graduation Fee (ADR 0027), and the EVM section of the Fees page says "No Graduation Fee".

## The rule it follows

- ADR 0015 (`docs/adr/0015-graduation-fee.md`), accepted by the owner on 2026-10-30 (stoker#157); it amends ADR 0009 and ADR 0006.
- The owner's decisions: charge at Graduation what pump.fun charges (0.015 SOL), in our own mechanism; the figure is a setting; withheld from the Creator's earnings on that coin, never from a wallet and never from the holders' Reward Tax.
- Settled (`docs/agents/settled.md`): fixed on the `graduations` row as the migration is indexed, withheld before the Sweep and before the Creator Forward out of the coin's own collected earnings only, each withholding a `graduation_fee` entry from index 1000, never added to a revenue total.
- ADR 0011: a coin with an Earnings Rule pays its fee out of its own pot before the rule runs.
- ADR 0027 (owner, 2026-11-23): no Graduation Fee on EVM chains.
- Fee figures verdict (owner, 2026-10-30): the Fees page is the only page with the figure as a rate; the launch review's note and the coin's own fact are a visitor's own amounts.
- The cap by the coin's own earnings is ADR 0015's considered option, taken so a Creator with two coins on one Quote Asset never sees the wrong coin pay.
- Agent's calls: the index base of 1000, the entry's slot being the chain's slot at the withholding, and pricing the partial piece rounded down while the last piece settles at exactly the lamports still owed.
- On Meteora, ADR 0031 (Solana on Meteora, accepted by the owner on 2026-12-09, not built): the Graduation Fee is still withheld from the Creator's share of that coin; what changes is that the platform's own keeper sends the Graduation and pays the graduated pool's rent.
  Issue #12 of this repository moves the fee with the rest of the fee code.

## Settings

| Setting | Home | Value today | Who changes it |
| --- | --- | --- | --- |
| `GRADUATION_FEE_LAMPORTS` | Wrangler var; default `GRADUATION_FEE_DEFAULT_LAMPORTS` in `apps/api/src/env.ts` when unset or empty | Default `15_000_000n` (0.015 SOL); `"15000000"` in `apps/api/wrangler.jsonc` locally and in `env.devnet`; `"1000000"` (0.001 SOL) on the test stack; `"0"` charges none | The owner |
| A graduated coin's fee | `graduations.fee_lamports`, written once by the Indexer | The setting at the moment the Graduation was indexed | Nobody, once written by the code path |
| The first Ledger index | `EVENT_INDEX_BASE` in `apps/api/src/fees/graduationFee.ts` | `1000` | A code change |
| The price | `quote_assets.price_sol`, kept by the Quote Registry | Live | The Quote Registry job |
| Display decimals of the fee | The literal `4` in `graduationFeeSol` in `apps/web/src/lib/fees.ts` and in `apps/web/src/components/CoinFacts.tsx` | Four decimals of SOL | A code change, in both |
| When it runs | The Fee Collector's and the Creator Forward's schedule | `15 * * * *` | See [the Fee Collector](fee-collector.md) |

## Where the code lives

- Owner module: `apps/api/src/fees/graduationFee.ts`, exporting `withholdGraduationFees(db, connection, operations)` and the `Withheld` type.
- Fixing the fee: `indexGraduation` in `apps/api/src/indexer.ts`.
- Callers: `apps/api/src/fees/collector.ts` (before the Sweep) and `apps/api/src/fees/forward.ts` (before the forwards and before `applyEarningsRules`).
- The sums it reads and that read it: `apps/api/src/fees/creatorShares.ts` (`creatorShares`, `collectedSharesByLaunch`, `committedForwards`, `withheldGraduationFees`, `rulePots`, `creatorMoney`, `graduationFeesByLaunch`).
- Pricing: `quotePrices`, `rawWorth` and `lamportsWorth` in `apps/api/src/fees/value.ts`.
- Setting: `apps/api/src/env.ts` and `apps/api/wrangler.jsonc`; `apps/api/src/graduation.ts` is the graduation watch and does not touch the fee.
- Tables: the four columns `fee_lamports`, `fee_withheld`, `fee_paid_lamports`, `fee_settled_at` on `graduations` (`packages/db/src/schema.ts`, migration `packages/db/migrations/0022_graduation_fee.sql`), and `ledger_entries`.
- Contract: `GraduationFee` and `Graduation.fee` in `packages/contract/src/trades.ts`, `graduationFeeLamports` in `packages/contract/src/index.ts`, `withheld` and `graduationFee` in `packages/contract/src/creatorEarnings.ts`, `graduationFee` on `RevenueTotal` in `packages/contract/src/revenue.ts`.
- Endpoints: `apps/api/src/index.ts` (`GET /v1/platform`), `apps/api/src/routes/launches.ts` (`graduation.fee` through `graduationFeeOf`), `apps/api/src/routes/creatorEarnings.ts` (`graduationFeeOf`, the earnings page), `apps/api/src/routes/revenue.ts`.
- Pages: `apps/web/src/lib/fees.ts` (`graduationFeeSol`), `apps/web/src/app/(terminal)/fees/page.tsx`, `apps/web/src/components/CoinFacts.tsx`, `apps/web/src/components/CreatorDashboard.tsx`, `apps/web/src/components/LaunchForm.tsx`, `apps/web/src/components/EarningsCard.tsx`, `apps/web/src/components/StatsDashboard.tsx`, `apps/web/src/components/LedgerList.tsx`, `apps/web/src/app/(terminal)/risk/page.tsx`, and the API reference `apps/web/src/app/(terminal)/api/reference.tsx`.
- Test helper: `graduationFeeIn` in `tests/backend/src/client.ts`; test stack setting in `tools/stack/src/index.ts`.

## What guards it

- Fixed as the migration is indexed, nothing withheld yet: `tests/backend/src/graduation.test.ts`, "shows a sold-out Launch as graduating, then graduated once Raydium's migrate wallet moves it to its pool" (`fee` equals the stack's setting with `withheld` "0" and `settledAt` null).
- Fixed, withheld before the Sweep, the forward paying the rest, one Ledger entry on the migration's signature at index 1000 with the Creator as source and the Operations Wallet as destination, the earnings and launch pages agreeing, `graduationFee` on the revenue totals, and a second collection withholding nothing more: `tests/backend/src/creator-forward.test.ts`, "is fixed when the coin graduates, withheld from the Creator's next forward in the Quote Asset, and on the Ledger against the graduation".
- Never negative, a partial withholding, the rest at the next collection, entries 1000 and 1001, and the row's fee (not today's setting) being what is charged: same file, "never makes a forward negative: a fee larger than the share so far takes all of it, sends nothing, and waits for the next collection" (the coin is indexed by a second API whose setting is ten times the stack's).
- The forward is the share less the fee, in SOL and in a token priced by the registry: same file, "keeps paying the Creator: half of the pool fee the platform collects, with the creator page showing where it came from" and "works for a Token-2022 Quote Asset with a transfer fee, on the curve and in the pool".
- The Fee Collector's summary names the withholding and the Sweep takes it: `tests/backend/src/fee-collector.test.ts`, "collects the pool creator fee and the Fee Key's LP fees of a SOL pool, exactly as the chain pays them" and "collects a USDC pool's creator fee and Fee Key in USDC" (the fee's worth in USDC, rounded up by `graduationFeeIn`).
- `graduationFee` on the revenue totals is the sum of the entries: same file, "adds up to the revenue totals, per asset and per day".
- A coin with a rule pays out of its own pot before the rule runs: `tests/backend/src/earnings-burn.test.ts`, "buys the coin on its curve with the Creator's collected share and burns it, pays the wallet nothing, and compounds" (the pot's `withheld` equals the fee and `waiting` is `collected` less it), and `tests/backend/src/earnings-liquidity.test.ts`, "adds the pot to the pool as locked liquidity once the coin has graduated, in one transaction, exactly as planned from the pool".
- Its entry is dated by the chain, however far the server's clock is ahead: `tests/backend/src/chain-clock.test.ts`, "dates a Graduation Fee on the Ledger by the chain, so it counts under the same Budget Table version as the collection it came out of".
- With a higher Creator Tier the forward is still the share less the fee: `tests/backend/src/creator-ladder.test.ts`, "climbs by its Active Days: each pool fee collection is shared at the tier the coin held then, and a tier never falls".
- The Fees page shows the figure from the API: `tests/ui/src/pages.spec.ts`, "the Fees page lists every fee from the platform facts, and the landing's footer leads to it".
- The EVM Fees section says there is none: `tests/ui/src/evmSite.spec.ts`, "/fees has the chain's section with only the figures GET /v1/platform read from the chain, and its unaudited statement" (it expects the text "No Graduation Fee").
- Never from the holders' Reward Tax: not tested directly; it holds by construction, since the code reads only Creator shares.
- A Quote Asset the registry cannot price waits: not tested.
- A setting of `0` charges nothing and shows no fee anywhere: not tested (no test sets `GRADUATION_FEE_LAMPORTS` to "0").
- A Creator with two coins on one Quote Asset, where the cap by the coin's own earnings matters: not tested.
- The copy on the coin's page, the Creator's page, the launch review and the earnings card: not tested by an assertion found (searched `tests/ui/src` for "Graduation Fee" and "Kept as"; only the two specs above matched); pixel baselines may show them.

On Meteora (#12), `tests/backend/src/meteora-earnings.test.ts`: the fee is withheld once from a DBC coin's Creator, out of the first forward after its Graduation, and nothing more afterwards.
Since #12 the fee is withheld from `owedToCreators` (`apps/api/src/fees/creatorShares.ts`), the same sum the Creator Forward pays from, where each file had a copy before.

## How to change it

- Change the figure: set `GRADUATION_FEE_LAMPORTS` in `apps/api/wrangler.jsonc` for the environment and deploy.
  It applies to coins whose Graduation is indexed after the deploy; coins already graduated keep their row's fee.
  Every page reads the figure from `GET /v1/platform` or from the coin's own row, so no copy carries it, but the glossary, the ADR, the settled verdict and the runbook say 0.015 SOL in words (hazards below).
- Switch it off: set it to `"0"` (an empty value means the 0.015 SOL default, not zero).
  New graduations then carry 0 and the Fees page row, the launch review note and the Creator page's paragraph disappear; coins already graduated with a fee are still charged until settled.
- Stop charging coins already graduated: there is no switch; it would take a data change to `graduations` or a code change in `withholdGraduationFees`.
- Change what it is taken from, or its order relative to the Sweep and the forward: `withholdGraduationFees` and its two call sites; the Sweep, the forward, the pots and the Platform Net all subtract the same `graduation_fee` entries, so they move together.
- A coin's launch review shows today's setting, but the fee is fixed only when the coin graduates, so a change between launch and Graduation changes what that coin pays; say so when announcing a change.
- Depends on this feature: the Creator Forward (owed is net of it), the Earnings Rules' pots, the Sweep and the Budget Table (the Creators' share is net of it), the revenue endpoint and the Stats page.
- Cannot be changed: a `graduation_fee` entry already written (append-only), and the meaning of `fee_lamports` 0 as "never charged" for coins graduated before migration 0022.
- Hazards: the two bookkeeping places must agree, `graduations.fee_withheld` (used for the coin's cap and for a rule's pot) and the sum of `graduation_fee` entries (used for what a Creator is owed); they are written together in one database transaction.
  The entry's `source` is the Creator's wallet although nothing left it, so a reader summing "in" entries must leave this kind out (ADR 0015).
  Since stoker#252 the query selects Solana's coins alone; an EVM coin must never match.
  The partial piece is valued rounded down and the raw amount still owed is rounded up, so a fee in a token can take a few raw units more than an exact conversion.
  A coin whose Quote Asset has no `quote_assets` row is skipped by the inner join.

### Repeated figures (hazards)

- The default figure: `GRADUATION_FEE_DEFAULT_LAMPORTS` in `apps/api/src/env.ts` (`15_000_000n`), `GRADUATION_FEE_LAMPORTS` in the top-level `vars` and in the `devnet` block's `vars` of `apps/api/wrangler.jsonc` (`"15000000"`), and in words "0.015 SOL" at the comment on `GRADUATION_FEE_LAMPORTS` in `Bindings` in `apps/api/src/env.ts`, the comment above `GRADUATION_FEE_LAMPORTS` in the top-level `vars` of `apps/api/wrangler.jsonc`, `CONTEXT.md`, under "Graduation Fee", `docs/adr/0015-graduation-fee.md`, under "Decision" (the bullet that starts "When a coin graduates"), `docs/agents/settled.md`, under "Fees and Creator Earnings" (the bullet that starts "The Graduation Fee (owner, 2026-10-30"), `docs/runbooks/mainnet.md`, under "5. The API Worker: production configuration checklist" (the row `GRADUATION_FEE_LAMPORTS`), the comment on `graduationFeeSol` in `apps/web/src/lib/fees.ts` and the comment above `graduationFeeLamports` in `fees` in `startStack` in `tools/stack/src/index.ts`.
- The test stack's figure: `graduationFeeLamports` in `fees` in `startStack` in `tools/stack/src/index.ts` (`"1000000"`), and in words "0.001" at `docs/adr/0015-graduation-fee.md`, under "Consequences" (the bullet that starts "Mainnet Postgres needs migration") and `docs/agents/settled.md`, under "Fees and Creator Earnings" (the bullet that starts "The Graduation Fee (owner, 2026-10-30").
- Index 1000: `EVENT_INDEX_BASE` in `apps/api/src/fees/graduationFee.ts`, `tests/backend/src/creator-forward.test.ts`, "is fixed when the coin graduates, withheld from the Creator's next forward in the Quote Asset, and on the Ledger against the graduation" and "never makes a forward negative: a fee larger than the share so far takes all of it, sends nothing, and waits for the next collection", `docs/adr/0015-graduation-fee.md`, under "Decision" (the bullet that starts "Each withholding is a `graduation_fee` entry"), `docs/agents/settled.md`, under "Fees and Creator Earnings" (the bullet that starts "The Graduation Fee (owner, 2026-10-30").
- The pricing rule is written a second time for the tests: `graduationFeeIn` in `tests/backend/src/client.ts` repeats `rawWorth` (round up) from `apps/api/src/fees/value.ts`.
- The "null when 0" rule is written twice: `graduationFeeOf` in `apps/api/src/routes/creatorEarnings.ts` (`g.feeLamports === "0"`) for a coin, and `graduationFeeSol` in `apps/web/src/lib/fees.ts` (`platform.graduationFeeLamports === "0"`) for the setting.
- Four display decimals: `graduationFeeSol` in `apps/web/src/lib/fees.ts` and `CoinFacts` in `apps/web/src/components/CoinFacts.tsx` (`formatUnits(launch.graduation.fee.lamports, SOL_DECIMALS, 4)`); a fee under 0.0001 SOL would not show its figure.
- What a Creator is owed (shares less committed forwards less withheld fees) is computed in two places with the same expression: `owed` in `withholdGraduationFees` in `apps/api/src/fees/graduationFee.ts` and `owed` in `forwardCreatorShares` in `apps/api/src/fees/forward.ts`.
- pump.fun's figure and mainnet's 85 SOL target appear in `docs/adr/0015-graduation-fee.md`, in the opening paragraph above "Decision" ("pump.fun charges 0.015 SOL per coin" and "at mainnet's 85 SOL target"), as background only.
- Searched `apps/web/src` for `0.015` and `15000000`: no page hardcodes the fee (the two `-0.015em` matches are letter spacing).

## History

- 2026-10-30: the owner's decision (stoker#157), recorded as ADR 0015.
- 2026-11-02, stoker#158 (commit f3941f85): the Fees page, the Graduation Fee and the Stats page; `apps/api/src/fees/graduationFee.ts`, migration `packages/db/migrations/0022_graduation_fee.sql`, the `graduation_fee` Ledger kind, `graduationFeeLamports` on the platform endpoint, the fee on the launch and earnings endpoints.
- 2026-11-10, stoker#193 (stoker#113, stoker#184, ADR 0011): a coin with an Earnings Rule pays its fee out of its own pot; wallet-paying coins are counted apart (`walletOnly`).
- 2026-11-23, ADR 0027 (stoker#235): no Graduation Fee on EVM chains.
- 2026-11-25, stoker#272 (stoker#252): the withholding selects Solana's coins alone.
- 2026-12-10: this record written for issue #23 of this repository, from the code as copied at 2a3ec870: Solana on LaunchLab and CPMM, nothing of it moved to Meteora yet.
- 2026-12-10, #12: withheld from the one copy of what a Creator is owed (`owedToCreators`); a test on a DBC coin.
- 2026-12-18, #89: the withholding's Ledger entry is dated by the chain's clock (`apps/api/src/chainClock.ts`), where it was the server's: it could fall under the Budget Table version after the one its collection falls under.
