# Traps: the API, the Indexer, the jobs and the Ledger

Read before touching `apps/api`: a job, the Indexer, the Ledger, the Burn, a Quote Asset's data or an outside API the Worker calls.
Moved out of `CLAUDE.md` on 2026-11-12 so it is read on demand; `CLAUDE.md` keeps the index.
One sentence a line.

## The Indexer and the data

- Decode Helius payloads as raw RPC `getTransaction` JSON (`accountKeys` strings); web3.js's parsed `getTransaction` object has a different shape.
- Write every trade row (curve or pool) through `insertTrade` in `apps/api/src/market.ts`, never `db.insert(trades)`: it also moves the Launch's `launch_markets` price, which the board's market caps and sorts read.
- Never classify a Quote Asset by its name: a pump.fun coin on mainnet calls itself "GoPro - Backpack Securities".
  Categories, and for a tokenized stock its issuer (`issuer` on a Quote Asset: xStocks, PreStocks, Tessera or Backpack, the board's "Paired with" chips), come from the mint address (SOL, stablecoins, Hylo's leveraged tokens, the collectibles) or the issuer's freeze authority or permanent delegate, in `apps/api/src/quotes/categories.ts`; a new issuer needs its authorities added there, read live from one of its mints, and a new leveraged token or collectible its mint address.
  "Sunrise" is not an issuer: it is the partner that brings Backpack Securities' stocks to Solana, the same 79 mints under the same authorities, so our Backpack chip is that set (owner, 2026-10-07).
