# Graduation

- In one line: The moment a Launch's curve sells out and its liquidity moves to a pool, where the coin trades from then on.
- Venue: DBC and DAMM v2: the watch is the keeper, with a switch and a balance alert

## What it does

Graduation is the moment a Launch's curve sells out and its liquidity moves to a Meteora DAMM v2 pool, after which the coin trades there like any other coin.
It is ours to send: the graduation watch is the keeper, and on its next run moves a sold-out curve into its pool with the operations wallet, which pays the pool's rent.

What a trader and a Creator can rely on:

- A curve is complete when the last of the coins it sells are bought: the quote of that buy carries `completesCurve: true`, and the buy is charged only for the coins the curve has left (`docs/features/curve-trading.md`).
- From that buy until the Graduation the coin is `graduating`: its summary carries `curve.status: "graduating"` with `completedAt`, `graduation` is null, and `GET /v1/launches/:mint/quote` and `POST /v1/trades/prepare` answer 409, "This coin's curve has sold out and it is moving to its pool. Trading opens there within a minute."
- The Graduation moves the coins the curve kept for the pool (206.9 billion of the 1 trillion) and the Quote Asset it raised into one DAMM v2 pool, which opens at the price the curve ended on.
  Meteora keeps 0.2% of that liquidity, and on a taxed coin the tax rate's share of the raise; what it kept of the raise is on the coin's Graduation (`graduation.venueKept`).
- The pool's whole liquidity is one position, permanently locked, whose NFT the operations wallet holds: nothing goes to the Creator and nothing is burned.
  Every later addition joins that position (`docs/features/locked-liquidity.md`).
- The Creator is paid nothing on-chain, on the curve or in the pool; the position's fees are platform revenue, of which the Creator's share is forwarded.
- When the Indexer sees the Graduation it records it once: the pool, the transaction's signature, its slot and time, and the wallet that sent it.
  The same delivery again changes nothing.
- A graduated coin reads `curve.status: "graduated"` everywhere (its page, the board, the operator's counts), whatever the last indexed curve trade said, and `graduation` carries the pool, the signature, `graduatedAt`, `sender` and the pool's latest price.
- After that the same two endpoints trade in the pool.
  Where a coin trades is read from the chain on every quote, never from the index, so a late webhook cannot send a trade to the wrong place.
  A pool that takes no swaps right now answers 409, "This coin's pool is not open for trading right now. Try again in a few seconds."
- A pool trade fills at exactly its quote, pays 1.25% as on the curve, a fifth of it Meteora's, and pays no referral; a trade that would fill worse than the chosen slippage fails on-chain (DAMM v2's `ExceededSlippage`, 6002) for the network fee alone.
- A buy paid with SOL works in the pool of a coin paired with another Quote Asset, as on the curve.
- The coin keeps one trade history, one chart and one price series across Graduation: pool trades are stored with `venue: "pool"` beside the curve's.
- The Graduations and pool swaps of coins on somebody else's config are ignored.

What the operator can rely on:

- The graduation watch runs every minute.
- Any wallet may send a Graduation, and the Indexer stores whichever landed: our keeper's, Meteora's own, or a stranger's.
  The graduated liquidity is the platform's one locked position whoever sent it, since the config says whose it is.
- The keeper sends each step only while the chain says it is still owed, each in its own transaction: `create_locker` for a coin with a Creator Lock, `migration_damm_v2`, then `withdraw_leftover` for the few raw units the curve neither sold nor pooled.
  A step another keeper landed first is no failure, and a leftover that is not withdrawn never holds a Graduation up.
- The keeper has a switch, `GRADUATION_KEEPER`.
  Off, the watch sends nothing, still indexes a Graduation it finds on chain, and alerts the operator in words that name the switch.
- A coin that has waited longer than the alert threshold raises one `graduation_stuck` alert, sent once to the alert webhook and listed on `GET /v1/operator/alerts` behind the operator's bearer credential.
  Before alerting, the watch asks the chain: when the curve did graduate and only the webhook missed it, the Graduation is indexed and no alert is raised.
  The alert resolves by itself when the Graduation is indexed.
