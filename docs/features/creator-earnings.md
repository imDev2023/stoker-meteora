# Creator Earnings and the Creator Forward

- In one line: A Creator earns a share of what the platform collects on the trades of their coins, and the platform pays it to them off-chain with nothing to claim.
- Venue: DBC and DAMM v2 (ADR 0031); on EVM chains the hook's Credits (ADR 0025)

## What it does

A Creator earns a share of what the platform collects on the trades of the coins they launched, and the platform pays it to them with nothing to claim.
The chain itself pays the Creator nothing: the config's `creator_trading_fee_percentage` is 0.
On the curve, each trade's share is half of that trade's Platform Fee, rounded down on its own (`floor(platform_fee * 5000 / 10000)`): 0.5% of a trade, since the Platform Fee is 1.00% of it.
After Graduation, each collection from the coin's one locked position (one `pool_fee` Ledger entry in the coin's Quote Asset) is shared at the coin's Creator Tier, half on the first tier, rounded down on its own: 0.5% of a pool trade, since the platform collects 1.00% of it.
A Graduation's surplus is the platform's alone.
A curve trade's share shows as earned the moment the trade is indexed.
It is owed only once the platform has collected the fee it comes from: a curve trade counts once a claim of that coin's own curve (a `platform_fee` Ledger entry under the coin) has landed at or after the trade's slot, and a pool share only ever counts collections already on the Ledger.
Every hour at minute 15 the Cron Trigger runs the Fee Collector, then the `creator-forward` job, then the rebates.
The job first settles every forward an earlier run left `sending`, then withholds any open Graduation Fee, then works out what each Creator is owed per Quote Asset across all their coins whose Creator Earnings Destination is the wallet.
Owed is curve share plus pool share, less every forward that is `sending` or `paid`, less the Graduation Fees withheld on those coins.
An amount is paid once it is worth `CREATOR_FORWARD_MIN_LAMPORTS` at the Quote Registry's price; a smaller amount waits and grows, and is paid whole later.
A Quote Asset with no price is paid whenever anything is owed.
SOL owed to a wallet whose balance plus the payment would stay under an empty account's rent-exempt minimum also waits.
The payment is in the Quote Asset the fee was earned in: SOL as plain SOL by a system transfer, any other asset into the Creator's associated token account, which the operations wallet opens and pays for if it does not exist.
A Token-2022 Quote Asset's own transfer fee is withheld on the way, as on any transfer; the Ledger records what the platform sent.
For a token, only revenue is ever forwarded: the job pays out of the smaller of what the operations wallet holds and what the Ledger shows it holds as revenue, and reports a problem when that is less than what is owed.
Each forward is one `creator_forwards` row written with its transaction's signature before the transaction is sent, so a run that dies or is retried never pays the same share twice.
A landed forward becomes a Ledger entry of kind `creator_forward` (from the operations wallet to the Creator, no coin named) and its row is marked `paid`.
Each forward's transaction is simulated before anything is written down: one that would fail is never sent and leaves no row.
A forward that fails on chain or that the node refuses is marked `failed`, one that never lands before its blockhash expires is marked `expired`, and either frees its amount for the next run.
A forward the Creator's own account cannot take waits (#76), as SOL under the rent minimum waits for an empty wallet.
Three failures count as the Creator's own account's: the account at the Creator's address belongs to another key, its issuer froze it, or it takes no transfer without a memo.
They are the Reward Engine's list, read by the same function (see [Reward Rounds](reward-rounds.md)).
Nothing is sent or written for such a forward, the other Creators are paid in the same run, and the run succeeds as a job, run after run, for as long as the account stays as it is.
The amount stays owed and stays in the operations wallet, since the sweep leaves what Creators are owed, and the first run after the account can take it pays it whole, once.
The run's summary names it under `waiting`, with the reason; one that passed its simulation and failed on chain for the same cause is there too, with its transaction.
The Creator is told nothing: `/creator` goes on showing the amount as still to be sent, and whether and where the Creator is told is the owner's to decide.
A forward that would fail or failed for any other reason is ours or the network's (the operations wallet's balance, its own account frozen, a blockhash, a node): it fails the job, and the next run tries it again.
A forward that failed or expired, one that would fail, or a problem that stopped one being tried, fails the job with its summary, which raises the `job_failed` operator alert until a later run succeeds.
After the wallet forwards the same job applies every coin's Earnings Rule (see [Creator Earnings Destinations](creator-earnings-destinations.md)).
Money owed to Creators is not the platform's revenue: the Fee Collector's sweep leaves it in the operations wallet, and the Budget Table's rows are shares of revenue without it.
The Creator sees all of this on `/creator`, their own page: per Quote Asset what was earned, what a Graduation Fee kept, what was sent, what went to rules and what is still to be sent, per coin what it earned on the curve and in the pool, and every payment with its transaction.
There is no public creator page: `/creator` shows only the connected wallet's earnings, carries `noindex`, is left out of the sitemap, and the account menu offers "Your earnings" only once the wallet has launched a coin.
On an EVM chain there is no Creator Forward: the Creator's share is a Credit the hook books in the swap and a Payout Call pays (ADR 0025), and `creatorShares` counts Solana's coins alone.

