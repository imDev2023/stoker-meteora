# The venue seam

- In one line: A Launch's venue and config, and the one interface the API reaches the chain through for a Solana coin: launch, trade, graduate, index, claim.
- Venue: DBC and DAMM v2, the one venue behind the seam

## What it does

A venue is where a Solana coin's curve lives and the pool it graduates into.
There is one, `meteora`: the Dynamic Bonding Curve graduating into DAMM v2.
A Launch records the venue it launched on and the on-chain config it was made on, for good, and every coin of `GET /v1/launches` and `GET /v1/launches/{mint}` says both (`venue` and `config`, null on an EVM chain).

`apps/api` reaches the chain for a coin through one interface, `Venue`, in the product's words: every endpoint and job asks for the venue of the Launch it is working on instead of calling a DEX's modules of `packages/chain` itself.
The seam stays with one venue behind it, so that what the product does and what one DEX wants of it never mix again, and a second venue is a folder beside the first.

What the venue does behind it, each with a record of its own:

| Capability | Methods of `Venue` | What Meteora does | The record |
|---|---|---|---|
| The deployment | `programs`, `solRouteSource`, `solRoutes`, `feeModel` | Names its two programs; serves a SOL route from DAMM v2 pools a deployment names; reads the fees from the config the next launch uses | `docs/features/fee-model.md` |
| Prepare a launch | `launchTerms`, `launchBlocker`, `creatorLockProblem`, `shortestLock`, `creatorLockSteps`, `quoteFirstBuy`, `launchConfig`, `offeredConfigs`, `launchAddress`, `prepareLaunch` | Says whether a pairing can launch, at which target and with which lock; makes or finds the config, on first use; prices the First Buy and builds the launch | `docs/features/launch.md`, `docs/features/config-registry.md` |
| Quote and prepare a trade, read a pool | `tradeMarket`, `planExactBuy`, `planSolBuy`, `planSale`, `holderKinds` | The curve while it sells, the DAMM v2 pool after: a trader's trade, a Destination's exact buy, the Burn's and the Flywheel's buy with SOL, a Reward Sale | `docs/features/curve-trading.md`, `docs/features/burn-and-flywheel.md` |
| Decode for the Indexer | `decode`, `followedAccounts` | Launches, curve trades and Graduations on a config of the registry, and every swap in a pool of the venue; the registry's configs are what the poll follows | `docs/features/indexer.md` |
| Graduate | `graduate` | Sends the Graduation with the keeper it is handed, and only reads where the coin stands when it is handed none | `docs/features/graduation.md` |
| Collect fees | `feeClaims`, `decodeRevenue`, `recordPosition` | A claim for each coin, out of its own curve or its own locked position, read back for the Ledger | `docs/features/fee-collector.md` |
| Harvest a tax | `taxAuthority` | Answers from the coin's mint who could still change its tax: nobody, from the launch on. Harvesting itself is Token-2022's (`apps/api/src/rewards/engine.ts`) | `docs/features/reward-launch.md` |
| Add liquidity | `graduatedPool`, `planLiquidityAdd`, `decodeLiquidityAdd`, `planRewardLiquidity`, `readRewardLiquidity` | Adds to the coin's one locked position and locks the addition in the same transaction | `docs/features/locked-liquidity.md` |
| The Quote Registry | `quoteAssets`, `launchRules`, `referralShare` | Lists the price source's mints and answers each one's offered target, or why it cannot be paired | `docs/features/quote-assets.md`, `docs/features/referrals.md` |
| The Creator Lock | `creatorLock`, `prepareCreatorLockClaim` | Reads the Locker's escrow and builds its claim | `docs/features/creator-lock.md` |

## The rule it follows

