# Quote Assets

- In one line: The existing asset a Launch is priced and traded against: SOL, a stablecoin, a tokenized stock or any other mint the venue quotes.
- Venue: LaunchLab

## What it does

A Quote Asset is the existing asset a Launch is priced and traded against: SOL, a stablecoin, a tokenized stock or any other mint the venue quotes.
This record covers Solana as the product stands today, on Raydium LaunchLab.

What a Creator, a trader and the operator can rely on:

1. Every constant-product LaunchLab GlobalConfig on the chain is a Quote Asset, listed on `GET /v1/quotes` with its mint's own name, ticker, decimals and token program after one Quote Registry refresh.
   Nothing is allowlisted and nothing is added by hand: the list is what Raydium quotes.
2. Each Quote Asset carries a price in SOL and in USD, or none when the price source does not price it reliably.
   SOL is worth exactly one SOL whatever the market says.
3. Each priced Quote Asset carries a Graduation Target: the raw units of the asset worth the platform's target in SOL at that price.
   A launch fixes its own target from the live price at the moment the API builds it, and the target never changes afterwards.
4. An asset without a reliable price is shown, but cannot be launched against, and says why in words (`launchable` false with a `reason`).
5. A mint that is not in the Quote Registry is refused by the launch prepare.
6. The chain itself holds every launch on the platform's PlatformConfig to the Launch Shape and to a band of Graduation Targets around the latest price, through a curve rule per Quote Asset; an unpriced asset's rule admits no launch at all.
7. A band moves only once the target has drifted far enough from its centre, so a refresh costs transactions only for assets whose price really moved.
8. Each Quote Asset has an Asset category (one of ten on Solana) and, for a tokenized stock, its issuer, read from the mint and Jupiter's tags and never from a name.
9. Each Quote Asset has Quote Risk Labels: facts read from its mint and from the token list, which inform and never block a launch or a trade.
10. A Quote Asset with a public market names the Market behind it as TradingView names it, so the asset's page can chart it.
11. The list is ordered for a Creator: SOL first, then what can be launched against, then the rest, the deepest market first.
12. The site shows all of it: the launch form's chooser, the assets directory, an asset's own page, the board's "Paired with" filter and a coin page's "Further information".

Out of this record, each with its own record:

