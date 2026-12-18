# The config registry

- In one line: The DBC config a coin launches on: what it holds, and the registry that makes one for a Quote Asset, launch options and a target the first time a launch asks.
- Venue: DBC, with the DAMM v2 pool it graduates into

## What it does

Every coin launches on a Dynamic Bonding Curve config, and a config decides the coin for good: its Quote Asset, its Graduation Target, the launch shape, the fees a trader pays on the curve and in the graduated pool, whether the coin is taxed and at what rate, and whether it carries a Creator Lock.
The config registry is the platform's record of the configs it has made, and the one place in the API that makes a new one.
A launch asks for its key (the Quote Asset, the launch options, the Graduation Target) and gets the address of the config that key makes today: the one already there, or one made at that moment, the first time it is asked for.

A Creator can rely on a launch never failing for want of a config: preparing the first launch of a kind makes it, and takes a second or two longer.
The operator can rely on rent being spent only on what is used: a config costs 0.0030282 SOL once (ADR 0031's figure for devnet and mainnet), paid by the operations wallet, and a second launch with the same key reuses it.
The operator can also rely on never paying for the same config twice: two requests at once, or the same wallet working from two databases, arrive at one address.
A visitor can rely on the board showing the platform's coins and no others: the Indexer takes a launch, a curve trade or a Graduation for the platform's only when its config is in the registry.

The operations wallet is the fee claimer and the leftover receiver of every config it makes, so the fees of every coin on it, its graduated liquidity's one locked position and its leftover are the platform's.

- **Twelve sets of launch options.** The standard coin, six Creator Lock steps (5%, 10% or 20% of the supply, released 7 or 30 days after the buy that sells the curve out) and five tax steps (1% to 5%), a config of its own each. A Reward Launch and a Stoke Launch share the tax steps: which of the two a coin is belongs to the Launch's own record, not to the chain.
- **The launch shape, held by the config.** 1 trillion coins at 6 decimals, 793.1 billion of them sold on a constant-product curve to within DBC's rounding, the rest paired with the target at Graduation. A Creator Lock comes out of the sale, never out of the pool's share, so a coin with one graduates at the same price.
- **A flat fee.** No higher fee on a coin's first trades.
- **No refused combination reaches the chain.** A tax with a Creator Lock and a tax without a Compounding pool, which the program refuses, are refused by name before any rent is spent.
- **One offered target per asset.** A config's Graduation Target is a number of the asset's raw units, fixed for good, so a launch does not take the target at the live price: every other target is another config, with rent of its own. The Quote Registry keeps one offered target per asset, and every launch paired with the asset is made on a config at that target.
- **The band.** The offered target stays as it is while the target at the latest price is within 5% of it, either side. Once the price has left the band, the offered target becomes the target at that price: the Quote Registry refresh moves it, and so does the next launch, which is priced live. That launch makes the new config.
- **A changed fee or launch shape is a new config too (#90).** A config's address is derived from everything it is made with, so after a change to a fee or the shape the same key has another address. The next launch of every pairing makes and registers the config at that address, whatever rows the pairing already has, and the launches after it reuse it. A change taken back leads to the old address again, and the old config is used again with nothing paid.
- **A config new launches are no longer made on is no longer offered, and nothing else happens to it.** Its target, its fees or its shape are of before a change. It stays on chain and in the registry, its coins are quoted, trade, are indexed and graduate on its own fees and its own curve, and anyone can still launch on it by calling DBC themselves. A launch the Creator had already signed lands on it; a launch prepared on it and not yet sent is refused when it is prepared again, with "Start a new launch.".
- **The read API offers what the registry can make, not what exists.** `GET /v1/quotes` answers each asset's offered target and the address of the config the next standard coin paired with it launches on, whether a launch has made that config yet or not; `GET /v1/platform` and the referral's figure state the fees of that same config for SOL. After a deploy that changes a fee or the shape, `GET /v1/platform` follows at the first Quote Registry refresh, within five minutes, and an asset's config at that refresh or at its first launch, whichever comes first; launches carry the new terms from the deploy on.
- **What a config cost is booked.** The rent and the fee of the transaction that made it go on the Ledger as a `launch_config` entry, from the operations wallet to the config's address.
- **The operator sees every config.** `GET /v1/operator/configs` lists them newest first, each with its asset, its options, its target, its age, what it cost, how many coins launched on it and whether it is still offered.

Which mints can be paired at all (DBC's rule for Token-2022 mints and Meteora's token badge) is the Quote Registry's part, in `docs/features/quote-assets.md`.

## The rule it follows

- ADR 0031 (`docs/adr/0031-solana-on-meteora-dbc-and-damm-v2.md`, owner, 2026-12-09), "Configs": a config pins the Quote Asset, the Graduation Target, the coin's type, its tax and its Creator Lock, and can never be closed or changed; configs are created lazily by the platform's wallet (an agent's call in the ADR); a Graduation Target that has gone stale is a new config, and the old one stays on chain and the API stops offering it (a changed fee or shape is held to the same rule since #90, since a config is never changed); anyone can launch on a config of ours by calling DBC themselves, and such a coin is a Stoker coin like any other.
- The PRD (issue #7), stories 24, 25 and 29, and issues #10 and #11.
- The owner's decisions of ADR 0031: traders pay 1.25%, on the curve and after Graduation (2026-12-17, #84); no opening fee, so no fee scheduler; no Creator Lock on a taxed coin.
- ADR 0005 for the launch shape and, as the owner amended it on 2026-10-24, for the 5% of drift that moves a Graduation Target, which is the band here; ADR 0023 for a Creator Lock coming out of the sale.

Agent's calls of issue #9: that a tax step outside 1% to 5% is refused by the builder, and that `readLaunchConfig` takes a config for ours only when every field that decides a coin's launch, trades and Graduation equals what `buildConfig` writes.

Agent's calls of issue #10, made with the owner away, each the owner's to overrule:

- A config's address is derived from the operations wallet's own key, the Quote Asset and the config's whole content, where DBC would take any new key. That is what makes creation safe to run twice, and it means a change to what a config is made with (a fee, the shape) gives a new address by itself, which since #90 is what decides whether a registered config is offered.
- A coin is the platform's when its config is in the registry, never because a config names our wallet as its fee claimer: anyone can create such a config, with any curve, and its coins are not on the launch shape.
- A config found on chain at the derived address, made by the same wallet through another database, is adopted after every field is checked (`readLaunchConfig`, the Quote Asset, the fee claimer, the leftover receiver).
- Every one of the builder's twelve option sets is open at the registry's one gate (`configOptions`): the Creator Lock's steps since #13, the five tax steps since #14. A tax step's config is the same for a Reward Launch and a Stoke Launch, and which of the two a coin is stays the Launch's own record; a Stoke Launch launches on it since #15.

Agent's calls of issue #90 (2026-12-18), the same way:

- Which config a launch uses is worked out from what a config is made with today, never from the rows, so nothing has to be marked stale and a change taken back finds its old config. The table's unique key went with it (migration `0046`): rows are known by address alone, and the derived address is what keeps one config from being paid for twice.
- The Indexer reads what a coin launched with (its supply, its sale, its tax, its Creator Lock, its curve) from the config's own account, once per Worker, and not from today's launch shape, which would have priced the trades of an older coin on the wrong curve.
- A draft on a config that is no longer offered is refused on a retry, as one whose target has moved is: rebuilt, the coin would launch at fees no page states any more.
- The stored fee figures are not read again by a launch, only by the refresh: for the minutes between a deploy and its first refresh `/fees` may show the old figure. `POST /v1/operator/jobs/quote-registry` runs a refresh at once.

Agent's call of issue #13: the length of a day of a Creator Lock's cliff (`CREATOR_LOCK_DAY_SECONDS`, a day everywhere but on a test stack) is part of what a config is made with, so a config made under another length has another address, and a registry's row is read in the days of the deployment that holds it.

Agent's calls of issue #11, the same way:

- The band is 5%, ADR 0005's amended drift: how far a coin's own target may stand from the deployment's in SOL. It costs nothing until a launch asks: no config is made by a refresh.
- A launch that is priced outside the band moves the offered target itself, before the refresh does. Otherwise every launch of the minutes between a price move and the next refresh would be priced live at a target of its own, and the operations wallet would pay for a config each.
- Of two launches priced outside the band at the same moment, one moves the offered target and the other is answered 409, "the price just moved, try again"; on its next try it is inside the new band and reuses the first one's config.
- A draft prepared at a target that is no longer the offered one is refused on a retry.
- A config's cost is what its creating transaction took from the operations wallet, the rent and the fee, read back from the transaction. A config adopted from the chain is booked from the oldest of its own transactions, when the operations wallet paid for it and its history fits one page of a thousand; beyond that nothing is booked here.
- `offered` on the operator's list is true for a config of the venue new launches use whose target is its asset's offered target, whatever its options, and since #90 only while its address is the one its key derives today.

## Settings

| Setting | Where it is set | Value today | Who may change it |
|---|---|---|---|
| The launch shape | `LAUNCH_SHAPE` in `packages/chain/src/shape.ts` | 1 trillion coins at 6 decimals, 793.1 billion sold | The owner, by a deploy |
| The fees | `METEORA_FEES` in `packages/chain/src/meteora/config.ts`: `curveBps`, `graduatedPoolBps`, `compoundingBps`, `creatorTradingFeePercentage` | 125, 125, 0 and 0 | The owner, by a deploy; every pairing's next launch is on a new config, and the configs already made keep what they have |
| The Creator Lock's steps | `CREATOR_LOCK_STEPS` in the same file | 500, 1,000 and 2,000 basis points; 7 and 30 days | The owner, by a deploy |
| The tax steps | `REWARD_TAX_BPS` in `packages/chain/src/shape.ts` | 100 to 500 basis points | The owner, by a deploy |
| What every config fixes beside them | `buildConfig` in `packages/chain/src/meteora/config.ts` | The whole graduated liquidity the platform's and permanently locked, the coin's metadata immutable, the tax withdrawn by the platform and changeable by nobody, no launch fee and no migration fee | A code change, with ADR 0031 amended first |
| Meteora's own shares | The program's constants (`docs/features/fee-model.md`) | A fifth of every trading fee, 0.2% of the graduated liquidity | Meteora |
| Which launch options a launch may ask for | `configOptions` in `apps/api/src/venues/meteora/configs.ts` | A standard coin, one with a Creator Lock step, or one with a tax step | The owner, by a deploy |
| The length of a day of a Creator Lock's cliff | `configDay` in `apps/api/src/venues/meteora/configs.ts`, part of every `ConfigKey`; unset, `LOCK_DAY_SECONDS` in `packages/chain/src/meteora/config.ts`; see `docs/features/creator-lock.md` | 86,400 | Only a test stack, by `CREATOR_LOCK_DAY_SECONDS` |
| The registry's band: how far the target at the latest price may stand from an asset's offered target | `TARGET_BAND_BPS` in `apps/api/src/venues/meteora/quotes.ts` | 500 basis points, 5% either side | The owner, by a change to the constant; the next refresh and the next launch follow it |
| The smallest Graduation Target a config is made for | `MIN_TARGET_RAW` in the same file | 10,000 raw units | A code change |
| The Graduation Target of a coin paired with SOL, and the SOL value of every other asset's | `GRADUATION_TARGET_LAMPORTS`, read once in `apps/api/src/env.ts` | 85 SOL on mainnet's settings, 1 SOL on the test stack | The owner, per deployment; a new value is a new config per asset, each made when a launch asks |
| Who pays for a config and owns its fees | The API's `OPERATIONS_KEY` | The operations wallet | The owner; another wallet has other configs |
| A config's address | Derived by `configKeypair` in `packages/chain/src/meteora/configKey.ts` | From the operations key, the Quote Asset and the config's content | Nobody, for a config already made |
| The Ledger's kind for a config's cost | `COST_KIND` in `apps/api/src/venues/meteora/configs.ts`, and `LedgerKind` in `packages/contract/src/revenue.ts` | `launch_config` | A code change with the Ledger's readers |
| How far back a config's transactions are read to trace its creation | `CREATION_SEARCH` in the same file | One page, 1,000 | A code change |
| The registry's rows | The table `launch_configs` | One row per config made, by its address; a key has one for each set of terms it was launched on | Nobody: a row is never updated or deleted |
| An asset's offered target, its band and the config a standard coin gets | `quote_assets.graduation_target`, `rule_min`, `rule_max` and `launch_config` | Written by the refresh and by a launch priced outside the band | The registry alone |

## Where the code lives

`packages/chain/src/meteora/config.ts` owns what a config is, behind four names: `buildConfig` (a target and launch options to `create_config2`'s arguments, or a `ConfigRefusedError`), `LAUNCH_OPTIONS` with `launchOptionsKey` (the twelve option sets and a stable name for each), `validateConfig` (the SDK's own check, which `createConfigIx` runs first) and `readLaunchConfig` (a config on chain back to its target and options, or null).
`packages/chain/src/meteora/shape.ts` is the solver behind it: `solveCurve` gives the one-point curve and what DBC will compute from it.
`configKeypair` in `packages/chain/src/meteora/configKey.ts` derives the address, for the API and the go-live scripts alike.

`apps/api/src/venues/meteora/configs.ts` owns the registry.
Its interface is `nextConfig` (the config the next launch of a key is made on: what it is made with and its address, made or not; the one function that says which config that is), `ensureConfig` (the same config, made on first use, its cost booked), `offeredConfigs` (which of some registered configs new launches are still made on), `registeredConfig` (the registry's config at an address, read from the chain, which is how the Indexer tells the platform's coins and what they launched with), `configOptions` (a Creator's choices as launch options, or a refusal in words) and `builtConfig`.

`apps/api/src/venues/meteora/quotes.ts` owns the offered target.
Its interface is `launchRules` (each asset's offered target after a refresh), `launchTerms` (the target a launch carries, read-only), `offerTarget` (a launch priced outside the band makes its target the offered one), `launchBlocker` and `quoteAssets`, with `bandAround` and `TARGET_BAND_BPS`.

Who calls them, all inside the Meteora venue:

- `apps/api/src/venues/meteora/launch.ts`: `launchConfig` moves the offered target when it must and makes or finds the config when a launch is prepared, and `quoteFirstBuy` prices a First Buy from what the config will be, before it exists.
- `apps/api/src/venues/meteora/decode.ts`: the Indexer's decoder looks every launch, curve trade and Graduation up by its config.
- `apps/api/src/venues/meteora/platform.ts`: the fee figures are read from the config the next standard coin paired with SOL launches on.
- `apps/api/src/venues/meteora/index.ts` hands `launchTerms`, `launchBlocker`, `quoteAssets`, `launchRules` and `offeredConfigs` to the venue seam, through which `apps/api/src/quotes/registry.ts` (the refresh), `apps/api/src/quotes/assets.ts` (a launch's Quote Asset and target), `apps/api/src/launch.ts` (a draft prepared again) and the operator's list reach them.

The prepare endpoint (`apps/api/src/index.ts`) asks the venue for the config before it stores anything of a launch, and hands it the operations key.
`tools/mainnet/launch-config.ts` makes a config by hand before the first launch, at the address the API derives, and the API then adopts it.
`GET /v1/operator/configs` is in `apps/api/src/routes/operator.ts`; it reads the tables, and asks the venue which of the configs are offered.
The tables are `launch_configs` in `packages/db/src/schema.ts` (`packages/db/migrations/0041_launch_configs.sql`: the address, the venue, the Quote Asset, the launch options by their stable name, the Graduation Target, and the creating transaction; `packages/db/migrations/0046_launch_configs_by_address.sql` drops its unique key, so a key can have a second config), `quote_assets` for the offered target (`packages/db/migrations/0044_quote_asset_offers.sql` adds `launch_blocker`; `packages/db/migrations/0047_meteora_alone.sql` gives `launch_config` its name), and `ledger_entries` for the cost.
A config's address also goes on the draft (`launch_drafts.config`) and on the Launch (`launches.config`), which `GET /v1/launches` and `GET /v1/launches/{mint}` answer as `config`.
The contract: `OperatorLaunchConfig` in `packages/contract/src/operator.ts`, `launchConfig` and `graduationTarget` on `QuoteAsset` in `packages/contract/src/quotes.ts`.
A new config's address is added to the Helius webhook where one is configured (`apps/api/src/helius.ts`), since every launch and curve trade on it names it.
For the same reason every config of the registry is one of the Indexer's followed accounts: its poll reads the config's history beside the webhook, from the first run after the config was made and for good (`apps/api/src/venues/meteora/follow.ts`, `docs/features/indexer.md`).

## What guards it

- `tests/backend/src/meteora-config-change.test.ts` (#90), on an API built with an earlier fee and an earlier launch shape (`tests/backend/src/fixtures/earlier-terms`), whose place today's code then takes on the same database, as a deploy does:
  - after the first refresh, before any launch, `GET /v1/platform`, the referral's figure and `GET /v1/quotes` state the new fee and the new config, and the operator's list says the old one is no longer offered;
  - the next launch of the same key makes the new config at the new fee and shape, the one after it reuses it, the old row is untouched and each config is paid for once;
  - the coin on the old config is quoted at its own config's fee, its trades are stored at that fee and at its own curve's prices, and it graduates and trades in its pool;
  - a launch signed before the change and landed after it is indexed with the old config's sale; a draft on the old config is refused with 409 and makes nothing;
  - the change taken back leads to the old config again, from the first launch and before any refresh, with no third config.
- `tests/backend/src/meteora-quotes.test.ts`, on an API whose prices the file moves by hand (`tests/backend/src/priceStandIn.ts`):
  - the read API offers each priced asset's target and a config address that is not on chain yet, with the registry empty;
  - the first launch paired with a stablecoin, a low-priced asset, a Token-2022 mint with no extensions and a badged stock token each makes exactly the config that was offered, a second launch reuses it, and the coin on it trades and graduates;
  - a price 3% dearer leaves the target and the config as they are; a price 10% dearer makes the next launch's config a new one before any refresh, the read API offers the new target at once and after a refresh, a launch after it makes no third, and the coin on the old config trades at its own target and graduates;
  - a Reward Launch paired with USDC gets the tax step's own config at the asset's offered target, beside the standard coin's, and its coin trades and graduates in the asset;
  - the operator's list holds every config with its asset, options, target, age, launches and `offered`, refuses a caller without the operator token, and each config's cost equals its account's rent plus its creating transaction's fee, as one `launch_config` entry on the public Ledger.
- `tests/backend/src/meteora-tracer.test.ts`: the registry is empty before the first launch; preparing it makes one config, by the operations wallet, which reads back as the launch shape at the stack's target with the operations wallet as fee claimer and leftover receiver; a second launch reuses it; the config's address is on both Launches; a launch with a tax or paired with a mint the Quote Registry does not list is refused in words and makes nothing.
- `tests/backend/src/meteora-lock.test.ts`: each Creator Lock step's config is made on the first launch that asks for it, under the step's own name, and reads back as the step; a lock outside the steps, or on a taxed coin, makes no config and no draft; a retry of a draft rebuilds on the config the draft was prepared on.
- `tests/backend/src/meteora-reward.test.ts`, "launches at %i bps on a config made on first use, and trades at the quote with the step's share withheld": each tax step's config is made on the first launch that asks for it, under the step's own name, and reads back as the step; a Stoke Launch and a rate that is no step make none.
- The same file: the suite's own API, whose registry does not hold the config, is handed the launch's transaction and indexes nothing.
- `packages/chain/test/meteora/config.test.ts`: every launch option at three targets passes the SDK's `validateConfigParameters`, was accepted by devnet's program in simulation, stored what the solver computed and reads back as the options it was built from; the two refused combinations; the fee figures; the instruction against the one devnet took for the spike; a config with an opening fee, or one field off, is not taken for ours.
- `packages/chain/test/meteora/shape.test.ts`: the solver gives what devnet stored for the spike's configs, and a Creator Lock leaves the pool's coins and the Graduation price untouched.
- `packages/chain/test/meteora/creatorLock.test.ts`: a config's lock read back for every step, and a shorter day shortening the cliff and nothing else of the config.
- `tests/backend/src/mainnet-tools.test.ts`: "makes the config a first launch needs at the address the API uses, for the cost it said, and the API launches on it without paying again" and "builds every set of launch options the API offers, each at an address of its own, and no other".
- `tests/backend/src/row-security.test.ts` and `scripts/row-security.mjs`: the table has Row-Level Security.
- Not tested: two launches prepared at the same moment for a key with no config, or both priced outside the band (the 409). The first rests on the derived address, which is exercised on every creation.
- The webhook gaining the config's address, the poll following it, and a coin on a config outside the registry being nobody's: `tests/backend/src/meteora-indexer.test.ts`.

## How to change it

- Open a launch option: return it from `configOptions` in place of a refusal, mapped to the config builder's `LaunchOptions`, as the Creator Lock's steps and the tax steps are. Each option is a config of its own for each Quote Asset and offered target, made on first use, and the Indexer reads its lock and its tax back from the registry's row. The asset's `launch_config` stays the standard coin's.
- Change the band: `TARGET_BAND_BPS`. Narrower keeps a coin's target closer to the deployment's in SOL and makes a new config more often; wider the reverse. No config is closed by it, and nothing is paid until a launch asks.
- Offer another Quote Asset, or stop offering one: `docs/features/quote-assets.md`. The registry takes any mint.
- Change the Graduation Target in SOL: change `GRADUATION_TARGET_LAMPORTS`. SOL's offered target follows at the next refresh, and every other asset's once the new figure is outside its band, which any real change is.
- Change a fee or the shape: change `METEORA_FEES` or `LAUNCH_SHAPE`, and the test "carries the fees of ADR 0031" for a fee (`docs/features/fee-model.md` has the whole list), rerun `packages/chain/test/fixtures/simulate-configs.ts` (devnet, nothing sent), whose recorded answers the tests read back against today's constants, and deploy. Nothing in the database is touched by hand. The next launch of each pairing makes a config at the new terms, for its rent of 0.0030282 SOL, and every coin already launched keeps its own. Run `POST /v1/operator/jobs/quote-registry` after the deploy, or wait up to five minutes, for the pages to state the new figures. A launch option that is taken away is the same: its configs are no longer offered, and its coins go on.
- Add a Creator Lock step or a tax step: `CREATOR_LOCK_STEPS` or `REWARD_TAX_BPS`; `LAUNCH_OPTIONS` and the tests follow, and devnet's answers are recorded again as above. DBC itself refuses a tax above 10%.
- Change the graduated pool's fee mode or its liquidity's owner: in `buildConfig`, with ADR 0031 amended first; a taxed coin's pool can only be Compounding.
- Change the operations wallet: its configs are other configs. The old wallet stays the fee claimer of every config it made, for good, so its key must be kept for their claims: the Fee Collector refuses a config whose fee claimer is not the current wallet (`apps/api/src/venues/meteora/fees.ts`), and no code claims with an older key.
- Stop offering a config by hand: there is no switch. A config stops being offered when its asset's offered target moves or what a config is made with changes, and anyone can still launch on it by calling DBC; such a coin is indexed as the platform's while the row is there.
- Book something else beside a config's cost: `ensureConfig` writes the one entry; the Ledger's readers pick kinds by name, so a `launch_config` entry enters no total and no budget.
- What depends on it: every launch, the Indexer's view of which coins are the platform's, the fee figures of `GET /v1/platform`, the `launchConfig` and `graduationTarget` of `GET /v1/quotes`, and the Fee Collector's claims (a config's fee claimer).
- What cannot change: a config on chain, a registry row, and the config of a coin already launched.

## History

- 2026-12-10, PR #41 (issue #9): the config builder, `buildConfig` and `readLaunchConfig`.
- 2026-12-10, issue #10: the registry built in its first form, for a standard coin paired with SOL. Migration `0041`.
- 2026-12-10, issue #13: the Creator Lock's six steps are open, a config each on first use; a key carries the length of a lock's day.
- 2026-12-10, issue #16: every config of the registry is followed by the Indexer's poll.
- 2026-12-10, issue #14: the five tax steps are open, a config each on first use, for Reward Launches; a Stoke Launch uses them since #15.
- 2026-12-10, issue #11: every priced Quote Asset, one offered target per asset with a 5% band, a new config for the next launch once the price has left it, the cost on the Ledger (`launch_config`), and the operator's list (`GET /v1/operator/configs`). Migration `0044`.
- 2026-12-17, issue #84: configs are made at a 1.25% curve fee. None existed on a live chain, so none was left behind; that a fee is not part of the registry's key was found then (#90).
- 2026-12-18, issue #90: a config is offered only while its address is the one its key derives today, so a changed fee or shape reaches every pairing at its next launch; rows are known by address (migration `0046`); the Indexer reads what a coin launched with from its config on chain; a draft on a config no longer offered is refused on a retry.
- 2026-12-18, #19: the address is derived in `packages/chain`, so the go-live script and the API arrive at one config; the record of the launch configs joined this one.