- ADR 0031 (`docs/adr/0031-solana-on-meteora-dbc-and-damm-v2.md`, owner, 2026-12-09): the venue.
- The PRD (issue #7), "The seam": a Launch records its venue, and every job and endpoint dispatches on it.
- ADR 0003 stands: `apps/web` never imports `packages/chain`; the seam is the API's alone.

Agent's calls, each of them the owner's to overrule:

- The seam stays with one venue behind it (#19).
- An EVM coin has no venue (`venue` and `config` are null): its chain's Uniswap v4 pool is reached through `packages/evm`, never through this seam.
- A draft keeps the venue and the config it was prepared on.
- The fee figures of a trade keep the contract's oldest names: `raydium` is the venue's own part of a fee, Meteora's here, and `platform` what the platform collects.
- The price a trade found, which neither program's event carries, is worked out from what the curve had raised, and for a pool from its reserves: good to about one part in the Graduation Target, and one part in the pool's reserve.

## Settings

| Setting | Where it is set | Value today | Who may change it |
|---|---|---|---|
| The venues there are | `LAUNCH_VENUES` in `packages/contract/src/venues.ts`, and the map `VENUES` in `apps/api/src/venues/index.ts` | `meteora` | A change that adds a venue |
| The venue of new launches | `newLaunchVenue` in `apps/api/src/venues/index.ts` | `meteora` | The same change |
| A Launch's venue and config | `launches.venue` and `launches.config`, written once by the Indexer from the launch transaction | `meteora` and the launch config | Nobody: fixed at launch |
| A draft's venue and config | `launch_drafts.venue` and `launch_drafts.config`, written when the launch is first prepared | The same | Nobody: a retry rebuilds on them |
| What `apps/api` may import of `packages/chain` outside a venue's folder | The seam's rule in `eslint.config.js` | The package's own entry, `@launchpad/chain`, and none of its subpaths | A change that adds a venue |
| Where a buy paid with SOL gets its Quote Asset | `SOL_ROUTE_SOURCE` and `SOL_ROUTE_POOLS`, read in `apps/api/src/env.ts` (`docs/features/curve-trading.md`) | `meteora-damm-v2` on the local chain, `none` on devnet | The owner, per deployment |

## Where the code lives

The one module is `apps/api/src/venues`.

- `apps/api/src/venues/venue.ts`: the `Venue` interface and every type that crosses it. Its words are the product's (`CONTEXT.md`) and the contract's, never a DEX's.
- `apps/api/src/venues/index.ts`: which venue a coin is reached through. `venueOf(launch.venue)` for a coin, `newLaunchVenue` for a launch being prepared, `allVenues()` for a job that reads the whole chain, `venueOfCoin(db, mint)` for a job that has only a mint.
- `apps/api/src/venues/meteora/index.ts`: the Meteora venue, assembled from the files beside it. Its folder is the only one of `apps/api` that imports `@launchpad/chain/meteora` (`docs/features/meteora-venue.md`).
  - `apps/api/src/venues/meteora/configs.ts`: the config registry.
  - `apps/api/src/venues/meteora/quotes.ts` and `apps/api/src/venues/meteora/pairing.ts`: the offered targets, and whether DBC takes a mint as a Quote Asset.
  - `apps/api/src/venues/meteora/launch.ts`: the First Buy's quote, the config a launch is made on, the launch transaction.
  - `apps/api/src/venues/meteora/market.ts` and `apps/api/src/venues/meteora/solRoute.ts`: where the coin trades now, every trade there, and the DAMM v2 SOL route source.
  - `apps/api/src/venues/meteora/graduate.ts`: the keeper's steps.
  - `apps/api/src/venues/meteora/decode.ts` and `apps/api/src/venues/meteora/follow.ts`: the Indexer's records, and the accounts its poll follows.
  - `apps/api/src/venues/meteora/fees.ts` and `apps/api/src/venues/meteora/position.ts`: the claims, and the coin's one locked position.
  - `apps/api/src/venues/meteora/liquidity.ts`: the liquidity additions.
  - `apps/api/src/venues/meteora/creatorLock.ts` and `apps/api/src/venues/meteora/tax.ts`: the Creator Lock, and who could change a coin's tax.
  - `apps/api/src/venues/meteora/platform.ts`: the programs and the fee figures.
  - `apps/api/src/venues/meteora/chain.ts`: the venue's reads of the chain, and the one sender of its own transactions.

Who calls it:

- Endpoints: `apps/api/src/index.ts` (the platform, prepare a launch), `apps/api/src/routes/launchModes.ts` (first-buy quote, retry), `apps/api/src/routes/trades.ts` (quote and prepare a trade), `apps/api/src/routes/launches.ts` (holder labels), `apps/api/src/routes/creatorLock.ts`, `apps/api/src/routes/operator.ts` (the configs), `apps/api/src/launch.ts` and `apps/api/src/quotes/assets.ts` (what can be launched against).
- The Indexer: `apps/api/src/indexer.ts` runs every venue's `decode` over each transaction, and `apps/api/src/poll.ts` reads its followed accounts.
- Jobs: `apps/api/src/graduation.ts`, `apps/api/src/quotes/registry.ts`, `apps/api/src/fees/collector.ts`, `apps/api/src/fees/ledger.ts`, `apps/api/src/fees/model.ts`, `apps/api/src/fees/rules/burn.ts`, `apps/api/src/fees/rules/buyback.ts`, `apps/api/src/fees/rules/liquidity.ts`, `apps/api/src/burn/engine.ts`, `apps/api/src/burn/liquidity.ts`, `apps/api/src/rewards/sales.ts`, `apps/api/src/rewards/liquidity.ts` and `apps/api/src/rewardTax.ts`.
- The configuration: `apps/api/src/env.ts` picks the SOL route source.

Tables: `launches.venue`, `launches.config`, `launch_drafts.venue`, `launch_drafts.config` in `packages/db/src/schema.ts`, by `packages/db/migrations/0040_launch_venue.sql`.
The check `launches_venue` holds every Solana row to a venue.
The contract: `LaunchVenue` in `packages/contract/src/venues.ts`, and `venue` on `LaunchSummary` in `packages/contract/src/index.ts`.
The site's words for a venue are one entry of `VENUES` in `apps/web/src/lib/venue.ts`.

## What guards it

- `eslint.config.js`: outside the venue's own folder a file of `apps/api` that imports any subpath of `@launchpad/chain` fails `pnpm lint`, which CI's `check` job runs on every push.
- The type checker: `meteora` is declared as a `Venue`, so a method missing from it, or one added to the interface, fails `pnpm typecheck`.
- `tests/backend/src/meteora-tracer.test.ts`, on an API of its own (`startMeteoraApi` in `tests/backend/src/meteora.ts`): one coin from launch to its pool through the seam, with every amount the quote's, and "is not the suite's own API's coin: a venue takes a launch for the platform's only on a config of its registry".
- The rest of the backend suite crosses it with every launch, trade, Graduation, claim, reward, burn and liquidity addition it makes; each capability's own record names its tests.
- `tests/backend/src/row-security.test.ts` and `scripts/row-security.mjs`: the migrated schema has Row-Level Security on every table.
- Not tested: a row whose venue this code does not know (`venueOf` throws), and the refusal of a database that still holds coins of another venue (`packages/db/migrations/0047_meteora_alone.sql`), since every stack starts from an empty one.

Measured on the Mac's local validator, which meters above devnet (2026-12-10): a curve trade used 50,044 to 72,253 units of its 200,000, a swap on the graduated pool 32,140 to 37,084, the launch 114,336 of 400,000, the launch with a First Buy 185,959 of 600,000, `migration_damm_v2` 167,349 of 600,000 and `withdraw_leftover` 57,795 of 200,000.
The launch with a First Buy, the longest name and the longest ticker is 1,099 bytes of the 1,232 a transaction may take, through the Platform Lookup Table.

## How to change it

Give the venue a new capability: add the method to `Venue` in `apps/api/src/venues/venue.ts`, in the product's words, implement it in a file of `apps/api/src/venues/meteora`, call it through `venueOf`, and give it a backend test on a coin.
Never import the DEX's module at the call site; the lint refuses it.

Add a venue:

1. Add its name to `LAUNCH_VENUES` in `packages/contract/src/venues.ts`. `launches.venue` is text, so no migration is needed for the name.
2. Write its implementation of `Venue` in a folder of its own beside `apps/api/src/venues/meteora`, importing its DEX's modules from a subpath of `packages/chain` there and nowhere else, and add that folder to the `ignores` of the seam's rule in `eslint.config.js`.
3. Add it to `VENUES` in `apps/api/src/venues/index.ts`; the type checker then asks for every method. `newLaunchVenue` there says which of the two a launch uses.
4. Give the site its words in `apps/web/src/lib/venue.ts`.

What a second venue would meet:

- `quote_assets` is one table for one venue: a refresh writes the rows of the venue new launches use, so two venues cannot share it as it stands.
- The Fee Collector's claims are one coin's each, and `apps/api/src/fees/creatorShares.ts` counts a trade's fee as collected by a claim of its own coin; a venue whose claims serve many coins would need that rule changed.
- `decodeRevenue` in `apps/api/src/fees/ledger.ts` takes the movements of every venue, so a second `decodeRevenue` must find nothing in another venue's claim.
- A claim's `purpose` is one of the Ledger's kinds `platform_fee`, `pool_fee` and `graduation_surplus`; another stream is a new kind with the Ledger's readers.

Route buys paid with SOL elsewhere: `SOL_ROUTE_SOURCE`. A new source of pools is another venue's `solRoutes`, or a third value handled in `solRoutes` of `apps/api/src/env.ts`.

What cannot change: the venue and the config of a coin already launched, and what Meteora's programs do.
A coin never moves venue, and `launches_venue` refuses a Solana Launch without one.

## History

- The feature ran on another venue before #19.
- 2026-12-10, #21 (PR #42): the seam is built. Migration `0040` (`venue` and `config` on `launches` and `launch_drafts`), `LaunchVenue` and `venue` on `LaunchSummary`, the `Venue` interface and the ESLint rule.
- 2026-12-10, #10: the Meteora venue, the tracer bullet: a standard coin paired with SOL launched, traded, graduated and indexed through the API.
- 2026-12-10, #11: any priced Quote Asset DBC takes, and the `meteora-damm-v2` SOL route source.
- 2026-12-10, #12: the claims, the locked position, the referral, the exact buy and the fee model.
- 2026-12-10, #13: the Creator Lock. #14: Reward Launches, and what Meteora kept of the raise on a Graduation. #16: the accounts the poll follows, a Graduation's sender, and a keeper that can be switched off.
- 2026-12-17, #15: the liquidity additions. #17: the Burn's and the Flywheel's buys. #18: `programs`, which `GET /v1/platform` publishes as `venuePrograms`. #84: a curve trade pays 1.25%.
- 2026-12-18, #90: `offeredConfigs`, and the connection handed to `decode`.
- 2026-12-18, #19: one venue. The methods only another venue needed left the interface, the setting that chose a venue left the API, and the record of the Meteora venue in the API joined this one.