- The Creator Lock, whose cap per Quote Asset (`creatorLockCapBps`) the curve rule carries and this registry stores, has its own record.
- The Payout Asset of a Reward Launch has its own record.
- The fee model, and the Platform Fee and Creator Fee figures the refresh also re-reads from the chain, have their own record.
- The referral share fee (`referralShare` on a Quote Asset, capped by the GlobalConfig's `max_share_fee_rate`) has its own record.
- The Burn's rule that liquidity goes only into pools paired with SOL has its own record.
- A launch against a Quote Asset is `docs/features/launch.md`, trading in one is `docs/features/curve-trading.md`, and what happens to its pool is `docs/features/graduation.md`.
- Quote Assets on an EVM chain (ADR 0028: Listings in an on-chain registry, the table `evm_quote_assets`, `GET /v1/chains/:chain/quotes`) belong to the EVM chain family's record; the only shared code is the contract's `QuoteRef` and the price twin the `evm-quotes` job reads from this registry's price source (`apps/api/src/chains/evm/prices.ts`).

## The rule it follows

- ADR 0005 (`docs/adr/0005-price-banded-curve-rules.md`), accepted by the owner on 2026-10-04 (stoker#23): each Quote Asset's curve rule accepts a band of Graduation Targets around the target at the latest price, SOL's is an exact pin, an unpriced asset gets a rule no launch can satisfy, and the hot operations wallet writes every rule as the PlatformConfig's `curve_rule_manager`.
  Amended by the owner on 2026-10-24: a band moves at 5% of drift, not 2.5%.
  Amended on 2026-11-07 (stoker#166, the owner's ask of 2026-11-02): the shape every rule pins is 1 trillion coins.
- ADR 0010 (`docs/adr/0010-quote-asset-categories.md`), accepted by the owner on 2026-10-10 (stoker#37): ten categories, placed by the mint, its authorities and Jupiter's tags, never by a name; the labels move off the asset's name into "Further information".
- ADR 0023 (the Creator Lock): each rule group carries the largest lock the asset's GlobalConfig leaves room for; that record owns the rule, this one only stores the cap.
- Settled (`docs/agents/settled.md`): "A new Quote Asset needs Raydium to create its GlobalConfig; only the Platform Token's is planned (after it graduates)."
- Settled, positioning: "Our wedge is open (any Raydium GlobalConfig quote, 571 on mainnet) plus accountable".
- Settled: curve rule group 0 pins standard coins, group 1 Reward Launches.
- The owner, 2026-10-04: the Helius webhook never watches quote mints, since a busy mint would deliver much of the chain; labels follow an issuer's change at the next refresh.
- The owner, 2026-10-10: a Quote Risk Label informs and never blocks, and is shown as further information, never beside an asset's name (`CONTEXT.md`).
- stoker#124: the Market behind an asset is data checked by hand against TradingView's symbol search, never read from a name.
- ADR 0005 as the owner accepted it names the 10% band, the five-minute refresh, the 120 rule writes a run and the 85 SOL target.
- No ADR or settled verdict names the label threshold of 100,000 USD, the chooser's order or the Jupiter client's retry figures; they are the code's own.

## Settings

Each figure has one home; the copies found elsewhere are listed under "How to change it".

The Graduation Target and prices:

| Setting | Home | Today | Who may change it |
|---|---|---|---|
| The target every launch raises, in SOL | `GRADUATION_TARGET_LAMPORTS`, a var in `apps/api/wrangler.jsonc` (read by `config()` in `apps/api/src/env.ts`) | `85000000000` (85 SOL), in the local block and in the `devnet` environment | the owner, by a deploy; run the Quote Registry job after |
| The price source | `PRICE_SOURCE` in `apps/api/wrangler.jsonc` | `jupiter` locally (through the stand-in), `static` on devnet; mainnet refuses anything but `jupiter` | the owner |
| Jupiter's host | chosen in `jupiterMarket` (`apps/api/src/quotes/pricing.ts`): `https://api.jup.ag` with `JUPITER_API_KEY` (a secret), `https://lite-api.jup.ag` without | no key on this project | the owner (a secret) |
| The local stand-in's host | `JUPITER_API_URL` in `apps/api/wrangler.jsonc` | `http://127.0.0.1:8798` locally; refused on mainnet | a developer |
| Static prices, token list and logos | `QUOTE_PRICES_USD`, `QUOTE_TOKEN_LIST`, `QUOTE_LOGOS` (JSON vars) | devnet: SOL 150, one devnet USDC clone 1, Portal's ETH mint 3000 (the EVM price twin); the list verifies SOL and that USDC | the owner, by a deploy |
| Ids a Jupiter call carries | `JUPITER_PRICE_IDS_MAX`, `JUPITER_TOKEN_IDS_MAX` in `apps/api/src/quotes/pricing.ts` | 50 and 100 | a code change |
| Retries of a call refused with 429, and the longest wait | `JUPITER_RETRIES`, `JUPITER_WAIT_MAX_MS` in the same file | 3 and 15,000 ms | a code change |
| The precision of a price in SOL | `RATIO_SCALE` in the same file | 18 decimal places | a code change |
| How stale a stored price may be | no setting exists | a stored price is as old as the last refresh (`price.at`); a launch never uses it, it prices live | - |

The refresh and the curve rules:

| Setting | Home | Today | Who may change it |
|---|---|---|---|
| How often the registry refreshes | the second entry of `triggers.crons` in `apps/api/wrangler.jsonc` | `*/5 * * * *`, every five minutes | the owner, by a deploy |
| The band's width either side of the target | `BAND_BPS` in `apps/api/src/venues/launchlab/rules.ts` | 1,000 bps (10%) | a code change, then one refresh rewrites every rule |
| The drift at which a band is re-centred | `RECENTRE_BPS` in the same file | 500 bps (5%) | a code change |
| The smallest raw target a curve can track | `MIN_TARGET_RAW` in the same file | 10,000 raw units | a code change |
| The largest raw target | `U64_MAX` in the same file, with the band's top | the band's top must fit a u64 | fixed by LaunchLab |
| Rule writes in one run | `QUOTE_RULE_WRITES_MAX`, a var; its default is `QUOTE_RULE_WRITES_DEFAULT` in `apps/api/src/env.ts`; anything but a whole number above zero stops the API, in those words (`count`) | 120 by default (devnet); 1000 in the local block of `apps/api/wrangler.jsonc` | the owner, by a deploy |
| Transactions in flight at once, and a transaction's size | `PARALLEL_SENDS` and `TX_MAX_BYTES` in `apps/api/src/venues/launchlab/quotes.ts` | 4 and 1,232 bytes | a code change |
| The rule groups | `RULE_GROUP` in `packages/chain/src/shape.ts` | 0 standard, 1 Reward Launch | never, for rules already written |
| The shape every group pins | `LAUNCH_SHAPE` in `packages/chain/src/shape.ts` | owned by `docs/features/launch.md` | see that record |
| Who signs rule writes | the PlatformConfig's `curve_rule_manager` on chain, set once by the cold admin key (`tools/mainnet/platform-config.ts`) | the operations wallet | the admin key alone |
| Whether rules are enforced at all | the PlatformConfig's `restrict_curve_param` on chain | on (1) | the admin key alone |
| Which mints are Quote Assets | Raydium's GlobalConfig accounts on chain (`listGlobalConfigs` in `packages/chain/src/quotes.ts`, constant-product only, the lowest index per mint) | devnet's LaunchLab quotes 4, 2 of them priced (2026-10-15) | Raydium alone |

Categories, labels and markets:

| Setting | Home | Today | Who may change it |
|---|---|---|---|
| The categories and issuers | `QUOTE_CATEGORIES` and `QUOTE_ISSUERS` in `packages/contract/src/quotes.ts` | ten on Solana plus `native` for an EVM chain; four issuers | a code change |
| The pinned mints and authorities | `STABLECOINS`, `STOCK_ISSUER_AUTHORITIES`, `WRAPPER_AUTHORITIES`, `WRAPPED`, `LEVERAGED`, `COLLECTIBLES` in `apps/api/src/quotes/categories.ts` | 6 stablecoins (mainnet's four and devnet's two USDCs), 5 issuer authorities, 1 bridge authority, 2 wrapped, 3 leveraged, 2 collectibles | a code change; every row is re-placed by the next refresh |
| Jupiter's tags that mean DeFi | `DEFI_TAGS` in the same file | `defi`, `lst`, `original-lst`, `yield`, `yb`, `infra`, `jup-lend-earn` | a code change |
| The site's words for a kind | `CATEGORY_LABELS`, `CATEGORY_ORDER`, `ISSUER_LABELS` in `apps/web/src/lib/board.ts` and `CATEGORY_NOTES` in `apps/web/src/lib/assets.ts` | - | a code change in the web |
| The liquidity under which an asset is labelled "Low liquidity" | `LOW_LIQUIDITY_USD` in `apps/api/src/quotes/labels.ts` | 100,000 USD | a code change |
| The label kinds and their order | `QUOTE_LABEL_KINDS` in `packages/contract/src/quotes.ts`; `MINT_LABEL_KINDS` in `apps/api/src/quotes/labels.ts` says which of them come from the mint | 10 kinds on Solana | a code change |
| Each label's words | `mintLabels` and `listLabels` in `apps/api/src/quotes/labels.ts` | - | a code change |
| The markets | `STOCKS` (by issuer and ticker) and `COINS` (by mint) in `apps/api/src/quotes/markets.ts` | every symbol checked against TradingView on 2026-10-28 | a code change, checked by hand |
| The recommended three | `recommendedQuotes` in `apps/web/src/lib/landing.ts` | SOL, the deepest stablecoin, the deepest stock | a code change in the web |
| The assets pages' sizes | `ASSETS_PAGE`, `ASSETS_SEARCH_MAX`, `PICKER_GROUP_ROWS`, `PICKER_MATCH_ROWS`, `DEFAULT_ASSET` in `apps/web/src/lib/assets.ts` | 50, 64, 5, 30, SOL | a code change in the web |

The Platform Lookup Table:

| Setting | Home | Today | Who may change it |
|---|---|---|---|
| The table's address | `PLATFORM_LOOKUP_TABLE` in `apps/api/wrangler.jsonc` | empty in both blocks; the local chain's is passed with `--var` from its state file | the owner |
| Which Quote Assets are in it | the table on chain, built by `tools/mainnet/lookup-table.ts` from a list of mints, SOL always first | none of this project's exists yet | the operations wallet |
| How many addresses a table holds | `LOOKUP_TABLE_MAX_ADDRESSES` in `tools/mainnet/lookup-table.ts` | 256 | fixed by Solana |

## Where the code lives

The module is `apps/api/src/quotes`, and other code reaches it through four things: `refreshQuoteRegistry` (the job), `priceLaunch` and `launchQuoteAsBuilt` (a launch's Quote Asset and target), `toQuoteAsset` and `toQuoteRef` (a row as the API shows it), and `relabelQuoteMints` (the Indexer's hook).

- `apps/api/src/quotes/registry.ts` - `refreshQuoteRegistry`: asks the venue of new launches for its Quote Assets (`Venue.quoteAssets`), reads the mints, prices them, computes each target, has the venue bring its launch rules in line and read them back (`Venue.syncLaunchRules`), and upserts `quote_assets`.
- `apps/api/src/venues/launchlab/quotes.ts` - LaunchLab's half since #21 (`docs/features/venue-seam.md`): every GlobalConfig is a Quote Asset, and both rule groups of each asset are brought in line.
  Rule writes are packed one asset a transaction, sent four at a time with a fresh blockhash a batch, missing rules first, and the run's summary counts what landed (`ruleWrites`, `ruleWriteFailures`, `rulesMissing`).
- `apps/api/src/quotes/assets.ts` - the read side and the launch side: `toQuoteAsset` (with `launchable` and `reason`), `byPickerOrder`, `priceLaunch` (the live price, then the venue's read of the rule on chain, `Venue.launchTerms`, 400, 422 or 503 in words) and `launchQuoteAsBuilt` (a draft retried at the target it was prepared with).
- `apps/api/src/quotes/pricing.ts` - the `QuoteMarket` interface with its two sources, `jupiterMarket` and `staticMarket`, the exact decimal arithmetic and `graduationTargetRaw`.
- `apps/api/src/venues/launchlab/rules.ts` - the band arithmetic: `bandAround`, `needsRecentre`, `ruleUpdate`, `bandOf`, `lockCapOf`, `targetFits` and `launchBlocker`, the one place a refusal's words are written.
- `apps/api/src/quotes/categories.ts` - `quoteCategory` and `quoteIssuer`.
- `apps/api/src/quotes/labels.ts` - `mintLabels`, `listLabels`, `sortLabels` and `relabelQuoteMints`.
- `apps/api/src/quotes/markets.ts` - `quoteMarket`.
- `packages/chain/src/quotes.ts` - what is read from the chain: `listGlobalConfigs`, `readQuoteMints` (authorities, Token-2022 extensions, name and ticker, with the slot of the read), `readCurveRuleGroups` and `readCurveRules`.
- `packages/chain/src/shape.ts` - what a rule group holds: `standardLaunchConstraints`, `rewardLaunchConstraints`, `closedLaunchConstraints`, `pinsLaunchShape`, `graduationBandOf`, `maxLockBpsOf`, `creatorLockCapBps`.
- `packages/chain/src/lookup.ts` - `platformLookupAddresses`: the four addresses each listed Quote Asset adds to the Platform Lookup Table.
- `packages/contract/src/quotes.ts` - the shapes every client reads: `QuoteRef`, `QuoteAsset`, `QuoteLabel`, `QuoteMarket`, `GraduationTarget`.
- `packages/db/src/schema.ts` - the table `quote_assets`, one row per mint: the GlobalConfig, the price and `priced_at`, `graduation_target`, the band as read back (`rule_min`, `rule_max`), `creator_lock_cap_bps`, `max_share_fee_rate`, `liquidity_usd`, the labels with `labels_slot`, and `refreshed_at`.
  A row is upserted and never deleted.

Who calls it:

- The Cron Trigger in `apps/api/src/index.ts`: job `quote-registry` on `*/5 * * * *` (`CRONS.quoteRegistry`), recorded in `job_runs`; the operator runs it by hand with `POST /v1/operator/jobs/quote-registry`.
  A bare `GET /__scheduled` on a dev API runs every job, this one first.
- `apps/api/src/routes/quotes.ts`: `GET /v1/quotes` (`?chain=`) and `GET /v1/quotes/:mint`.
- `apps/api/src/launch.ts`: `launchQuoteAsset` and `draftQuoteAsset`, the one place a launch learns its Quote Asset.
- `apps/api/src/indexer.ts`: after a delivered batch, every Quote Asset whose mint a successful transaction named writable is re-read for its labels; a read at an older slot never overwrites a newer one.
- `apps/api/src/routes/launches.ts`: the board's `category`, `issuer` and `quote` filters and `GET /v1/launches/quotes`.
- Readers of the stored price: the fee jobs (`apps/api/src/fees/value.ts`), the Graduation Fee, the Burn, the stats and the rewards routes value amounts at `quote_assets.price_sol`.
- The web: `apps/web/src/components/QuoteChooser.tsx` on the launch form, `apps/web/src/components/AssetDirectory.tsx`, `apps/web/src/components/AssetPicker.tsx`, `apps/web/src/components/MarketChart.tsx` and `apps/web/src/components/QuoteLabels.tsx`, the pages `apps/web/src/app/(terminal)/assets/page.tsx`, `apps/web/src/app/(terminal)/assets/all/page.tsx` and `apps/web/src/app/(terminal)/assets/(asset)/[mint]/page.tsx`, and the helpers `apps/web/src/lib/assets.ts`, `apps/web/src/lib/board.ts` and `apps/web/src/lib/landing.ts`.
- The test bed: `tools/localnet/src/index.ts` holds the six local cases (`LOCAL_QUOTES`, `LOCAL_QUOTE_PRICES_USD`, `LOCAL_QUOTE_TOKEN_LIST`, the taxed quote `TAXQ`), `tools/stack/src/index.ts` runs the first refresh when a stack starts, and `tools/stack/src/market.ts` is the Jupiter stand-in a dev API prices from.

Why one `curl localhost:8791/__scheduled` comes before anything can launch on a dev stack: `quote_assets` is empty and no GlobalConfig has a curve rule until the first refresh, so the prepare refuses every mint as "not a Quote Asset".
With the local chain's hundreds of assets the dev API also needs `pnpm stand-ins` running, since its price source is the stand-in.

## What guards it

The backend suite, `tests/backend/src/quotes.test.ts`:

- Promise 1: "lists the quote mint of every GlobalConfig on the chain, with its metadata, after a refresh" compares `GET /v1/quotes` with the GlobalConfig accounts on chain, and SOL comes first.
- Promise 2: "prices each Quote Asset in SOL and USD" holds SOL to `1`, USDC to `0.006666666666666666` and NVDAx to `1.2` at the stack's static prices.
- Promise 3: "fixes the Graduation Target at the SOL-equivalent in the asset's raw units" for USDC (6 decimals), NVDAx (8, Token-2022) and JTO (9), against the pool's own `total_quote_fund_raising` on chain and the indexed coin.
  "works end to end on a Token-2022 tokenized stock with issuer extensions" launches against NVDAx.
- Promise 4: "shows a Quote Asset without a reliable price, but refuses to launch against it" (422 with the reason).
- Promise 5: "refuses a mint that is not a Quote Asset" (400).
- Promise 6: "accept a direct launch whose target is within 10% of the latest price", "reject a direct launch whose target is more than 10% below" and "above", and "reject every direct launch against a Quote Asset without a price", each a launch sent straight to LaunchLab.
  "lets an off-shape launch onto our PlatformConfig, which the Indexer ignores, until the refresh writes its rule" proves the gap of a GlobalConfig with no rule and that the refresh closes it.
  "pins a supply of 1T coins, 793.1B of them sold on the curve, in both of every Quote Asset's rule groups" reads groups 0 and 1 on chain.
  "keeps a coin launched on the 1B shape as it is" proves a group on an earlier shape reads as no band (422 "open once its launch rules are set on-chain") until the refresh rewrites it.
  "launches and trades: LaunchLab's curve maths holds 1T coins against a raise near the u64 limit" proves the largest target `targetFits` admits.
- Promise 7: "leaves a band whose centre is 4% from the target" and "re-centres a band whose centre is 6% from the target".
- Promise 10: "names the market behind each Quote Asset as TradingView does, from the issuer's ticker or the mint, never a name".
- "buys and sells in USDC's raw units, with every fee paid in USDC, and indexes the trades" holds trading in a non-SOL Quote Asset.

Other backend files:

- Promise 8: `tests/backend/src/board.test.ts`, "puts every local Quote Asset in its category, by mint address, issuer authority or the token list's tags", with "filters by Quote Asset, category, status and Creator" and "filters by a stock issuer, finer than the category".
- Promise 9: `tests/backend/src/labels.test.ts`: "are read from each mint's authorities and Token-2022 extensions, and from the token list" (every label's kind, severity, title and words for the six local cases), "never block a launch or a trade", "update as soon as a transaction that changed the mint is delivered, without waiting for the refresh" and "follow an authority the issuer gives up".
- `tests/backend/src/config.test.ts`, "refuses the settings that only work on the local chain", holds mainnet to `PRICE_SOURCE` `jupiter` and to no `JUPITER_API_URL`.
- `tests/backend/src/mainnet-tools.test.ts`, "creates the Platform Lookup Table from a list of quote mints, SOL always included, and extends it later" and "refuses more Quote Assets than a table holds".
- `tests/backend/src/operator.test.ts` only sees the job `quote-registry` among the operator's jobs.

The UI suite (darwin only, never in CI):

- Promises 11 and 12: `tests/ui/src/pairing.spec.ts` (the chooser finds assets by kind, ticker, name or mint, SOL first and the unpriced one last and disabled with its reason; a launch at the exact target; an asset that lost its price refused with nothing signed; a USDC-paired coin traded in USDC).
- Promise 12: `tests/ui/src/assets.spec.ts` (the asset page with its chart and facts, the picker, the directory grouped by kind, an asset that cannot be launched against saying why, an unknown mint a 404) and `tests/ui/src/labels.spec.ts` (the chooser names a kind and never a label; a coin page shows what is known about its Quote Asset).

Not tested:

- `jupiterMarket`: no suite prices through it, since every test stack uses `PRICE_SOURCE` `static`; its paging, its pacing by the rate-limit headers, its retry of a 429 and the prescaled price of a ScaledUiAmount mint run only on a dev stack against the stand-in and on a live deploy.
- The price source failing during a launch (503 "Prices are unavailable right now") and during a refresh (the run fails and the rows stay as they were): not tested.
- The pacing of rule writes: `QUOTE_RULE_WRITES_MAX`, missing rules first, four sends at a time and the counts of what landed and failed are not tested, since every stack writes all its rules in one run.
- The refusals "priced too high", "priced too low" and "price moved since its launch rules were last set", and a draft retried after its band moved ("prepared at an earlier price"): not tested.
- Promise 11 beyond SOL first: the deepest market first among launchable assets is not tested by the backend suite.
- The category rules for pinned leveraged, collectible and wrapped mints and for Jupiter's `rwa` tag: not tested, since the local cases cover only SOL, a stablecoin, a stock, DeFi, a meme and community.
- Every market symbol but the four the local cases reach: not tested, and no test checks a symbol against TradingView.
- A label for a paused mint, a set transfer hook, accounts frozen by default and interest-bearing balances: not tested.

## How to change it

Adding a Quote Asset:

1. On LaunchLab it cannot be done from here: Raydium must create the asset's GlobalConfig.
2. Once it exists, the next refresh lists it, prices it and writes its rule; until that run its launches are unrestricted on chain, for five minutes at most, and the Indexer ignores any that is off the Launch Shape.
3. If it should launch with a First Buy or be bought with SOL, extend the Platform Lookup Table with `tools/mainnet/lookup-table.ts` (a table holds 256 addresses, so SOL and the busiest assets only).
4. Give it its kind where no authority or tag does: a pinned mint or an issuer's authority in `apps/api/src/quotes/categories.ts`.
5. Give it a chart: a line in `STOCKS` or `COINS` of `apps/api/src/quotes/markets.ts`, checked against TradingView's symbol search by hand.

Switching one asset off:

- No switch exists, and stoker's PRD rules out an allowlist (ADR 0005, considered options).
- An asset stops being launchable only when the price source stops pricing it (its rule is then closed on chain) or its target no longer fits.
- A rule closed by hand with the operations key is reopened by the next refresh.
- A row is never deleted, so an asset whose GlobalConfig vanished would stay listed with its last figures; this has not happened and is not tested.

Changing the Graduation Target:

1. Change `GRADUATION_TARGET_LAMPORTS` in `apps/api/wrangler.jsonc` and deploy.
2. Run the Quote Registry job once the new version answers (`POST /v1/operator/jobs/quote-registry`); in the first seconds after a deploy the old version can still answer it (`docs/agents/traps/deploy-ops.md`).
   Every rule is rewritten, at most `QUOTE_RULE_WRITES_MAX` a run, so hundreds of assets take several runs, and each asset shows as launchable again once its band holds the new target.
3. A coin already launched keeps the target it launched with.
4. The Creator Ladder's Active Day floor, the Graduation Fee and the site's figures read the target or a coin's own, so check those records.

Changing a band or the drift:

- Change `BAND_BPS` or `RECENTRE_BPS` in `apps/api/src/venues/launchlab/rules.ts`; the drift must stay well inside the band, since the room between them is what covers a price move between two refreshes.
- A narrower drift multiplies the writes: at 2.5% mainnet rewrote 4,000 to 5,900 rules a day (ADR 0005).
- Changing how often the refresh runs is the cron in `apps/api/wrangler.jsonc`, with the copies below.

Changing a category, a label or a market:

- A new category is a new value in `QUOTE_CATEGORIES`, a rule in `quoteCategory`, and the web's words; `quote_assets.category` is text, so no migration, and the next refresh re-places every row.
- A label's threshold or words change in `apps/api/src/quotes/labels.ts`; the labels of every row are rewritten by the next refresh.
- A label must never become a reason to refuse: `labels.test.ts` fails if it does.

Changing the price source:

- A new source is a third implementation of `QuoteMarket` in `apps/api/src/quotes/pricing.ts`, picked in `quoteMarket` of `apps/api/src/env.ts`; it must leave out what it cannot price reliably, never guess, and give a ScaledUiAmount mint's price per raw unit.
- If the source prices nothing for SOL, every other asset loses its target and the refresh closes every rule.

Repeated figures, each a hazard when its home changes (none is changed by this record):

- The refresh's cron `*/5 * * * *` is written in both `triggers.crons` of `apps/api/wrangler.jsonc`, in `CRONS.quoteRegistry` of `apps/api/src/index.ts` and in `QUOTE_REGISTRY_CRON` of `tools/stack/src/index.ts`; a cron changed in one place alone silently stops the job from being matched.
- "every five minutes" is also in the web's words (`apps/web/src/components/AssetDirectory.tsx`) and in a comment of `apps/api/src/indexer.ts`.
- The 10% band and the 5% drift are written again as literals in `tests/backend/src/quotes.test.ts` (`bandAround`, and the 89, 105, 111, 104 and 106 percent cases).
- 85 SOL is in `apps/api/wrangler.jsonc` twice (the local block and `devnet`) and again as the default of `GRADUATION_TARGET_SOL` in `tools/localnet/src/cli.ts`, which writes the local chain's state file; the stack's own target is 1 SOL (`graduationTargetSol` in `tools/stack/src/index.ts`), and the tests' expected targets follow from it.
- 120 rule writes a run is `QUOTE_RULE_WRITES_DEFAULT` and is repeated in the words of ADR 0005 and `docs/runbooks/mainnet.md`.
- The category list is in `packages/contract/src/quotes.ts` and again, as a literal, in the `category` column of `quote_assets` and of the EVM assets' table in `packages/db/src/schema.ts`; the issuer list likewise.
- The stablecoin and Coinbase wrapped mints are in `apps/api/src/quotes/categories.ts` and again as keys of `COINS` in `apps/api/src/quotes/markets.ts`, and a few mints carry brand colours in `apps/web/src/lib/board.ts`; a new stablecoin wants all three.
- Rule group 0 is `RULE_GROUP.standard` and also the literal `0` in `readCurveRules` of `packages/chain/src/quotes.ts`.
- Jupiter's free-plan window of 10 requests in about ten seconds is measured in a comment of `apps/api/src/quotes/pricing.ts` (the client paces from the headers) and built into the stand-in as `WINDOW_MS` and `WINDOW_MAX` in `tools/stack/src/market.ts`.

What depends on this feature:

- Every launch (its Quote Asset, its target, its Creator Lock cap), every amount valued in SOL (fees owed, the Graduation Fee, minimums, the board's trending sort, the stats), the board's filters, and the EVM chains' native price twin.

What cannot change:

- A coin already launched keeps its Quote Asset and its Graduation Target for good.
- A rule on chain binds only new launches; rewriting it never touches a launched coin.
- Which mints are Quote Assets is Raydium's, as long as the venue is LaunchLab.
- The `curve_rule_manager` and `restrict_curve_param` are the cold admin key's.

What the Meteora rebuild moves:

- Under ADR 0031 (accepted 2026-12-09, not built) no GlobalConfig of Raydium's is needed: a Quote Asset is any SPL mint the registry prices, a curve rule becomes a DBC config that pins the asset and its Graduation Target, made lazily on first use, and a stale target is a new config.
- Issue #11 (the config registry) moves the registry, the targets and the rules; issue #19 removes LaunchLab's path; issue #18 changes the site's words that name Raydium.
  The slice that moves the feature updates this record.

## History

- 2026-09-27: non-SOL Quote Assets in the chain package and the local chain; the Quote Registry, pricing and price-banded Graduation Targets; trading in any Quote Asset's own decimals.
- 2026-09-28: the board's read API with the first Quote Asset categories.
- 2026-10-01, stoker#36: Quote Risk Labels (stoker#11) and the mainnet scripts, the Platform Lookup Table's among them.
- 2026-10-04: ADR 0005 accepted by the owner (stoker#23); stoker#66, the Helius webhook never watches quote mints.
- 2026-10-10, stoker#91 and stoker#92: ADR 0010, ten categories and the assets page, the labels moved to further information; mainnet's whole quote set on the dev chain and a chooser for hundreds of assets (stoker#37).
- 2026-10-14, stoker#100 and stoker#101: the Jupiter client paces itself by the key's window and retries a 429; rule writes go four at a time with a fresh blockhash a batch and the summary counts what landed, after the first mainnet refresh (613 GlobalConfigs, 586 priced).
- 2026-10-24, stoker#110: a band re-centres at 5% of drift, not 2.5% (ADR 0005 amended).
- 2026-11-02, stoker#162: the Market behind an asset (stoker#124) with the asset page, in the rework's phase 4 (stoker#135).
- 2026-11-08, stoker#178: every rule pins the 1 trillion shape (stoker#166).
- 2026-11-13 and 2026-11-14, stoker#208 and stoker#210: rule groups carry the Creator Lock's ranges and the registry stores `creator_lock_cap_bps` (stoker#186, ADR 0023).
- 2026-11-25, stoker#272: every row carries its `chain` (stoker#252).
- 2026-12-08, stoker#329: the assets section opens on an asset's page with a picker; the directory moves to `/assets/all` (stoker#325).
- 2026-12-10, #22: this record written, as the product stands on LaunchLab.
- 2026-12-10, #21: the curve rules and the GlobalConfig listing moved behind the venue seam (`apps/api/src/venues/launchlab/rules.ts` and `apps/api/src/venues/launchlab/quotes.ts`); the registry's rows and every refusal are unchanged.
- 2026-12-10, #40: the devnet block's own USDC (`USDCoct...`) is pinned as a stablecoin beside Circle's, since the block lists it with no tag and it was filed as a community token; `QUOTE_RULE_WRITES_MAX` is refused as a count, never as "a whole number of seconds".