## The rule it follows

- ADR 0009 (`docs/adr/0009-creator-earnings-off-chain.md`), accepted by the owner on 2026-10-08 (stoker#85): 1.00% Platform Fee and 0% Creator Fee on-chain, half of what the platform collects on a coin's trades forwarded to its Creator, before and after Graduation, nothing to claim.
- It supersedes ADR 0007 (`docs/adr/0007-creator-earnings-and-the-creator-forward.md`, owner 2026-10-02, stoker#53 and stoker#42), which kept 0.25% on-chain; everything else about the Creator Forward (the job, the minimum, the `creator_forwards` row written first, the Ledger entry, the alert) is as ADR 0007 set it.
- The owner's decisions: matching StonkFun's on-chain split (2026-10-08), the minimum set in SOL and not in dollars (2026-10-03), and that the creator page is the connected wallet's own with no public per-address page (2026-10-08).
- ADR 0020 (owner, 2026-11-10) amends it: the half is the Creator Ladder's first tier, and the pool share climbs.
- ADR 0011 (owner, 2026-10-25) amends it: only the coins whose Destination is the wallet are paid by Creator Forwards.
- ADR 0015 (owner, 2026-10-30): the Graduation Fee comes out of what the Creator is owed on that coin before it is forwarded.
- #76 (the owner's triage, 2026-12-10): a forward the Creator's own account cannot take waits without failing the job, by the rule #62 made for a Reward Round's payout and from the same list of failures, never a copy of it.
  That a forward is simulated before its row is written, and that one failing on chain for the same cause waits too, were the build's calls.
  Whether the Creator is told, and where, is the owner's and not decided.
- The settled line: `docs/agents/settled.md`, under "Fees and Creator Earnings", first bullet.
- The fee-figure rule (owner, 2026-10-30): only `/fees` shows a percentage; `/creator` and the coin page say "half" in words.
- ADR 0031 (owner, 2026-12-09): the Creator Fee on-chain stays 0, and every share of ADR 0009 is a share of what the platform collects after Meteora's 20% of each trading fee.

## Settings

| Setting | Home | Value today | Who changes it |
| --- | --- | --- | --- |
| The Creator's share on the curve, and the first tier's share of a pool fee | One constant, `CREATOR_SHARE_FLOOR_BPS` in `packages/contract/src/ladder.ts`, re-exported as `CREATOR_SHARE_BPS` in `apps/api/src/fees/creatorShares.ts` | `5_000` (half) | The owner, by a code change; not versioned (see How to change it) |
| The fees the share is taken of, and the on-chain Creator Fee | The coin's launch config on chain, stated for new launches as `feeModel` on `GET /v1/platform` (see [the fee model](fee-model.md)) | The platform collects 100 bps of a curve trade and 100 of a pool trade; the Creator Fee is 0 | A code change of `METEORA_FEES`, announced ahead, for coins launched after it |
| What the API says a Creator earns (`creatorForward.curveBps`, `poolBps`) | Derived in `apps/api/src/index.ts` from `feeModel` and the half | 50 and 50 | Nobody directly: it follows the chain and the constant |
| The forward's minimum | Env var `CREATOR_FORWARD_MIN_LAMPORTS`, parsed in `apps/api/src/env.ts` | Default in code `10_000_000n` (0.01 SOL); `apps/api/wrangler.jsonc` top-level vars `"10000000"`, `env.devnet` `"1000000"`; test stack `"100000"` in `tools/stack/src/index.ts`; mainnet takes the top-level figure | The owner, by a wrangler var and a deploy |
| When the job runs | The Cron Trigger `15 * * * *` in `apps/api/wrangler.jsonc` (both `triggers` blocks) and `CRONS.feeCollector` in `apps/api/src/index.ts` | Hourly at minute 15, after the Fee Collector | The owner, in both places together |
| The job's lease | `LEASE_SECONDS` in `apps/api/src/jobs.ts` | `15 * 60` seconds | A code change |
| The key that pays | Worker secret `OPERATIONS_KEY` (the operations wallet), read by `operationsKey` in `apps/api/src/env.ts` | A secret; never in the repository | The owner only |
| The rent floor for a SOL payment | Read from the chain each run (`getMinimumBalanceForRentExemption(0)`) in `apps/api/src/fees/forward.ts` | 890,880 lamports per `docs/agents/traps/chain.md` | Solana |
| The failures a forward waits for | `RECIPIENT_FAULTS` in `apps/api/src/recipientFaults.ts`, the only place they are named, and the Reward Engine's list too | Three, each the instruction that failed, its program's error code and a check of the two accounts: the associated token program's 0 on opening the Creator's account, which another key owns; the token program's 17 on the transfer, with our own account not frozen; Token-2022's 36 on the transfer, with the Creator's account asking for a memo | A deploy |
| Poll interval while a forward lands | `POLL_MS` in `apps/api/src/fees/forward.ts` | `400` ms | A code change |
| Forwards listed per request | `GET /v1/creators/:address/forwards` in `apps/api/src/routes/creatorEarnings.ts` | Default 50, from 1 to 100 | A code change |
| The creator page's refresh | `REFRESH_MS` in `apps/web/src/components/CreatorDashboard.tsx` | `10_000` ms | A code change |
| The Graduation Fee | `GRADUATION_FEE_LAMPORTS` (see [the Graduation Fee](graduation-fee.md)) | `"15000000"` in both wrangler blocks | The owner |

There is no mainnet environment in `apps/api/wrangler.jsonc` today: only the top-level (local) vars and `env.devnet`.

## Where the code lives

- The owner of the arithmetic is `apps/api/src/fees/creatorShares.ts`: `creatorShares(db, scope)`, `creatorSharesByLaunch`, `collectedSharesByLaunch`, `withheldGraduationFees`, `committedForwards`, `owedToCreators` (the one copy of what a Creator is owed, which the forward pays from and a Graduation Fee is withheld from), `creatorMoney`, `unforwarded`, `rulePots`, and the constants `CREATOR_SHARE_BPS`, `CREATOR_PAID_KINDS` and `creatorPaid`.
- The owner of the payment is `apps/api/src/fees/forward.ts`: `forwardCreatorShares({ db, cfg, operations })` returning a `ForwardSummary`.
- `apps/api/src/recipientFaults.ts`: `recipientFault`, which says whether a forward's failure is the Creator's own account's (#76); the forward asks it of a simulation's error and of a transaction's, and lists the forward under `waiting` in its `ForwardSummary` when it is.
- `apps/api/src/fees/held.ts`: `revenueHeld(db, mints)`, the revenue the Ledger shows the operations wallet still holds per token.
- `apps/api/src/fees/value.ts`: `valuer(db, minLamports)`, the minimum test at the Quote Registry's price.
- `apps/api/src/fees/graduationFee.ts`: `withholdGraduationFees`, called first by the forward.
- `packages/chain/src/transfers.ts`: `creatorForwardInstructions(from, creator, asset)`, the transfer itself.
- `apps/api/src/jobs.ts`: `runJob` (the lease, the run record, the `job_failed` alert) and `JobFailure`.
- `apps/api/src/index.ts`: the cron wiring, `POST /v1/operator/jobs/creator-forward`, and `creatorForward` on `GET /v1/platform`.
- `apps/api/src/routes/creatorEarnings.ts`: `GET /v1/creators/:address/earnings`, `GET /v1/creators/:address/forwards`, `GET /v1/launches/:mint/earnings`.
- `packages/contract/src/creatorEarnings.ts`: `CreatorEarnings`, `CreatorEarningsAsset`, `CreatorLaunchEarnings`, `CreatorForward`, `CreatorForwardList`, `CreatorBuyback`, `CoinEarnings`.
- Tables in `packages/db/src/schema.ts`: `creator_forwards` (migration `packages/db/migrations/0013_creator_forwards.sql`), `ledger_entries` (kinds `platform_fee`, `pool_fee`, `creator_forward`, `graduation_fee`), `trades.platform_fee`, `launches.creator` and `launches.earnings_destination`, `job_runs`, `job_locks`, `operator_alerts`.
- Other readers of the Creators' money: the sweep in `apps/api/src/fees/collector.ts`, the budgets in `apps/api/src/fees/budget.ts`, and `apps/api/src/routes/revenue.ts` (`creatorForwarded`, `creatorPending`).
- Web: `apps/web/src/app/(terminal)/creator/page.tsx`, `apps/web/src/components/CreatorDashboard.tsx`, the account menu link in `apps/web/src/components/WalletButton.tsx`, the coin page's "Creator earns" row in `apps/web/src/components/CoinFacts.tsx`, the client calls `getCreatorEarnings` and `listCreatorForwards` in `apps/web/src/lib/api.ts`, and the Fees page rows in `apps/web/src/app/(terminal)/fees/page.tsx`.
- EVM counterpart: none in this module; `apps/web/src/components/EvmCreatorEarnings.tsx` lists the EVM wallet's coins on `/creator`.

## What guards it

Backend, `tests/backend/src/creator-forward.test.ts`:

- Earned is half of each curve trade's Platform Fee, per Quote Asset and per coin, newest coin first: "shows what each Quote Asset and each coin earned, half of the Platform Fee its trades paid, newest coin first".
- A wallet that never launched gets empty lists, and a bad address gets 400 on both endpoints: "shows nothing for a wallet that never launched here, and refuses what is not an address".
- Quote Assets are kept apart, SOL first: "keeps a coin paired with USDC apart, in USDC, beside the SOL one".
- `GET /v1/platform` carries `shareBps` 5000, `curveBps` and `poolBps` half of what the platform collects (asserted 50 and 50), and `minLamports`: "tells every client what the platform forwards, from the fees the chain has".
- Nothing is sent before the fee is collected; after collection the exact amount arrives as plain SOL, a `creator_forward` Ledger entry is written from the operations wallet to the Creator, the forwards list shows it `paid`, and pending is 0: "earns half of every trade's Platform Fee once it is collected, pays it as plain SOL and records it on the Ledger".
- A share under the stack's 100,000-lamport minimum is not sent, stays counted in `creatorPending` on `GET /v1/revenue`, and is paid whole with the next share: "lets a share under the minimum wait, and pays it whole once it has grown past it".
- The Cron Trigger and two manual runs at once, then two more rounds, pay the share exactly once (one forward row, one Ledger entry): "pays each share exactly once, however often and however concurrently the job runs".
- With the operations wallet's USDC moved away the job answers 500 with "is owed", raises the `job_failed` alert, sends nothing, and after the money is back pays once and the alert closes: "raises an alert when a forward can't be paid, and pays it once when it can".
- The manual endpoint answers 401 without the operator token: "is behind the operator token".
- After Graduation the Creator is paid the curve share plus half of the pool fee that arrived, less the Graduation Fee, and the page shows curve and pool apart: "keeps paying the Creator: half of the pool fee the platform collects, with the creator page showing where it came from".
- The Graduation Fee comes out before the forward and never makes one negative: "is fixed when the coin graduates, withheld from the Creator's next forward in the Quote Asset, and on the Ledger against the graduation" and "never makes a forward negative: a fee larger than the share so far takes all of it, sends nothing, and waits for the next collection".
- The Burn's revenue figure equals revenue less the Creators' share, forwarded or not: "counts no part of the Creators' share in the Burn and Flywheel budgets".

Other backend files:

- The sweep leaves SOL owed to Creators behind: `tests/backend/src/fee-collector.test.ts`, "moves the operations wallet's SOL above its float to the treasury once it holds more than the threshold".
- The sweep leaves a token's Creator share behind and the forward pays it in USDC: `tests/backend/src/fee-collector.test.ts`, "claims the fees of a coin paired with USDC in USDC and sweeps them on to the treasury".
- Indexing pool trades alone changes nothing on the creator page (a pool share counts only once collected), and the chain pays the Creator 0 on the curve and in the pool: `tests/backend/src/graduation.test.ts`, "pays the Creator nothing on-chain, on the curve or in the pool: their share is the platform's to forward".
- Nothing is owed before the coin's own curve is claimed, then exactly half of what the platform collected; after Graduation half of the position's first collection and six tenths of the next, once the coin has reached the second tier: `tests/backend/src/meteora-earnings.test.ts`, "is half of what the platform collects on the curve, then each tier's share of the locked position's fees, less the Graduation Fee once".
- A forward that failed or expired is sent again: `tests/backend/src/meteora-earnings.test.ts`, "is sent again after it failed or expired, and waits while the SOL is too little for an empty wallet to hold".
- A coin paired with USDC pays in USDC, and one paired with an asset the registry cannot price pays a share however small: `tests/backend/src/meteora-fees-quotes.test.ts`, "are claimed and forwarded in the asset: a priced one once worth the minimum, one the registry cannot price however small".

UI:

- The coin page says "Half of what the platform collects on this coin" with no "%", links to `/fees`, and has no link to `/creator`; the account menu offers "Your earnings" only after a launch; `/creator` shows earned and "Still to be sent", has no claim button, asks for no signature, and after the hourly run lists the payment with its transaction: `tests/ui/src/flows.spec.ts`, "a Creator's earnings are their own page, offered once they have launched, and sent by the platform with nothing to claim".
- `/creator` carries `noindex`: `tests/ui/src/seo.spec.ts`, "every page names itself, the home page with the proposition, the site's card and its structured data".
- `/creator` is not in the sitemap and robots disallows it: `tests/ui/src/seo.spec.ts`, "the sitemap lists every section, coin and asset, the robots file names it, and the icons answer".
- Pixel baselines of the page: `tests/ui/src/visual.spec.ts`, "creator earnings page, as its Creator" and "creator earnings page of a wallet that never launched".

A forward that cannot land (#76), `tests/backend/src/creator-forward-faults.test.ts`, on a stack of its own with an API behind the Solana RPC stand-in:

- A Creator's USDC account handed to another key: the two other Creators are paid, that forward waits with nothing written, the job succeeds twice over with no `job_failed`, and after the account is handed back one run pays it once; each Creator holds what the Ledger says was sent, which is what it earned: "waits while the account at the Creator's address belongs to another key: the other Creators are paid, the job succeeds run after run, and the first run after the account is handed back pays it once".
- An account frozen by its issuer, before the run (never sent) and between the signing and the landing (failed on chain, its row `failed`): "waits while the issuer has the Creator's account frozen, whether the forward is refused before it is sent or fails on chain, and is paid once after the thaw".
- A Token-2022 account that asks for a memo: "waits while the Creator's account of a Token-2022 Quote Asset takes no transfer without a memo, and is paid once it takes one again".
- SOL under the rent-exempt minimum owed to a wallet with no SOL: "in SOL waits while the wallet is empty and the amount is under an account's rent minimum, and is paid once the wallet holds SOL".
- A failure that is ours, the operations wallet's own account frozen, which is the very error a frozen Creator's account gives: the job fails and raises its alert, whether the forward would fail or failed on chain, nothing waits, and the next run pays once: "fails the job, refused before it is sent or failed on chain, leaves the amount owed, and is paid once when the cause is mended".

Not tested:

- A run that dies between the row and the send, and the re-send of a `failed` row with the same signature: not tested.
- A forward the node's own preflight refuses after its simulation passed, the account changing in the moment between the two: not tested; it fails that run as before, and the next run's simulation reads the cause.
- An account its mint opens frozen: not tested, the local chain has no such mint.
- The `limit` query of the forwards list, and that `failed` and `expired` rows are hidden from it: not tested.
- The order forwards are sent in (asset, then largest first): not tested.

## How to change it

Changing the minimum:

1. Set `CREATOR_FORWARD_MIN_LAMPORTS` in the environment's vars in `apps/api/wrangler.jsonc` and deploy the API.
2. The same figure is the minimum of every Earnings Rule's run (`apps/api/src/fees/rules/index.ts`) and the default of the EVM Keeper's least (`keeperLeastOf` in `apps/api/src/chains/evm/keeper.ts`), so all three move together.
3. `/creator` and the coin's earnings card read it from the API (`creatorForward.minLamports`, `minLamports`), so no copy changes.

Changing the half:

1. It is one constant, `CREATOR_SHARE_FLOOR_BPS`, and it is not versioned.
2. Everything owed is recomputed from every indexed trade and every `pool_fee` entry on each run, so a new value applies to everything ever collected, not from a date: a lower value makes past forwards look overpaid (nothing is clawed back, the Creator is simply owed nothing until the sum catches up), a higher one creates a debt for all history at once.
3. A change that should apply only from a date needs a dated version for the curve share, which does not exist (the pool share has one: the Creator Ladder).
4. Also change the literal `5000` in the `creator_ladders_shares_climb` check in `packages/db/src/schema.ts` with a migration, the EVM factory's `creatorShareBps`, the tests that divide by `2n`, and every "half" in the site's copy (list below).

Changing the fees a share is taken of: [the fee model](fee-model.md); `curveBps` and `poolBps` follow the chain, a coin keeps its own config's fees and so its Creator's share for good, and a non-zero on-chain Creator Fee would need a claim flow, which ADR 0009 removed.

Changing when it runs: the cron string is written in both `triggers` blocks of `apps/api/wrangler.jsonc` and in `CRONS` in `apps/api/src/index.ts`; the forward must stay after the Fee Collector in the same handler.

Changing what happens to a forward that cannot land (#76): all of it is `sendAndRecord` in `apps/api/src/fees/forward.ts` and the function it asks, `recipientFault`.

1. Make one more kind of failure wait, or stop one waiting: one entry of `RECIPIENT_FAULTS` in `apps/api/src/recipientFaults.ts`, with the check that tells the Creator's account from ours and a test in `tests/backend/src/creator-forward-faults.test.ts`.
   The list is the Reward Engine's too, so the same entry sets a Reward Round's payout aside or stops doing so (see [Reward Rounds](reward-rounds.md)).
   An error left off the list fails the job loudly, as before #76; one wrongly on it leaves a Creator unpaid with no alert.
2. Tell the Creator: not built, and the owner's to decide.
   The reason is in the job run's summary alone (`waiting`); nothing is written to `creator_forwards` for a forward that was never sent.
   A place to keep it (a column or a table the page reads), the Creator's page as the API answers it (`CreatorEarnings` in `packages/contract/src/creatorEarnings.ts`) and a sentence on `/creator` are the change; the wording is the owner's.
3. Tell the operator: a waiting forward raises no alert, by design, since a Creator can bring one about for a transaction's fee.
   An alert of its own kind would be a new kind beside `job_failed` in `apps/api/src/jobs.ts`, and a row of the site's `/api` reference.
4. Pay an account that asks for a memo: a memo instruction before the transfer in `creatorForwardInstructions` in `packages/chain/src/transfers.ts`; the failures are read by the position of the two instructions (`PAYMENT_STEPS` in `apps/api/src/recipientFaults.ts`), which would move with it.
5. Give up on a forward after a time: not built; the amount is owed for as long as it takes, and the operations wallet keeps it.

Switching it off: there is no switch.
Removing the cron call stops payments while shares keep accruing; they are paid whole when it runs again.

What depends on it: the Graduation Fee (withheld from what is owed), the Earnings Rules (run by this job, from `rulePots`), the sweep and the Budget Table (net of `creatorMoney`), `GET /v1/revenue`, the Creator Ladder (`poolShareBps`), the rebates job that follows it in the cron.

What cannot be changed: a `creator_forwards` row that is `paid`, a Ledger entry (`ledger_entries` is append-only by a trigger, `docs/agents/traps/api-jobs.md`), the Creator of a coin (the wallet that launched it, for good), and money already sent.

Hazards from the traps:

- Every Solana job selects `chain = 'solana'`; a new query over `launches`, `trades` or `ledger_entries` here must too (`docs/agents/traps/api-jobs.md`).
- A `Date` parameter in a Drizzle `sql` template fails; pass `toISOString()` with `::timestamptz` (`ledgerTime` does).
- A correlated subquery in the fields of a one-table Drizzle select loses its table name (stoker#315).
- A SOL transfer under 890,880 lamports to an empty wallet fails (`docs/agents/traps/chain.md`).
- The forward sets no compute limit and relies on Solana's default (`docs/agents/traps/chain.md`).
- A backend test that asserts the operations wallet's balance after the cron must allow for the forward (`docs/agents/traps/backend-tests.md`).

### Repeated figures (hazards)

- The half, as code: `CREATOR_SHARE_FLOOR_BPS = 5_000` in `packages/contract/src/ladder.ts`; `${t.secondBps} > 5000` in the check `creator_ladders_shares_climb` in `packages/db/src/schema.ts`; `packages/db/migrations/0026_creator_ladder.sql` the same check; `const CREATOR_SHARE_BPS = 5_000;` in `tools/stack/src/evm.ts`; `"creatorShareBps": 5000` in `contracts/script/config/decided.json`; `"creatorShareBps": 5000` under `settings` in `packages/evm/deployments/46630.json`.
- The half, in tests as `/ 2n`: `halfOf` in `tests/backend/src/creator-forward.test.ts`; `curveBuy` in `tests/backend/src/creator-destination.test.ts`; `halfOf` in `tests/backend/src/earnings-burn.test.ts`; `tests/backend/src/graduation.test.ts`, "pays the Creator nothing on-chain, on the curve or in the pool: their share is the platform's to forward" (`curveShare`); `tests/ui/src/flows.spec.ts`, "a Creator's earnings are their own page, offered once they have launched, and sent by the platform with nothing to claim" (`share`); `tests/ui/src/earnings.spec.ts`, "a coin pointed at liquidity keeps its earnings waiting for its pool, and its Creator's page says where each coin's earnings go" (`toRule`); and as `5000` in `tests/backend/src/creator-forward.test.ts`, "tells every client what the platform forwards, from the fees the chain has" (`shareBps: 5000`) and in `tiersOf` in `tests/backend/src/creator-ladder.test.ts`.
- The half, in site copy: `CoinFacts` in `apps/web/src/components/CoinFacts.tsx` ("Half of what the platform collects on this coin", twice); `Summary` in `apps/web/src/components/LaunchForm.tsx` ("Half of what we collect"); `CreatorDashboard` in `apps/web/src/components/CreatorDashboard.tsx` ("Your coins earn you half of what the platform collects on them" and "Half of what the platform collects on a coin you launch") and `Earnings` in the same file ("half of it is yours"); `Ideas` in `apps/web/src/components/Ideas.tsx` ("Half of what the platform collects on your coin" and the figure "Half" over "of what the platform collects on your coin, to you"); `StatsDashboard` in `apps/web/src/components/StatsDashboard.tsx` ("Half or more of what the curves and pools bring in"); `FeesPage` in `apps/web/src/app/(terminal)/fees/page.tsx` ("Half of it,", "half of what arrives,", "Half of what the platform collects" and "Every coin starts on the first tier: half of what the platform collects on its trades"); `TermsPage` in `apps/web/src/app/(terminal)/terms/page.tsx` ("At least half of what the platform collects"); `generateMetadata` in `apps/web/src/app/(terminal)/coin/[mint]/page.tsx` ("its creator earns half of what the platform collects on its trades"); `Image` in `apps/web/src/app/opengraph-image.tsx` ("Creators earn half of what the platform collects on their coin"); `SECTIONS` in `apps/web/src/app/(terminal)/api/reference.tsx` ("their share of what the platform collected on their trades: half").
- 50 bps (0.5% of a trade): `tests/backend/src/creator-forward.test.ts`, "tells every client what the platform forwards, from the fees the chain has" (`toEqual([50, 50])`), and in words the note under ADR 0020's status.
- The minimum 0.01 SOL: `CREATOR_FORWARD_MIN_DEFAULT_LAMPORTS` in `apps/api/src/env.ts`, `CREATOR_FORWARD_MIN_LAMPORTS` in the top-level `vars` and in `env.devnet.vars` of `apps/api/wrangler.jsonc` (devnet's own 0.001), `creatorForwardMinLamports` in `startStack` in `tools/stack/src/index.ts` (the test stack's own 0.0001), the comment above `REBATE_MIN_DEFAULT_LAMPORTS` in `apps/api/src/env.ts` ("the Creator Forward's own minimum") beside the rebates' separate default, and "0.01 SOL" in `docs/adr/0007-creator-earnings-and-the-creator-forward.md`.
- The hourly schedule: `triggers` at the top level and in `env.devnet` of `apps/api/wrangler.jsonc` (`"15 * * * *"`), `CRONS` in `apps/api/src/index.ts` (`feeCollector: "15 * * * *"`), and in copy `Earnings` in `apps/web/src/components/CreatorDashboard.tsx` ("within about an hour"), `NOT_YET` and `EarningsCard` in `apps/web/src/components/EarningsCard.tsx` ("about once an hour"), `StatsDashboard` in `apps/web/src/components/StatsDashboard.tsx` ("within the hour").
- The Ledger kinds a Creator's share leaves under: `CREATOR_PAID_KINDS` in `apps/api/src/fees/creatorShares.ts`, written again as string literals in `settle` in `apps/api/src/fees/forward.ts` (`kind: "creator_forward"`), `LEDGER_KIND` in `apps/api/src/fees/rules/buyback.ts` and `markPaid` in `apps/api/src/rewards/engine.ts` (`kind: "holder_dividend"`).
- `POLL_MS = 400`: `apps/api/src/fees/forward.ts`, `apps/api/src/fees/rules/buyback.ts`, and each other job that waits for a transaction (search for `POLL_MS`).

## History

- 2026-10-03: stoker#56 (for stoker#53 and stoker#42, commit 234e1e18), ADR 0007: the 0.75% / 0.25% split and the Creator Forward, the `creator_forwards` table (migration `0013`).
- 2026-10-08: stoker#87 (for stoker#85, commit 6bf9c870), ADR 0009: everything forwarded, the claim card and `creator_fee_claims` removed (migration `0019`).
- 2026-11-02: stoker#158 (for stoker#157, commit f3941f85), ADR 0015: the Graduation Fee withheld before a forward; the Fees page.
- 2026-11-09: stoker#189 (for stoker#187, commit 20e1834b), ADR 0019: the Budget Table, net of the Creators' share; the floor of 50% settled by the owner.
- 2026-11-10: stoker#192 (for stoker#188, commit 62bfb75a), ADR 0020: the pool share by Creator Tier.
- 2026-11-10: stoker#193 (for stoker#113 and stoker#184, commit 5960fa3a), ADR 0011: forwards pay only the coins whose Destination is the wallet; `held.ts` and `rules/` added.
- 2026-11-25: stoker#272 (for stoker#252, commit d6f5631e): a `chain` column on the tables, every Solana query scoped to `solana`.
- 2026-11-28: stoker#293 (for stoker#254, commit b855e65a): the EVM jobs; `creatorMoney` and `revenueHeld` scoped to Solana's Ledger.
- 2026-12-10: this record written for issue #23 of this repository.
- 2026-12-10, #12: a curve trade's fee is collected by its own coin's claim, and `owedToCreators` is the one copy of what a Creator is owed.
- 2026-12-10, #76: a forward the Creator's own account cannot take waits and no longer fails the job on every run; a forward is simulated before its row is written; the failures are the Reward Engine's list, moved to `apps/api/src/recipientFaults.ts` for both.
- 2026-12-17, #84: the curve fee is 1.25%, so a Creator's half is 0.50% of a curve trade; no code of this feature changed.
- 2026-12-18, #19: Meteora is the only Solana venue; the feature ran on another venue before. The first tier's pool share is 0.5% of a trade.
