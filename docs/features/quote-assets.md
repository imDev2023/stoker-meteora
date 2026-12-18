# Quote Assets

- In one line: The existing asset a Launch is priced and traded against: SOL, a stablecoin, a tokenized stock or any other mint the venue quotes.
- Venue: DBC, which pairs a coin with any mint it takes

## What it does

A Quote Asset is the existing asset a Launch is priced and traded against: SOL, a stablecoin, a tokenized stock or any other mint the venue quotes.
This record covers Solana.

What a Creator, a trader and the operator can rely on:

1. The list, on `GET /v1/quotes`, is SOL and every mint the price source's own list offers (Jupiter's verified tokens, the deepest thousand markets first, or the static token list on a chain with no market), each with its mint's own name, ticker, decimals and token program after one Quote Registry refresh.
   Nobody has to open an account for an asset first, and nothing is added by hand.
2. Each Quote Asset carries a price in SOL and in USD, or none when the price source does not price it reliably.
   SOL is worth exactly one SOL whatever the market says.
3. Each priced Quote Asset carries a Graduation Target: the raw units of the asset worth the platform's target in SOL at that price.
   Each has one offered target, which every launch paired with it carries, and it moves only when the target at the latest price has left a 5% band around it; `docs/features/config-registry.md` owns that rule and the configs.
   A coin's own target never changes afterwards.
4. An asset without a reliable price is shown, but cannot be launched against, and says why in words (`launchable` false with a `reason`).
5. A mint that is not in the Quote Registry is refused by the launch prepare.
6. An SPL Token mint can always be paired.
   A Token-2022 mint can be paired when every extension of it is one the Dynamic Bonding Curve takes by itself (its metadata, or a transfer fee that is zero for good), or when Meteora has made its token badge for the mint, as it has for most tokenized stocks on mainnet.
   One that needs a badge and has none is listed and not offered, with the reason, and a launch prepared against it is refused with the same words; so is a badged mint that charges a fee on transfers, or whose issuer still can.
7. A refresh writes nothing on chain.
   `launchConfig` on `GET /v1/quotes` is the config a standard coin paired with the asset launches on at its offered target, made or not, and null for an asset that cannot be paired.
8. Each Quote Asset has an Asset category (one of ten on Solana) and, for a tokenized stock, its issuer, read from the mint and Jupiter's tags and never from a name.
9. Each Quote Asset has Quote Risk Labels: facts read from its mint and from the token list, which inform and never block a launch or a trade.
10. A Quote Asset with a public market names the Market behind it as TradingView names it, so the asset's page can chart it.
11. The list is ordered for a Creator: SOL first, then what can be launched against, then the rest, the deepest market first.
12. The site shows all of it: the launch form's chooser, the assets directory, an asset's own page, the board's "Paired with" filter and a coin page's "Further information".

Two rules of issue #11:

- A refresh that gets no price for SOL changes no row and no offered target, and fails, which raises the job's alert until a refresh succeeds. Every other asset's target is worked out through SOL's price.
- A stored price has an age limit. An asset whose price was stored longer ago than `QUOTE_PRICE_MAX_AGE_SECONDS` takes no new launches, on the list and at the prepare endpoint alike, until a refresh stores a fresh one. SOL is never stale: its target is the setting itself.

Out of this record, each with its own record:

- The Creator Lock, whose largest step this registry stores for each asset that can be paired (`creatorLockCapBps`), has its own record.
- The Payout Asset of a Reward Launch has its own record.
- The fee model, whose figures the refresh also re-reads from the chain, has its own record.
- Referrals (`referralShare` on a Quote Asset) have their own record.
- The Burn's rule that liquidity goes only into pools paired with SOL has its own record.
- A launch against a Quote Asset is `docs/features/launch.md`, trading in one is `docs/features/curve-trading.md`, and what happens to its pool is `docs/features/graduation.md`.
- Quote Assets on an EVM chain (ADR 0028: Listings in an on-chain registry, the table `evm_quote_assets`, `GET /v1/chains/:chain/quotes`) belong to the EVM chain family's record; the only shared code is the contract's `QuoteRef` and the price twin the `evm-quotes` job reads from this registry's price source (`apps/api/src/chains/evm/prices.ts`).

## The rule it follows

