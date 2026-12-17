# A coin on Meteora through the API

- In one line: The Meteora venue as the API reaches it: a coin paired with any priced Quote Asset launched, traded, bought with SOL, graduated by the watch and indexed.
- Venue: DBC and DAMM v2

## What it does

It is the Meteora venue as the API reaches it: the second implementation of the venue seam, beside LaunchLab's.
On a deployment whose `LAUNCH_VENUE` is `meteora`, a Creator launches a standard coin paired with SOL or with any other asset the Quote Registry prices (issue #11, `docs/features/quote-assets.md`) through the same prepare endpoints as ever, and the coin lives on Meteora for good.

- **Launch.** `POST /v1/launches/prepare` answers a launch transaction for a Dynamic Bonding Curve pool on a config of the platform's, made on first use (`docs/features/config-registry.md`). The coin has the launch shape: 1 trillion at 6 decimals, 79.31% sold on the curve to within what pairing the target in a DAMM v2 pool takes. A First Buy runs in the same transaction, quoted exactly before the config or the coin exists.
- **Trade.** `GET /v1/launches/{mint}/quote` and `POST /v1/trades/prepare` price and build a buy or a sell on the curve, and on the DAMM v2 pool after Graduation, in the coin's Quote Asset. Every amount is the wallet's: what leaves the trader's account and what reaches it.
- **Paying with SOL.** A buy of a coin paired with another asset can be paid with SOL (`payWith=sol`), before and after Graduation: one transaction swaps exactly the SOL into the Quote Asset and buys the coin with the least the swap may deliver, as on LaunchLab (`docs/features/curve-trading.md`). The swap comes from the deployment's SOL route source: Jupiter, or DAMM v2 pools of SOL against Quote Assets that the deployment names (`meteora-damm-v2`), which is what the local chain has.
- **The completing buy.** A buy is a partial fill: the buy that completes the curve is charged only for the coins the curve has left, and the quote says so (`amountIn` is what it will take, `completesCurve` is true). While the coin waits to be moved to its pool a quote answers 409 in words.
- **Graduation.** The graduation watch is the keeper: on its next run it sends `create_locker` for a coin with a Creator Lock, then `migration_damm_v2` with the operations wallet, which pays the pool's rent, then `withdraw_leftover`. The whole graduated liquidity is one position, permanently locked, whose NFT the operations wallet holds. What Meteora kept of the raise is on the coin's Graduation (`graduation.venueKept`, `docs/features/reward-launch-meteora.md`). With the keeper switched off (`GRADUATION_KEEPER`, `docs/features/graduation.md`) it only says where the coin stands.
- **The Indexer.** A launch, a curve trade and a Graduation on a config of the registry, and every swap in a graduated pool, are stored as LaunchLab's are, so the board, the coin endpoint, the trades and the candles answer for the coin like any other. Since issue #16 that holds however the transaction was sent and however it arrives: the Indexer's poll follows every config of the registry and every graduated pool (`docs/features/indexer.md`).

A trader pays 1.25%, on the curve and after Graduation, a fifth of it Meteora's, and the quote and `GET /v1/platform` say so from the config.

What this first slice, the tracer bullet, does not do yet, each answered so that no job fails on a Meteora coin:

- A Stoke Launch launches since issue #15, on its tax step's config, and every liquidity addition joins the coin's one locked position (`docs/features/locked-liquidity-meteora.md`). A Creator Lock launches in its steps since issue #13 (`docs/features/creator-lock-meteora.md`), and a Reward Launch at every tax step since issue #14 (`docs/features/reward-launch-meteora.md`).
- A coin paired with an asset that charges a transfer fee: refused (`docs/features/quote-assets.md`).
- The Fee Collector claims nothing on a Meteora coin, so nothing of its fees is on the Ledger and its Creator is owed nothing yet.
- A Creator Earnings Destination's buy is built since issue #12, a Reward Sale sells since issue #14, the liquidity additions are built since issue #15, and the Burn's and the Flywheel's buys since issue #17 (`planSolBuy` in `market.ts`; [the Burn and the Flywheel](burn-and-flywheel.md)).

### What the fees slice added (#12)

The venue now does what follows a fee: it says which claims are due and builds them (`fees.ts`, with the coin's locked position in `position.ts`), reads a landed claim back for the Ledger, pays a referred curve trade's referrer through DBC's referral account, buys an exact number of coins for a `burn` Destination (`planExactBuy` in `market.ts`), and states the fee model with Meteora's shares (`platform.ts`).
The records are [the Fee Collector](fee-collector.md), [the fee model](fee-model.md), [Creator Earnings](creator-earnings.md) and [referrals](referrals.md).
Nothing is answered "nothing to do yet" any more: the liquidity additions (issue #15) and the Burn's and the Flywheel's buy paid with SOL (issue #17) were the last, and the file that held such answers is gone.

### What the liquidity slice added (#15)

The venue adds to a graduated coin's one locked position and locks the addition in the same transaction (`liquidity.ts`): for a Creator Earnings Destination of `liquidity`, for a Reward Liquidity share and for a Stoke Launch's whole tax, which launches here from this slice on.
The record is [Locked liquidity additions on Meteora](locked-liquidity-meteora.md).

## The rule it follows

- ADR 0031 (`docs/adr/0031-solana-on-meteora-dbc-and-damm-v2.md`, owner, 2026-12-09): the venue, the unchanged launch shape, what traders pay, Graduation sent by our own keeper, the graduated liquidity as one locked position of the platform's.
- The PRD (issue #7) and issue #10, the tracer bullet: the first path through the whole stack, with LaunchLab the default venue until the slice that removes it.
- ADR 0003: transactions are built by the API; `apps/web` knows nothing of the venue.
- The settled rule on slippage, proven for DBC on the local chain (issue #10, asked by #37's triage): `minimum_amount_out` is checked against what reaches the trader's account, a coin's tax already withheld. A floor one raw unit above that figure fails with `ExceededSlippage` (6002) although the curve sends far more before the tax, and the figure itself lands. So a quote's wallet-side amount is the figure a slippage limit is taken from, on Meteora as on LaunchLab.

Agent's calls of issue #10, the owner's to overrule:

- A buy is sent with what the trader offered, never with the lesser amount a completing buy is charged, so that a buy cut to its quote cannot fall a raw unit short of completing the curve.
- The price a trade found, which neither program's event carries, is worked out from what the curve had raised, and for a pool from its reserves: good to about one part in the Graduation Target, and one part in the pool's reserve.
- Coins sold are read from the curve's own vault in the trade's transaction, so the Indexer's figure is the chain's to the raw unit.
- The leftover's withdrawal never holds a Graduation up: if it fails it is logged, and anyone can send it later.
- `create_locker` is sent when a config has a Creator Lock; issue #13 launches such coins through the API and proves it for every step.
- The fee figures keep the contract's names of today: `raydium` is the venue's own part of a fee and `platform` what the platform collects. The fees slice (#12) renames them.

## Settings

| Setting | Where it is set | Value today | Who may change it |
|---|---|---|---|
| Whether new launches go to Meteora | The API's `LAUNCH_VENUE`, read in `apps/api/src/env.ts` | `launchlab` when unset; `meteora` on the tracer's test API | The owner, per deployment |
| The fees a trader pays | Each coin's config on chain; see `docs/features/meteora-launch-configs.md` | 1.25% on the curve and after Graduation | The owner, for configs made afterwards |
| Meteora's share of a fee | A constant of DBC, carried by the SDK (`curveFeeBps` in `packages/chain/src/meteora/fees.ts`); on a graduated pool, the pool's own account | A fifth | Meteora |
| What a launch may ask for | `configOptions` in `apps/api/src/venues/meteora/configs.ts`, `launchConfig` in `apps/api/src/venues/meteora/launch.ts` | A standard coin, with or without a Creator Lock step, or a Reward Launch at a tax step | The slices that open the rest |
| What a coin may be paired with, and at which Graduation Target | `apps/api/src/venues/meteora/quotes.ts` and `apps/api/src/venues/meteora/pairing.ts`; see `docs/features/quote-assets.md` and `docs/features/config-registry.md` | Every listed mint DBC takes, at its offered target | The owner |
| Where a buy paid with SOL gets its Quote Asset | `SOL_ROUTE_SOURCE` and `SOL_ROUTE_POOLS`, read in `apps/api/src/env.ts` | `meteora-damm-v2` with the stack's two pools on the Meteora test API; refused on mainnet, where it is `jupiter` or `none` | The owner, per deployment |
| A routed buy's compute-unit limit | `ROUTE_COMPUTE_UNITS` in `apps/api/src/venues/meteora/solRoute.ts`, `TRADE_COMPUTE_UNITS` and `ROUTED_ACCOUNTS_COMPUTE_UNITS` in `apps/api/src/venues/meteora/market.ts` | 100,000, 200,000 and 60,000 | A change that measures them |
| A launch's compute-unit limit | `LAUNCH_COMPUTE_UNITS` and `FIRST_BUY_COMPUTE_UNITS` in `apps/api/src/venues/meteora/launch.ts` | 400,000 and 200,000 more | A change that measures them |
| A trade's compute-unit limit | `TRADE_COMPUTE_UNITS` in `apps/api/src/venues/meteora/market.ts` | 200,000 | A change that measures it |
| Graduation's compute-unit limits | `GRADUATION_COMPUTE_UNITS` in `packages/chain/src/meteora/instructions.ts`, `STEP_COMPUTE_UNITS` in `apps/api/src/venues/meteora/graduate.ts` | 600,000 and 200,000 | A change that measures them |
| Who graduates a coin and pays for it | The API's `OPERATIONS_KEY` | The operations wallet | The owner |
| How often a sold-out curve is graduated | The graduation watch's Cron Trigger in `apps/api/wrangler.jsonc` | Every minute | The owner |

## Where the code lives

`apps/api/src/venues/meteora/index.ts` is the venue: one object that satisfies `Venue` (`apps/api/src/venues/venue.ts`), registered in `apps/api/src/venues/index.ts`.
It is the only folder of `apps/api` that imports `@launchpad/chain/meteora`; `eslint.config.js` holds that.

- `apps/api/src/venues/meteora/configs.ts`: the config registry.
- `apps/api/src/venues/meteora/quotes.ts`: the venue's part of the Quote Registry: its list, each asset's offered Graduation Target, whether a launch may pair with an asset.
- `apps/api/src/venues/meteora/pairing.ts`: whether DBC takes a mint as a Quote Asset, read from the mint and Meteora's token badge.
- `apps/api/src/venues/meteora/launch.ts`: the First Buy's quote, the config a launch is made on, the launch transaction.
- `apps/api/src/venues/meteora/market.ts`: where the coin trades now, a trader's quote and transaction there, the buy paid with SOL, and a Reward Sale.
- `apps/api/src/venues/meteora/solRoute.ts`: the `meteora-damm-v2` SOL route source.
- `apps/api/src/venues/meteora/tax.ts`: whether anyone can still change a coin's tax.
- `apps/api/src/venues/meteora/graduate.ts`: the keeper's steps.
- `apps/api/src/venues/meteora/creatorLock.ts`: the Creator Lock's steps, its read from the chain and its claim.
- `apps/api/src/venues/meteora/decode.ts`: the Indexer's records from DBC's and DAMM v2's events.
- `apps/api/src/venues/meteora/follow.ts`: the accounts the Indexer's poll follows for this venue, the registry's configs.
- `apps/api/src/venues/meteora/platform.ts`: the fee figures and the venue's part of the Quote Registry.
- `apps/api/src/venues/meteora/chain.ts`: the venue's reads of the chain, and the one sender of its own transactions.
- `apps/api/src/venues/meteora/liquidity.ts`: the liquidity additions, each to the coin's one locked position (`docs/features/locked-liquidity-meteora.md`).

Behind it, `packages/chain/src/meteora/index.ts` is the pure venue (`docs/features/meteora-venue.md`).
Nothing outside the folder knows the venue: the prepare endpoints, `apps/api/src/routes/trades.ts`, `apps/api/src/indexer.ts` and `apps/api/src/graduation.ts` reach it through `Venue`.

Since #12: `apps/api/src/venues/meteora/fees.ts` and `apps/api/src/venues/meteora/position.ts`.

## What guards it

`tests/backend/src/meteora-tracer.test.ts`, on an API of its own whose new launches go to Meteora (`tests/backend/src/meteora.ts`), one coin from launch to its pool:

- The launch with a First Buy on a config made on first use: the transaction fits with the longest name and ticker; the First Buy's coins and the curve's reserve are the quote's; the coin is 1 trillion at 6 decimals with no mint authority.
- A buy and a sell on the curve: the prepared quote is the quote endpoint's, and the wallet's SOL and coins move by exactly the quote.
- The completing buy: offered 2 SOL, charged what the curve had left, the curve sold out to DBC's rounding, and a quote refused with 409 until Graduation.
- Graduation by one run of the watch: the coin graduated, the operations wallet paid, the leftover withdrawn, and one position that holds the pool's whole liquidity, permanently locked, its NFT in the operations wallet's account.
- A buy and a sell on the DAMM v2 pool at the quote, at 1.25%.
- The board, the coin endpoint, the trades and the candles, before and after Graduation; a replayed transaction writes nothing.
- A LaunchLab coin indexed, quoted and traded by the same API beside the Meteora coin.
- On the chain alone, a taxed coin made by the test: the figure DBC holds a trade's floor to.

`tests/backend/src/meteora-quotes.test.ts`, on a second Meteora API whose prices the file moves by hand:

- A coin paired with a stablecoin, with a low-priced asset, with a Token-2022 mint that has no extensions and with a tokenized stock Meteora has badged: launched, bought and sold at the quote in the asset's own units, sold out, graduated by the watch, and traded in its pool.
- A Reward Launch paired with USDC: launched on the tax step's config, bought and sold with its tax withheld, and graduated.
- A buy paid with SOL for a coin paired with USDC, on its curve and in its pool: the route is the chain's DAMM v2 pool, the transaction fits 1,232 bytes, the coins are the quote's, and what the swap delivered beyond its least stays with the trader as USDC.
- What `docs/features/quote-assets.md` and `docs/features/config-registry.md` list for the same file.

`packages/chain/test/meteora/prices.test.ts`: the reserve, the vault and the price before a trade, against the spike's consecutive devnet trades, and a First Buy quoted from a config that is not on chain.
`pnpm typecheck`: `meteora` is declared as a `Venue`, so a method missing from it fails the build.

`tests/backend/src/meteora-lock.test.ts`: a coin with each Creator Lock step graduated by the watch, `create_locker` first.
`tests/backend/src/meteora-reward.test.ts`: a Reward Launch at each tax step, its harvest, its rounds and its Graduation (`docs/features/reward-launch-meteora.md`).

Not tested: the keeper racing another keeper; a Graduation whose leftover fails; a routed buy that completes a curve, and one that names a referrer; a Creator Lock on a coin paired with another asset than SOL; the Fee Collector, the Creator's earnings and a Reward Round on a coin paired with another asset than SOL (their own files launch against SOL); a routed buy through Jupiter on a Meteora coin; a Quote Asset that starts charging a transfer fee after a coin on it graduated (a curve quote allows for the fee, a pool quote does not).
Measured on the Mac's local validator, which meters above devnet (`UNITS_REPORT`, 2026-12-10): a curve trade used 50,044 to 72,253 units of its 200,000, a swap on the graduated pool 32,140 to 37,084, the launch 114,336 of 400,000, the launch with a First Buy 185,959 of 600,000, `migration_damm_v2` 167,349 of 600,000 and `withdraw_leftover` 57,795 of 200,000.
The launch with a First Buy, the longest name and the longest ticker is 1,099 bytes of the 1,232 a transaction may take, through the Platform Lookup Table.
Not measured: the same on Surfpool, the runtime whose metering is devnet's.

Since #12: `tests/backend/src/meteora-fees.test.ts`, `tests/backend/src/meteora-earnings.test.ts` and `tests/backend/src/meteora-rebates.test.ts`, each on an API, a database, an operations wallet and a treasury of its own (`tests/backend/src/meteora.ts`).

## How to change it

- Make Meteora the venue of new launches: set `LAUNCH_VENUE` to `meteora`. A coin and a draft keep the venue they were made on.
- Add a method to the venue: declare it on `Venue` in `apps/api/src/venues/venue.ts`, build it in a file of this folder, and give it a backend test on a Meteora coin. A job that runs over every coin then acts on Meteora coins too, so check what its own tests assert.
- Open a launch option: `docs/features/config-registry.md`. Offer or stop offering a Quote Asset: `docs/features/quote-assets.md`.
- Route buys paid with SOL elsewhere: `SOL_ROUTE_SOURCE`. A new source of pools is another venue's `solRoutes`, or a third value handled in `solRoutes` of `apps/api/src/env.ts`; the routed buy itself is `routedBuy` in `apps/api/src/venues/meteora/market.ts` and takes any source's swap.
- Change a fee: `docs/features/meteora-launch-configs.md`; a quote and `GET /v1/platform` follow the configs on chain.
- Change what a quote refuses: `tradeMarket` in `apps/api/src/venues/meteora/market.ts`; the words are a trader's.
- Carry Graduation in the completing buy, as ADR 0031 leaves for later: the keeper stays the backstop, and `graduate` already sends a step only while the chain says it is owed.
- What depends on it: every later slice of the PRD extends this folder and the `Venue` interface, and never forks them.
- What cannot change: the venue and the config of a coin already launched, and what Meteora's programs do.

## History

- 2026-12-10, issue #16: the venue answers the Indexer's poll with the registry's configs (`follow.ts`), carries a Graduation's sender, and reads where a coin stands without sending anything while the keeper is switched off.
- 2026-12-10, issue #10: built, the tracer bullet. A standard coin paired with SOL is launched, traded, graduated and indexed on Meteora through the API.
- 2026-12-10, issue #13: the Creator Lock's steps launch, and the keeper's `create_locker` is proven for each.
- 2026-12-10, #12: the fees slice: claims, the locked position, the referral, the exact buy, the fee model.
- 2026-12-10, issue #14: Reward Launches launch, a Reward Sale sells on the curve and in the pool, a pool quote names the tax it withholds, and a Graduation records what Meteora kept of the raise.
- 2026-12-10, issue #11: a coin pairs with any priced Quote Asset DBC takes, a Token-2022 one included; a buy paid with SOL on the curve and in the pool; the `meteora-damm-v2` SOL route source.
- 2026-12-17, issue #84: a curve trade pays 1.25%, as on LaunchLab, where the configs were first built at 1.00%.