- The watch reads the chain's clock, never the server's: a curve's wait is the block time of the chain's current slot less `completedAt`, the block time of the buy that sold it out (issue #89).
  On a run in which the chain gives no block time no curve is overdue: the watch still graduates what it can, raises no alert, and says so in its log.
- One Graduation that fails (a node that refuses it, a blockhash that expires) never stops the others: the run graduates every other coin, alerts on that one once it has waited, and then fails as a whole so the operator hears of it.
- The keeper's wallet is watched: while the operations wallet holds less than `KEEPER_MIN_LAMPORTS` one alert is open (`keeper_low`, subject `solana`), posted once, and it closes on the run that finds the wallet funded again.
- For a while after a Graduation the watch's poll reads the new pool's history every run and indexes any trade the webhook did not deliver; after that the pool stays in the poll's rotation (`docs/features/indexer.md`).
- Where Helius's API key and webhook id are set, the graduated pool's address is added to the Helius webhook before the Graduation is recorded, so pool trades keep arriving with nobody editing the webhook.

What the coin page shows (`apps/web/src/components/CurveProgress.tsx`, `TradePanel`, `TradeHistory`, `CoinFacts`), in the venue's words from `apps/web/src/lib/venue.ts`:

- Before: the share of the Graduation Target raised, as one bar under the chart, with what is left to raise.
- Graduating: 100%, "The curve sold out. The coin is moving to its own Meteora pool, which takes about a minute.", and the trade panel paused.
- Graduated: the "Graduated" tag with a link to the Meteora pool, the panel trading again with "This coin trades in its Meteora pool now.", a "Graduated to its Meteora pool" row in the trade history linking the Graduation's transaction, the pool and that transaction among the coin's addresses, and what Meteora kept of the raise.
- The page follows all of this by itself, with no reload.

On the local chain the API's own watch graduates a coin as everywhere else; `migrateCurve` in `tools/localnet/src/index.ts` plays somebody else's keeper for a test.

Not this record's:

- The Graduation Target's value for each Quote Asset: `docs/features/quote-assets.md`.
- Completing a curve as a trade, quotes and slippage on the curve: `docs/features/curve-trading.md`.
- How the Indexer decodes and stores trades, candles and holders: `docs/features/indexer.md`.
- The launch shape, which fixes what the curve sells and what is left for the pool: `docs/features/launch.md`.
- The Graduation Fee, the Fee Collector, the Creator Ladder and its Active Days, the Creator Lock, the Reward Tax, the Reward Liquidity and the other liquidity additions each have their own record.
- An EVM coin's Graduation is the Graduation Hold (ADR 0024: the target held for one hour, no migration), read by `apps/api/src/evm/coinReads.ts` and sent by `apps/api/src/chains/evm/keeper.ts`; the EVM chain family has its own record.

## The rule it follows

- ADR 0031 (`docs/adr/0031-solana-on-meteora-dbc-and-damm-v2.md`, owner, 2026-12-09): Graduation is ours to send and pay for, any wallet may send it, and the graduated liquidity is one permanently locked position of the platform's that every addition joins.
- Who owns a graduated pool's fees: `docs/adr/0001-fee-model.md` and `docs/adr/0009-creator-earnings-off-chain.md`: the platform, with the Creator's share forwarded off chain.
- Which wallet holds those roles: `docs/adr/0004-key-custody.md`, the one hot operations wallet (owner).
- Pool trades are built on the server like every other transaction: `docs/adr/0003-server-built-transactions.md`.
- The Helius webhook watches our own accounts and each graduated pool, never a quote mint (owner, 2026-10-04; `docs/agents/traps/api-jobs.md`).
- The glossary's words: "Graduation" and "Graduation Target" in `CONTEXT.md`.
- Agent's calls, with no owner's verdict recorded for them: the alert threshold of 300 seconds, the backfill window of 900 seconds, the poll's 150 transactions a run, the 50 signatures searched, the keeper's floor, and that a leftover's failure is only logged.

## Settings

A row's home is the one place the figure is set.
This project has deployed nothing: the values under "Today" are what the repository holds.

| Setting | Home | Today | Who may change it |
|---|---|---|---|
| Who sends a Graduation and pays for it | The API's `OPERATIONS_KEY` | The operations wallet | The owner |
| Whether the watch sends Graduations itself | `GRADUATION_KEEPER`, optional, `on` or `off` (`apps/api/src/env.ts`) | Unset, so on | The operator, by a deploy |
| The keeper's least SOL before the `keeper_low` alert | `KEEPER_MIN_LAMPORTS`, optional; default `KEEPER_MIN_DEFAULT_LAMPORTS` in `apps/api/src/env.ts`; refused at or above `SWEEP_FLOAT_LAMPORTS` | Unset, so 250,000,000 lamports (0.25 SOL) | The operator, by a deploy |
| The graduated pool's fee, its type and who owns its liquidity | The coin's config, written by `buildConfig` in `packages/chain/src/meteora/config.ts` (`docs/features/config-registry.md`) | 1.25%, in the Quote Asset for a standard coin and compounding at 0% for a taxed one; the whole liquidity the platform's, locked | Nobody, for a config already made |
| The DAMM v2 config a Graduation names | `METEORA` in `packages/chain/src/meteora/programs.ts`, from the SDK's own constants | The same on every cluster | Meteora |
| Compute-unit limits | `GRADUATION_COMPUTE_UNITS` in `packages/chain/src/meteora/instructions.ts`; `STEP_COMPUTE_UNITS` in `apps/api/src/venues/meteora/graduate.ts` for the other two steps | 600,000 and 200,000 | A code change, from a measurement |
| The watch's schedule | `triggers.crons` in `apps/api/wrangler.jsonc` | `* * * * *`, every minute | The owner, by a deploy; `CRONS` in `apps/api/src/index.ts` must match |
| How long a sold-out curve may wait before the alert, on the chain's clock | `GRADUATION_ALERT_AFTER_SECONDS` in `apps/api/wrangler.jsonc`; required, a whole number above zero | 300 (5 on a test stack, set in `tools/stack/src/index.ts`) | The owner, by a deploy |
| How long after a Graduation the pool's history is read every run | `POOL_BACKFILL_SECONDS` in `apps/api/wrangler.jsonc`; required, a whole number above zero | 900 (8 on a test stack, set in `tools/stack/src/index.ts`) | The owner, by a deploy |
| Transactions one run of the poll reads, the pool backfill's included | `POLL_TRANSACTIONS_PER_RUN` in `apps/api/src/poll.ts`; the Indexer's record | 150 | A code change |
| Curve signatures searched for a missed Graduation | `BACKFILL_SIGNATURES` in `apps/api/src/graduation.ts` | 50 | A code change |
| Where alerts are posted | The secret `ALERT_WEBHOOK_URL`, declared in `apps/api/src/env.ts` | Unset: alerts are recorded and logged, and posted once it is set | The owner |
| Keeping the Helius webhook's addresses current | The secrets `HELIUS_API_KEY` and `HELIUS_WEBHOOK_ID`, set together or not at all (`heliusConfig` in `apps/api/src/env.ts`) | Unset: nothing is called, and the webhook's addresses are kept by hand | The owner |
| The Graduation Fee fixed on a Graduation as it is indexed | `GRADUATION_FEE_LAMPORTS`; the Graduation Fee's own record | See that record | The owner |
| How soon an open coin page shows a Graduation | `REFRESH_MS` in `apps/web/src/components/CoinMarket.tsx` | 4,000 ms | A code change |

## Where the code lives

`apps/api/src/graduation.ts` owns the watch: `watchGraduations` (each sold-out curve put to its venue, the stuck alert, the missed Graduation, the poll, the keeper's balance) and `notifyPending` (alerts to the log and the webhook).
What belongs to the venue is behind the venue seam (`docs/features/venue-seam.md`): `graduate` in `apps/api/src/venues/meteora/graduate.ts` sends the steps, `decode` in `apps/api/src/venues/meteora/decode.ts` reads the Graduation and the pool's swaps, `tradeMarket` in `apps/api/src/venues/meteora/market.ts` picks the curve or the pool and holds the two 409 refusals.

On the chain, `packages/chain`:

- `packages/chain/src/meteora/state.ts`: `curveStatus` and `graduationStep`, read from the curve's own account.
- `packages/chain/src/meteora/instructions.ts`: `createLockerInstructions`, `graduationIx`, `withdrawLeftoverIx`.
- `packages/chain/src/meteora/damm.ts` and `packages/chain/src/meteora/quotes.ts`: a swap in the pool and its quote.
- `packages/chain/src/meteora/decode.ts`: the Graduation with its sender, its position and what left the curve's vaults, and every pool swap.

In the API, `apps/api`:

- `apps/api/src/chainClock.ts`: `chainNow`, the block time of the chain's current slot, which the watch counts a curve's wait on.
- `apps/api/src/index.ts`: the `scheduled` handler runs job `graduation-watch` under its lease on the every-minute cron, then `notifyPending`; `GET /v1/operator/alerts`; `POST /v1/webhooks/helius` and the fast path `POST /v1/transactions/:signature`, both of which index a Graduation.
- `apps/api/src/indexer.ts`: `indexGraduation` (the webhook's address first, then the `graduations` row, then the alert resolved), `indexPoolTrade`, and `completedAt` stamped on the curve by the buy that sells it out.
- `apps/api/src/poll.ts`: `pollChain`, which reads the new pool's history.
- `apps/api/src/helius.ts`: `watchAddresses`, the one call to Helius's webhook API.
- `apps/api/src/routes/trades.ts`: `curveProgress` is the status every summary shows.
- `apps/api/src/routes/launches.ts`: the `graduation` object on a coin's summary, and the board's `status` filter and `graduation` sort.
- `apps/api/src/jobs.ts`: `runJob`, the lease and the run's record that `GET /v1/operator/jobs?job=graduation-watch` reads.

In the database, `packages/db/src/schema.ts`:

- `curves`: `status` and `completed_at`.
- `graduations`: one row per graduated coin, keyed by `mint`, with `chain`, `pool` (unique), `signature`, `slot`, `graduated_at`, `sender`, `venue_kept`, `price` and `price_slot` (the pool's latest trade), `indexed_at`, `backfilled_until` and `backfill_closed_at` (the pool backfill's cursor and its end); the Graduation Fee's four columns and `active_days` belong to other records.
- `operator_alerts`: kind `graduation_stuck`, one row per coin, and `keeper_low`.
- `trades`: pool trades with venue `pool`.

In the contract, `packages/contract/src/trades.ts`: `Graduation`, `CurveProgress` and `TradeQuote` (`venue`, `completesCurve`).

On the site, `apps/web`:

- `apps/web/src/components/CurveProgress.tsx`: the bar and the three states.
- `apps/web/src/lib/curveProgress.ts`: how far a curve is and how the percentage is written, for the coin's page, the board, the landing and the launch form's preview alike; `tests/ui/src/visual.spec.ts`, "a live coin is as far along its curve on the landing as on its own page", holds two of them together.
- `apps/web/src/components/TradePanel.tsx`: the pause while graduating, the completing buy's note and the pool's wording.
- `apps/web/src/components/TradeHistory.tsx` and `apps/web/src/components/CoinFacts.tsx`: the Graduation's row, the pool, the transaction and the liquidity's state.
- `apps/web/src/components/CoinRow.tsx` and `apps/web/src/components/BoardCard.tsx`: the board's "Graduating" and "Graduated".
- `apps/web/src/components/OperatorView.tsx`: the open alerts.

By hand, `tools/mainnet/keeper.ts` graduates a sold-out curve from any wallet.

## What guards it

- `tests/backend/src/meteora-tracer.test.ts`
  - "is graduated by one run of the graduation watch, into one locked position the platform's wallet holds": the sender is the operations wallet, what Meteora kept is 0.2% of the target, the leftover is withdrawn, the position holds the pool's whole liquidity permanently locked, the pool opens at the curve's last price, and what it cost the wallet is under a fifth of the keeper's floor.
  - "trades on in its DAMM v2 pool at the quote, and reads on from the same endpoints": 1.25%, the wallet's balances to the unit, one history, one chart and one price.
- `tests/backend/src/graduation.test.ts`
  - "shows a sold-out Launch as graduating, then graduated once anybody's keeper moves it to its pool": the 409 in between, the Graduation recorded with its pool, signature, time and sender, and a replay changing nothing.
  - "fails a pool trade that would fill worse than the chosen slippage, costing only the network fee": error 6002.
  - "works the same for a coin whose mint sorts before SOL, which turns round the two mints a pool's address is derived from".
  - "pays the Creator nothing on-chain, on the curve or in the pool: their share is the platform's to forward".
  - "ignores the Graduations and pool trades of coins on somebody else's config".
  - "indexes a Graduation the webhook missed instead of alerting".
  - "keeps operator alerts behind the operator token": 401 without it.
- `tests/backend/src/meteora-indexer.test.ts`, on an API whose keeper is switched off
  - "alerts once a sold-out curve has waited the configured time with the keeper stopped, and closes the alert when anyone graduates the coin": the alert's words name the switch, and a stranger's Graduation leaves the position's NFT in the operations wallet's account all the same.
  - "indexes swaps sent straight to DAMM v2 with the amounts the API quotes, by the webhook, by the pool backfill, and by the poll once that has closed".
  - "alerts once when the keeper's wallet falls under its least, and closes the alert when the wallet is funded again".
- `tests/backend/src/chain-clock.test.ts`, "alerts a sold-out curve once it has waited the threshold by the chain's clock, not before, and not while the chain gives no time".
- `tests/backend/src/meteora-quotes.test.ts`: a coin paired with each kind of Quote Asset, and a taxed coin, graduated by the watch and traded in its pool.
- `tests/backend/src/meteora-lock.test.ts`: a coin with each Creator Lock step graduated by the watch, its escrow first.
- `tests/backend/src/pay-with-sol.test.ts`, "works in a graduated coin's pool too".
- `tests/backend/src/helius.test.ts`: the webhook gains a graduated pool when its Graduation is indexed, once, and never gains a quote mint.
- `tests/backend/src/board.test.ts`: the `graduation` sort and the `status` filter.
- `tests/backend/src/operator.test.ts`: a failed job's `job_failed` alert and its resolution, which is how a failing watch shows, and "is refused when it is not under the sweep's float, which every sweep would leave the wallet short of".
- `tests/backend/src/mainnet-tools.test.ts`, "graduates a sold-out curve by hand, the escrow of a Creator Lock first, from a wallet that is not the platform's".
- `tests/ui/src/graduation.spec.ts`: "a coin graduates from the curve to its Meteora pool and keeps trading on the same page" and "a trader can sell out of a graduated coin they bought on the curve".
- `tests/ui/src/visual.spec.ts` holds the baseline `coin-graduated.png`.

Not tested:

- The keeper racing another keeper, and a Graduation whose leftover fails.
- The 409 of a pool that takes no swaps right now.
- The alert's second wording, for a curve that graduated on-chain but whose Graduation is not among the last 50 signatures.
- A failed call to Helius's webhook API stopping the Graduation from being recorded, so that Helius delivers it again.
- A Graduation that throws being that coin's alone, with the run failed after the others were graduated.
- The refusal of a referral in the pool, by a test of its own.

## How to change it

The alert threshold or the backfill window:

1. Change `GRADUATION_ALERT_AFTER_SECONDS` or `POOL_BACKFILL_SECONDS` in `apps/api/wrangler.jsonc`, in both blocks: the top-level `vars` and `env.devnet.vars`, since an environment inherits nothing.
2. Update the copies that state the value in words: `docs/agents/traps/api-jobs.md` ("900 in production, 8 on the test stack") and the comments in `tools/stack/src/index.ts`.
3. The test stack's own values (5 and 8 seconds, `tools/stack/src/index.ts`) are separate on purpose; the tests follow them through `env()` and wait the threshold out on the chain's clock (`chainTimePasses` in `tests/backend/src/client.ts`).

The watch's schedule:

1. The cron lives in `triggers.crons` in `apps/api/wrangler.jsonc`, again in both blocks.
2. `CRONS.graduationWatch` in `apps/api/src/index.ts` is a second copy that must be the same string, which `pnpm lint` holds, and `GRADUATION_WATCH_CRON` in `tools/stack/src/index.ts` a third.
3. The `reward-tax-lock` and `metadata-upload` jobs and the EVM Indexer run on the same trigger, so they move with it.

Stopping or starting the keeper: set `GRADUATION_KEEPER` to `off` or `on` in `apps/api/wrangler.jsonc` for the environment and deploy.
Off is for a wallet that must not send (a key being changed, a fault in the Graduation) or for leaving Graduations to Meteora's own keeper; a sold-out curve then waits, and the alert says so after `GRADUATION_ALERT_AFTER_SECONDS`.
`tools/mainnet/keeper.ts` graduates one coin by hand meanwhile.

The keeper's floor: set `KEEPER_MIN_LAMPORTS` for the environment and deploy; the alert follows at the next run of the watch.
The default was sized on the local chain: one Graduation cost the keeper 24,665,360 lamports (2026-12-10), so 0.25 SOL is about ten Graduations of warning, and a config costs less than a Graduation.
It must stay under `SWEEP_FLOAT_LAMPORTS`, which is what a sweep leaves the wallet, or the alert would open after every sweep; the API refuses to start otherwise.
`docs/runbooks/mainnet.md` repeats the 0.25 SOL.

Switching the alert's delivery off: unset `ALERT_WEBHOOK_URL`; alerts are still recorded and listed.
The watch itself has no switch, and removing it would stop Graduations and the Indexer's poll.

Switching the webhook upkeep off: unset both `HELIUS_API_KEY` and `HELIUS_WEBHOOK_ID`; each graduated pool must then be added to the Helius webhook by hand, or its trades arrive only through the fast path and the poll.

The graduated pool's fee or who owns its liquidity: in `buildConfig`, with ADR 0031 amended first; it reaches only coins launched on configs made afterwards.

The wording a visitor reads is the venue's entry of `VENUES` in `apps/web/src/lib/venue.ts`, and the 409 messages are in `tradeMarket`; `tests/ui/src/graduation.spec.ts`, `tests/backend/src/graduation.test.ts` and `tests/backend/src/meteora-tracer.test.ts` match on them, and the baseline `coin-graduated.png` shows it.

Carrying the Graduation in the completing buy, which ADR 0031 leaves for later: the keeper stays the backstop, and `graduate` already sends a step only while the chain says it is owed.

What depends on Graduation:

- The Graduation Fee is fixed on the `graduations` row as the Graduation is indexed.
- The Fee Collector claims each graduated pool's position fees, and the Creator Forward shares them out.
- The Creator Ladder counts Active Days from the pool's trades.
- The Creator Lock releases on a clock that starts at the buy that sold the curve out, and its escrow exists from the Graduation.
- The Reward Liquidity, the Stoke Launch, the `liquidity` Creator Earnings Destination and the budgets' liquidity additions act only in a graduated pool.
- The holder list labels the pool's vault `pool`, the curve's `curve` and a Creator Lock's escrow `lock` (`holderKinds` in `apps/api/src/venues/meteora/market.ts`).

What cannot change:

- A pool that exists: its address, its fee and its position's owner were fixed at its Graduation, and what Meteora keeps is the program's.
- A `graduations` row once written: the Graduation is recorded once and never undone.

## History

- The feature ran on another venue before #19.
- 2026-09-27, stoker commits 4c0ade89, 41bb35fa, 6f6f1e4d and 26e2b817: the Indexer records Graduation, the API trades in the pool, the graduation watch alerts on a stuck one, and the coin page and the board show it.
- 2026-10-01, stoker#36 (for stoker#11): the Indexer adds each graduated pool to the Helius webhook through Helius's API.
- 2026-10-04, stoker#65 (for stoker#23) and stoker#67: the graduation watch backfills a new pool's trades while the webhook catches up, a bounded amount of work a run.
- 2026-10-04, stoker#66: the Helius webhook never watches a quote mint (owner).
- 2026-11-02, stoker#158 (for stoker#157, ADR 0015): the Graduation Fee is fixed on the `graduations` row as the Graduation is indexed.
- 2026-11-10, stoker#192 (for stoker#188, ADR 0020): `graduation.creatorTier` and `active_days`.
- 2026-11-25, stoker#272 (for stoker#252): the watch, the pool backfill and pool trades read Solana's rows alone, beside the EVM chains'.
- 2026-12-10, #22: this record written.
- 2026-12-10, #21: the watch asks the coin's venue (`Venue.graduate`) and is handed the operations key.
- 2026-12-10, #10: the watch graduates a sold-out curve itself, paid by the operations wallet.
- 2026-12-10, #14: `venue_kept` on the `graduations` row and `graduation.venueKept` on the coin's summary.
- 2026-12-10, #16: a Graduation's sender is stored and answered; the keeper's switch and its wallet's own alert; one failing Graduation no longer stops the run's others; the pool backfill moved to the Indexer's poll.
- 2026-12-10, #39: `KEEPER_MIN_LAMPORTS` refused at the sweep's float has a test; what the figure pays for is measured in `docs/features/operator-view-jobs-and-alerts.md`.
- 2026-12-17, #18: the site says a Graduation in the venue's words and shows what the venue kept of the raise on the coin's page; the Graduation's `sender` is not shown.
- 2026-12-17, #89: the watch counts a curve's wait on the chain's clock.
- 2026-12-17, #84: one module works out a curve's progress for every page.
