# Graduation

- In one line: The moment a Launch's curve sells out and its liquidity moves to a pool, where the coin trades from then on.
- Venue: LaunchLab and CPMM; on Meteora the watch is the keeper, with a switch and a balance alert

## What it does

Graduation is the moment a Launch's curve sells out and its liquidity moves to a Raydium CPMM pool, after which the coin trades there like any other coin.
This record describes it on Raydium LaunchLab and CPMM, where every coin launched until the Meteora venue.
On Meteora (issue #10) Graduation is ours to send: the same watch is the keeper, and on its next run moves a sold-out curve into its DAMM v2 pool with the operations wallet, which pays the pool's rent; the whole liquidity is one permanently locked position the platform's wallet holds.
`docs/features/meteora-api-venue.md` is that venue's record; the watch, the alert and what the Indexer stores are the same for both.

What the operator can rely on, on Meteora (issue #16):

- Any wallet may send a Graduation, and the Indexer stores whichever landed, with its time and the wallet that sent it (`graduation.sender` on a coin): our keeper, Meteora's own, or a stranger.
  The graduated liquidity is the platform's one locked position whoever sent it, since the config says whose it is.
- The keeper has a switch, `GRADUATION_KEEPER`.
  Off, the watch sends nothing, still indexes a Graduation it finds on chain, and alerts the operator (`graduation_stuck`) once a sold-out curve has waited the configured time, in words that name the switch; the alert closes when the coin graduates.
- The watch reads the chain's clock, never the server's: a curve's wait is the block time of the chain's current slot less `completedAt`, the block time of the buy that sold it out (issue #89).
  On a real cluster the two clocks are a second or two apart and nothing changes; on a local chain the server's runs ahead, and would alert a curve the moment it sold out.
  On a run in which the chain gives no block time no curve is overdue: the watch still graduates what it can, raises no alert, and says so in its log.
  This holds on both venues.
- One Graduation that fails (a node that refuses it, a blockhash that expires) never stops the others: the run graduates every other coin, alerts on that one once it has waited, and then fails as a whole so the operator hears of it.
- The keeper's wallet is watched: while the operations wallet holds less than `KEEPER_MIN_LAMPORTS` one alert is open (`keeper_low`, subject `solana`), posted once, and it closes on the run that finds the wallet funded again.

What a trader and a Creator can rely on:

- A curve is complete when the last of the coins it sells are bought: the quote of that buy carries `completesCurve: true`, and the coin page says the buy "takes the last coins on the curve and starts graduation" before it is signed.
- LaunchLab takes only what the curve still needs from a buy that sends more and refunds the rest (`spike/launchlab-devnet/README.md`, question 4).
- From that buy until the migration the coin is `graduating`: its summary carries `curve.status: "graduating"` with `completedAt`, `graduation` is null, and `GET /v1/launches/:mint/quote` and `POST /v1/trades/prepare` answer 409, "This coin's curve has sold out and Raydium is moving it to its pool."
- Only Raydium's migrate wallet can graduate a pool: LaunchLab's `migrate_to_cpswap` accepts no other signer, and Raydium's crank sends it within seconds (9 seconds for our own platform on real devnet, 2026-09-27).
  Nothing of ours sends the migration or pays for it, and nothing of ours can hurry it.
- The migration moves the coins the curve did not sell (206.9 billion of the 1 trillion Launch Shape) and the Quote Asset it raised into one CPMM pool, whose address is fixed by the PlatformConfig's CPMM config and the two mints.
- The pool's liquidity is locked in Raydium's lock program, and the Fee Key for the whole of it is minted to the platform's wallet: nothing goes to the Creator and nothing is burned.
- The platform is the pool's creator, so the pool's creator fee is platform revenue; the Creator is paid nothing on-chain, on the curve or in the pool.
- When the Indexer sees the migration it records the Graduation once: the pool, the migration's signature, its slot and time.
  The same delivery again changes nothing.
- A graduated coin reads `curve.status: "graduated"` everywhere (its page, the board, the operator's counts), whatever the last indexed curve trade said, and `graduation` carries the pool, the signature, `graduatedAt` and the pool's latest price.
- The pool opens one second after the migration by the chain's clock; until then quote and prepare answer 409, "This coin's pool opens in a moment."
  If Raydium has switched swaps off in the pool they answer 409, "Raydium has paused trading in this coin's pool."
- After that the same two endpoints trade in the pool.
  Where a coin trades is read from the chain on every quote, never from the index, so a late webhook cannot send a trade to the wrong venue.
- A pool trade fills at exactly its quote, its fees are the pool's own rates read from the chain, a referral fee never applies there, and a trade that would fill worse than the chosen slippage fails on-chain (CPMM's `ExceededSlippage`, 6005) for the network fee alone.
- A buy paid with SOL works in the pool of a coin paired with another Quote Asset, as on the curve.
- The coin keeps one trade history, one chart and one price series across Graduation: pool trades are stored with `venue: "pool"` beside the curve's.
- Swaps and migrations of other platforms' coins are ignored.

What the operator can rely on:

- The graduation watch runs every minute.
- A coin that has waited longer than the alert threshold for Raydium raises one `graduation_stuck` alert, sent once to the Worker's log and to the alert webhook, and listed on `GET /v1/operator/alerts` behind the operator's bearer credential.
- Before alerting, the watch asks the chain: when the curve did migrate and only the webhook missed it, the migration is indexed and no alert is raised.
- The alert resolves by itself when the migration is indexed.
- For a while after a Graduation the watch reads the new pool's history every run and indexes any trade the webhook did not deliver, then stops; a trade delivered twice is still one trade.
- Where Helius's API key and webhook id are set, the graduated pool's address is added to the Helius webhook before the Graduation is recorded, so pool trades keep arriving with nobody editing the webhook.

What the coin page shows (`apps/web/src/components/CurveProgress.tsx`, `TradePanel`, `TradeHistory`, `CoinFacts`):

- Before: the share of the Graduation Target raised, as one bar under the chart, with what is left to raise.
- Graduating: 100%, "The curve sold out. Raydium is moving the coin to its own pool, which takes a few seconds.", and the trade panel paused.
- Graduated: the "Graduated" tag with a link to the Raydium pool, the panel trading again with "This coin trades in its Raydium pool now.", a "Graduated to its Raydium pool" row in the trade history linking the migration, and the pool and the Graduation transaction among the coin's addresses.
- The page follows all of this by itself, with no reload.

On the local chain there is no Raydium, so `migrateCurve` in `tools/localnet` plays the crank with a stand-in migrate wallet.

Not this record's:

- The Graduation Target's value for each Quote Asset: `docs/features/quote-assets.md`.
- Completing a curve as a trade, quotes and slippage on the curve: `docs/features/curve-trading.md`.
- How the Indexer decodes and stores trades, candles and holders: `docs/features/indexer.md`.
- The Launch Shape, which fixes what the curve sells and what is left for the pool: `docs/features/launch.md`.
- The Graduation Fee has its own record.
- The Fee Collector, which collects the pool's creator fee and the Fee Key's fees, has its own record.
- The Creator Ladder and its Active Days, which start counting at Graduation, have their own record.
- The Creator Lock's vesting after Graduation has its own record.
- The Reward Tax lock (job `reward-tax-lock`, which runs on the same cron after the watch) has its own record.
- The Reward Liquidity and the other liquidity additions to a graduated pool have their own records.
- An EVM coin's Graduation is the Graduation Hold (ADR 0024: the target held for one hour, no migration), read by `apps/api/src/evm/coinReads.ts` and sent by `apps/api/src/chains/evm/keeper.ts`; the EVM chain family has its own record.

## The rule it follows

- "Only Raydium's migrate wallet can graduate a pool, and its crank migrates a new platform's pools within seconds (proven on real devnet 2026-09-27)": the settled verdict in `docs/agents/settled.md`, from `spike/launchlab-devnet/README.md` (question 4 and "Real devnet run").
  It is a fact about LaunchLab, not a choice of ours.
- Who owns a graduated pool's fees: `docs/adr/0001-fee-model.md`, the owner's decision to match StonkFun.
  The platform is the pool's creator (`platform_cp_creator`) and holds 100% of the locked liquidity's Fee Keys.
  ADR 0001 is superseded on its rates, and says itself that this part still holds; `docs/adr/0009-creator-earnings-off-chain.md` repeats it ("After Graduation nothing changes on-chain from ADR 0001").
- Which wallet holds those roles: `docs/adr/0004-key-custody.md`, the one hot operations wallet (owner).
- That a coin migrates to CPMM with the creator fee on the Quote Asset's side is part of the Launch Shape, pinned by the curve rules: `docs/adr/0005-price-banded-curve-rules.md`.
- Pool trades are built on the server like every other transaction: `docs/adr/0003-server-built-transactions.md`.
- The Helius webhook watches our PlatformConfig and each graduated pool, never a quote mint (owner, 2026-10-04; `docs/agents/traps/api-jobs.md`).
- The local chain's graduated pools use mainnet's chosen CPMM config's data, so the local site shows mainnet's figures (owner, 2026-10-25).
- The glossary's words: "Graduation" and "Graduation Target" in `CONTEXT.md`; "Migration" is Raydium's mechanism and is not the product's word.
- Agent's calls, with no owner's verdict recorded for them: the alert threshold of 300 seconds, the backfill window of 900 seconds (a new webhook address took minutes to start delivering on devnet), the 150 transactions a run and the 50 signatures searched.
- ADR 0031 (accepted by the owner on 2026-12-09, not built) replaces this venue: under it our own keeper sends Graduation into a Meteora DAMM v2 pool.

## Settings

A row's home is the one place the figure is set.
This project has deployed nothing: the values under "Today" are what the repository holds, and where a mainnet value is named it is stoker's, from `docs/runbooks/mainnet.md`.

| Setting | Home | Today | Who may change it |
|---|---|---|---|
| Who may graduate a pool | `migrate_to_cpswap_wallet` on each LaunchLab GlobalConfig, an account of Raydium's | Mainnet `RAYpQbFNq9i3mu6cKpTKKRwwHFDeK5AuZz8xvxUrCgw` on all 571 GlobalConfigs, devnet `DRayP1Yav394wpS47WQJ5Qm6d95WTQFtGGh54cVQFmhF` (both as the spike read them); on the local chain a stand-in key patched into the GlobalConfig fixtures at start (`globalConfigFixtures` in `tools/localnet/src/index.ts`) | Raydium alone |
| The CPMM config a curve graduates into | `cpswap_config` on our PlatformConfig | Local chain: `CPSWAP_CONFIG` in `tools/localnet/src/index.ts`, `DHHEU8YC277qyBsc3hjZsHkQY1zdDhzumBZdErv6qEes`, a clone of the data of mainnet's index 11 (`CRRS5ieQmBrZjWhcj99JuGrT5tyuWDaGAXLXLFjbAtjQ`), the config the runbook picks | The PlatformConfig's admin (the cold key), for coins that graduate afterwards |
| Who gets the locked liquidity's Fee Key | `migrate_nft_info` on our PlatformConfig, written by `createPlatformConfigIx` in `packages/chain/src/instructions.ts` | `platform_scale` 1,000,000 (100%), `creator_scale` 0, `burn_scale` 0 | The admin, for coins that graduate afterwards |
| The pool's creator | `platform_cp_creator` on our PlatformConfig | The operations wallet | The admin, for coins that graduate afterwards |
| The Fee Key's wallet | `platform_nft_wallet` on our PlatformConfig | The operations wallet | The admin, for coins that graduate afterwards |
| The pool's fee rates | `trade_fee_rate`, `creator_fee_rate` and `creator_fee_share_rate` on the CPMM config above, read by `loadPool` in `packages/chain/src/cpmm.ts` | 0.25% trade fee, 1% creator fee, of which Raydium keeps 5% when it is collected | Raydium owns the config; ours is only the choice of config |
| When a new pool opens | `open_time` on the pool, set by Raydium's program | The migration's time plus one second | Raydium |
| The migration type and the creator fee's side | `LAUNCH_SHAPE.migrateType` and `LAUNCH_SHAPE.ammFeeOn` in `packages/chain/src/shape.ts`, pinned by the curve rules | 1 (CPMM), `QuoteToken` | A code change and new curve rules; see `docs/features/launch.md` |
| The Raydium programs the API talks to | `LAUNCHLAB_PROGRAM`, `CPMM_PROGRAM` and `LOCK_PROGRAM` in `apps/api/wrangler.jsonc` | The devnet ids, which the local chain runs too | The owner, by a deploy |
| The watch's schedule | `triggers.crons` in `apps/api/wrangler.jsonc` | `* * * * *`, every minute | The owner, by a deploy; `CRONS` in `apps/api/src/index.ts` must match |
| How long a sold-out curve may wait before the alert, on the chain's clock | `GRADUATION_ALERT_AFTER_SECONDS` in `apps/api/wrangler.jsonc`; required, a whole number above zero | 300 (5 on a test stack, set in `tools/stack/src/index.ts`) | The owner, by a deploy |
| How long after a Graduation the pool's history is read | `POOL_BACKFILL_SECONDS` in `apps/api/wrangler.jsonc`; required, a whole number above zero | 900 (8 on a test stack, set in `tools/stack/src/index.ts`) | The owner, by a deploy |
| Transactions one run of the poll reads, the pool backfill's included | `POLL_TRANSACTIONS_PER_RUN` in `apps/api/src/poll.ts`; the Indexer's record | 150 | A code change |
| Whether the watch sends Graduations itself on Meteora | `GRADUATION_KEEPER`, optional, `on` or `off` (`apps/api/src/env.ts`) | Unset, so on; off on the API `tests/backend/src/meteora-indexer.test.ts` starts | The operator, by a deploy |
| The keeper's least SOL before the `keeper_low` alert | `KEEPER_MIN_LAMPORTS`, optional; default `KEEPER_MIN_DEFAULT_LAMPORTS` in `apps/api/src/env.ts`; refused at or above `SWEEP_FLOAT_LAMPORTS` | Unset, so 250,000,000 lamports (0.25 SOL) | The operator, by a deploy |
| Curve signatures searched for a missed migration | `BACKFILL_SIGNATURES` in `apps/api/src/graduation.ts` | 50 | A code change |
| Where alerts are posted | The secret `ALERT_WEBHOOK_URL`, declared in `apps/api/src/env.ts` | Unset: alerts are recorded and logged only | The owner |
| Keeping the Helius webhook's addresses current | The secrets `HELIUS_API_KEY` and `HELIUS_WEBHOOK_ID`, set together or not at all (`heliusConfig` in `apps/api/src/env.ts`) | Unset: nothing is called, and the webhook's addresses are kept by hand | The owner |
| Where Helius's webhook API is | `HELIUS_API_URL`, falling back to the constant of the same name in `apps/api/src/env.ts` | `https://api.helius.xyz`; only a test stack sets it, to its stand-in | A code change |
| The Graduation Fee fixed on a Graduation as it is indexed | `GRADUATION_FEE_LAMPORTS`; the Graduation Fee's own record | See that record | The owner |
| How soon an open coin page shows a Graduation | `REFRESH_MS` in `apps/web/src/components/CoinMarket.tsx` | 4,000 ms | A code change |
| The local crank | `startCrank` in `tools/localnet/src/index.ts`, started by `pnpm localnet` unless `CRANK=off` | Every 3 seconds | A code change; tests never run it |

## Where the code lives

Graduation is spread over the chain package, the Indexer, the watch and the trade routes.
Since #21 what belongs to the venue is behind the venue seam (`docs/features/venue-seam.md`): `Venue.graduate` and `sendsGraduation` for the watch, `Venue.decode` for the migration and the pool's swaps, `Venue.tradeMarket` for where a coin trades; LaunchLab's are in `apps/api/src/venues/launchlab/market.ts` and `apps/api/src/venues/launchlab/decode.ts`.

On the chain, `packages/chain`:

- `packages/chain/src/trade.ts`: `loadCurve` and `CurveStatus` (`live`, `graduating`, `graduated`, read from the curve's own account).
- `packages/chain/src/decode.ts`: the `graduated` event from a `migrate_to_cpswap` instruction, the curve's status after each trade, and every CPMM swap as `pool_swap`.
- `packages/chain/src/cpmm.ts`: `graduationPoolAddress`, `loadPool` (reserves, rates, `openTime`, `chainTime`, `swapEnabled`), `quotePoolTrade`, `poolSides`, `poolPrice` and `preparePoolTrade`.
- `packages/chain/src/migrate.ts`: `prepareMigration` and `sharedMigrationAccounts`, the migration itself, which only the local chain and the tests ever send.
- `packages/chain/src/instructions.ts`: `createPlatformConfigIx`, where the Fee Key's split is set.
- `packages/chain/src/programs.ts`: the Raydium program ids for the tools and the tests.

In the API, `apps/api`:

- `apps/api/src/graduation.ts`: `watchGraduations` (the stuck alert, the missed migration, the pool backfill) and `notifyPending` (alerts to the log and the webhook).
- `apps/api/src/chainClock.ts`: `chainNow`, the block time of the chain's current slot, which the watch counts a curve's wait on.
- `apps/api/src/index.ts`: the `scheduled` handler runs job `graduation-watch` under its lease on the every-minute cron, then `notifyPending`; `GET /v1/operator/alerts`; `POST /v1/webhooks/helius` and the fast path `POST /v1/transactions/:signature`, both of which index a migration.
- `apps/api/src/indexer.ts`: `indexGraduation` (the webhook's address first, then the `graduations` row, then the alert resolved), the first read of the new pool's history, `indexPoolTrade`, `indexAccountHistory`, and `completedAt` stamped on the curve by the buy that sells it out.
- `apps/api/src/helius.ts`: `watchAddresses`, the one call to Helius's webhook API.
- `apps/api/src/venues/launchlab/market.ts`: `tradeMarket` picks the curve or the pool from the chain and holds the three 409 refusals; `graduate` reads whether Raydium has migrated a curve and gives the stuck alert its last sentence.
- `apps/api/src/routes/trades.ts`: `curveProgress` is the status every summary shows.
- `apps/api/src/routes/launches.ts`: the `graduation` object on a coin's summary, and the board's `status` filter and `graduation` sort.
- `apps/api/src/jobs.ts`: `runJob`, the lease and the run's record that `GET /v1/operator/jobs?job=graduation-watch` reads.
- `apps/api/src/env.ts`: the settings above.

In the database, `packages/db/src/schema.ts`:

- `curves`: `status` and `completed_at`.
- `graduations`: one row per graduated coin, keyed by `mint`, with `chain`, `pool` (unique), `signature`, `slot`, `graduated_at`, `price` and `price_slot` (the pool's latest trade), `indexed_at`, `backfilled_until` and `backfill_closed_at` (the pool backfill's cursor and its end); the Graduation Fee's four columns and `active_days` belong to other records.
  Since issue #14 it also holds `venue_kept`, what the venue kept of the raise at the Graduation, read from the migration by the venue's decoder: a figure on Meteora, null on LaunchLab (`docs/features/reward-launch-meteora.md`); `packages/db/migrations/0043_graduation_venue_kept.sql`.
- `operator_alerts`: kind `graduation_stuck`, one row per coin.
- `trades`: pool trades with venue `pool`.

In the contract, `packages/contract/src/trades.ts`: `Graduation`, `CurveProgress` and `TradeQuote` (`venue`, `completesCurve`).

On the site, `apps/web`:

- `apps/web/src/components/CurveProgress.tsx`: the bar and the three states.
- `apps/web/src/lib/curveProgress.ts`: how far a curve is and how the percentage is written, for the coin's page, the board, the landing and the launch form's preview alike; `tests/ui/src/visual.spec.ts`, "a live coin is as far along its curve on the landing as on its own page", holds two of them together.
- `apps/web/src/components/TradePanel.tsx`: the pause while graduating, the completing buy's note and the pool's wording.
- `apps/web/src/components/TradeHistory.tsx`: the "Graduated to its Raydium pool" row.
- `apps/web/src/components/CoinFacts.tsx`: the pool, the Graduation transaction and the liquidity's state.
- `apps/web/src/components/CoinRow.tsx` and `apps/web/src/components/BoardCard.tsx`: the board's "Graduating" and "Graduated".
- `apps/web/src/components/OperatorView.tsx`: the open alerts.

The test bed:

- `tools/localnet/src/index.ts`: `migrateCurve`, `startCrank`, the migrate wallet's lookup table and the GlobalConfig fixtures patched with the stand-in key (`tools/localnet/fixtures/README.md`).
- `tools/localnet/src/cli.ts`: `pnpm localnet` starts the crank.
- `tools/stack/src/index.ts`: the alert sink, the stand-in for Helius's webhook API and the stack's own two durations.

## What guards it

On Meteora:

- `tests/backend/src/meteora-tracer.test.ts`: one run of the watch graduates a sold-out curve as the keeper, the Graduation's sender is the operations wallet, and what it cost that wallet is under a fifth of the keeper's floor.
- `tests/backend/src/meteora-indexer.test.ts`, on an API whose keeper is switched off: a sold-out curve raises no alert inside the configured time and one `graduation_stuck` alert after it, posted once, in words that name the switch; a stranger's Graduation, never delivered, is indexed by the next run with its time and its sender, the position's NFT in the operations wallet's account all the same, and the alert closes.
  The operations wallet drained under its floor raises `keeper_low` for `solana` once, with the wallet and its balance in the message, still one alert a run later, and closed by the run after it is funded.

`tests/backend/src/graduation.test.ts`:

- "shows a sold-out Launch as graduating, then graduated once Raydium's migrate wallet moves it to its pool": the `graduating` state with `completedAt`, the 409 while Raydium moves it, the Graduation recorded with its pool, signature and time, the pool at the address the PlatformConfig's CPMM config fixes, the operations wallet as the pool's creator, and a replay changing nothing.
- "appears on the board as graduated".
- "buys in the CPMM pool at exactly the quote, paying the pool fee and the platform's pool creator fee": the fee rates from the chain (25 and 100 basis points, Creator 0), the wallet's balances to the unit, and the transaction calling CPMM and never LaunchLab.
- "sells in the CPMM pool at exactly the quote, the pool fee taken in coins and the creator fee in SOL".
- "fails a pool trade that would fill worse than the chosen slippage, costing only the network fee": error 6005.
- "carries on the same trade history, chart and price as the curve": pool trades through the webhook and the fast path, one daily candle across both venues, `graduation.price`, and no double count on redelivery.
- "works the same for a coin whose mint sorts before SOL, which puts the coin first in the pool".
- "graduates a USDC-paired coin and trades it in its pool in USDC's raw units, every Quote Asset fee in USDC": the pool opening with what the curve raised against the 206.9 billion coins it kept.
- "pays the Creator nothing on-chain, on the curve or in the pool: their share is the platform's to forward".
- "ignores migrations and pool trades of other platforms' coins".
- "alerts the operator once about a Launch stuck sold out past the threshold, and resolves it when Raydium migrates": no alert before the threshold, one alert and one post to the sink after two runs, resolved by the migration, and never posted again.
- "indexes a migration the webhook missed instead of alerting".
- "indexes pool trades the webhook never delivered, for a while after Graduation and no longer": the backfill, its count in the job's record, a late delivery counted once, the last pass after the window, and the webhook alone afterwards.
- "keeps operator alerts behind the operator token": 401 without it.
- Its helper `poolOpen` holds the 409 "opens in a moment" until the pool's open time.

`tests/backend/src/chain-clock.test.ts`, on an API whose chain is dated a minute behind the wall clock, twelve times the watch's threshold, with its keeper off:

- "alerts a sold-out curve once it has waited the threshold by the chain's clock, not before, and not while the chain gives no time": no alert for a curve that has just sold out, none on a run in which the chain gives no block time although the threshold has passed, with the line in the log, and one on the next run.

Other backend files:

- `tests/backend/src/helius.test.ts`: the webhook gains a graduated pool when its Graduation is indexed, once, with its URL, types and auth header sent back unchanged, and never gains a quote mint.
- `tests/backend/src/pay-with-sol.test.ts`, "works in a graduated coin's pool too": a buy paid with SOL in the pool of a coin paired with another asset.
- `tests/backend/src/board.test.ts`: the `graduation` sort ("sorts live curves closest to Graduation first, then graduating ones") and the `status` filter.
- `tests/backend/src/operator.test.ts`: a failed job's `job_failed` alert and its resolution, which is how a failing watch shows.
- `tests/backend/src/mainnet-tools.test.ts`: the PlatformConfig the go-live script builds gives the whole Fee Key to the platform.
- `tests/backend/src/evm-robustness.test.ts`: every Solana job, the watch among them, still runs to its end with EVM coins on the board.

The site, `tests/ui/src/graduation.spec.ts`:

- "a coin graduates from the curve to its Raydium pool and keeps trading on the same page": the completing buy's note, 100% and the paused panel, the page turning to "Graduated" by itself, a pool buy and sell that call CPMM, the history's Graduation row, and the board.
- "a trader can sell out of a graduated coin they bought on the curve".
- `tests/ui/src/visual.spec.ts` holds the baseline `coin-graduated.png` in the four looks, from the coin `tests/ui/src/seed.setup.ts` graduates.

Not tested:

- That a wallet other than the migrate wallet is refused: proven by the spike on devnet and on its fork (error 6001), not by a suite.
- The 409 "Raydium has paused trading in this coin's pool."
- The alert's second wording, for a curve that migrated on-chain but whose migration is not among the last 50 signatures.
- A failed call to Helius's webhook API stopping the Graduation from being recorded, so that Helius delivers it again.
- An alert whose post fails being tried again on the next run.
- The poll's 150 transactions a run and its carrying on from the cursor on the next run.
- A Graduation that throws being that coin's alone, with the run failed after the others were graduated.
- The keeper switched off finding a coin already graduated that the poll did not index (the watch's `recovered` on Meteora).
- The refusal of a referral fee in the pool, by a test of its own (a pool quote's `referral` is never asserted with a referrer).
- The local crank `startCrank` (tests migrate explicitly).
- The crank's speed on mainnet, and Graduation for a Token-2022 Quote Asset on a real cluster (`docs/runbooks/mainnet.md` lists it as unproven).

## How to change it

The alert threshold or the backfill window:

1. Change `GRADUATION_ALERT_AFTER_SECONDS` or `POOL_BACKFILL_SECONDS` in `apps/api/wrangler.jsonc`, in both blocks: the top-level `vars` and `env.devnet.vars`, since an environment inherits nothing.
2. Update the copies that state the value in words: `docs/runbooks/mainnet.md` (its table of variables), `docs/agents/traps/api-jobs.md` ("900 in production, 8 on the test stack") and the comments in `tools/stack/src/index.ts` ("production uses 300", "production uses 900").
3. The test stack's own values (5 and 8 seconds, `tools/stack/src/index.ts`) are separate on purpose; `tests/backend/src/graduation.test.ts` waits on them through `env()`, so it follows them, and it waits the threshold out on the chain's clock (`chainTimePasses` in `tests/backend/src/client.ts`).
4. The change takes effect at the next deploy, which is the owner's.

The watch's schedule:

1. The cron lives in `triggers.crons` in `apps/api/wrangler.jsonc`, again in both blocks.
2. `CRONS.graduationWatch` in `apps/api/src/index.ts` is a second copy that must be the same string, or the `scheduled` handler runs no job for that trigger.
3. `GRADUATION_WATCH_CRON` in `tools/stack/src/index.ts` is a third, and `tests/backend/src/graduation.test.ts` and `tests/backend/src/reward-launch.test.ts` write the string out a fourth and fifth time.
4. The `reward-tax-lock` and `metadata-upload` jobs and the EVM Indexer run on the same trigger, so they move with it.

The backfill's budgets: edit `POLL_TRANSACTIONS_PER_RUN` in `apps/api/src/poll.ts` or `BACKFILL_SIGNATURES` in `apps/api/src/graduation.ts`; nothing else names them, and nothing tests them.

Stopping or starting the keeper: set `GRADUATION_KEEPER` to `off` or `on` in `apps/api/wrangler.jsonc` for the environment and deploy.
Off is for a wallet that must not send (a key being changed, a fault in the migration) or for leaving Graduations to Meteora's own keeper; a sold-out curve then waits, and the alert says so after `GRADUATION_ALERT_AFTER_SECONDS`.
LaunchLab's coins are never ours to graduate, whatever the switch says.

The keeper's floor: set `KEEPER_MIN_LAMPORTS` for the environment and deploy; the alert follows at the next run of the watch.
The default was sized on the local chain: one Graduation cost the keeper 24,665,360 lamports (2026-12-10), so 0.25 SOL is about ten Graduations of warning; `tests/backend/src/meteora-tracer.test.ts` holds that cost under a fifth of the floor on every run, and a config costs less than a Graduation.
It must stay under `SWEEP_FLOAT_LAMPORTS`, which is what a sweep leaves the wallet, or the alert would open after every sweep; the API refuses to start otherwise.
The alert's subject is the chain, `solana`, as an EVM chain's Keeper alert names its own.

Switching the alert's delivery off: unset `ALERT_WEBHOOK_URL`; alerts are still recorded and listed.
The watch itself has no switch, and removing it would leave pool trades unindexed for the first minutes after every Graduation.

Switching the webhook upkeep off: unset both `HELIUS_API_KEY` and `HELIUS_WEBHOOK_ID`; each graduated pool must then be added to the Helius webhook by hand, or its trades arrive only through the fast path and the backfill window.

Who owns a pool's fees or which CPMM config pools use: a change to our PlatformConfig by the admin's cold key (`update_platform_config`; `tools/mainnet/platform-config.ts` builds and checks one).
It reaches only coins that graduate afterwards.
The expected Fee Key split is also written in `tools/mainnet/platform-config.ts` (its check), `tests/backend/src/mainnet-tools.test.ts` and `docs/runbooks/mainnet.md`.

The wording a visitor reads ("a few seconds", "Raydium pool") is in the four web components named above and in the 409 messages of `apps/api/src/routes/trades.ts`; `tests/ui/src/graduation.spec.ts` and `tests/backend/src/graduation.test.ts` match on it, and the baseline `coin-graduated.png` shows it.

Repeated figures found, each a hazard when its home changes:

- The Raydium program ids: the API reads them from `apps/api/wrangler.jsonc` (twice, one block per environment), while the tools and the tests read `packages/chain/src/programs.ts`; `tests/ui/src/graduation.spec.ts` writes the LaunchLab and CPMM devnet ids out again, and `docs/runbooks/mainnet.md` the mainnet ones.
  Inside the API one line reads the second source: the holder list's pool label in `apps/api/src/routes/launches.ts` takes the CPMM program from `programsFor(cfg.cluster)`, not from `CPMM_PROGRAM`, so the two must name the same program.
- The watch's cron: five copies, listed above.
- The two durations: stated in `apps/api/wrangler.jsonc` twice and in three documents and comments, listed above.
- The pool's fee figures (25 and 100 basis points, the 5% Raydium keeps) come from the chain at run time, but `tests/backend/src/graduation.test.ts` asserts them, and the fee model's record lists where the documents repeat them.
- The 206.9 billion coins left for the pool is the Launch Shape's supply less its sale (`packages/chain/src/shape.ts`), written out as a number in `tests/backend/src/graduation.test.ts`.

What depends on Graduation:

- The Graduation Fee is fixed on the `graduations` row as the migration is indexed.
- The Fee Collector collects each graduated pool's creator fee and its Fee Key's fees, and the Creator Forward shares them out.
- The Creator Ladder counts Active Days from the pool's trades.
- The Creator Lock releases only after the migration, on a clock that starts at the buy that sold the curve out.
- The `reward-tax-lock` job revokes a Reward Launch's tax authority after Graduation.
- The Reward Liquidity, the Stoke Launch, the `liquidity` Creator Earnings Destination, the Burn and the Flywheel act only in a graduated pool.
- The holder list labels the pool's vault `pool` and LaunchLab's vault `curve`, or `lock` once a coin with a Creator Lock has graduated (`apps/api/src/routes/launches.ts`).

What cannot change:

- Who may migrate: it is Raydium's GlobalConfig, and the platform cannot graduate its own curves on LaunchLab.
- A pool that exists: its address, its CPMM config and so its fee rates, its creator and its Fee Key's owner were fixed at its migration.
- That a new pool is closed for its first second.
- A `graduations` row once written: the Graduation is recorded once and never undone.

What the Meteora rebuild moves:

- ADR 0031 makes Graduation ours to send: the graduation watch becomes a keeper that sends the migration into a DAMM v2 pool and pays the pool's rent, any wallet may send it, and the stuck alert no longer waits on Raydium.
- #9 builds the DBC and DAMM v2 venue in `packages/chain`, and #10, the tracer, launches, trades and graduates the first coin through it.
- #15 builds the locked liquidity additions to a graduated pool on the new venue.
- #16 moves the Indexer, and with it the recording of a Graduation, the pool backfill and the webhook's addresses.
- #19 removes LaunchLab's path, and with it everything this record says of Raydium's migrate wallet, its crank and the local stand-in for it.
- The slice that moves a part of this feature updates this record in the same pull request.

## History

- 2026-12-10, issue #16: a Graduation's sender is stored and answered; the keeper has a switch (`GRADUATION_KEEPER`) and the stuck alert names it; one failing Graduation no longer stops the run's others; the keeper's wallet has its own alert (`keeper_low` for `solana`, `KEEPER_MIN_LAMPORTS`). The pool backfill moved to the Indexer's poll (`apps/api/src/poll.ts`), which hands a pool to its rotation when the backfill closes.
- 2026-12-10, issue #10: on Meteora the watch graduates a sold-out curve itself (`apps/api/src/venues/meteora/graduate.ts`): `migration_damm_v2`, then `withdraw_leftover`, paid by the operations wallet. LaunchLab's coins are graduated by Raydium as before.

- 2026-09-27: the spike proves on real devnet that Raydium's crank migrates a new platform's curve by itself, 9 seconds after it sold out, and that no other wallet may (`spike/launchlab-devnet/README.md`).
- 2026-09-27, stoker commits 4c0ade89, 41bb35fa, 6f6f1e4d and 26e2b817: CPMM trading and the migration's decoding in the chain package; the Indexer records Graduation, the API trades in the pool and the graduation watch alerts on a stuck one; the coin page and the board show it; the local chain plays Raydium's crank.
- 2026-10-01, stoker#36 (for stoker#11): the Indexer adds each graduated pool to the Helius webhook through Helius's API.
- 2026-10-04, stoker#65 (for stoker#23): the graduation watch backfills a new pool's trades while the webhook catches up (`backfilled_until`, `backfill_closed_at`, `POOL_BACKFILL_SECONDS`).
- 2026-10-04, stoker#67: the pool backfill does a bounded amount of work a run.
- 2026-10-04, stoker#66: the Helius webhook never watches a quote mint (owner).
- 2026-10-25, stoker#117: the local chain's graduated pools take the data of mainnet's 1% CPMM config, and its 5% share kept by Raydium is found (owner).
- 2026-11-02, stoker#158 (for stoker#157, ADR 0015): the Graduation Fee is fixed on the `graduations` row as the migration is indexed.
- 2026-11-10, stoker#192 (for stoker#188, ADR 0020): `graduation.creatorTier` and `active_days`.
- 2026-11-25, stoker#272 (for stoker#252): the watch, the pool backfill and pool trades read Solana's rows alone, beside the EVM chains'.
- 2026-12-09: ADR 0031 accepted by the owner; Graduation on Meteora is not built.
- 2026-12-10, #22: this record written, as the product stands on LaunchLab.
- 2026-12-10, #21: the watch asks the coin's venue (`Venue.graduate`) and is handed the operations key, for a venue that sends Graduation itself; LaunchLab's answer and the alert's words are unchanged.
- 2026-12-10, #14: `venue_kept` on the `graduations` row and `graduation.venueKept` on the coin's summary, what Meteora kept of the raise; null for every LaunchLab coin.
- 2026-12-10, #39: `KEEPER_MIN_LAMPORTS` refused at the sweep's float has a test (`tests/backend/src/operator.test.ts`, "is refused when it is not under the sweep's float, which every sweep would leave the wallet short of"); what the figure pays for is measured in `docs/features/operator-view-jobs-and-alerts.md`.
- 2026-12-17, #18: the site says a Meteora coin's Graduation in the venue's words (`graduating`, `tradingPaused` and `moving` in `apps/web/src/lib/venue.ts`), names its pool "Meteora pool", and shows what the venue kept of the raise on the coin's page (`venueKept`); `tests/ui/src/graduation.spec.ts` graduates through the graduation watch. The Graduation's `sender` is not shown.
- 2026-12-17, #89: the watch counts a curve's wait on the chain's clock (`apps/api/src/chainClock.ts`), where it compared the curve's block time with the server's; found on a local Surfpool chain, whose clock had fallen further behind than the test stack's threshold.
- 2026-12-17, #84: one module works out a curve's progress for every page; the landing and the launch form's preview had cut the figure where the others round it.