- Drizzle `sql` templates with a `Date` parameter fail under our `postgres` client settings; pass `toISOString()` and cast `::timestamptz`.
- In the fields of a `select` from one table (no join), Drizzle writes a column inside a `sql` template as its bare name, `"mint"`, not `"launches"."mint"`; in `where`, `orderBy` and any query with a join it qualifies it.
  A correlated subquery in such a field that compares an inner column with an outer one of the same name compares the inner one with itself: `(select sum(${trades.creatorCredit}) from ${trades} where ${trades.mint} = ${launches.mint})` read `"mint" = "mint"`, every coin's trades for each coin, and the EVM Ledger booked a Destination's whole payment to its oldest coin (#315); the operator's upload counts counted every coin the same way.
  Write such a figure as a grouped query joined in, or name the outer table (`${launches}.mint`), and check what it renders with `drizzle.mock()` and `.toSQL()`.
- A Helius webhook's new address takes minutes to take effect: a pool trade made about a minute after its pool was added never arrived, and one made a few minutes later arrived in 2 seconds.
  The site's own trades are covered by the fast path (`POST /v1/transactions/:signature`), and the graduation watch backfills the rest: for `POOL_BACKFILL_SECONDS` (900 in production, 8 on the test stack) after a Graduation is indexed it reads the pool's history every run from `graduations.backfilled_until`, then closes the backfill (`backfill_closed_at`).
  A backend test that wants a pool trade to stay unindexed must make it after that window has closed.
  The webhook never watches quote mints (owner, 2026-10-04): a busy mint such as wrapped SOL would deliver every transaction that names it, so Quote Risk Labels follow an issuer's change at the five-minute Quote Registry refresh.

- Since #252 `launches`, `trades` and the other tables hold EVM chains' rows beside Solana's: every Solana job selects `chain = 'solana'` (the Fee Collector's claims, the Graduation Fees, the Creator Ladder's Active Days, the Creator Forward's shares and rule pots, the rebates, the Reward Engine, the Holding Checks, the tax lock, the graduation watch and its pool backfill, the Creator Ladder's climb, the Flywheel's picks, the Metadata Upload, the mentions job, and Solana's Indexer's pool lookup), and `evm-robustness.test.ts` runs them with EVM coins on the board (the Burn and the rebates through their pages: running those jobs from another file spends what `burn.test.ts` and `rebates.test.ts` assert), since an EVM coin can match by kind (since #245 it carries `tax_kind`) and its `0x` address fails Solana's `PublicKey` ("Non-base58 character", met twice: the Fee Collector, then a Holding Check in CI).
  A new job, or a new filter in one, says its chain.

- viem cannot say whether a node reverted a call (#279): `readContract` turns a JSON-RPC `-32603` ("Internal error", a provider's own failure) into the same `ContractFunctionRevertedError` as a revert, so the EVM Indexer reads the node's own error under viem's (`nodeError` in `apps/api/src/chains/evm/indexer.ts`): a revert is code 3 or revert data, a rate limit is HTTP 429 or code 429, and a refused `getLogs` range is known by the provider's words, never by a code or by "exceed", which is also the rate limit's text.
  Alchemy's free tier refuses a range past 10 blocks with HTTP 400 and `-32600` in the body (measured 2026-11-25, 0.11 s a call), not with a 200.
  A new read of a contract inside the Indexer goes through those classifiers, never `instanceof ContractFunctionRevertedError`.
- The EVM Indexer asks for no past block's state: a coin's name, ticker and decimals are fixed and read as they stand, a launch's supply is its own `Transfer` events (minted less the dust the factory burns), and a burn reads the supply at the head and writes `least(supply, read)`, since a coin's supply only falls; so a block read again or replayed out of order never puts back what a later burn took, and the Indexer's RPC need not be an archive (the test stack's fork does need one, to fork at a pinned block).
- Since #254 the EVM Indexer reads every event of #248 too: a tier raise (`CreatorTierRaised`) writes `creator_tiers` with the Active Days the `evm-ladder` job last counted and the ladder version in force when it landed, and each Destination's work (`EarningsApplied`, `BurnFunded`, `SupportFunded`, `FundedSupportAdded`) is a Ledger entry (`apps/api/src/chains/evm/books.ts`); a Destination's funding is written once, as its `EarningsApplied`, never again from the Tax Vault's `BurnFunded` or `SupportFunded` in the same transaction.
- Since #254 `ledger_entries` holds EVM chains' entries under Solana's kinds too (`platform_fee`, `reward_burn`, `rebate`): every Solana read of the Ledger by kind selects `chain = 'solana'` (the Fee Collector's held assets met an EVM `platform_fee` and failed with "Non-base58 character" in the full suite, `fees/collector.ts` and `fees/held.ts`), and the contract's `LedgerEntry` takes any chain's address, and a v4 pool id as a destination.
- A Payout Call's `CreditPaid` names an owner and an asset, never what earned the Credit (the hook keeps one Credit per owner and asset): the Ledger splits each payment by what the indexed trades credited the owner and the Ledger has not shown paid (its Creator shares coin by coin, oldest coin first, then its Referrer Fees, the rest the platform's), so `trades.creator_credit` must be written for every EVM trade.
  Only what the chain logged before the payment counts, to the log (a trade's `event_index` is its log's index in the block, an entry's that times 100): a block read again counted a trade logged after the payment in the same block, split the payment another way and booked a second entry beside the first (#315).
  The Indexer reads in the chain's order, so a Payout Call made before a run has read its trades is still split whole when that run reaches it.
- The EVM jobs never write coins or trades, so they hold their own leases, never the Indexer's; the Keeper records nothing on the Ledger itself: the Indexer reads its transactions' events as it reads anyone's, so a payment is never written twice. Two writers of the EVM Ledger are not the Indexer, and neither meets its entries: the rebates job writes each `rebate` it paid (a plain transfer logs no event of ours), and the operator's burn carry writes its two `burn_carry` entries.
- An EVM job transaction whose receipt cannot be read is still pending, never dropped: `dropped` needs its nonce used and the chain not knowing it for ten minutes, since a receipt read that failed, or a node behind, would otherwise turn a payment that landed into one to make again (the review of PR #293 found a rebate paid twice that way). A send that errors stays pending too, for the settlement to find out.
- Anvil answers the `safe` block tag 32 blocks behind its head (and `finalized` 64): a job that decides on `safe` sees nothing a test just did until it mines past it (`runKeeper` in `tests/backend/src/evm.ts` mines 40), and a call made earlier in the same run is invisible at `safe`, so the Keeper reads the latest block and only the rebates, which pay from our own wallet, wait for `safe`.
- Whatever writes an EVM chain's coins and trades holds the Indexer's lease (`runJob` with `exclusive`, or `withLease` in `apps/api/src/jobs.ts`, as the operator's replay does): a run remembers the pools it met that are not its deployment's coins, so a coin written beside a run has its trades passed over to that run's end, and the cursor moves past them (the review of #279).
  A new caller of an Indexer's `run` (#253's `POST /v1/transactions/:hash`) goes through the lease too.
  It must also leave a transaction the Indexer is trying again to the schedule, and make a run that stops on one a `JobFailure` (#253's reviews, 2026-11-28): a transaction's `attempts` count runs, the site reports every second or two, and the first version spent the sixty tries of an hour in about a minute while recording each stopped run as passed, which closed the Indexer's alert for the next scheduled run to raise again.
- A failure the EVM Indexer is still trying can sit behind its cursor (it failed while its block was read again): each run reads those by hash before it scans, so every open failure is either tried again or set aside, never left (the review of #279 found one left for good).
- The EVM Indexer's writes carry `factory`, and it finds a pool by its id among its own deployment's coins: a query for "the chain's pools" would hand a redeployed factory the old one's, whose hook's events it cannot read.
- The Round Delay on an EVM chain is a setting of each deployment since 2026-11-28 (#251, ADR 0029's note), never 24 hours by assumption: the Distributor's `ROUND_DELAY()` answers 86400 on a live chain, 300 on testnet 46630, and whatever the test stack deploys (`ROUND_DELAY` in `tools/stack/src/evm.ts`, 86400 today).
  A job or a page that waits a Round Root out (#255, #256) reads the figure from the deployment's Distributor, which never changes it, and a test that waits moves the fork's clock by that reading.
  The Distributor's constructor takes it as a third argument and refuses one under a minute or over 30 days; a `RootPosted` event still carries the second the round pays from.

- Mainnet carries version 1 transactions (stoker-meteora #16): of DBC's 69 newest on 2026-12-10, 22 were version 1 and 27 went through a router (Jupiter, and four other programs), and a node answers a version 1 transaction with error `-32015` to a caller that asks for `maxSupportedTransactionVersion: 0`.
  Every `getTransaction` of the Indexer asks for 1 (`MAX_TRANSACTION_VERSION` in `apps/api/src/transactions.ts`, beside `fetchRawTransaction`), which serves a legacy and a version 0 transaction the same; a new reader of raw transactions asks the same, or it silently never sees those trades.
  In the `json` encoding a version 1 transaction has every account key in `message.accountKeys`, an empty `loadedAddresses` and a `transactionConfig` in place of lookup tables, so the decoders read it with no change.
- A swap's `payer` is not always the trader (#16): one mainnet router swaps on DBC from an account of its own, the same for every wallet it serves, and pays the network fee from a relayer, so neither the swap's payer nor the transaction's first signer is the wallet.
  `walletBehind` in `packages/chain/src/meteora/decode.ts` takes the payer when it signed and otherwise the one signer whose coins the trade moved; a new decoder of trades does the same, and a new router that breaks it gets a fixture (`docs/features/meteora-venue.md`).
- The Indexer's poll (#16, `apps/api/src/poll.ts`) reads every followed account again each `INDEXER_POLL_SECONDS`, so on a stack with a short interval nothing stays unindexed for long: the backend stack sets a day, and a test that wants a trade to stay unindexed either runs there or makes it after the watch's last run.
  An account the poll cannot read (a transaction that cannot be indexed) fails the `graduation-watch` run after everything else in it was done, the Graduations included; read `unread` in the run's summary before the error.
- A replay rewrites what a transaction says and nothing decided elsewhere (#16): a new column on `launches`, `trades` or `graduations` that a decoder gives joins the `decoded` object beside its insert in `apps/api/src/indexer.ts` (`DECODED` in `apps/api/src/market.ts` for a trade), and one that the draft, a job or a setting decides stays out of it, or a replay would overwrite a choice with a default.

## The Ledger, the fees and the Burn

- `ledger_entries` is append-only in Postgres itself (a trigger rejects UPDATE, DELETE and TRUNCATE): fix a wrong entry with a new one, never an edit.
  A `metadata_upload` entry is keyed by the launch transaction at event index 900 (image) and 901 (metadata JSON), clear of any revenue index; an `arweave_top_up` by the transfer's own signature.
- A `sweep` Ledger entry is what left the operations wallet, not what reached the treasury: for a coin with a Reward Tax the two differ, and counting the arrival made every later sweep take the difference out of the holders' harvested tax, which shares the wallet's coin account with the pool fees collected in the coin.
  Revenue coming in is recorded as what arrived.
- The Ledger orders entries newest first by slot, then by when it recorded them (`recorded_at`, carried in the page cursor as epoch microseconds): a job's claims often share a slot, and ordered by signature alone, which is random, the revenue page's rows came out in a different order on one stack in six (2026-10-27).
- A burn transaction that closes the operations wallet's coin account gets that rent back; the Ledger's "SOL spent" adds the refund back, or a tiny buy shows as negative.
- The Burn's buy is the venue's exact-out swap, on the DBC curve before Graduation and in the DAMM v2 pool after; a coin paired with another Quote Asset is bought in two steps in one transaction (the route source swaps SOL into the Quote Asset, then the buy), and a coin that cannot be bought is skipped with the venue's own reason (`planSolBuy` in `apps/api/src/venues/meteora/market.ts`).
  The Quote Asset the swap delivers beyond what the buy took stays in the operations wallet, outside the Ledger.
- The Burn and the Flywheel write every transaction to `job_transactions` before sending it (job `burn`, the Ledger kind as purpose, the coin's mint as subject; stoker-meteora #31, `apps/api/src/burn/sent.ts`), and a run settles the pending ones before it reads a budget.
  A budget with a transaction that may still land is skipped for the run, so a test that leaves such a row behind stops that budget for every later run on its database: delete the row or give it a block height that has passed.
  A run killed in a test leaves the job's lease held for fifteen minutes (`job_locks`); `tests/backend/src/meteora-burn.test.ts` deletes the row, as the time passing would.
  A Reward Launch's coin account in the operations wallet holds the tax harvested for holders and the buy's own withheld tax, so a burn of a coin with a transfer fee leaves the account open, and the rent of one it opens is kept out of the Ledger's spend (found on devnet).

## Jobs and outside APIs

- Job summaries are stored and logged as JSON: never put a `bigint` in one (`Do not know how to serialize a BigInt` kills the whole scheduled run); convert to strings, as `budgetsView` does.
- A job that sends many transactions from a Worker must send a few at a time, each batch with a fresh blockhash and confirmed before the next: the first mainnet Quote Registry runs (2026-10-14) sent ten at once with one blockhash for the whole run, the Helius free plan's throttling (10 requests and 1 `sendTransaction` a second, retried by web3.js) stretched the sends past the blockhash's validity, 281 writes were rejected with "Blockhash not found", 114 fetches were cancelled by the Worker's six-connection cap, and the summary still said `ruleWrites: 120` because it counted intent.
  A job's summary counts what landed and what failed, never what it meant to send.
- Jupiter's free plan is a window of 10 requests (about ten seconds; `x-ratelimit-remaining`, `x-ratelimit-reset`), and a Quote Registry refresh of mainnet's 605 assets makes about thirty calls: the first mainnet refresh died in a second with `Jupiter /price/v3 failed: 429` (2026-10-14).
  `jupiterMarket` in `apps/api/src/quotes/pricing.ts` now paces itself from the headers and retries a 429 after the window, and the stand-in in `tools/stack/src/market.ts` keeps the same window and refuses its very first price request, so the first Quote Registry refresh of a dev API pointed at `pnpm stand-ins` proves the retry; on the free plan a full refresh takes about half a minute.
  No suite proves it (#40, 2026-12-10): both test stacks price with `PRICE_SOURCE` `static` (`tools/stack/src/index.ts`) and start no Jupiter stand-in, so a change to `jupiterMarket` is proven by a dev stack's refresh, by hand (`docs/features/quote-assets.md`, "Not tested").
- Turbo's free tier (items up to 107,520 bytes, 10 MiB per wallet and per IP for life) makes small images free, so a test that wants to see a top-up and a `metadata_upload` entry must send an image larger than that (the API only sniffs an image's first bytes); `arweave.test.ts` appends random bytes to the 1x1 PNG.
  The WebCrypto and fetch calls in `packages/arweave` want ArrayBuffer-backed views; `plainBytes` is the one cast, never a copy.

## Claiming fees (stoker-meteora #12)

- A curve trade's fee is collected by a claim of its own coin, never of its Quote Asset: `collected` in `apps/api/src/fees/creatorShares.ts` and `claimsDue` in `apps/api/src/venues/meteora/fees.ts` say so by the coin's own `platform_fee` entries, and a query that asks "has this trade's fee been collected" by asset pays one coin's Creator out of another's claims.
- The Fee Collector knows what is due from the index and the Ledger, before it reads the chain (`claimsDue` in `apps/api/src/venues/meteora/fees.ts`): a coin's trades since its last `platform_fee` or `pool_fee` entry.
  So fees claimed with the operations key outside the collector stay "due" for ever, and every run fails with "a claim the Ledger has not recorded".
  The remedy is the collector's own: write the transaction down as a run would have (`job_transactions`: its signature, job `fee-collector`, the purpose, the curve as subject, status `pending`), and the next run settles it and records it once (`tests/backend/src/meteora-fees.test.ts` does exactly this for a run that died).
- `fee_keys` holds the one locked position of every graduated coin (`apps/api/src/venues/meteora/position.ts`), read once from its Graduation: the position belongs to an NFT whose mint was made for that transaction, so it cannot be derived.
- A claim takes everything the curve or the position has earned by the time it lands (its limits are the largest amounts), which is what lets "claimed up to this slot" stand for "collected"; a claim with a smaller limit would break the Creator's share.
- `graduation_surplus` is revenue (`REVENUE_KINDS`) and no Creator's: a new revenue kind must be added there, to the contract's `LedgerKind`, to `/v1/revenue`'s streams and to the site's label, or the Sweep and the Platform Net will not see it.

## The venue seam (stoker-meteora #21)

- A file of `apps/api` outside `src/venues/meteora` that imports `@launchpad/chain/meteora`, or a file of the package by its path, fails `pnpm lint` (`no-restricted-imports` in `eslint.config.js`).
  The fix is never an exception: add what the caller needs to the `Venue` interface (`src/venues/venue.ts`), implement it in the venue, and call it through `venueOf(launch.venue)`.
  A name joins the package's root (`packages/chain/src/index.ts`) only when it belongs to no DEX (Token-2022, a plain transfer, an account of ours).
- `venueOf` throws on a null venue, which is an EVM coin's: every query that feeds it selects `chain = 'solana'` first, as every Solana job already does, and selects `launches.venue` beside `launches.pool`.
  A job that has only a mint (a transaction an earlier run left in flight) asks `venueOfCoin(db, mint)`.
- A venue's module must not import `src/env.ts` or a route at run time, only their types: `env.ts` imports the venues to check the configuration, so a value imported back would be an import cycle between the configuration and the venues, which the type checker does not see.
  What two sides both need lives in a small file neither owns (`src/quotes/ticker.ts`, `src/burn/kinds.ts`, `src/transactions.ts`).
- The Fee Collector asks a venue for its claims one at a time (`feeClaims` is an async generator) and sends or leaves each before the venue reads the next from the chain; a venue that computes all its claims up front changes when the chain is read.
- A trade's `venue` (`curve` or `pool`, on `trades`, `reward_sales`, `creator_buybacks` and in the contract's `TradeQuote`) is not a Launch's venue (`meteora`): the first says where on the venue a trade ran.

## EVM Reward Rounds read the index, never the chain's state (#255)

- A round's snapshot and every Holding Check read balances from `evm_transfers` at the chain Indexer's saved cursor, never past it: the cursor is saved only after a block is fully written, the transfers of a coin launched mid-range included, so a block at or below it is whole.
- A posted Round Root is recomputed from the same index (`roots.ts`); anything that changes how balances or lots are derived (`holdings.ts`, `weights.ts`, `HOLDING_DAY_SECONDS`, the rules' scaling to 18 decimals) changes every later recomputation, and a root posted before the change raises `round_root_mismatch`. Change them only with no round in its Round Delay.
- Only the Indexer writes `evm_transfers`; it holds the Indexer's lease like every other writer of a chain's coins.

## Met on stoker-meteora #34 (2026-12-10)

- A method the web sends from a browser to the API must be in the CORS rule's `allowMethods` (`apps/api/src/index.ts`): the operator page's `PUT` of the region gates was refused by every browser's preflight from the day it landed (stoker#154, 2026-11-02) while the backend test's own `PUT` passed, since a plain HTTP client asks nothing first.
  A test of something a browser does across origins sends the preflight itself: `OPTIONS` with `origin` and `access-control-request-method` (`tests/backend/src/region.test.ts`).
- The CORS middleware answers every `OPTIONS` request itself, so no route, no database connection and no rate limit ever sees one.
- `notified_at` on an alert means it reached the webhook, nothing else: with no `ALERT_WEBHOOK_URL` a delivery pass logs the open alerts and marks nothing, so they are posted once the variable is set.
  An alert kind that inserts and does nothing on conflict (`graduation_stuck`, `reward_tax_unlocked`, `reward_round_stalled`) needs its resolution written beside its raise: `reward_tax_unlocked` had none, and one coin would have kept the open count above zero for good.
- A caller that must answer with the run it made asks `settleJob` (`apps/api/src/jobs.ts`), never "the job's newest run": a Cron Trigger or another request can start a run of the same job between the failure and the read.
- The paths with their own authentication (`UNMETERED` in `apps/api/src/apiKeys.ts`) are passed on before any API key is looked at; a new path that must never be cut off by a limit joins that expression, and a new endpoint that builds a transaction for a wallet ends in `/prepare` or joins `PREPARE`.

## Met on stoker-meteora #39 (2026-12-10)

- A new alert kind needs no migration: `operator_alerts.kind` is a text column and the list of kinds is TypeScript's, so `pnpm --filter @launchpad/db generate` answers "No schema changes".
  The lint asks for the kind in the site's `/api` reference at once (`apps/web/scripts/api-reference.mjs`), and that sentence is in four pixel baselines (`api.png`), so a new kind, or a new wording of one, costs a UI run.
- A new job name is not free: `tests/backend/src/evm-robustness.test.ts` asserts the overview's job names whole, and no findings ticket may touch an `evm-*` test, so a guard that must run on a schedule rides in an existing job's run, as the keeper's balance does in `graduation-watch` (issue #16).
- `config()` needs `ANON_RATE_LIMIT_SALT`: an API started with variables of its own, and not the stack's `apiVars`, answers 500 on every route until it names one (`tests/backend/src/config.test.ts` does).
- The local Worker runtime keeps a caller's own `cf-connecting-ip` header and sets it only when the request has none, so a backend test can call from an address of its own; Cloudflare's edge always overwrites it, which is why the limiter may trust it there.
- A job's summary is free to grow: `JobRun.summary` is unknown to the contract, so a job gains a field without a contract change; its figures are strings, since a `bigint` kills the run.
- Two lanes built the Operations Wallet's balance alert on the same day: this ticket's and issue #16's, whose criteria asked for it in one line of many.
  The slice landed first and this ticket's copy was taken out whole, with the hours spent on it.
  Before building a guard, read the criteria of every slice the map's `## Next` names as running (`gh issue view <n>`) and the open pull requests for the same words, and read them again before the long runs.

## Sending a token to a wallet that is not ours (stoker-meteora #62, 2026-12-10)

- A transfer into somebody's token account can be refused by that account, and a transaction that pays several wallets fails whole when one of them refuses: a Reward Round's batch of six stalled its round on one holder for as long as the account stayed that way.
  Three ways were run on a local chain, each the holder's or the issuer's doing and none ours.
  A classic SPL Token account at a wallet's associated address can be handed to another key by its owner, for one transaction's fee: opening it then fails in the associated token program with custom error 0x0, "Associated token account owner does not match address derivation".
  An issuer with a freeze authority (USDC, a Stock Token) can freeze the account: the transfer fails with the token program's 0x11.
  A Token-2022 account's owner can ask for a memo with every transfer in (`Reallocate`, then enabling required memos), a coin's own account included: the transfer fails with 0x24.
  A Token-2022 account opened by the associated token program can never change owner (0x22 on the attempt), and a coin launched here has no freeze authority.
- An error code alone does not say whose account is at fault: 0x11 is raised for the paying account as for the receiving one, so our own frozen account reads like every holder's, and code 0 is also the system program's and the token program's own first error.
  Read the accounts before calling a failure the recipient's (`recipientFault` in `apps/api/src/recipientFaults.ts`, the one list for every job that pays a wallet that is not ours, #76), or a failure of ours is filed as theirs and nobody is paid, in silence.
- A job that must learn why a transaction would fail simulates it itself (`simulateTransaction` gives the error as data) before it writes the row that claims the work: the node's own preflight answers with words to parse, and by then the row is `sending` until its blockhash runs out.
  The Reward Engine's payouts do.
  The Creator Forward does too since #76 (`sendAndRecord` in `apps/api/src/fees/forward.ts`): it sent one Creator's payment a transaction on the node's preflight, so one Creator's account held up no other, but a forward that could not land failed the job on every run, and the job's one open alert then hid every real failure.
  Such a forward now waits (`waiting` in the run's summary), and anything else that would fail is a problem of the run, with the simulation's error as data.
- Who else pays a wallet that is not ours, read for #76 (2026-12-10), and why none of them needs the list.
  A Creator Earnings Destination pays nobody directly: `holders` opens an earnings round, which the Reward Engine pays (#62 covers it), and `burn` and `liquidity` trade from the operations wallet's own accounts into the coin's own market.
  The Fee Collector's sweep pays the treasury, which is ours: its account frozen or lost is a failure the operator must hear of, so it fails the job, and the tokens that share its transaction (four a batch, the SOL with the first) wait with it.
  The rebates pay several wallets a transaction, in SOL alone, and `config()` refuses a `REBATE_MIN_LAMPORTS` under an empty account's rent minimum (`rebateMinLamports` in `apps/api/src/env.ts`), so no token account and no rent rule is in their way.
- A list of failures shared by two jobs reads a failure by where it sits in the transaction (`PAYMENT_STEPS`: the account opened, then the transfer, alone in the transaction): a builder that puts another instruction first, a compute limit or a memo, gets no failure recognised and fails its job loudly, which its tests then show.
- A date the Indexer wrote for a Solana launch, trade or sold-out curve is a block time, and the server's clock is not the chain's: count from it on `chainNow` (`apps/api/src/chainClock.ts`), never on `new Date()` or SQL's `now()` (#89).
  An alert or a payment waits when the chain gives no time; an answer that must be given falls back to the wall clock and says so in the log (`chainNowOrWall`).
  A 24-hour figure of the board is the exception: a second or two at its far edge shows nowhere.
