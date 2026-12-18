# The venue seam

- In one line: A Launch's venue and config, and the one interface the API reaches a venue through.
- Venue: Every venue: LaunchLab and Meteora are behind it

## What it does

A venue is where a Solana coin's curve lives and the pool it graduates into.
There are two: `launchlab`, Raydium LaunchLab for the curve and a Raydium CPMM pool after Graduation, and since issue #10 `meteora`, the Dynamic Bonding Curve graduating into DAMM v2 (`docs/features/meteora-api-venue.md`).
ADR 0031 makes Meteora the venue of new launches, while LaunchLab's coins keep working until the slice that removes it.

The seam is what lets the two live side by side.
A Launch records the venue it launched on and the on-chain config it was made on, for good.
`apps/api` reaches the chain for a coin through one interface, `Venue`, and every endpoint and job asks for the venue of the Launch it is working on instead of calling a DEX's modules of `packages/chain` itself.
A setting says which venue new launches use.

Nobody outside saw a difference when the seam was built: it was a refactor with no change in behaviour.
What a visitor, a Creator and a trader can rely on is that a coin keeps trading, graduating, paying its Creator and its holders by the rules of the venue it launched on, whatever venue new coins use.
The visible additions are `venue` and `config` on every coin of `GET /v1/launches` and `GET /v1/launches/{mint}`: the venue the coin launched on and the on-chain config it was made on, both null on an EVM chain.

### What the fees slice changed in the interface (#12)

- `curveClaims` says how a curve trade's Platform Fee reaches the platform, by one vault for a Quote Asset or out of each coin's own curve, which decides when a Creator's share is owed.
- `RevenueKind` gains `graduation_surplus`, and a `RevenueMovement` may name the `curve` that paid it.
- `feeClaims` may also answer how many claims it knew to be too small without reading the chain (`leftToGrow`).
- `PlatformFees` carries what a venue keeps beside its part of each trade, and its referral: `venueFeeShareBps`, `graduationLiquidityFeeBps`, `graduationSurplusShareBps`, `taxedRaiseShare`, `referralBps`, `referralPaidBy`.

## The rule it follows

