# The Indexer

- In one line: Turns confirmed Solana transactions into the rows every page and every job reads: a Launch, each trade on its curve, its Graduation and each trade in its pool, however the transaction arrives.
- Venue: LaunchLab and CPMM; DBC and DAMM v2 in full, with a poll beside the webhook and an operator's replay

## What it does

The Indexer turns confirmed Solana transactions into the rows every page and every job reads: a Launch, each trade on its curve, its Graduation, and each trade in its pool after Graduation.
It reads two venues through their decoders: Raydium LaunchLab with CPMM, and Meteora's Dynamic Bonding Curve (DBC) with DAMM v2.

What a visitor, a Creator, a trader and the operator can rely on:

- A transaction reaches the Indexer four ways, and all four run the same code (`indexTransactions`).
  Helius pushes raw transactions to `POST /v1/webhooks/helius`, which refuses a delivery whose `authorization` header is not the shared secret with 401.
  The site reports a signature it has just confirmed to `POST /v1/transactions/:signature` (the fast path), which reads the transaction from the API's own RPC node and answers 404 while that node has not seen it.
  The graduation watch looks for a migration the webhook never delivered.
  And the poll reads the chain itself on the every-minute cron, so the webhook is the fast way in and never the only one (stoker-meteora #16).
- The poll has two passes that share one budget of transactions a run.
  A newly graduated pool's history is read on every run for a while after its Graduation, since a webhook takes minutes to start delivering a new address.
  The followed accounts are read in rotation, each from its own cursor once its interval has passed, the longest-waiting first: every DBC config of the registry, and every graduated pool of either venue once its first pass has closed.
- On Meteora a launch, a curve trade and a Graduation each name the coin's config, whoever sent them and through whatever program.
  So a config's history is the history of every curve on it, and a coin launched on a config of ours by a call straight to DBC is found and listed like any other, with or without a webhook.
- A transaction the webhook never delivered, in a gap of minutes or of days, is indexed by the pass that reaches its account.
  What the poll finds that the Indexer did not have is put to the webhook again, so a webhook made anew, or one an address was dropped from, is mended by the accounts' own traffic.
- A trade counts whoever sent it and however: by a call straight to DBC or DAMM v2, through a router (27 of mainnet's 69 newest DBC transactions on 2026-12-10 went through Jupiter or another one, and 22 were version 1), in a legacy, a version 0 or a version 1 transaction.
  The amounts are the wallet's and are the same figures the API quotes for the trade.
  The trader is the wallet the trade was for: the swap's payer when that account signed the transaction, and otherwise the one signer whose coins the trade moved, since some routers swap from an account of their own.
- A Graduation is stored with its time and with the wallet that sent it (`graduation.sender` on a coin): the platform's keeper, or anyone else's on Meteora, where any wallet may.
- Indexing is idempotent: the same transaction delivered twice, or by two of the three ways, writes one row, and the answer counts only what was new (`launched`, `traded`, `graduated`, `airdropped`).
- Order does not matter: trades delivered newest first leave the same curve state, the same price and the same history as oldest first.
- One transaction that cannot be indexed never stops the rest of its batch.
  The batch then answers 500 naming the signatures that failed, so Helius delivers it again and the ones already written are no-ops.
- Only our platform's coins are written: on LaunchLab a launch, a curve trade or a migration counts only on our PlatformConfig, on Meteora only on a config of the registry (`docs/features/config-registry.md`), and a pool swap only in a pool one of our Launches graduated into.
- A launch outside the Launch Shape (see `docs/features/launch.md`) on our PlatformConfig is ignored and never listed.
  On Meteora the config fixes the shape (the supply, the sale, the target, the tax and the Creator Lock), so the registry is the check: a coin on any other config is nobody's here, a taxed coin at a rate no launch form offers included, even when the config names our wallet as its fee claimer.
- The operator can replay a transaction: every row it wrote is set to what the decoder gives for it now, so a decoder fix reaches the rows from before it, and the Ledger is never written (`POST /v1/operator/indexer/replay`).
- A new coin has a price and a market cap before anyone trades: its market opens at the curve's starting price.
- A coin's price, market cap, 24h volume and day's change follow every trade, on the curve and on into its pool after Graduation, on the board (`GET /v1/launches`) and on its own summary (`GET /v1/launches/:mint`).
- `GET /v1/launches/:mint/trades` lists a coin's trades newest first, each with its venue (`curve` or `pool`), side, amounts, fees, price after and any referral.
  It answers a page of `limit` trades and `next`, the cursor of the page after it (null on the last): asked again with `before` set to it, the list goes on from the trade after the page's last, so a client reads a coin's whole history, in one order whatever the page's size (#40).
- `GET /v1/launches/:mint/candles` answers open, high, low, close and volume candles in six intervals, built from the trades on each request.
  Each candle opens at the price before its first trade, so candles join up, and a chart pages back with `before` and `limit`.
- `GET /v1/launches/:mint/holders` lists the coin's largest holders and what the Creator holds, read from the chain and not from the trades, since coins also move by transfers, airdrops and Reward Tax.
  The curve's vault, the pool, a Creator Lock, the Creator, the operations wallet and the Treasury are labelled.
- `GET /v1/launches/:mint/trust` answers the trust figures (ADR 0013): the Creator's record here and their First Buy, and Bundle Radar's Snipers, what they bought in the Snipe Window and what they hold by their trades since.
  Every figure is computed on request from indexed rows, nothing is stored, and no figure ever refuses a launch or a trade.
- `GET /v1/stats` answers the platform's figures: when the first coin launched, how many launched, how many graduated, and the last day's volume in SOL and USD.
- `GET /v1/chains` says how far the Indexer's newest written slot is behind the chain's head.
- When a Graduation is indexed its pool is added to the Helius webhook, so the pool's swaps keep arriving without anyone editing the webhook.
- When a delivered transaction may have written a Quote Asset's mint, that mint's Quote Risk Labels are read again before the batch answers (see `docs/features/quote-assets.md`).

What the Indexer also writes for other features, each recorded elsewhere:

- The Copy Protection keys and the copy label of every launch: `docs/features/copy-protection.md`.
- The Metadata Upload it starts right after a launch is indexed: `docs/features/permanent-metadata.md`.
- The Graduation row's Graduation Fee and the `graduation_stuck` alert it resolves: `docs/features/graduation.md`, and the Graduation Fee's own record in the fees lane.
- A launch's Creator Lock, tax kind, Payout Asset, Reward Burn, Reward Liquidity and Creator Earnings Destination, copied from the launch transaction and the draft: the records of those features, in the other lanes.
- A fee change the admin applied to the PlatformConfig, matched to its announcement: the fee model's record.
- An airdrop payment prepared through the API (Airdrop Mode, parked): its own record.

Out of scope here, in one line each:

- The EVM chains' Indexer is a separate, polled Indexer (`apps/api/src/chains/evm/indexer.ts`); the EVM chain family has its own record.
- The Ledger, the Fee Collector, the Reward Engine and its Holding Checks read `trades` but are not the Indexer; each has its own record.
- The operator view and its alerts have their own record.
- The chart's marks read the same trades and the same Snipe Window: `docs/features/chart-marks.md`.

## The rule it follows

- ADR 0003 (server-built transactions): the site is a pure client of the API, so everything it shows of a coin comes from these rows and endpoints.
- ADR 0013 (`docs/adr/0013-trust-figures-from-indexed-trades.md`, accepted 2026-10-27, stoker#41): the trust figures are computed from the indexed trades and the chain on request, nothing is stored, and they are labels only.
  The Snipe Window's default of five slots and the bundle marks (the same amount paid, or the launch's own slot) are that ADR's.
- The owner, 2026-10-04: the Helius webhook never watches a quote mint, since a busy one such as wrapped SOL would deliver much of the chain.
  Quote Risk Labels therefore follow an issuer's change at the Quote Registry's refresh, and sooner only when the change arrives in a transaction delivered for another reason.
- ADR 0005 and ADR 0023: a launch on our PlatformConfig that is outside the Launch Shape, or whose Creator Lock is outside our limits, is never listed; the decoder holds the shape where a curve rule cannot.
- ADR 0001 and ADR 0009: the platform is every graduated pool's creator, so the pool's creator fee is written as the trade's Platform Fee and the Creator Fee on-chain is 0.
- Agent's calls, recorded in the code's comments and never overruled: within one slot the trade indexed last sets the price, since trades in different transactions of a slot have no order the Indexer can see; holders are read from the chain's twenty largest accounts and no further; the Sniper list is cut at the fifty largest.
- `docs/agents/traps/api-jobs.md` ("The Indexer and the data") holds what went wrong before; read it before changing this feature.

## Settings

Secrets are named, never shown.

| Setting | Home | Value today | Who may change it |
|---|---|---|---|
| The webhook's shared secret | secret `HELIUS_WEBHOOK_SECRET`, declared in `apps/api/src/env.ts` | set per deployment; the test stack's is `WEBHOOK_SECRET` in `tools/stack/src/index.ts` | the owner |
| Helius's API key and the webhook's id | secrets `HELIUS_API_KEY` and `HELIUS_WEBHOOK_ID`, optional and only together (`heliusConfig` in `apps/api/src/env.ts`) | unset on this project (nothing is deployed); without them no pool is added to the webhook | the owner |
| Where Helius's webhook API is | `HELIUS_API_URL`, default `HELIUS_API_URL` const in `apps/api/src/env.ts` | `https://api.helius.xyz`; only a test stack points it at its stand-in | nobody outside tests |
| The RPC node the fast path, the backfill, the holders and the chain status read | `RPC_URL` in `apps/api/wrangler.jsonc` (a secret on a deployed environment) | `http://127.0.0.1:8899` for local dev | the owner |
| The cluster, which picks the CPMM program and the explorer | `CLUSTER` in `apps/api/wrangler.jsonc` | `localnet`; `devnet` in the devnet environment | the owner |
| When the poll and the backfill run | cron `* * * * *` in `apps/api/wrangler.jsonc`, matched by `CRONS.graduationWatch` in `apps/api/src/index.ts` | every minute | a code change (two places, see the hazards) |
| How long after a Graduation the pool backfill keeps reading the new pool on every run | `POOL_BACKFILL_SECONDS` in `apps/api/wrangler.jsonc` | `900` (15 minutes); `8` on a test stack (`tools/stack/src/index.ts`) | the operator, by a deploy |
| How long a followed account waits between two reads by the poll | `INDEXER_POLL_SECONDS`, optional; default `INDEXER_POLL_DEFAULT_SECONDS` in `apps/api/src/env.ts` | unset in `apps/api/wrangler.jsonc`, so 900 (15 minutes); a day on the backend stack, and 1 second on the API `tests/backend/src/meteora-indexer.test.ts` starts | the operator, by a deploy |
| The most transactions one run of the poll reads, over both passes | `POLL_TRANSACTIONS_PER_RUN` in `apps/api/src/poll.ts` | 150 | a code change |
| The most followed accounts one run reads | `FOLLOWED_PER_RUN` in `apps/api/src/poll.ts` | 25 | a code change |
| The newest transaction version the Indexer asks a node for | `MAX_TRANSACTION_VERSION` in `apps/api/src/transactions.ts`, beside `fetchRawTransaction` | 1 | a code change, when Solana adds one |
| How far back the watch looks through a curve's transactions for a missed migration | `BACKFILL_SIGNATURES` in `apps/api/src/graduation.ts` | 50 | a code change |
| Signatures listed per RPC page in a backfill | `SIGNATURE_PAGE` in `apps/api/src/indexer.ts` | 1,000 | a code change |
| Transactions fetched from the node at once in a backfill | `FETCH_BATCH` in `apps/api/src/indexer.ts` | 8 | a code change |
| The candle intervals | `CANDLE_INTERVALS` in `packages/contract/src/trades.ts` | `1m`, `5m`, `15m`, `1h`, `4h`, `1d`; `5m` when none is named | a code change (copies, see the hazards) |
| Each interval's width in SQL | `BUCKET` in `apps/api/src/routes/trades.ts` | `1 minute` to `1 day`, binned from the Unix epoch in UTC | a code change |
| Candles per answer | `CANDLES_MAX` in `packages/contract/src/trades.ts` | 500 at most, and 500 when `limit` is not given | a code change |
| Trades per page | `TradeListQuery` and `TRADES_PAGE_MAX` in `packages/contract/src/trades.ts` | 50 unless `limit` is given, 100 at most; anything else answers 400 | a code change |
| Holder accounts read | `HOLDER_ACCOUNTS` in `apps/api/src/routes/launches.ts` | 20, which is all `getTokenLargestAccounts` returns | cannot rise without another source |
| The board's page | `LAUNCH_LIST_MAX`, the `limit` default and the `offset` cap in `packages/contract/src/board.ts` | 100 at most, 50 by default, offset up to 10,000 | a code change |
| The board's search length | `LAUNCH_SEARCH_MAX` in `packages/contract/src/board.ts` | 64 characters | a code change |
| Sparkline points | `SPARKLINE_POINTS` in `packages/contract/src/board.ts` | 24, one an hour over the last day | a code change |
| The day behind `volume24h`, `change24h` and the stats | the SQL literal `interval '24 hours'` in `apps/api/src/routes/launches.ts` and `apps/api/src/routes/stats.ts` | 24 hours; the short change is `interval '5 minutes'` | a code change (several literals, see the hazards) |
| The Snipe Window on Solana | `SNIPE_WINDOW_SLOTS`, optional; default `SNIPE_WINDOW_DEFAULT_SLOTS` in `apps/api/src/env.ts` | unset in `apps/api/wrangler.jsonc`, so 5 slots after the launch's own; 40 on the backend test stack and 100,000 on the UI stack | the operator, by a deploy; a whole number of slots, 0 or more |
| Snipers listed per coin | `SNIPERS_LISTED` in `apps/api/src/routes/trust.ts` | 50, the largest buys first; the totals count every Sniper | a code change |
| Wallets never counted as a Sniper or a holder by trades | the operations wallet from the secret `OPERATIONS_KEY` (`operationsKey` in `apps/api/src/env.ts`) | the deployment's operations wallet | the owner (a key) |
| The site's refresh of a coin's market, trades and trust figures | `REFRESH_MS` in `apps/web/src/components/CoinMarket.tsx` | 4,000 ms | a code change |
| The site's refresh of the holder list | `HOLDERS_REFRESH_MS` in `apps/web/src/components/CoinMarket.tsx` | 12,000 ms | a code change |
| How long the site re-reports a launch its own node saw first | `reportLaunch`'s `attempts` and `waitMs` in `apps/web/src/lib/api.ts` | 14 tries, 1,500 ms apart | a code change |
| The "Top 10 wallets" line and its caution mark | `topHoldersShare(holders, 10)` and `share > 0.5` in `apps/web/src/components/TrustCard.tsx` | the ten largest wallets; caution above half the supply | a code change |

There is no cache: no endpoint of this feature keeps an answer in memory, and the site asks with `no-store`.
The fast path is counted against the caller's anonymous rate limit like any other request; the webhook is not (`UNMETERED` in `apps/api/src/apiKeys.ts`), since it has its own authentication.

## Where the code lives

The module that owns the feature is `apps/api/src/indexer.ts`.
Its interface is four functions: `indexTransactions(db, cfg, txs)` (every way in calls it), `replayTransactions(db, cfg, txs)` (the operator's replay), `indexAccountHistory(db, cfg, connection, account, until, limit)` (the backfill of one account) and `fetchRawTransaction(rpcUrl, signature)` (one transaction in the shape Helius delivers, of any version up to 1).

- `apps/api/src/poll.ts` - the polling path: `pollChain`, which the graduation watch runs first on every run, with its two passes (`backfillPools` for a new pool, `pollFollowed` for the rotation) and their shared budget.
  It is the only reader and writer of `followed_accounts`.
- `apps/api/src/venues/meteora/follow.ts` - what the poll follows on Meteora (`Venue.followedAccounts`): the registry's configs.
  LaunchLab's answers none, so its curves stay the webhook's alone, as they were.
- `packages/chain/src/meteora/decode.ts` - DBC's and DAMM v2's decoder (`docs/features/meteora-venue.md`), with `walletBehind`, which names the trader of a routed trade, and a Graduation's `sender`.

- `apps/api/src/venues/launchlab/decode.ts` - since #21 the Indexer reads a transaction through every venue's `Venue.decode` (`docs/features/venue-seam.md`), which answers venue-neutral `IndexEvent`s (`apps/api/src/venues/venue.ts`): LaunchLab's keeps the events on our PlatformConfig, drops a launch outside the Launch Shape (`standardShape`), prices each event, and passes every CPMM swap on for the Indexer to keep when its pool is ours.
- `packages/chain/src/decode.ts` - behind that, `decodeTransaction` turns one raw transaction into `launch_created`, `trade`, `graduated`, `pool_swap` and `platform_config_updated` events in execution order, and yields nothing for a failed transaction.
  It reads LaunchLab's three `initialize` instructions, its four trade instructions with the `TradeEvent` each emits, `migrate_to_cpswap`, `update_platform_config`, and CPMM's two swap instructions paired with the `SwapEvent` lines in the log.
  `standardShape` there is the decoder's verdict on the Launch Shape (`packages/chain/src/shape.ts`), and `writableAccounts` names the accounts a transaction may have written.
- `packages/chain/src/curve.ts` (`curvePrice`, `initialCurveReserves`) and `packages/chain/src/cpmm.ts` (`poolPrice`) - the prices the Indexer stores, worked out in LaunchLab's `decode`.
- `apps/api/src/market.ts` - the only writer of `trades`: `insertTrade`, which also moves the coin's `launch_markets` price, and `rewriteTrade`, a replay's write of a trade that is already there; and `openMarket`, which opens a market at the curve's starting price.
- `apps/api/src/index.ts` - the endpoints (`POST /v1/webhooks/helius`, `POST /v1/transactions/:signature`, and Solana's half of `POST /v1/operator/indexer/replay`, `replaySolana`), the 500 for a batch with failures (`indexingFailed`), the Metadata Upload started after a launch (`uploadAfterLaunch`) and the cron that runs the graduation watch.
- `apps/api/src/graduation.ts` - the watch that runs the poll, and `backfillMigration` for a migration the webhook missed.
  The watch, its alerts and the pool are recorded in `docs/features/graduation.md`.
- `apps/api/src/helius.ts` - `watchAddresses`, which adds an address to the webhook through Helius's API and does nothing without the key and the id.
  It is called for a new config, for a graduated pool, and by the poll for an account whose transactions it found undelivered.
- `apps/api/src/chains/indexers.ts` - the one interface per chain (`Indexer`: `info`, `run`, `status`).
  Solana's `run` is null, since its transactions are pushed, and its `status` compares the head slot with the newest slot in `trades` and `launches`; `apps/api/src/routes/chains.ts` serves it as `GET /v1/chains`.
- `apps/api/src/routes/trades.ts` - `GET /v1/launches/:mint/trades` and `GET /v1/launches/:mint/candles`, and `curveProgress` for a coin's summary.
- `apps/api/src/routes/launches.ts` - the readers: the board and one coin (`queryLaunches`, `toSummary`: status, price, market cap, `volume24h`, `change24h`, `change5m`, holders by trades, `lastTradeAt`), `sparklines`, and `GET /v1/launches/:mint/holders`.
- `apps/api/src/routes/trust.ts` - `GET /v1/launches/:mint/trust`: `radar` (the Snipers) and `creatorRecord`, with `inSnipeWindow` shared with `apps/api/src/routes/marks.ts`.
- `apps/api/src/routes/stats.ts` - `GET /v1/stats`.
- `apps/api/src/quotes/labels.ts` (`relabelQuoteMints`), `apps/api/src/copies/check.ts` (`checkCopies`, `launchKeys`) and `apps/api/src/airdrop.ts` (`indexAirdropPayments`) - what the Indexer calls for other features.
- `packages/contract/src/trades.ts`, `packages/contract/src/board.ts` and `packages/contract/src/trust.ts` - the shapes of every answer above.

The tables, all in `packages/db/src/schema.ts`:

- `launches` - one row per Launch, keyed by `mint`; `venue` and `config` (the venue that decoded the launch and the venue's config it was made on, #21); `pool` (the curve's address) is unique; `created_signature`, `created_slot` and `created_at` come from the launch transaction.
- `trades` - one row per trade, keyed by (`signature`, `event_index`); `venue`, `trader`, `side`, `base_amount`, `quote_amount`, the four fees, `referrer`, `price_before`, `price_after`, `slot`, `block_time`.
- `curves` - the latest state of each curve, keyed by `mint`: `real_quote`, `real_base`, `price`, `status`, `slot`, `completed_at`.
  It moves only to a trade from a later slot, or to the next trade of the same slot that starts where the stored state ends.
- `launch_markets` - each coin's latest price wherever it trades, keyed by `mint`, with `price_slot` and `last_trade_at`; an earlier slot never replaces a later one.
- `graduations` - one row per graduated Launch, keyed by `mint`, `pool` unique; its `sender`; the pool's `price` and `price_slot`, and the backfill's cursor (`backfilled_until`, `backfill_closed_at`).
- `followed_accounts` - one row per account the poll's rotation reads, keyed by `address`: its `kind` (`config` or `pool`), its `cursor` (the newest transaction read) and `polled_at` (when it was last read through; null puts it first).
  A config's row is written by the first poll after the config was made; a pool's when its backfill closes, with the backfill's own cursor (migration `0042`).

How the trust figures are defined, in `apps/api/src/routes/trust.ts`:

- Snipe Window: trades whose slot is from the launch's slot to that slot plus the setting, both ends included.
- Sniper: a wallet with a buy in the window that is neither the Creator nor the operations wallet.
- `bought`: the sum of a Sniper's buys inside the window; `held`: every buy less every sell of that wallet on the coin since launch, on the curve and in the pool, never below zero; each also as a share of the supply.
- `sameAmountAs`: how many other Snipers paid exactly the same Quote Asset amount, to the raw unit, in the window; `sameAmount` counts the Snipers with at least one.
- `inLaunchSlot`: the Snipers whose first buy was in the launch's own slot.
- The Creator's record: the coins this wallet launched here, how many graduated, and the First Buy, which is the Creator's buys inside the launch's own transaction.
- What the Creator holds now and the ten largest wallets are not in this endpoint: the site takes them from the holder list (`apps/web/src/components/TrustCard.tsx`).

The site's readers: `apps/web/src/lib/api.ts` (`listTrades`, `getCandles`, `getHolders`, `getTrust`, `reportTransaction`, `reportLaunch`), `apps/web/src/lib/datafeed.ts` (the chart's datafeed over the candles), `apps/web/src/components/CoinMarket.tsx`, `apps/web/src/components/Holders.tsx` and `apps/web/src/components/TrustCard.tsx`.

## What guards it

- On Meteora, with nothing sent through the API: `tests/backend/src/meteora-indexer.test.ts`, one coin's whole life on an API whose keeper is off and whose poll comes round in a second.
  A stranger's launch with a First Buy, sent straight to DBC on a config of ours, is found by the poll alone and listed on the launch shape, which the chain's own mint and config confirm.
  Trades sent straight to DBC and to DAMM v2, in legacy and in version 0 transactions, are indexed with the amounts the API quoted for them the moment before, and the curve the Indexer has is the curve the chain has.
  A trade delivered twice by the webhook and once by the fast path is one trade; two the webhook never delivered are restored by the poll, which then finds nothing more; a pool swap after the backfill closed is restored by the rotation.
  The candles, the holders, the trust figures and the chart's marks are held to the chain and to the trades the test made, before and after Graduation.
  A Graduation a stranger sent is indexed with its time and its sender; a row corrupted in the database is set right by the operator's replay of its transaction, and left alone by a delivery; the Ledger's rows are the same before and after.
  A taxed coin on a config that names our wallet, at a rate no form offers, is ignored.
- The decoder on mainnet's own transactions of 2026-12-10 (`packages/chain/test/meteora/decode.test.ts`, fixtures under `packages/chain/test/fixtures/mainnet`): trades through Jupiter and three other routers on DBC and DAMM v2, in version 0 and version 1 transactions, each held to the transaction's own balances; a router that swaps from an account of its own, where the trader is the signer whose coins moved; two swaps one program made in one transaction.
- The webhook writes a Launch once however often it is delivered, the fast path indexes a reported signature, a delivery without the secret is refused with 401, and a launch on another platform is ignored: `tests/backend/src/launch.test.ts` ("indexing").
- Curve progress, the trade list and the candles follow the trades through the webhook and the fast path; a candle opens at the price before its first trade; `before` and `limit` page whole candles; a `limit` of 0 or 501 and a `before` that is no number answer 400: `tests/backend/src/trade.test.ts` ("follow the indexed trades").
- The trade list pages past its newest hundred: 105 trades of one coin, eight to a slot at times, read 100 and then 5, and again seven at a time in the same order with none twice and none skipped; the default page is the newest 50; a `limit` of 0, 101, 1.5 or no number and a `before` that is no cursor answer 400; a coin nobody launched answers an empty page: `tests/backend/src/trade-list.test.ts` (#40).
- Trades delivered again and in the wrong order leave the same rows and the same curve; a trade on another platform's curve is ignored: `tests/backend/src/trade.test.ts` ("stay the same however often and in whatever order trades are delivered", "ignore trades on curves of other platforms").
- A Graduation is written from the migration, pool trades carry on the same history, candles and price, replays are no-ops, and another platform's migration and pool swaps are ignored: `tests/backend/src/graduation.test.ts` ("Graduation", "trading after Graduation").
- The backfill indexes a migration the webhook missed, indexes pool trades the webhook never delivered until the window closes and not after, and counts a late delivery once: `tests/backend/src/graduation.test.ts` ("the graduation watch").
- A graduated pool joins the webhook once, the webhook's other fields travel back unchanged, and the Quote Registry refresh never adds a quote mint: `tests/backend/src/helius.test.ts`.
- A market opens at the curve's starting price; price, market cap, `volume24h`, `change24h`, `change5m` and holders by trades follow every trade and a replay changes nothing; the stats count launches, graduations and the day's volume; the sparkline has 24 points with the latest last; holders match on-chain balances with their labels, before and after Graduation: `tests/backend/src/board.test.ts`.
- The trust figures (the window, the Snipers, bought and held, the same-amount mark, the order, the Creator's record and First Buy, a buy after the window, 404 for an unknown coin): `tests/backend/src/trust.test.ts`.
- An off-shape launch on our PlatformConfig is ignored: `tests/backend/src/quotes.test.ts` ("lets an off-shape launch onto our PlatformConfig, which the Indexer ignores, until the refresh writes its rule").
- A coin with a Creator Lock is listed whoever built it, a lock off the shape is refused by the decoder, and LaunchLab's vault is labelled `lock` and kept out of the holder count and the Snipers: `tests/backend/src/creator-lock.test.ts`.
- A referred trade's referrer and share fee are on the trade: `tests/backend/src/referral.test.ts`.
- A Quote Asset's labels update as soon as a transaction that changed its mint is delivered: `tests/backend/src/labels.test.ts`.
- `GET /v1/chains` reports Solana's Indexer in `push` mode with its head, its newest slot and the slots between: `tests/backend/src/evm-indexer.test.ts`.
- The stats are one chain's, and Solana's pages are unchanged beside EVM coins: `tests/backend/src/evm-robustness.test.ts`.
- The coin page's "Before you buy" card, the holder list and the chart over these endpoints: `tests/ui/src/trust.spec.ts`, `tests/ui/src/board.spec.ts` and `tests/ui/src/trading.spec.ts`.

Not tested:

- A batch in which one transaction cannot be indexed answering 500 with the rest written (`IndexBatchError`).
- Pool swaps delivered before their migration being picked up when the Graduation is indexed (the history read inside `indexTransaction`); the tests deliver the migration first.
- The fast path's 404 for a signature the node has not seen, and its 400 for a malformed signature.
- A webhook body that is not an array answering 400.
- An unknown candle `interval` answering 400.
- The trade list's paging on an EVM coin, whose trades order by their place in the block: the cursor's comparison is written for both chain families and run on Solana's alone.
- The `inLaunchSlot` count above zero (the tests' buys land in later slots).
- The Sniper list's cut at 50.
- The operations wallet's buys being left out of the Snipers (its leaving the board's holder count is held by `tests/backend/src/earnings-burn.test.ts`).
- The poll's limits: `POLL_TRANSACTIONS_PER_RUN` cutting a run short and resuming from the cursor, `FOLLOWED_PER_RUN`, `BACKFILL_SIGNATURES`, and a listed transaction the node cannot serve yet stopping a read.
- An account the poll cannot read failing the watch's run after everything else was done (`unread` in its summary).
- A version 1 transaction and a routed trade end to end: the local chain's runtime sends neither, so they are held by the decoder's unit tests on mainnet's transactions and by the node being asked for version 1 on every fetch.
- A replay's rewrite of `curves` (the test's corrupted rows are a pool trade's, a Graduation's and a Launch's), and a replay of a trade that shares its slot with another transaction's.
- A failure of Helius's API stopping the Graduation from being recorded.
- The holders endpoint's 503 when the chain cannot be read.

## How to change it

Before any change, read `docs/agents/traps/api-jobs.md`, and never edit `apps/api` or `packages/*` while a backend run is in progress.

A new candle interval:

1. Add it to `CANDLE_INTERVALS` in `packages/contract/src/trades.ts`.
2. Add its width to `BUCKET` in `apps/api/src/routes/trades.ts` and its seconds to `BUCKET_SECONDS` in `apps/api/src/routes/marks.ts`; both are typed by the interval, so the typecheck fails until they are there.
3. Change the sentence of the 400 answer in `apps/api/src/routes/trades.ts`, which lists the intervals by hand.
4. Add it to `RESOLUTION` in `apps/web/src/lib/datafeed.ts` and to `INTERVAL_LABEL` in `apps/web/src/components/CoinChart.tsx`, and to the list on the API page, `apps/web/src/app/(terminal)/api/reference.tsx`.
5. The chart's head shows the intervals, so the UI baselines change.

The Snipe Window: add `SNIPE_WINDOW_SLOTS` to the environment's `vars` of `apps/api/wrangler.jsonc`, which does not set it today, and deploy.
Nothing is stored, so every coin's figures, old and new, are recomputed with the new window on the next request, and the chart's marks follow.
The card's words carry the window from the API, so no copy changes.

A trust figure's definition or a new mark: change `radar` or `creatorRecord` in `apps/api/src/routes/trust.ts` and `LaunchTrust` in `packages/contract/src/trust.ts`, then the card in `apps/web/src/components/TrustCard.tsx` and `tests/backend/src/trust.test.ts`.
ADR 0013 says what was left out and why (a funder graph, Jito's bundle API, a full holder count): each needs a job with stored results, which is a new feature and not a setting.

A page limit: the candles' is `CANDLES_MAX`; the trades' is the inline `50` and `100` in `apps/api/src/routes/trades.ts`; the board's is in `packages/contract/src/board.ts`.
The holder list cannot go past 20 accounts without another source than `getTokenLargestAccounts`.

The pool backfill's window: `POOL_BACKFILL_SECONDS` in `apps/api/wrangler.jsonc`, once for each environment.

How often the poll reads: add `INDEXER_POLL_SECONDS` to the API's vars, once for each environment of its wrangler file, and deploy; unset, as today, it is `INDEXER_POLL_DEFAULT_SECONDS` in `apps/api/src/env.ts`, 900.
A shorter interval indexes an undelivered transaction sooner and costs the node one call per followed account each time, whether anything is new or not.
With more accounts than `FOLLOWED_PER_RUN` times the interval in minutes (375 at the defaults), each account simply waits longer than the interval; raise `FOLLOWED_PER_RUN` in `apps/api/src/poll.ts` before lengthening the interval.

To have the poll follow something else (a venue's new kind of account): answer it from that venue's `Venue.followedAccounts`, or insert its row into `followed_accounts`; nothing else reads the table.
To stop following an account, delete its row; a config's comes back on the next run unless the registry's row is gone too, which it never is.

An account followed for the first time long after it began (a null `cursor` on a config or a pool with a long history, as after pointing the API at a database that never polled) is read from its first transaction, `POLL_TRANSACTIONS_PER_RUN` a run, and every run lists its signatures back to the cursor.
For such an account, set its `cursor` in `followed_accounts` to a recent signature first, so the poll starts there; what lies before it is what the webhook delivered at the time.
A config made by the API is followed from the run after it was made, so its history is read from the start at no cost.

A webhook made anew, or one an address was dropped from, needs nothing by hand: the first trade the poll finds on an account that the webhook did not deliver puts that account back on the webhook's list.

A new event to index:

1. Decode it in the venue's decoder (`packages/chain/src/meteora/decode.ts`; `packages/chain/src/decode.ts` for LaunchLab until it leaves), with its instruction's account positions.
2. Carry it through the venue's `decode` (`apps/api/src/venues/meteora/decode.ts`) as a member of `IndexEvent` (`apps/api/src/venues/venue.ts`).
3. Handle it in `indexTransaction` in `apps/api/src/indexer.ts`, with an insert that does nothing on conflict so a second delivery stays a no-op, and say what a replay sets again on a row already there (the columns the transaction itself gives, never one decided elsewhere).
4. A trade of any kind goes through `insertTrade` or `rewriteTrade`, never a bare insert into `trades`, or the board's price and market cap stop following it.
5. Give it a migration (`pnpm --filter @launchpad/db generate`) if it needs a column, and a test that delivers it twice.

Replaying history after a decoder change (stoker-meteora #16):

- `POST /v1/operator/indexer/replay` with `{ "chain": "solana", "transaction": "<signature>" }` indexes one transaction again and sets every row it finds already written to what the decoder gives now.
  It answers what it wrote for the first time (`launched`, `traded`, `graduated`, `airdropped`) and how many rows it corrected (`corrected`); 404 for a signature the node does not know, 400 for one that is none.
- It rewrites what the transaction itself says: a trade's amounts, fees, trader, side and prices; a Launch's addresses, name, ticker, shape, tax rate and Creator Lock; a Graduation's pool, time and sender.
- It leaves what was decided elsewhere: what a tax is for, the Payout Asset, the Reward Burn and Reward Liquidity shares and the Creator Earnings Destination (the draft's), the copy label, the Graduation Fee as it stood when the Graduation was first indexed, and the backfill's cursors.
- It never writes to the Ledger: what was paid is on it for good, and a corrected fee changes only what is owed from now on.
- A coin's latest state (`curves`, `launch_markets`, `graduations.price`) follows a corrected trade when that trade is the coin's newest; an older trade left the state to the trades after it, and the state mends itself on the coin's next trade in any case.
  Where two transactions traded one curve in one slot, a replay leaves `curves` as it is, since their order is not the Indexer's to see.
- A delivery (the webhook, the fast path, the poll) still only adds what is missing and never rewrites a row.
- To replay many transactions, list them from the database (`select distinct signature from trades where mint = '<mint>' order by 1`, and a Launch's `created_signature`, a Graduation's `signature`) and post each; there is no replay of a whole coin or a range in one call.

What else depends on this feature:

- The Fee Collector's Creator shares read each curve trade's `platform_fee` (the fees lane's record of Creator Earnings).
- The Creator Ladder counts Active Days from pool trades.
- Volume rebates split a Rebate Week by the Platform Fees each wallet's trades paid.
- The Flywheel picks the coins it buys by the last day's volume in `trades`.
- The chart's marks, the board, the coin page, the landing's figures and the asset pages read `trades`, `launch_markets`, `curves` and `graduations`.
- The graduation watch reads `curves.status` and `curves.completed_at`, which only a trade's own event sets.
- The graduation watch runs the poll, and fails its run (after doing everything else) when an account could not be read, so the operator hears of it through `job_failed`.
- Every Solana job selects `chain = 'solana'`, since the same tables hold the EVM chains' rows.

Hazards: figures written in more than one place.

- The cron that runs the backfill is `* * * * *` in `apps/api/wrangler.jsonc` (twice, once for each environment) and again as `CRONS.graduationWatch` in `apps/api/src/index.ts`; the job runs only when the two strings are equal.
- The candle intervals are listed in `CANDLE_INTERVALS` and again by hand in `BUCKET` and the 400 sentence (`apps/api/src/routes/trades.ts`), `BUCKET_SECONDS` (`apps/api/src/routes/marks.ts`), `RESOLUTION` (`apps/web/src/lib/datafeed.ts`), `INTERVAL_LABEL` (`apps/web/src/components/CoinChart.tsx`) and the API page (`apps/web/src/app/(terminal)/api/reference.tsx`).
- The default interval `5m` is in `CandleQuery` (`packages/contract/src/trades.ts`) and again in the route's own parse (`apps/api/src/routes/trades.ts`).
- `CANDLES_MAX` is repeated as "500 at most" on the API page and as `limit=501` in `tests/backend/src/trade.test.ts`.
- The trade list's default of 50 is in `TradeListQuery` and again as `?limit=50` in `apps/web/src/lib/api.ts`; the site reads the first page alone and ignores `next`.
- The day is `interval '24 hours'` four times in `apps/api/src/routes/launches.ts` (the board's volume and day's change, and the two lists of Quote Assets in use) and once in `apps/api/src/routes/stats.ts`, beside `SPARKLINE_POINTS` (24); the Flywheel's pick in `apps/api/src/burn/engine.ts` writes the same literal for its own window; `tests/backend/src/board.test.ts` writes 24 and 23 by hand.
- The Snipe Window's default of 5 is `SNIPE_WINDOW_DEFAULT_SLOTS`, and is written again in words in `CONTEXT.md`, in ADR 0013 and in the comment on `SNIPE_WINDOW_SLOTS` in `apps/api/src/env.ts`.
- The backend stack's window of 40 is set in `tools/stack/src/index.ts` and repeated in `tests/backend/src/trust.test.ts` and `tests/backend/src/marks.test.ts`; the UI stack's 100,000 is in `tests/ui/src/global-setup.ts`.
- `POOL_BACKFILL_SECONDS` is `900` in both environments of `apps/api/wrangler.jsonc` and again in `docs/runbooks/mainnet.md` and `docs/agents/traps/api-jobs.md`.
- "Top 10 wallets" is the number 10 and the words, twice each, in `apps/web/src/components/TrustCard.tsx`; "the ten largest" is also in `CONTEXT.md` and ADR 0013.
- A share of the supply is cut to nine decimals by the literal `1_000_000_000n` in `apps/api/src/routes/trust.ts` and again in `apps/api/src/routes/launches.ts`.
- The holder list's 12-second refresh is `HOLDERS_REFRESH_MS` on the site and "every twelve seconds" in ADR 0013.

What cannot change:

- A row already written, except by the operator's replay of its transaction (above).
- `trades` is keyed by (`signature`, `event_index`), and the index counts curve trades and pool swaps of one transaction together (on Meteora, the position of the trade's event among every instruction the transaction ran); changing how a decoder counts would make a replay write second rows beside the first.
- A coin on a config that is not the registry's: a config is the platform's by the registry alone, so such a coin is never listed, whatever the config names.
- The webhook must be a raw webhook: the decoder reads the RPC's `getTransaction` JSON and no other shape (`docs/runbooks/mainnet.md`, section 7).
- The order of trades inside one slot across transactions: the chain gives none the Indexer can see.

What the Meteora rebuild moves (ADR 0031, accepted 2026-12-09):

- The decoder was rebuilt for the Dynamic Bonding Curve and DAMM v2 in `packages/chain` by this repository's #9.
- The tracer, #10, indexes a DBC launch, its trades and its Graduation through the API on the local chain.
- #16 is the Indexer in full on DBC and DAMM v2: the poll, the replay, the trader of a routed trade, version 1 transactions and a Graduation's sender.
- #19 removes LaunchLab and CPMM, and with them the events, the PlatformConfig filter and the holder labels this record describes; the poll then follows every coin there is.
- The slice that moves any part of this feature updates this record in the same pull request.

## History

- 2026-12-10, issue #16: the Indexer in full on DBC and DAMM v2. A poll beside the webhook (`apps/api/src/poll.ts`, table `followed_accounts`, `INDEXER_POLL_SECONDS`) over the registry's configs and the graduated pools; the operator's replay for Solana, which corrects rows already written and never the Ledger; the trader of a routed trade and version 1 transactions, held to mainnet's own; a Graduation's sender.
- 2026-12-10, issue #10: a second decoder, Meteora's (`apps/api/src/venues/meteora/decode.ts`), for DBC's and DAMM v2's events; it takes a launch, a trade or a Graduation for the platform's only on a config of the registry (`docs/features/config-registry.md`), so a venue's decoder is now handed the database. What the Indexer stores is the same for both venues.

- 2026-09-27, stoker commit 813f007f: the launch backend, with the Helius webhook, the fast path and the Launch's row.
- 2026-09-27, stoker commit 8a2f9549: trades on the curve indexed, with the trade list and the candles.
- 2026-09-27, stoker commit 41bb35fa: Graduation indexed, pool trades in the same history, and the alert on a stuck one.
- 2026-09-28, stoker commit cbf20143: the board's market figures, `launch_markets`, `insertTrade` and the holder list read from the chain.
- 2026-09-28, stoker commit af3d90c3: one failed transaction no longer stops its batch (`IndexBatchError`).
- 2026-10-01, stoker#36: a graduated pool joins the Helius webhook through Helius's API; Quote Risk Labels (stoker#11) are re-read when a delivered transaction marks a quote mint writable.
- 2026-10-04, stoker#65 and stoker#67: the graduation watch backfills a new pool's trades while the webhook catches up, a bounded amount each run.
- 2026-10-04, stoker#66: the webhook never watches quote mints (owner, the same day).
- 2026-10-27, stoker#122: the Indexer writes each launch's Copy Protection keys and its copy label (stoker#120, ADR 0012); ADR 0013 accepted for the trust figures (stoker#41).
- 2026-11-02, stoker#164: `GET /v1/launches/:mint/trust` lands with the reworked coin page (stoker#134).
- 2026-11-02, stoker#154: `GET /v1/stats` (stoker#133).
- 2026-11-08, stoker#175: candles page back with `before` and `limit` for the Advanced Charts (stoker#126).
- 2026-11-08, stoker#177: the sparkline on the board's cards (stoker#161).
- 2026-11-10, stoker#193: the operations wallet's buys are never a snipe and it is never a holder by trades (stoker#113, ADR 0011).
- 2026-11-13 and 2026-11-14, stoker#208 and stoker#210: the decoder holds a Creator Lock to the shape, the Indexer lists such a coin with its lock, and the holder list labels LaunchLab's vault `lock` after Graduation (stoker#186, ADR 0023).
- 2026-11-17, stoker#226: the site re-reports a launch until the API's node has seen it (stoker#222).
- 2026-11-25, stoker#272: every table carries its `chain`, the Indexer sits behind one interface per chain, and `GET /v1/chains` says how far behind each is (stoker#252).
- 2026-11-27, stoker#281: the stats are one chain's (stoker#279).
- 2026-11-29, stoker#307: the trust figures answer for an EVM coin, with the Snipe Window in seconds there (stoker#256).
- 2026-12-10, #22: this record written, as the product stands on LaunchLab.
- 2026-12-10, #21: the Indexer decodes through every venue (`Venue.decode`) and writes each Launch's `venue` and `config`; what it stores for a LaunchLab coin is unchanged.
- 2026-12-10, #40: the trade list pages by a cursor (`next`, `before`) and takes its `limit` through the contract (`TradeListQuery`); a `limit` outside 1 to 100, once clamped in silence, answers 400.
- 2026-12-18, #90: on Meteora a coin's supply, sale, tax, Creator Lock and curve are read from its own config's account, so a coin keeps the shape it launched with whatever the launch shape is later.