- ADR 0031 (`docs/adr/0031-solana-on-meteora-dbc-and-damm-v2.md`, owner, 2026-12-09), "Quote Assets" and "Configs": a coin can be paired with any SPL mint the registry prices; a Token-2022 Quote Asset with extensions is offered only when Meteora has badged it; a stale Graduation Target is a new config.
- ADR 0005 (`docs/adr/0005-price-banded-curve-rules.md`), accepted by the owner on 2026-10-04 (stoker#23) and amended on 2026-10-24: a Graduation Target follows the latest price, an unpriced asset admits no launch, and a target moves at 5% of drift.
- ADR 0010 (`docs/adr/0010-quote-asset-categories.md`), accepted by the owner on 2026-10-10 (stoker#37): ten categories, placed by the mint, its authorities and Jupiter's tags, never by a name; the labels move off the asset's name into "Further information".
- The owner, 2026-10-04: the Helius webhook never watches quote mints, since a busy mint would deliver much of the chain; labels follow an issuer's change at the next refresh.
- The owner, 2026-10-10: a Quote Risk Label informs and never blocks, and is shown as further information, never beside an asset's name (`CONTEXT.md`).
- stoker#124: the Market behind an asset is data checked by hand against TradingView's symbol search, never read from a name.
- Meteora's own rule for quote mints, "DBC Token 2022 Support" (program 0.2.2), as the Jupiter and Meteora knowledge base mirrors it: which Token-2022 extensions need no badge, that a badge is the first account after a config's and a launch's own, and that a fee-bearing quote mint needs a Compounding config.
- Agent's calls of issue #11, the owner's to overrule:
  - The list is the price source's own list, cut to the deepest thousand of Jupiter's verified tokens (3,840 on 2026-12-10). Every listed mint is read, priced and labelled on every refresh, which is why it is cut; no ADR names the figure.
  - An asset that cannot be paired is still listed, with the reason, as an unpriced asset always was, rather than left off the list.
  - A Quote Asset that charges a transfer fee is not paired, badge or no badge. DBC takes one only on a config whose graduated pool is Compounding and that has no Creator Lock, which is a taxed coin's config.
  - A stored price is stale after 900 seconds, three missed refreshes, where a deployment sets nothing; a stack whose refresh runs only when asked sets a day.
  - A stale price stops a launch even when the live price could be had: the list and the prepare endpoint then say the same thing, and a registry that has stopped refreshing has also stopped following badges, fees and bands.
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
| How stale a stored price may be | `QUOTE_PRICE_MAX_AGE_SECONDS`, read by `config()` in `apps/api/src/env.ts`; its default is `QUOTE_PRICE_MAX_AGE_DEFAULT_SECONDS` there | 900 seconds where unset (devnet); 86,400 in the local block of `apps/api/wrangler.jsonc` and on a test stack (`tools/stack/src/index.ts`), whose refresh runs only when asked | the owner, by a deploy |
| Which mints are listed | `QuoteMarket.listed` in `apps/api/src/quotes/pricing.ts`: Jupiter's `/tokens/v2/tag?query=verified`, or the keys of `QUOTE_TOKEN_LIST` for the static source | devnet's list verifies SOL and one USDC clone | the owner: the list of a static source by a deploy, Jupiter's by Jupiter |
| How many of Jupiter's verified tokens are listed | `JUPITER_LISTED_MAX` in the same file | 1,000, the deepest markets first | a code change |
| Rows in one upsert of the refresh | `UPSERT_ROWS` in `apps/api/src/quotes/registry.ts` | 500 | a code change |

The refresh and the offered target:

| Setting | Home | Today | Who may change it |
|---|---|---|---|
| How often the registry refreshes | the second entry of `triggers.crons` in `apps/api/wrangler.jsonc` | `*/5 * * * *`, every five minutes | the owner, by a deploy |
| The band around an offered target | `TARGET_BAND_BPS` in `apps/api/src/venues/meteora/quotes.ts` | 500 bps (5%) either side; SOL's target is exact | the owner, by a code change (`docs/features/config-registry.md`) |
| The smallest raw target a config is made for | `MIN_TARGET_RAW` in the same file | 10,000 raw units | a code change |
| The largest raw target | what the SDK's own check of a config admits (`targetProblem` in the same file) | a target whose curve still fits on chain | fixed by DBC |
| Which Token-2022 mints need a badge | `quoteMintStanding` in `packages/chain/src/meteora/quoteMint.ts` | DBC's own rule | Meteora |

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

- `apps/api/src/quotes/registry.ts` - `refreshQuoteRegistry`: asks the venue for its Quote Assets (`Venue.quoteAssets`), reads the mints, prices them, computes each target at the latest price, asks the venue what it admits for each (`Venue.launchRules`), and upserts `quote_assets`.
- `apps/api/src/quotes/assets.ts` - the read side and the launch side: `toQuoteAsset` (with `launchable` and `reason`), `stalePrice` (the age limit, in words), `byPickerOrder`, `priceLaunch` (the stale check, the live price, then the venue's read of the chain, `Venue.launchTerms`, which answers the target the launch carries; 400, 422 or 503 in words) and `launchQuoteAsBuilt` (a draft retried at the target it was prepared with).
- `apps/api/src/venues/meteora/quotes.ts` - the venue's part: the list, each asset's offered target and its band, and why an asset cannot be paired (`docs/features/config-registry.md`).
- `apps/api/src/venues/meteora/pairing.ts` - `quotePairings`: reads each mint and Meteora's token badge for it and says whether DBC takes it, in the Creator's words.
- `packages/chain/src/meteora/quoteMint.ts` - the rule itself, with no chain in it: `quoteMintStanding`, `isTokenBadge` and `tokenBadgeData`.
- `apps/api/src/quotes/pricing.ts` - the `QuoteMarket` interface with its two sources, `jupiterMarket` and `staticMarket`, the exact decimal arithmetic and `graduationTargetRaw`.
- `apps/api/src/quotes/categories.ts` - `quoteCategory` and `quoteIssuer`.
- `apps/api/src/quotes/labels.ts` - `mintLabels`, `listLabels`, `sortLabels` and `relabelQuoteMints`.
- `apps/api/src/quotes/markets.ts` - `quoteMarket`.
- `packages/chain/src/quoteMints.ts` - `readQuoteMints`, what is read from a mint: its authorities, Token-2022 extensions, name and ticker, with the slot of the read.
- `packages/chain/src/meteora/lookup.ts` - `platformLookupAddresses`: the shared programs and authorities, SOL's mint and each listed Quote Asset's, for the Platform Lookup Table.
- `packages/contract/src/quotes.ts` - the shapes every client reads: `QuoteRef`, `QuoteAsset`, `QuoteLabel`, `QuoteMarket`, `GraduationTarget`.
- `packages/db/src/schema.ts` - the table `quote_assets`, one row per mint: `launch_config` (the standard coin's, or null), the price and `priced_at`, `graduation_target`, its band (`rule_min`, `rule_max`), `creator_lock_cap_bps`, `launch_blocker` (why the venue cannot pair the mint), `liquidity_usd`, the labels with `labels_slot`, and `refreshed_at`.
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

Why one `curl localhost:8791/__scheduled` comes before anything can launch on a dev stack: `quote_assets` is empty until the first refresh, so the prepare refuses every mint as "not a Quote Asset".
With the local chain's hundreds of assets the dev API also needs `pnpm stand-ins` running, since its price source is the stand-in.

## What guards it

The backend suite, `tests/backend/src/quotes.test.ts`:

- Promise 1: "lists SOL and every mint the price source offers, with its metadata and the config a coin paired with it launches on, after a refresh", SOL first.
- Promise 2: "prices each Quote Asset in SOL and USD" holds SOL to `1`, USDC to `0.006666666666666666` and NVDAx to `1.2` at the stack's static prices.
- Promise 3: "fixes the Graduation Target at the SOL-equivalent in $symbol's raw units ($decimals decimals)", against the launch's own config on chain and the indexed coin, for an asset of 6, 8 (Token-2022) and 9 decimals.
  "works end to end on a Token-2022 tokenized stock with issuer extensions" launches against NVDAx.
- Promise 4: "shows a Quote Asset without a reliable price, but refuses to launch against it" (422 with the reason).
- Promise 5: "refuses a mint that is not a Quote Asset" (400).
- Promise 10: "names the market behind each Quote Asset as TradingView does, from the issuer's ticker or the mint, never a name".
- "buys and sells in USDC's raw units, with every fee paid in USDC, and indexes the trades" holds trading in a non-SOL Quote Asset.

`tests/backend/src/meteora-quotes.test.ts`, on an API that prices through a source the file moves by hand (`tests/backend/src/priceStandIn.ts`, in Jupiter's own shapes, so `jupiterMarket` is the client under test), for promises 1 to 7:

- The list is SOL and every mint of the source's list, SOL first; each priced asset has its target in its own raw units (6, 8 and 9 decimals) and a config address nobody has paid for.
- A Token-2022 mint with a live transfer fee and no badge, and a listed mint without a price, are listed, not offered, say why, and a launch prepared against either is refused with 422 and makes nothing.
- A coin pairs with a stablecoin, a low-priced asset, a Token-2022 mint with no extensions, and a tokenized stock by the badge the local chain plants: it launches, trades in the asset's units, and graduates.
- A refresh with no SOL price fails, leaves every row and every offer as they were, raises the `quote-registry` alert, and the next good refresh resolves it; a coin paired with SOL still launches meanwhile.
- An asset whose stored price is two days old takes no launch, on the list and at the prepare endpoint, until a refresh; SOL with the same age is still offered.
- "keeps an asset's config while its price stays within the band, and makes a new one for the next launch once it has left it".
- "launches and trades a coin whose Graduation Target is near the largest a raw amount can be".

`packages/chain/test/meteora/quoteMint.test.ts` holds the rule for Token-2022 mints, case by case, and the badge account on a config and a launch.
`tests/backend/src/transfer-fee.test.ts`: an asset with a transfer fee is listed with its price, no target and the reason, and refused in the same words by a First Buy quote and by a launch.

Other backend files:

- Promise 8: `tests/backend/src/board.test.ts`, "puts every local Quote Asset in its category, by mint address, issuer authority or the token list's tags", with "filters by Quote Asset, category, status and Creator" and "filters by a stock issuer, finer than the category".
- Promise 9: `tests/backend/src/labels.test.ts`: "are read from each mint's authorities and Token-2022 extensions, and from the token list" (every label's kind, severity, title and words for the six local cases), "never block a launch or a trade", "update as soon as a transaction that changed the mint is delivered, without waiting for the refresh" and "follow an authority the issuer gives up".
- `tests/backend/src/config.test.ts`, "refuses the settings that only work on the local chain: static prices, local route pools, a plain-http RPC, the Turbo and Jupiter stand-ins", holds mainnet to `PRICE_SOURCE` `jupiter` and to no `JUPITER_API_URL`.
- `tests/backend/src/mainnet-tools.test.ts`, "creates the Platform Lookup Table from a list of quote mints, SOL always included, and extends it later" and "refuses more Quote Assets than a table holds".
- `tests/backend/src/operator.test.ts` only sees the job `quote-registry` among the operator's jobs.

The UI suite (darwin only, never in CI):

- Promises 11 and 12: `tests/ui/src/pairing.spec.ts` (the chooser finds assets by kind, ticker, name or mint, SOL first and the unpriced one last and disabled with its reason; a launch at the exact target; an asset that lost its price refused with nothing signed; a USDC-paired coin traded in USDC).
- Promise 12: `tests/ui/src/assets.spec.ts` (the asset page with its chart and facts, the picker, the directory grouped by kind, an asset that cannot be launched against saying why, an unknown mint a 404) and `tests/ui/src/labels.spec.ts` (the chooser names a kind and never a label; a coin page shows what is known about its Quote Asset).

Not tested:

- `jupiterMarket`: only `meteora-quotes.test.ts` prices through it; its paging, its pacing by the rate-limit headers, its retry of a 429, the cut of its verified list to the deepest thousand and the prescaled price of a ScaledUiAmount mint run only on a dev stack against the stand-in and on a live deploy.
- The price source failing outright during a launch (503 "Prices are unavailable right now") and during a refresh: not tested; a refresh that gets no SOL price is.
- A badge closed, or a fee started, between a refresh and a launch (the launch reads the chain again); a badged mint that charges a fee; a target too small or too large for a config; an asset priced by a real Jupiter.
- The refusals "priced too high" and "priced too low": not tested.
- Promise 11 beyond SOL first: the deepest market first among launchable assets is not tested by the backend suite.
- The category rules for pinned leveraged, collectible and wrapped mints and for Jupiter's `rwa` tag: not tested, since the local cases cover only SOL, a stablecoin, a stock, DeFi, a meme and community.
- Every market symbol but the four the local cases reach: not tested, and no test checks a symbol against TradingView.
- A label for a paused mint, a set transfer hook, accounts frozen by default and interest-bearing balances: not tested.

## How to change it

Adding a Quote Asset:

1. Add it to the price source's list: on a static source a line in `QUOTE_TOKEN_LIST` and a price in `QUOTE_PRICES_USD`; with Jupiter, the mint being verified and among the deepest `JUPITER_LISTED_MAX`.
   The next refresh lists and prices it.
2. A Token-2022 mint with issuer extensions also needs Meteora's token badge, which only Meteora grants (its Token 2022 whitelist request form, then a support ticket).
3. If it should launch with a First Buy or be bought with SOL, extend the Platform Lookup Table with `tools/mainnet/lookup-table.ts` (a table holds 256 addresses, so SOL and the busiest assets only).
4. Give it its kind where no authority or tag does: a pinned mint or an issuer's authority in `apps/api/src/quotes/categories.ts`.
5. Give it a chart: a line in `STOCKS` or `COINS` of `apps/api/src/quotes/markets.ts`, checked against TradingView's symbol search by hand.

Other changes of the list:

- Another list (a file of mints, an on-chain registry) is another implementation of `QuoteMarket.listed`; nothing else names where the list comes from.
- Pairing with an asset that charges a transfer fee needs a config whose graduated pool is Compounding, as a taxed coin's is: build that config in `packages/chain/src/meteora/config.ts`, then lift the refusal in `apps/api/src/venues/meteora/pairing.ts`, with a test on a badged, fee-bearing mint.
- The age limit: `QUOTE_PRICE_MAX_AGE_SECONDS`. It must stay above the refresh's own interval, or every asset is stale between two runs.

Switching one asset off:

- No switch exists, and stoker's PRD rules out an allowlist (ADR 0005, considered options).
- An asset stops being launchable only when the price source stops pricing it, its stored price goes stale, the curve no longer takes its mint, or its target no longer fits.
- A row is never deleted, so an asset the source no longer lists stays with its last figures until its price is stale; this is not tested.

Changing the Graduation Target:

1. Change `GRADUATION_TARGET_LAMPORTS` in `apps/api/wrangler.jsonc` and deploy.
2. Run the Quote Registry job once the new version answers (`POST /v1/operator/jobs/quote-registry`); in the first seconds after a deploy the old version can still answer it (`docs/agents/traps/deploy-ops.md`).
   SOL's offered target follows at that refresh, and every other asset's once the new figure is outside its band; each is a new config, made when a launch asks.
3. A coin already launched keeps the target it launched with.
4. The Creator Ladder's Active Day floor, the Graduation Fee and the site's figures read the target or a coin's own, so check those records.

Changing the band: `TARGET_BAND_BPS` in `apps/api/src/venues/meteora/quotes.ts` (`docs/features/config-registry.md`).
Changing how often the refresh runs is the cron in `apps/api/wrangler.jsonc`, with the copies below.

Changing a category, a label or a market:

- A new category is a new value in `QUOTE_CATEGORIES`, a rule in `quoteCategory`, and the web's words; `quote_assets.category` is text, so no migration, and the next refresh re-places every row.
- A label's threshold or words change in `apps/api/src/quotes/labels.ts`; the labels of every row are rewritten by the next refresh.
- A label must never become a reason to refuse: `labels.test.ts` fails if it does.

Changing the price source:

- A new source is a third implementation of `QuoteMarket` in `apps/api/src/quotes/pricing.ts`, picked in `quoteMarket` of `apps/api/src/env.ts`; it must leave out what it cannot price reliably, never guess, and give a ScaledUiAmount mint's price per raw unit.
- If the source prices nothing for SOL, the refresh changes nothing and fails with the job's alert (issue #11); a source that never prices SOL fails every run.

Repeated figures, each a hazard when its home changes (none is changed by this record):

- The refresh's cron `*/5 * * * *` is written in both `triggers.crons` of `apps/api/wrangler.jsonc`, in `CRONS.quoteRegistry` of `apps/api/src/index.ts` and in `QUOTE_REGISTRY_CRON` of `tools/stack/src/index.ts`; a cron changed in one place alone silently stops the job from being matched.
- "every five minutes" is also in the web's words (`apps/web/src/components/AssetDirectory.tsx`) and in a comment of `apps/api/src/indexer.ts`.
- 85 SOL is in `apps/api/wrangler.jsonc` twice (the local block and `devnet`) and again as the default of `GRADUATION_TARGET_SOL` in `tools/localnet/src/cli.ts`, which writes the local chain's state file; the stack's own target is 1 SOL (`graduationTargetSol` in `tools/stack/src/index.ts`), and the tests' expected targets follow from it.
- The category list is in `packages/contract/src/quotes.ts` and again, as a literal, in the `category` column of `quote_assets` and of the EVM assets' table in `packages/db/src/schema.ts`; the issuer list likewise.
- The stablecoin and Coinbase wrapped mints are in `apps/api/src/quotes/categories.ts` and again as keys of `COINS` in `apps/api/src/quotes/markets.ts`, and a few mints carry brand colours in `apps/web/src/lib/board.ts`; a new stablecoin wants all three.
- Jupiter's free-plan window of 10 requests in about ten seconds is measured in a comment of `apps/api/src/quotes/pricing.ts` (the client paces from the headers) and built into the stand-in as `WINDOW_MS` and `WINDOW_MAX` in `tools/stack/src/market.ts`.

What depends on this feature:

- Every launch (its Quote Asset, its target, its Creator Lock cap), every amount valued in SOL (fees owed, the Graduation Fee, minimums, the board's trending sort, the stats), the board's filters, and the EVM chains' native price twin.

What cannot change:

- A coin already launched keeps its Quote Asset and its Graduation Target for good.
- Which Token-2022 mints can be paired without a badge is DBC's rule, and a badge is Meteora's to make.

## History

- The feature ran on another venue before #19.
- 2026-09-27: non-SOL Quote Assets; the Quote Registry, pricing and price-banded Graduation Targets; trading in any Quote Asset's own decimals.
- 2026-09-28: the board's read API with the first Quote Asset categories.
- 2026-10-01, stoker#36: Quote Risk Labels (stoker#11) and the mainnet scripts, the Platform Lookup Table's among them.
- 2026-10-04: ADR 0005 accepted by the owner (stoker#23); stoker#66, the Helius webhook never watches quote mints.
- 2026-10-10, stoker#91 and stoker#92: ADR 0010, ten categories and the assets page, the labels moved to further information; mainnet's whole quote set on the dev chain and a chooser for hundreds of assets (stoker#37).
- 2026-10-14, stoker#100 and stoker#101: the Jupiter client paces itself by the key's window and retries a 429.
- 2026-10-24, stoker#110: a target moves at 5% of drift, not 2.5% (ADR 0005 amended).
- 2026-11-02, stoker#162: the Market behind an asset (stoker#124) with the asset page, in the rework's phase 4 (stoker#135).
- 2026-11-13 and 2026-11-14, stoker#208 and stoker#210: the registry stores `creator_lock_cap_bps` (stoker#186, ADR 0023).
- 2026-11-25, stoker#272: every row carries its `chain` (stoker#252).
- 2026-12-08, stoker#329: the assets section opens on an asset's page with a picker; the directory moves to `/assets/all` (stoker#325).
- 2026-12-10, #22: this record written.
- 2026-12-10, #21: what the venue admits for an asset moved behind the venue seam.
- 2026-12-10, #11: pairing on Meteora. The list is the price source's own, a mint is paired by DBC's rule for Token-2022 and Meteora's token badge, each asset has one offered target with a 5% band, a refresh with no SOL price changes nothing and alerts, and a stored price goes stale after `QUOTE_PRICE_MAX_AGE_SECONDS`. Migration `0044`.
- 2026-12-10, #40: the devnet block's own USDC (`USDCoct...`) is pinned as a stablecoin beside Circle's, since the block lists it with no tag and it was filed as a community token.
- 2026-12-17, #18: `GET /v1/launch-quote` and a First Buy at prepare answered 500 for a Token-2022 Quote Asset on Meteora (a tokenized stock): `quoteFirstBuy` in `apps/api/src/venues/meteora/launch.ts` now hands the curve's arithmetic the asset's own mint and the epoch, as a trade does; `tests/backend/src/meteora-quotes.test.ts` launches with a First Buy in each kind of asset. Found by the UI suite once its stack launched on Meteora.