- ADR 0031 (owner, 2026-12-09), "Consequences": the rebuild goes slice by slice, with LaunchLab's path kept working until the slice that removes it.
- The PRD (issue #7), "The seam": a Launch records its venue, and every job and endpoint dispatches on it until LaunchLab is removed.
- Issue #21 (2026-12-10): the seam is built before the tracer bullet (#10), as a pure refactor, so the Meteora venue has one place to plug in.
- ADR 0003 stands: `apps/web` never imports `packages/chain`; the seam is the API's alone.

The owner's decisions are the two venues and that LaunchLab keeps working meanwhile.
The agent's calls, made on #21 with the owner away, each of them the owner's to overrule:

- A Launch's `config` on LaunchLab is its Quote Asset's GlobalConfig, which `launches.global_config` already held, so migration 0040 renames the column instead of adding a second copy of the address.
- An EVM coin has no venue (`venue` and `config` are null): its chain's Uniswap v4 pool is reached through `packages/evm`, never through this seam.
- A draft keeps the venue it was prepared on, so a retry after the setting changed still rebuilds the launch the Creator reviewed.
- The Quote Registry lists the Quote Assets of the venue new launches use. Issue #11 left `quote_assets` one table for one venue at a time: a row is the venue of new launches', so two APIs on different venues must not refresh one database.
- `GET /v1/platform` and the stored fee figures keep their LaunchLab names (`raydiumFee`, `poolCreatorFeeBps`); the fees slice (#12) reshapes them.

## Settings

| Setting | Where it is set | Value today | Who may change it |
|---|---|---|---|
| The venue of new launches | The API's `LAUNCH_VENUE` variable, read once in `apps/api/src/env.ts` (`cfg.launchVenue`); unset means `launchlab` | `launchlab` | The owner, per deployment |
| The venues there are | `LAUNCH_VENUES` in `packages/contract/src/venues.ts`, and the map in `apps/api/src/venues/index.ts` | `launchlab` and `meteora` | A slice that adds a venue or removes one (#19) |
| A Launch's venue and config | `launches.venue` and `launches.config`, written once by the Indexer from the launch transaction | `launchlab` and the GlobalConfig, or `meteora` and the DBC config | Nobody: fixed at launch |
| A draft's venue and config | `launch_drafts.venue` and `launch_drafts.config`, written when the launch is first prepared | The same, as the setting stood then | Nobody: a retry rebuilds on them |
| The names of `@launchpad/chain` that belong to no venue | `VENUE_NEUTRAL_CHAIN_NAMES` in `eslint.config.js` | Solana and SPL plumbing, the launch shape, accounts of ours | A change that adds venue-neutral code to `packages/chain` |

An unknown `LAUNCH_VENUE` fails the configuration, so `GET /health` answers 500 and a misconfigured deploy never looks ready.

## Where the code lives

The one module is `apps/api/src/venues`.

- `apps/api/src/venues/venue.ts`: the `Venue` interface and every type that crosses it. Its words are the product's (`CONTEXT.md`) and the contract's, never a DEX's.
- `apps/api/src/venues/index.ts`: which venue a coin is reached through. `venueOf(launch.venue)` for a coin, `newLaunchVenue(cfg)` for a launch being prepared, `allVenues()` for a job that reads the whole chain, `venueOfCoin(db, mint)` for a job that has only a mint.
- `apps/api/src/venues/launchlab/index.ts`: the LaunchLab venue, assembled from the files beside it. The only folder of `apps/api` that imports the LaunchLab and CPMM modules of `packages/chain`.
- `apps/api/src/venues/meteora/index.ts`: the Meteora venue, the same way. The only folder that imports `@launchpad/chain/meteora`.

Three methods changed when the second venue arrived (issue #10), because a venue whose configs are its own needs what LaunchLab never did:

Since issue #11 the Quote Registry's four methods carry what a venue whose config pins a Graduation Target needs:

- `quoteAssets` is handed `listed`, the mints the price source's own list offers: a venue that can pair any mint has no list on chain.
- `syncLaunchRules` is handed each asset's ticker, answers its rules by mint, and a rule may carry the venue's own offered `target`, the `config` that follows from it and why the venue cannot pair the mint (`blocked`).
- `launchTerms` answers the Graduation Target the launch carries, which on Meteora is the offered one while the live one is within its band, and takes `built` for a draft's own target; it never writes.
- `VenueQuoteAsset.config` may be null, and so may `quote_assets.global_config` and the contract's `QuoteAsset.globalConfig`.

- `decode` is handed the database and answers a promise: Meteora tells the platform's coins by its config registry, where LaunchLab compares a transaction's PlatformConfig with a setting. Since #90 it is handed the connection too, since what a coin launched with is read from its config's account.
- `launchConfig` and `quoteAssets` are handed the operations key: a config is made by that wallet, and its address derives from that key. `platformFees` is too since #90: the fees new coins launch with are those of the config the next launch uses.
- `offeredConfigs` (#90) says which on-chain configs new launches are still made on: a draft on any other is not prepared again, and the operator's list says so. LaunchLab answers all of them, since a GlobalConfig is the Quote Asset's one.
- `launchAddress` is handed the draft's config: a DBC pool's address derives from it.

The interface, by what it is for:

| Capability | Methods | LaunchLab today | What a second venue must do |
|---|---|---|---|
| The deployment | `checkConfig`, `solRouteSource`, `solRoutes`, `platformFees`, `prepareFeeChange` | The PlatformConfig derives from its admin; CPMM pools are the local SOL route (`raydium-cpmm`; Meteora's is `meteora-damm-v2`, DAMM v2 pools); fees read from the PlatformConfig, SOL's GlobalConfig and the CPMM config | Check its own settings; serve a SOL route from its own pools or none; read its fees from its configs |
| Prepare a launch | `launchTerms`, `launchBlocker`, `creatorLockProblem`, `shortestLock`, `creatorLockSteps`, `quoteFirstBuy`, `launchConfig`, `offeredConfigs`, `launchAddress`, `prepareLaunch` | Our curve rule on-chain admits a band of Graduation Targets and a Creator Lock cap; the config is the Quote Asset's GlobalConfig | Say whether a pairing can launch and with what lock; make or find the config for a pairing and its options in `launchConfig`, on first use; build the launch |
| Quote and prepare a trade, read a pool | `tradeMarket`, `planExactBuy`, `planSolBuy`, `planSale`, `holderKinds` | The curve while it is live, the CPMM pool after | Read where the coin trades now and price and build a trader's trade, a Destination's exact buy, the Burn's buy with SOL and a Reward Sale |
| Decode for the Indexer | `decode`, `followedAccounts` | LaunchLab's and CPMM's events on our PlatformConfig; no account for the Indexer's poll to follow | Turn a confirmed transaction into `IndexEvent`s: launches, curve trades and Graduations of ours (a Graduation with the wallet that sent it), and every swap in a pool of the venue; name the accounts whose history holds every transaction of its curves, for the poll to read beside the webhook (Meteora: the registry's configs) |
| Graduate | `sendsGraduation`, `graduate` | Raydium's crank sends it; the watch only reads the curve and alerts | Send Graduation itself (`sendsGraduation` true makes the watch call `graduate` for every sold-out curve on every run), with the keeper it is handed, and only read where the coin stands when it is handed none (`GRADUATION_KEEPER` off) |
| Collect fees | `feeClaims`, `decodeRevenue`, `recordPosition` | Platform Fee vaults, pool creator fees, Fee Keys in turns | Yield each claim with what it is worth; decode what a claim moved; keep its positions on record |
| Harvest a tax | `taxFinalFrom`, `lockTax` | Final from Graduation: gives up the fee-config authority the migration hands us | Say from when its coins' tax is final (`launch` or `graduation`), and answer from the coin's mint whether it is; Meteora's is final from launch and sends nothing (`docs/features/reward-launch-meteora.md`). Harvesting itself is Token-2022's and venue-neutral (`apps/api/src/rewards/engine.ts`) |
| Add liquidity | `graduatedPool`, `planLiquidityAdd`, `decodeLiquidityAdd`, `planRewardLiquidity`, `readRewardLiquidity` | A new locked position per addition, with a Fee Key | Add to its locked position and lock the addition in one transaction; Meteora adds to the coin's one position since #15 (`docs/features/locked-liquidity-meteora.md`). `planRewardLiquidity` is handed `waitsOn`, which says in words why an amount is not worth an addition yet (too little, or no price), so the minimum's rule stays the caller's |
| The Quote Registry | `quoteAssets`, `syncLaunchRules`, `referralShare` | Every GlobalConfig is a Quote Asset; curve rules are written to follow the price (Meteora lists the price source's mints and answers each one's offered target) | List what it can launch against and what it admits for each |
| The Creator Lock | `creatorLock`, `prepareCreatorLockClaim` | LaunchLab's vesting on the curve | Read the lock and build its claim; Meteora reads the Locker's escrow (`docs/features/creator-lock-meteora.md`) |

Who calls it:

- Endpoints: `apps/api/src/index.ts` (prepare a launch), `apps/api/src/routes/launchModes.ts` (first-buy quote, retry), `apps/api/src/routes/trades.ts` (quote and prepare a trade), `apps/api/src/routes/launches.ts` (a coin's `venue`, holder labels), `apps/api/src/routes/creatorLock.ts`, `apps/api/src/routes/operator.ts` (fees and the fee change), `apps/api/src/quotes/assets.ts` (what `GET /v1/quotes` says is launchable).
- The Indexer: `apps/api/src/indexer.ts` runs every venue's `decode` over each transaction and writes `venue` and `config` on the Launch.
- Jobs: `apps/api/src/graduation.ts`, `apps/api/src/quotes/registry.ts`, `apps/api/src/fees/collector.ts` and `apps/api/src/fees/ledger.ts`, `apps/api/src/fees/rules/burn.ts` and `apps/api/src/fees/rules/liquidity.ts`, `apps/api/src/burn/engine.ts` and `apps/api/src/burn/liquidity.ts`, `apps/api/src/rewards/sales.ts`, `apps/api/src/rewards/liquidity.ts`, `apps/api/src/rewardTax.ts`.
- The configuration: `apps/api/src/env.ts` reads `LAUNCH_VENUE`, runs each venue's `checkConfig` and picks the SOL route source.

Tables: `launches.venue`, `launches.config`, `launch_drafts.venue`, `launch_drafts.config` in `packages/db/src/schema.ts`, by `packages/db/migrations/0040_launch_venue.sql`.
The check `launches_venue` holds every Solana row to a venue.
The contract: `LaunchVenue` in `packages/contract/src/venues.ts`, and `venue` on `LaunchSummary` in `packages/contract/src/index.ts`.
No page of `apps/web` reads the venue yet.

## What guards it

- `eslint.config.js`: outside a venue's own folder (`apps/api/src/venues/launchlab`, `apps/api/src/venues/meteora`), a file of `apps/api` may import only the venue-neutral names of `@launchpad/chain`, so `pnpm lint` fails on a direct import of a LaunchLab or CPMM module, and on any other entry of the package, such as `@launchpad/chain/meteora`. CI's `check` job runs it on every push.
- `tests/backend/src/meteora-tracer.test.ts`: the second venue behind the same interface, and one API reaching a LaunchLab coin and a Meteora coin each through its own venue: both indexed into one database, both quoted, the LaunchLab one traded.
- The whole backend suite, unchanged, is the proof that the refactor changed nothing: every launch, trade, Graduation, fee claim, reward, burn and liquidity addition it makes now goes through `Venue`. The files that cross it most: `tests/backend/src/launch.test.ts`, `tests/backend/src/launchModes.test.ts`, `tests/backend/src/trade.test.ts`, `tests/backend/src/graduation.test.ts`, `tests/backend/src/fee-collector.test.ts`, `tests/backend/src/quotes.test.ts`, `tests/backend/src/creator-lock.test.ts`, `tests/backend/src/reward-liquidity.test.ts`, `tests/backend/src/earnings-liquidity.test.ts`, `tests/backend/src/burn.test.ts` and `tests/backend/src/pay-with-sol.test.ts`.
- `tests/backend/src/row-security.test.ts` and `scripts/row-security.mjs`: the migrated schema still has Row-Level Security on every table.
- `tests/backend/src/config.test.ts`: a second API with mainnet's settings still passes its configuration, which now runs each venue's `checkConfig` and reads `LAUNCH_VENUE`.
- The type checker: `launchlab` and `meteora` are each declared as a `Venue`, so a method missing from an implementation, or one added to the interface, fails `pnpm typecheck` in every venue.
- Not tested: an unknown `LAUNCH_VENUE` being refused, and LaunchLab's `checkConfig` refusing a PlatformConfig that does not derive from its admin (the check moved from `apps/api/src/env.ts` unchanged; no test ever covered it).
- Not tested in the suite: migration 0040's backfill, since every stack starts from an empty database. It was run by hand once, see the history.

## How to change it

Add a venue, as the tracer bullet (#10) added Meteora:

1. Add its name to `LAUNCH_VENUES` in `packages/contract/src/venues.ts`. `launches.venue` is text, so no migration is needed for the name.
2. Write its implementation of `Venue` in a folder of its own beside `apps/api/src/venues/launchlab`, importing its DEX's modules of `packages/chain` there and nowhere else (Meteora's are the package's own entry, `@launchpad/chain/meteora`, `packages/chain/src/meteora/index.ts`), and add that folder to the `ignores` of the seam's rule in `eslint.config.js`.
3. Add it to the map in `apps/api/src/venues/index.ts`. The type checker then asks for every method.
4. Set `LAUNCH_VENUE` on the deployment that should launch on it. Every coin already launched, and every draft already prepared, keeps its own venue.

Change which venue new launches use: set `LAUNCH_VENUE`. Nothing else names it.

Give a venue a new capability: add the method to `Venue` in `apps/api/src/venues/venue.ts`, in the product's words, implement it in every venue, and call it through `venueOf`. Never import the DEX's module at the call site; the lint refuses it.

Move a name of `@launchpad/chain` to the venue-neutral list: only when it truly belongs to no DEX (a Token-2022 helper, an account of ours), in `VENUE_NEUTRAL_CHAIN_NAMES`.

Remove a venue (LaunchLab, #19): only once no Launch names it. Delete its folder, its name in `LAUNCH_VENUES` and its entry in the map; the type checker and the lint name what still depends on it.

What depends on the seam: every Meteora slice after #10 extends this interface and never forks it (the relay's runbook).

What cannot change: the venue and the config of a coin already launched. A coin never moves venue, and `launches_venue` refuses a Solana Launch without one.

Known limits a second venue meets, each for the slice named:

- `quote_assets.global_config` is unique and, since #11, may be null: a venue whose config depends on the launch's options and its target has no single config per Quote Asset. Meteora puts there the config a standard coin paired with the asset launches on at its offered target, by its address, made or not, and null for an asset it cannot pair.
- A SOL route source of pools belongs to one venue (`solRouteSource`), but a route is not tied to the coin's venue: a LaunchLab coin's buy can be routed through DAMM v2 pools and a Meteora coin's through CPMM pools, since a route only delivers the Quote Asset.
- `LAUNCH_VENUE` is one value per deployment, and the backend suite shares one stack: a test that launches on Meteora starts a second API with a database and an operations wallet of its own (`tests/backend/src/meteora.ts` says why). `newLaunchVenue` is called in five places: the prepare endpoint, the first-buy quote, `GET /v1/quotes`, the Quote Registry refresh and the operator's fees.
- The Quote Registry refresh writes the rows of the venue new launches use over the table, so two APIs on different venues must not refresh one database.
- Jobs that run over every coin do not tell venues apart: the Creator Forward counts a curve trade's fee as collected once any claim of its Quote Asset has landed (`apps/api/src/fees/creatorShares.ts`), and the Flywheel picks by volume alone. Until the fees slice (#12) and the Burn's (#17), a Meteora coin in a database with LaunchLab coins would be paid from LaunchLab's claims and picked for a buy its venue cannot plan.
  Both have landed: a claim counts for its own venue's coins (`claimsCoin`), and the Flywheel's pick is bought as its own venue builds the buy (`planSolBuy`, on Meteora since #17).
- The Fee Collector records a transaction's revenue from the first venue that decodes any movement in it, since a collection is one venue's claim or the sweep (`apps/api/src/fees/ledger.ts`); a second venue's `decodeRevenue` must find nothing in another venue's claim (#12).
- A claim's `purpose` is one of the Ledger's kinds `platform_fee`, `pool_fee`, `fee_key`; a venue with other streams maps onto them or adds a kind with the Ledger's readers (#12).
- The graduation watch alerts with the venue's own words (`GraduationState.stuck`) and passes the operations key to `graduate`, which LaunchLab ignores and Meteora graduates with.

## History

- 2026-12-10, issue #21 (PR #42): the seam is built. Migration 0040 (`global_config` becomes `config`, `venue` added and backfilled to `launchlab` on `launches` and `launch_drafts`), `LaunchVenue` and `venue` on `LaunchSummary`, the `Venue` interface with LaunchLab behind it, the `LAUNCH_VENUE` setting, and the ESLint rule. No behaviour changed.
- 2026-12-10, issue #10: the second venue, `meteora`. `config` on `LaunchSummary`; `decode` handed the database, `launchConfig` and `quoteAssets` the operations key, `launchAddress` the draft's config; the prepare endpoint asks for the config before it stores anything; the lint's rule ignores the new venue's folder.
- 2026-12-10, issue #16: `followedAccounts` joins the interface (the Indexer's poll), `graduate` takes a keeper or none, and a decoded Graduation carries its sender.
- 2026-12-10, the migration's proof: a throwaway Postgres was migrated to 0039, given two Solana Launches, an EVM one and a draft, and then migrated by the repository's folder. Both Solana Launches came out with `launchlab` and their GlobalConfig as `config`, the EVM one with both null, the draft with `launchlab` and its config; `launches_venue` refused a Solana Launch whose venue was set to null; no table lacked Row-Level Security.
- 2026-12-10, issue #13: the Creator Lock on Meteora. `creatorLockProblem` and `shortestLock` are handed the deployment's settings, and the first also whether the coin carries a tax; `creatorLockSteps` is new (the steps a venue offers, or null); `holderKinds` is handed the coin's curve, since Meteora's lock sits in an escrow of the coin's own; `CreatorLockRead` may say what every wallet claimed together (`claimed`).
- 2026-12-10, #12: `curveClaims`, `graduation_surplus`, a movement's `curve`, and a venue's own shares on `PlatformFees`.
- 2026-12-17, issue #15: the liquidity additions on Meteora. `planRewardLiquidity`'s callback answers a reason in words or null (`waitsOn`) where it answered a boolean, so an unpriced Quote Asset waits with its own reason on every venue; a `LockedPosition` may be one the venue already knows, and `recordPosition` then writes nothing new.
- 2026-12-10, issue #14: Reward Launches on Meteora. `taxFinalFrom` is new (from when a venue's tax is final, which the lock job asks by); a decoded Graduation carries `venueKept`, what the venue kept of the raise, null where it reads none; Meteora's `planSale` and `lockTax` are built.
- 2026-12-10, issue #11: `quoteAssets` handed the price source's list, `syncLaunchRules` the tickers and answering by mint with an offered target, `launchTerms` answering the target a launch carries; `global_config` may be null (migration 0044); Meteora serves a SOL route source, `meteora-damm-v2`.
- 2026-12-17, #18: `programs` joins the `Venue` interface in `apps/api/src/venues/venue.ts`: the venue's own curve and pool programs, which `GET /v1/platform` publishes as `venuePrograms` for the site's footer ([The site on Meteora](site-on-meteora.md)).
- 2026-12-18, issue #90: `offeredConfigs` joins the interface, `platformFees` is handed the operations key and `decode` the connection, so a changed fee or launch shape on Meteora reaches new launches and leaves the coins on older configs as they are.
