# The fee model: the Platform Fee, the Creator Fee and the Fees page

- In one line: What a trader pays on the curve and after Graduation, what of it reaches the platform, the Creator Fee that is 0 on-chain, and the Fees page, the one page that states a rate.
- Venue: LaunchLab and CPMM; DBC and DAMM v2 since #12 (ADR 0031)

## What it does

A trader on a coin's curve pays three on-chain fees in the coin's Quote Asset, all taken by LaunchLab inside the trade: Raydium's own fee, the Platform Fee and the Creator Fee.
On the local chain today those are 0.25%, 1.00% and 0%, so a curve trade costs 1.25% in all.
The Platform Fee goes into one LaunchLab vault per Quote Asset, which the Fee Collector later claims into the Operations Wallet.
The Creator Fee is 0, so nothing is ever paid into a Creator's LaunchLab vault; every trade must still name that vault, and the first trade that names it pays its rent.
A referred curve trade pays a fourth fee, the referral share fee, on top (see [Referrals and the referral share fee](referrals.md)).
After Graduation the coin trades in a Raydium CPMM pool and a trader pays two fees: the pool's trade fee (0.25%) and the pool's creator fee (1% with the config the local chain and the mainnet runbook use), 1.25% in all.
The platform is every graduated pool's creator, so the pool creator fee is the Platform Fee after Graduation; Raydium keeps a share of it at collection (5% of the fee on that config), so 0.95% of a pool trade arrives.
The pool's liquidity is locked with the platform holding its Fee Key, so the liquidity providers' share of the 0.25% trade fee (84% of it, 0.21% of the trade) also reaches the platform; Raydium keeps the rest (0.04%).
That is the settled "pays 1.25%, the platform collects about 1.16%".
The pool creator fee is taken in the Quote Asset on buys and on sells (the launch shape pins the CPMM creator fee to the quote side); the pool trade fee is taken in the asset going in.
Every quote (`GET /v1/launches/:mint/quote`) and every prepared trade carries the fee amounts (`fees`) and their rates (`feeBps`), read from the chain for that curve or pool at that moment.
`GET /v1/platform` returns the platform-wide figures: `platformFeeBps`, `creatorFeeBps`, `poolCreatorFeeBps`, `poolCreatorFeeShareBps`, `raydiumFee` (`curveBps`, `poolBps`, `poolLpShareBps`), `creatorForward` (`shareBps`, `curveBps`, `poolBps`, `minLamports`, `ladder`), `budgetTable`, `referralShareBps`, `graduationFeeLamports`, `solRoute`, `solRouteToleranceBps` and `evm`.
Those platform-wide figures are served from the `platform_settings` table, which holds the fees as last read from the chain; the chain is asked directly only when a figure has never been recorded.
The Fees page (`/fees`) is one table, thirteen rows on LaunchLab and fourteen on Meteora, every Solana figure in it read from `GET /v1/platform` as the page is rendered, then one card per EVM chain the visitor is shown, the Creator Ladder, and the Budget Table with the Volume Rebates' terms.
Every other page says what a fee is for in words and links to `/fees` ("Every fee, explained"); the trade panel shows one "Fees" line as an amount, never a rate.
A change to the Platform Fee or the Creator Fee is announced ahead (a banner on every page plus `/announcements`), then applied on-chain by the cold admin key; it reaches every live curve at once.
On an EVM chain the same endpoint and page report that chain's figures, read from its contracts: the factory's `platformFeeBps` (1.00%, for the coin's life), no Graduation Fee, the Referrer Fee's cap range across Listings, the tax rates, the Opening Fee and Uniswap's protocol fee on the chain's Stoker pools.
A chain that cannot be read is listed with `figures: null` and the page shows its name and no figure.

### On Meteora (ADR 0031, #12)

A coin on Meteora pays one fee on its curve, the flat rate its DBC config carries, taken in the Quote Asset inside the trade.
The configs are built with 1.25% (the owner's verdict of 2026-12-17, #84), and DBC divides it itself: a fifth is Meteora's, 0.25% of the trade, and four fifths are the platform's, which is the Platform Fee there, 1.00% of the trade.
So a trader pays 1.25%, before and after Graduation, as on LaunchLab, and the platform collects 1.00% on both.
Nothing is paid to the Creator on chain: the config's `creator_trading_fee_percentage` is 0, as LaunchLab's Creator Fee is.
After Graduation the coin trades in a DAMM v2 pool whose fee is the config's too, 1.25%, a fifth of it Meteora's.
The rest, 1.00% of the trade, is what the pool's positions can claim, and the pool's whole liquidity is one locked position the platform holds, so the platform collects it.
There is no second stream after Graduation: what LaunchLab splits into a pool creator fee and a Fee Key's LP fees is one claim here.
Meteora keeps three more things, none of them a trade's fee: 0.2% of the liquidity a Graduation moves into the pool (both sides), a fifth of what a curve raised above its Graduation Target (a raw unit of rounding on our configs), and on a taxed coin the tax rate's share of the raise, because the coins sent to the pool pay the coin's own tax and the Quote Asset left unpaired stays with the program.
A referred curve trade pays its referrer out of Meteora's part, never on top (see [Referrals](referrals.md)).
`GET /v1/platform` states all of it twice: under the contract's oldest names, which each venue fills with its own figures (`platformFeeBps` 100, `raydiumFee.curveBps` 25, `poolCreatorFeeBps` 100, `raydiumFee.poolBps` 25 on Meteora), and as `feeModel`, in words no venue owns: what a trader pays, the venue's part and the platform's for the curve and for the pool, the referral and who gives it up, and what the venue keeps beside its part of each trade.
The figures are those of the venue new coins launch on (`LAUNCH_VENUE`); a coin that launched on the other venue keeps that venue's fees, and its own trade quotes state them.
The Fees page draws a Meteora deployment's rows from `feeModel` alone (#18): the Platform Fee on the curve with what a trader pays in all, the on-chain Creator Fee of nothing, Meteora's curve fee as its share of the fee, the referral Meteora pays out of its own part, the Platform Fee in the pool and Meteora's pool fee, each taken in the Quote Asset on a buy and on a sell, and a row for what Meteora keeps at a Graduation.
The rows a trade pays are one function for each venue (`meteoraFees` and `launchlabFees`, chosen by `VENUE_FEES` in `apps/web/src/app/(terminal)/fees/page.tsx`), with the lines of the Creator Ladder and of the platform's share that name a venue's own fees; everything else on the page is shared.
On Meteora the page says a coin keeps the fees of the launch config it launched on for good and a change applies to the coins launched after it, where on LaunchLab the admin changes every live curve at once.
The Reward Liquidity's steps are read from their own list (`REWARD_LIQUIDITY_SHARES`), the Burn's and the Flywheel's rows follow the operator's budget destination (`destinations` on `GET /v1/burns`), and "every hour" and "at least a day ahead" come from the deployment's clocks (`schedule` on `GET /v1/platform`, [The site on Meteora](site-on-meteora.md)).

ADR 0031 first gave 1.00% for the curve, and the configs were built at it until #84; a dated note under its status says which figure holds.
No config had been made on a live chain by then, so nothing was migrated.
One made at the old figure would have needed a new config beside it, since a config is never changed, and the coins launched on it would have kept its 1.00% for good.

## The rule it follows

- ADR 0001 (`docs/adr/0001-fee-model.md`), superseded on 2026-10-02 by ADR 0007 and then by ADR 0009; what it says about who owns a graduated pool's fees on-chain still holds (the platform is `platform_cp_creator` and holds 100% of the Fee Keys).
- ADR 0009 (`docs/adr/0009-creator-earnings-off-chain.md`), accepted by the owner on 2026-10-08 (stoker#85): `fee_rate` 10000 and `creator_fee_rate` 0 in LaunchLab's 1e6 denominator, the Creator's share forwarded off-chain, and `GET /v1/platform` carrying the share "derived from the fees the chain has".
- Settled, "Referral share fee (stoker#21)": "The Platform Fee and Creator Fee shown anywhere come from the chain (`GET /v1/platform`), never a constant; a change is announced ahead (stoker#22) and applied by the cold admin key."
- Settled, "Fee figures in one place (owner, 2026-10-30)": `/fees` is the only page that shows a percentage or a rate, every one read from `GET /v1/platform` and `GET /v1/burns` at render.
- Settled, "After Graduation a trader pays 1.25% and the platform collects about 1.16% of it" (the 5% `creator_fee_share_rate` was found on 2026-10-25); the Creator's exact pool share starts at 0.475%, "said as about 0.5%" (owner's choice).
- ADR 0027 (`docs/adr/0027-evm-fees.md`), accepted by the owner on 2026-11-23 (stoker#235): on EVM 1.00% for life, a Referrer Fee on top, no Graduation Fee, Uniswap's protocol fee shown as Uniswap's.
- The owner's decisions: matching StonkFun's split (1.00% and 0%), the 1% CPMM config, "about 0.5%" as the wording, `/fees` as the one page with figures, and the three EVM choices of ADR 0027.
- An agent's calls: serving the figures from `platform_settings` rather than an RPC read per request, and letting SOL's GlobalConfig stand for every Quote Asset's Raydium curve fee on the Fees page (not found as an owner decision; it is a code comment in `apps/api/src/routes/operator.ts`).
- The share of the Platform Fee that is the Creator's (half, then the Creator Ladder), the Graduation Fee and the Budget Table have records of their own ([Creator Earnings](creator-earnings.md), [the Creator Ladder](creator-ladder.md), [the Graduation Fee](graduation-fee.md), [the Budget Table](budget-table.md)); this one covers what a trade pays and how the figures are shown.
- On Meteora, ADR 0031 (Solana on Meteora, accepted by the owner on 2026-12-09, not built): the Creator Fee on-chain stays 0, Meteora keeps 20% of every trading fee, and `/fees` stays the only page with a percentage, every figure read from the chain's configs.
  Issues #12 (the API's figures) and #18 (the page) of this repository move this record when they move the code.

## Settings

| Setting | Home | Value today | Who changes it |
| --- | --- | --- | --- |
| Platform Fee on the curve | The LaunchLab `PlatformConfig` account, field `fee_rate` (1e6 denominator) | Local chain: 10000 (1.00%), set by `bootstrapPlatform` in `tools/localnet/src/index.ts` (`feeRate: new BN(10_000)`). This project has no PlatformConfig on devnet or mainnet (`PLATFORM_CONFIG` is "" in `apps/api/wrangler.jsonc`). | The cold admin key (`PLATFORM_ADMIN`), through an announced fee change |
| Creator Fee on the curve | `PlatformConfig.creator_fee_rate` | Local chain: 0, `creatorFeeRate: new BN(0)` in `bootstrapPlatform` in `tools/localnet/src/index.ts` | The cold admin key, same flow |
| Default rates of a new PlatformConfig | `DEFAULT_PLATFORM_FEE_BPS` and `DEFAULT_CREATOR_FEE_BPS` in `tools/mainnet/platform-config.ts` (flags `--platform-fee-bps`, `--creator-fee-bps`) | 100 and 0 | Whoever runs the tool; a code edit for the default |
| Raydium's curve fee | Each Quote Asset's LaunchLab `GlobalConfig`, field `trade_fee_rate`; the Fees page shows SOL's | 2500 (0.25%) in the local chain's template fixture (devnet's SOL GlobalConfig) | Raydium only |
| Which CPMM config graduated pools use | `PlatformConfig.cpswap_config`, set at creation | Local chain: `CPSWAP_CONFIG` = `DHHEU8YC277qyBsc3hjZsHkQY1zdDhzumBZdErv6qEes` (the data of mainnet index 11) in `tools/localnet/src/index.ts`. Mainnet runbook: `CRRS5ieQmBrZjWhcj99JuGrT5tyuWDaGAXLXLFjbAtjQ`. | The cold admin key; the code only sets it at creation (see How to change it) |
| Pool creator fee (the Platform Fee after Graduation) | That CPMM `AmmConfig`, field `creator_fee_rate` | 10000 (1%) on the local chain's fixture; 2500 (0.25%) on devnet's index 0 config `5MxLgy9oPdTC3YgkiePHqr3EoCRD9uLVYRQS2ANAs7wy` | Raydium only (we pick the config, not its values) |
| Raydium's share of the pool creator fee | `AmmConfig.creator_fee_share_rate` | 50000 (5% of the fee) on the local fixture; 0 on devnet's index 0 config | Raydium only |
| Pool trade fee | `AmmConfig.trade_fee_rate` | 2500 (0.25%) on both fixtures | Raydium only |
| Liquidity providers' share of the pool trade fee | Derived: 10000 bps less `AmmConfig.protocol_fee_rate` and `fund_fee_rate` | 8400 bps (rates 120000 and 40000 on both fixtures) | Raydium only |
| Who is a graduated pool's creator | `PlatformConfig.platform_cp_creator` | The operations wallet (`PlatformCPCreator` update in `bootstrapPlatform` and in `platformConfigInstructions`) | The cold admin key |
| Fee Key split | `PlatformConfig` `platform_scale` / `creator_scale` / `burn_scale`, written as a literal in `createPlatformConfigIx` | 1000000 / 0 / 0 (`migrate_nft_info` in `createPlatformConfigIx` in `packages/chain/src/instructions.ts`) | The cold admin key (`AllInfo` update); a code edit for new configs |
| Which side the pool creator fee is taken on | `LAUNCH_SHAPE.ammFeeOn` in `packages/chain/src/shape.ts`, pinned by the curve rules | `"QuoteToken"` | A code edit plus new curve rules; never for a coin already launched |
| `PLATFORM_CONFIG`, `PLATFORM_ADMIN` | Environment (`apps/api/src/env.ts`), vars in `apps/api/wrangler.jsonc` | "" in both the default vars and `env.devnet`; a dev stack passes them from the local chain's `state.json` (written under the ignored `.ledger` folder of `tools/localnet`); the test stack sets them in `tools/stack/src/index.ts` | The owner (deploy config) |
| `FEE_CHANGE_LEAD_SECONDS` | Environment, default `FEE_CHANGE_LEAD_DEFAULT_SECONDS` in `apps/api/src/env.ts` | Default 86400; `apps/api/wrangler.jsonc` 86400 in both blocks; test stack 3; refused under 3600 on mainnet | The owner (deploy config) |
| Largest rate an announcement may name | `FEE_BPS_MAX` in `packages/contract/src/operator.ts` | 10000 | A code edit |
| The cached copy of the fees | Table `platform_settings`, seven keys listed in `FEE_SETTINGS` (`apps/api/src/routes/operator.ts`) | Written by the Quote Registry refresh on its cron and by the Indexer when it sees `update_platform_config` | Nobody by hand; it mirrors the chain |
| Percentage format on the site | `pct` in `apps/web/src/lib/fees.ts` | At most three decimals, trailing zeros dropped | A code edit |
| Swap page fee (Jupiter's referral fee to the platform) | Build-time env `NEXT_PUBLIC_JUPITER_REFERRAL` and `NEXT_PUBLIC_JUPITER_REFERRAL_FEE_BPS`, read in `apps/web/src/lib/jupiterReferral.ts` | Account unset (""), fee 50 bps clamped to 50..255 | The owner, at web build time |
| Jupiter's cut of that fee | Constant `JUPITER_REFERRAL_KEEP_BPS` in `apps/web/src/lib/jupiterReferral.ts` | 2000 (a fifth) | A code edit; it is Jupiter's rule, not read from anywhere |
| EVM Platform Fee | `StokerFactory.platformFeeBps`, immutable, bounded 1..1000 in the constructor; copied into each Launch's terms | 100 in `contracts/script/config/robinhood.json`, `contracts/script/config/robinhood-testnet.json` and `contracts/script/config/decided.json`; 100 on the test stack (`PLATFORM_FEE_BPS` in `tools/stack/src/evm.ts`) | Only a new factory deployment; never for a launched coin |
| EVM fee figures cache | `FEES_MS` in `apps/api/src/evm/site.ts` | 30000 ms in the Worker's memory | A code edit |

Figures the same endpoint and page carry, each with its home in another record: `CREATOR_SHARE_BPS` (5000, `apps/api/src/fees/creatorShares.ts`), the Creator Ladder version, `GRADUATION_FEE_LAMPORTS`, `CREATOR_FORWARD_MIN_LAMPORTS`, the Budget Table version, `ROUTE_TOLERANCE_BPS`.

On Meteora:

| Setting | Home | Value today | Who changes it |
| --- | --- | --- | --- |
| A trader's fee on the curve | `METEORA_FEES.curveBps` in `packages/chain/src/meteora/config.ts`, written into every config `buildConfig` makes; read back from the config's account (`poolFees.baseFee.cliffFeeNumerator`) | `125` (1.25%) | A code change, for configs made after it (see "How to change it"); coins already launched keep the fee of their config for good |
| A trader's fee after Graduation | `METEORA_FEES.graduatedPoolBps` in the same file, the config's `migratedPoolFeeBps` | `125` (1.25%) | The same |
| The Creator Fee on chain | `METEORA_FEES.creatorTradingFeePercentage` in the same file | `0` | The same; ADR 0009 says it stays 0 |
| Meteora's shares | `METEORA_SHARES` in `packages/chain/src/meteora/fees.ts`, from the constants the DBC SDK carries (`PROTOCOL_FEE_PERCENT`, `HOST_FEE_PERCENT`, `PROTOCOL_LIQUIDITY_MIGRATION_FEE_BPS`, `PARTNER_AND_CREATOR_SURPLUS_SHARE`); a graduated pool's own share is in its account (`poolFees.protocolFeePercent`) | A fifth of every fee, a fifth of that to a referrer, 0.2% of the graduated liquidity, a fifth of a surplus | Meteora, by a program upgrade; an SDK update then carries the new figure |
| The figures as last read | `platform_settings` rows named in `FEE_SETTINGS` in `apps/api/src/routes/operator.ts`, six of them added by #12 (`venue_fee_share_bps`, `graduation_liquidity_fee_bps`, `graduation_surplus_share_bps`, `taxed_raise_share`, `referral_bps`, `referral_paid_by`) | Written by the Quote Registry refresh on every run | Nobody: a cache of the chain's figures; a database that lacks a row reads the chain again |

## Where the code lives

- There is no single owning module; the feature is two read paths over the same on-chain accounts.

- The display path (platform-wide figures): `apps/api/src/routes/operator.ts`.
  - `platformFees(db, cfg)` serves the seven figures from `platform_settings`, falling back to the chain once.
  - `feesOnChain` (not exported) asks the venue of new launches (`Venue.platformFees`, #21); LaunchLab's, in `apps/api/src/venues/launchlab/platform.ts`, reads the PlatformConfig, the `AmmConfig` it names and SOL's `GlobalConfig`.
  - `refreshPlatformFees(db, cfg, connection)` and `recordPlatformFees(db, fees)` write the cache.
  - `FEE_SETTINGS` names the seven keys.
- The per-trade path (what a trade actually pays): `packages/chain/src/trade.ts` (`loadFeeRates`, `loadCurve`), `packages/chain/src/curve.ts` (`quoteTrade`, `quoteBuyExactOut`, types `FeeRates`, `TradeFees`), `packages/chain/src/cpmm.ts` (`loadPool`, `poolSwap`, `quotePoolTrade`, type `PoolFeeRates`).
- Setting the rates on chain: `packages/chain/src/instructions.ts` (`createPlatformConfigIx`, `updatePlatformConfigIx`, types `PlatformSettings`, `PlatformConfigInfo`, `PlatformConfigUpdate`), `tools/localnet/src/index.ts` (`bootstrapPlatform`), `tools/mainnet/platform-config.ts` (`platformConfigInstructions`, `buildPlatformConfigTransaction`, `decodePlatformConfig`, `checkPlatformConfig`), `tools/mainnet/fee-change.ts` (`announceFeeChange` and the apply step).
- Endpoints: `GET /v1/platform` in `apps/api/src/index.ts`; `GET /v1/launches/:mint/quote` and `POST /v1/trades/prepare` in `apps/api/src/routes/trades.ts`; `GET /v1/announcements`, `POST /v1/operator/fees/announce`, `POST /v1/operator/fees/prepare` and `GET /v1/operator/overview` in `apps/api/src/routes/operator.ts`.
- Jobs: the Quote Registry refresh (`refreshQuoteRegistry` in `apps/api/src/quotes/registry.ts`) calls `refreshPlatformFees` first on every run; the Indexer (`indexPlatformFees` in `apps/api/src/indexer.ts`) records a fee change as it lands and marks its announcement applied; the decoder emits `platform_config_updated` in `packages/chain/src/decode.ts`.
- Tables (`packages/db/src/schema.ts`): `platform_settings`, `fee_announcements`, and the per-trade columns `trades.protocol_fee`, `trades.platform_fee`, `trades.creator_fee`.
- Contract: `PlatformInfo` in `packages/contract/src/index.ts`; `TradeFees`, `TradeFeeRates`, `TradeQuote` in `packages/contract/src/trades.ts`; `AnnounceFeeChange`, `FeeAnnouncement`, `FEE_BPS_MAX` in `packages/contract/src/operator.ts`; `EvmChainFees` in `packages/contract/src/evmSite.ts`.
- Web: `apps/web/src/app/(terminal)/fees/page.tsx` (the page, with `EvmChainFeesCard`), `apps/web/src/lib/fees.ts` (`pct`, `graduationFeeSol`, `creatorShareOf`), `apps/web/src/lib/ladder.ts` (`poolBpsAt`), `apps/web/src/lib/jupiterReferral.ts`, `apps/web/src/components/TradePanel.tsx` (the one Fees line), `apps/web/src/components/FeeChangeBanner.tsx` (rendered from `apps/web/src/app/layout.tsx`), `apps/web/src/app/(terminal)/announcements/page.tsx`, `apps/web/src/components/OperatorView.tsx`, `apps/web/src/app/(terminal)/api/reference.tsx` (the `GET /platform` entry).
- EVM: `evmPlatformFees` and `readFees` in `apps/api/src/evm/site.ts`; the per-trade fee arithmetic in `packages/evm/src/fees.ts`; the rate itself in `contracts/src/StokerFactory.sol` and `contracts/src/StokerHook.sol`.

On Meteora (#12):

- `packages/chain/src/meteora/fees.ts`: `curveFeeBps` and `graduatedPoolFeeBps` divide a rate into the trader's whole, Meteora's part, the platform's and a referrer's; `METEORA_SHARES` is what Meteora keeps beside a trade's fee.
- `apps/api/src/venues/meteora/platform.ts`: `platformFees` reads the figures from the config the next standard coin paired with SOL launches on (`nextConfig`, `docs/features/config-registry.md`), or from what that config will be built with until a launch makes it: the first one ever, or the first since a fee changed.
- `apps/api/src/fees/model.ts`: `feeModel`, the one function that turns either venue's figures into the contract's `FeeModel` (`packages/contract/src/index.ts`).
- `apps/api/src/venues/meteora/market.ts`: a quote's `feeBps` and `fees` come from the coin's own config, and after Graduation from its pool's account.

## What guards it

- A curve buy charges exactly the fees shown, Raydium 0.25% plus the chain's Platform Fee and Creator Fee, 1.25% in all: `tests/backend/src/trade.test.ts`, "charges exactly the fees shown before signing: 0.25% to Raydium, and the Platform Fee and Creator Fee the chain has".
  It compares the quote's `feeBps` and `fees` with the rates from `GET /v1/platform`, asserts `25 + platform + creator` is 125, and checks the on-chain deltas of Raydium's counter and both fee vaults equal the quoted fees.
- A curve sell pays out less exactly the quoted fees: `tests/backend/src/trade.test.ts`, "pays out SOL less exactly the fees shown before signing" (vault deltas equal the quote; total fees are 1.25% of gross proceeds).
- A pool buy pays the pool fee and the platform's pool creator fee as quoted: `tests/backend/src/graduation.test.ts`, "buys in the CPMM pool at exactly the quote, paying the pool fee and the platform's pool creator fee" (asserts `feeBps` is `{ raydium: 25, platform: 100, creator: 0 }` and that the pool's creator fee counter grew by `fees.platform`).
- A pool sell takes the trade fee in coins and the creator fee in SOL: `tests/backend/src/graduation.test.ts`, "sells in the CPMM pool at exactly the quote, the pool fee taken in coins and the creator fee in SOL".
- `GET /v1/platform` derives `creatorForward` and `poolCreatorFeeShareBps` from the chain: `tests/backend/src/creator-forward.test.ts`, "tells every client what the platform forwards, from the fees the chain has" (decodes the `AmmConfig` itself and compares).
- A fee change cannot be prepared early, changes the PlatformConfig once the admin signs, and `GET /v1/platform` follows it once the Indexer sees it: `tests/backend/src/operator.test.ts`, "can't be prepared before the announced time, and after it builds the admin's transaction which changes the fees".
- The go-live tool does the same end to end: `tests/backend/src/mainnet-tools.test.ts`, "announces a fee change as the operator and, once it is due, applies it with the admin keypair".
- A PlatformConfig is created with 100 and 0, every Fee Key right to the platform and the chosen CPMM config: `tests/backend/src/mainnet-tools.test.ts`, "builds the creation transaction unsigned for the admin, which lands and decodes as expected" and "decodes the platform's own PlatformConfig as bootstrapPlatform created it".
- The Fees page shows the API's figures: `tests/ui/src/pages.spec.ts`, "the Fees page lists every fee from the platform facts, and the landing's footer leads to it" (on a stack that launches on Meteora since #18: fourteen rows by name, every figure of `feeModel` and each part adding up to what a trader pays, the referral paid by the venue, what Meteora keeps at a Graduation, the two taxes' steps from their own lists, the Graduation Fee, the Budget Table rows, the ladder tiers and the clocks' words, each compared with `GET /v1/platform`, and no word of Raydium on the page).
- The Fees page's look: `tests/ui/src/visual.spec.ts`, "fees page" (pixel baseline, the `time` element masked).
- The trade panel shows one Fees line and no rate: `tests/ui/src/trading.spec.ts`, "a trader buys, then sells half, and sees both in the history and the chart" (asserts the quote has no "Platform fee" or "Raydium 0." row and no "Creator fee" text, and the "Every fee, explained" link goes to `/fees`).
- EVM figures on `GET /v1/platform` equal the contracts': `tests/backend/src/evm-site.test.ts`, "/v1/platform carries each EVM chain's fees as its contracts have them, and none for a site that names no EVM chain" (skips by name without a fork).
- The EVM section of `/fees` shows only API figures, and no other page shows an EVM fee figure: `tests/ui/src/evmSite.spec.ts`, "/fees has the chain's section with only the figures GET /v1/platform read from the chain, and its unaudited statement" and "no page but /fees shows a fee figure for the chain: the coin's page, the board, the contracts page and the asset's page".
- `raydiumFee.curveBps`, `raydiumFee.poolBps` and `raydiumFee.poolLpShareBps` on `GET /v1/platform`, and the three Fees page rows drawn from them: not tested (no test file names `raydiumFee`).
- "No page but `/fees` shows a percentage" for Solana pages in general: not tested (only the trade panel's rows and the EVM figures are checked).
- The `platform_settings` cache following a change Raydium makes to a config, or the five-minute refresh itself: not tested.
- `FEE_CHANGE_LEAD_SECONDS` refused under an hour on mainnet: not tested (`tests/backend/src/config.test.ts` has no case for it).
- The Swap page's fee actually charged by Jupiter's widget: not tested (the UI test only expects the literal "0.5% of every swap").

On Meteora (#12), `tests/backend/src/meteora-fees.test.ts`, "the fee model the read API states for Meteora": `feeModel` and the oldest names equal the figures of the config account on the chain and the SDK's constants, the parts add up to what a trader pays, and the First Buy's own event shows the program took exactly that fee with a fifth of it Meteora's.
The same file's "charges a trader 1.25% of a curve buy, as on LaunchLab, and leaves the platform 1.00% of it to claim (the owner's verdict, #84)" reads both from the curve's own account after a buy: what stayed out of the reserve, and what the fee claimer can claim.
The same file's Graduation test holds a pool trade's two parts to the quote and the pool account's `protocolFeePercent` to the stated share, and its surplus test holds the platform's part of a surplus to the SDK's own figure.
`tests/backend/src/meteora-tracer.test.ts` holds a curve trade's and a pool trade's fee to the quote, to the lamport.
Not tested: the 0.2% of the graduated liquidity and the taxed coin's share of the raise are stated from the SDK's constant and the spike's devnet measurement (`spike/meteora-dbc-devnet/README.md`), and no test reads them back from a Graduation; #14 graduates the first taxed coin through the API.
The Fees page's rows on a Meteora deployment are held by the UI test above since #18; its LaunchLab rows are no longer drawn by any test, since the UI suite's stack launches on Meteora, and leave with LaunchLab (#19).
`tests/ui/src/pages.spec.ts`, "the risk and terms pages state no rate and link to the Fees page, and the three legal pages carry one date", and the `/api` test of the same file hold the rule that a rate is the Fees page's alone on the pages that used to state one.

## How to change it

- Change the Platform Fee or Creator Fee on the curve (no code change):
  1. Announce: `POST /v1/operator/fees/announce` with `platformFeeBps`, `creatorFeeBps` and an `effectiveAt` at least `FEE_CHANGE_LEAD_SECONDS` ahead (or `tools/mainnet/fee-change.ts`).
  2. After `effectiveAt`, `POST /v1/operator/fees/prepare` returns the unsigned `update_platform_config` (`AllInfo`) transaction; the cold admin key signs and sends it.
  3. The Indexer sees it land, writes the two rates to `platform_settings` and marks the announcement applied; `/fees`, quotes and the banner follow.
  It applies to every live curve at once, so it cannot be scoped to new coins.
  The Creator's `curveBps` on `GET /v1/platform` moves with it because it is derived.
  If the total stops being 1.25%, `tests/backend/src/trade.test.ts`, "charges exactly the fees shown before signing: 0.25% to Raydium, and the Platform Fee and Creator Fee the chain has" (`toBe(125)`), fails by design and the "1.25%" wording in the docs and tests below must be revisited.
- Change the rates a new PlatformConfig starts with: the two flags of `tools/mainnet/platform-config.ts`, and the literal in `bootstrapPlatform` for the local chain (keep the two equal).
- Change the fee after Graduation: it is whatever the `AmmConfig` named by `PlatformConfig.cpswap_config` says, and Raydium owns that account.
  The only lever is naming a different config.
  LaunchLab's IDL lists a `CpSwapConfig` variant of `update_platform_config`, but `PlatformConfigUpdate` in `packages/chain/src/instructions.ts` does not build it and nothing tests it; add the variant and prove it on the local chain first.
  A pool that has already graduated keeps the config it was created with.
- Change the announcement lead: `FEE_CHANGE_LEAD_SECONDS` in the wrangler vars; under 3600 is refused on mainnet.
- Add, remove or reword a row on `/fees`: edit `rows` in `apps/web/src/app/(terminal)/fees/page.tsx`, the row count (13) in `tests/ui/src/pages.spec.ts`, and the `fees.png` baselines (`pnpm test:ui --update-snapshots=changed`, then a plain run).
- Add a figure to `GET /v1/platform`: `PlatformInfo` in `packages/contract/src/index.ts`, the handler in `apps/api/src/index.ts`, and the `GET /platform` paragraph in `apps/web/src/app/(terminal)/api/reference.tsx`.
- Add a figure read from the chain: one more key in `FEE_SETTINGS`, in `PlatformFees` (`apps/api/src/venues/venue.ts`), in each venue's `platformFees`, in the route's `platformFees` (the all-present check and the positional destructuring) and in `recordPlatformFees`; a missing key makes `platformFees` fall back to an RPC read on every request until recorded.
- Turn the Swap page's fee on: build the web with `NEXT_PUBLIC_JUPITER_REFERRAL` set (runbook section 13).
- What depends on this feature: Creator Earnings and the Creator Forward (half of `trades.platform_fee`), the Fee Collector, the Volume Rebates (by Platform Fee paid), the Budget Table (the Platform Net), the launch form's First Buy quote, and every client of `feeBps` on a quote.
- What cannot be changed: a PlatformConfig's admin and address; the config of a pool already graduated; the fee amounts already written on `trades` rows; a `fee_announcements` row once applied; an EVM factory's `platformFeeBps` and the terms of a coin already launched there.
- Hazards worth knowing first:
  - Two read paths: `/fees` reads the `platform_settings` cache while quotes read the chain, so after a change the page can lag a quote until the Indexer or the next Quote Registry run records it.
  - The Fees page's "Raydium's curve fee" is SOL's `GlobalConfig.trade_fee_rate`; a Quote Asset whose GlobalConfig differed would be quoted correctly and shown wrongly.
  - Every curve trade must name the platform and creator fee vaults or fail with 6018 (`docs/agents/traps/chain.md`).
  - `AllInfo` checks the CPMM config against a remaining account, 6016 without it (`updatePlatformConfigIx`).
  - LaunchLab checks slippage against the wallet-side figure after transfer fees, 6004 otherwise (settled, "Slippage").
  - The deployed CPMM's `collect_creator_fee` wants the `creator_fee_share` PDA last or fails with 3005 (`docs/agents/traps/chain.md`).
  - `apps/web` must stay a pure client of the API (ADR 0003): the page never reads the chain itself.

On Meteora:

- The curve's or the pool's fee: change `METEORA_FEES` in `packages/chain/src/meteora/config.ts` and nothing else.
  Once deployed it reaches every pairing at its next launch, one that already has a config included: the registry offers a config only while it is the one today's terms make, so that launch makes a new config at the new fee, for its rent, and the old one keeps its row (#90, `docs/features/config-registry.md`).
  A config on chain is never changed, so a coin already launched keeps its config's fee for good: its quotes state it, its trades pay it, and the pool it graduates into carries its config's pool fee.
  `GET /v1/platform` and `/fees` state the new figure from the first Quote Registry refresh after the deploy, within five minutes; `POST /v1/operator/jobs/quote-registry` runs one at once.
  A launch prepared before the deploy lands at the old fee if its Creator had signed it, and is refused, "Start a new launch.", if it is prepared again.
  The tests that name the rate, and change with it: `tests/backend/src/meteora-tracer.test.ts` (the venue's and the platform's part, and a sell's whole fee), `tests/backend/src/meteora-fees.test.ts`, "charges a trader 1.25% of a curve buy, as on LaunchLab, and leaves the platform 1.00% of it to claim (the owner's verdict, #84)", and `packages/chain/test/meteora/config.test.ts`; every other Meteora file reads it from the config or from `GET /v1/platform`.
  Then run `packages/chain/test/fixtures/simulate-configs.ts` again, so the recorded answers of devnet's program are for the new configs, and shoot the UI baselines again: `/fees` shows the figure, and every price, chart and position after a trade moves with it.
- Meteora's own shares cannot be changed by us; if Meteora changes one, the SDK update that carries it changes `METEORA_SHARES`, and the fee tests fail until the figures agree with what the programs pay.
- `tests/backend/src/meteora-config-change.test.ts` runs such a change end to end, from a fee of 1.00% to today's and back; its earlier fee is `EARLIER_CURVE_BPS` in `tests/backend/src/fixtures/earlier-terms/terms.ts`, which must differ from `METEORA_FEES.curveBps`.
- A reader of the API should take `feeModel`; the site's Meteora rows read nothing else since #18, and the oldest names stay for its LaunchLab rows until LaunchLab leaves (#19).

### Repeated figures (hazards)

- The 1.00% / 0% split as a literal, three homes: `bootstrapPlatform` in `tools/localnet/src/index.ts` `feeRate: new BN(10_000)` and `creatorFeeRate: new BN(0)`; `tools/mainnet/platform-config.ts` `DEFAULT_PLATFORM_FEE_BPS = 100` and `DEFAULT_CREATOR_FEE_BPS = 0`; `docs/runbooks/mainnet.md`, under "2. Create the mainnet PlatformConfig (cold admin key)", `feeRate: 10000, creatorFeeRate: 0`.
- The same split asserted as literals in a test: `tests/backend/src/mainnet-tools.test.ts`, "builds the creation transaction unsigned for the admin, which lands and decodes as expected" `platformFeeBps: 100, creatorFeeBps: 0, feeRate: 10_000, creatorFeeRate: 0` and "decodes the platform's own PlatformConfig as bootstrapPlatform created it" `platformFeeBps: 100, creatorFeeBps: 0`.
- Raydium's 0.25% curve fee as a literal: `tests/backend/src/trade.test.ts`, "charges exactly the fees shown before signing: 0.25% to Raydium, and the Platform Fee and Creator Fee the chain has" `raydium: 25`, `raydium: "250000"`, `toBe(125)`; `tests/backend/src/pay-with-sol.test.ts`, "swaps exactly the SOL, spends the least USDC the swap may deliver, and leaves the rest of it in the trader's wallet" `feeBps: 25`.
- The pool's rates as literals: `tests/backend/src/graduation.test.ts`, "buys in the CPMM pool at exactly the quote, paying the pool fee and the platform's pool creator fee" `{ raydium: 25, platform: 100, creator: 0 }` and `{ raydium: "250000", platform: "1000000", creator: "0" }` (again in "works the same for a coin whose mint sorts before SOL, which puts the coin first in the pool"); "sells in the CPMM pool at exactly the quote, the pool fee taken in coins and the creator fee in SOL" `2500n`.
- The Fee Key split as a literal: `createPlatformConfigIx` in `packages/chain/src/instructions.ts` `platform_scale: new BN(1_000_000), creator_scale: new BN(0), burn_scale: new BN(0)`; asserted again in `tests/backend/src/mainnet-tools.test.ts`, "builds the creation transaction unsigned for the admin, which lands and decodes as expected" (`migrateNftInfo`).
- The rate-to-bps conversion, written five times until #21 gathered the API's four: `bps` and `toBps` in `apps/api/src/venues/launchlab/rates.ts`, and `platformFeeBps` in `decodePlatformConfig` in `tools/mainnet/platform-config.ts`; the reverse, `rateOf` in `apps/api/src/venues/launchlab/rates.ts` and `toRate` in `tools/mainnet/platform-config.ts`.
- The Creator's pool share formula written three times: `poolBps` of `creatorForward` in the `/v1/platform` route of `apps/api/src/index.ts`, `poolBpsAt` in `apps/web/src/lib/ladder.ts`, `ofPoolTrade` in `tests/ui/src/pages.spec.ts`, "the Fees page lists every fee from the platform facts, and the landing's footer leads to it".
- The `pct` format written three times: `pct` in `apps/web/src/lib/fees.ts`, in `tests/ui/src/pages.spec.ts`, "the Fees page lists every fee from the platform facts, and the landing's footer leads to it", and in `tests/ui/src/evmSite.spec.ts`, "/fees has the chain's section with only the figures GET /v1/platform read from the chain, and its unaudited statement".
- "Half" as copy on `/fees`, where the figure beside it is read from the API but the word is not: `FeesPage` in `apps/web/src/app/(terminal)/fees/page.tsx`, the row "Platform Fee on the curve" ("Half of it" in its note, "half of it forwarded to the Creator" in its `receives`), the row "Pool creator fee" ("half of what arrives" in its note, "half or more of what arrives forwarded to the Creator" in its `receives`), the lead ("Half of what the platform collects") and the Creator Ladder's card ("half of what the platform collects on its trades"); `tests/ui/src/pages.spec.ts`, "the Fees page lists every fee from the platform facts, and the landing's footer leads to it" expects "Half of it".
  The same word is on the landing, the launch form, the coin page and `/creator` (listed in [Creator Earnings](creator-earnings.md); settled says the wording stays until the owner picks the ladder's pitch).
- Jupiter's fee: `JUPITER_REFERRAL_FEE_BPS` in `apps/web/src/lib/jupiterReferral.ts` default `"50"` and `JUPITER_REFERRAL_KEEP_BPS = 2_000`; the words "a fifth" in `FeesPage` in `apps/web/src/app/(terminal)/fees/page.tsx`, in the note and the `receives` of the row with `pct(JUPITER_REFERRAL_FEE_BPS)`; `tests/ui/src/pages.spec.ts`, "the Fees page lists every fee from the platform facts, and the landing's footer leads to it" `"0.5% of every swap"`; `docs/runbooks/mainnet.md`, under "13. The swap widget's referral account (owner)", "50 basis points (0.5%)".
- Figures in prose that the code reads from the chain: `CONTEXT.md` ("5% on mainnet"), `docs/agents/settled.md`, under "Fees and Creator Earnings", the bullet that starts "After Graduation a trader pays 1.25%" (1.25%, 1.16%, 95%, 84%, 0.04%, 0.475%), `docs/adr/0009-creator-earnings-off-chain.md`, `docs/runbooks/mainnet.md`, under "2. Create the mainnet PlatformConfig (cold admin key)", the step that starts "Pick the CPMM config graduated pools use", and the doc comments in `packages/contract/src/index.ts` ("1% on mainnet", "500 on mainnet's 1% config", "8400 on mainnet's config").
- EVM: `PLATFORM_FEE_BPS = 100` in `tools/stack/src/evm.ts` beside `"platformFeeBps": 100` in the three files under `contracts/script/config`; `tests/backend/src/evm-trade.test.ts`, "a Reward Launch's tax and a referrer's fee are quoted as the hook books them, the referrer credited in the swap" expects `platform: 100` of `sell.quote`.
- Searched for and not found: any percentage literal for a Solana trading fee in `apps/web/src` outside `/fees` and `/api` (searched `[0-9]%`, `feeBps`, `platformFeeBps`, `pct(`); any fee constant in `packages/contract/src` other than `FEE_BPS_MAX`.

### Docs and copy that disagree with the code

This record changed none of them, and each is named on issue #23 of this repository.

- ADR 0031's "Fees" says "A trader pays 1.00% on the curve and 1.25% after Graduation, as on stoker", where a curve trade on stoker pays 1.25% in all; the owner settled it at 1.25% on 2026-12-17, the configs carry that since #84, and a dated note under the ADR's status says so.
- `docs/adr/0027-evm-fees.md` says "On Solana a trader pays 1.00% before Graduation and 1.25% after"; the code and `tests/backend/src/trade.test.ts`, "charges exactly the fees shown before signing: 0.25% to Raydium, and the Platform Fee and Creator Fee the chain has" (`toBe(125)`), make it 1.25% on the curve too (1.00% is the Platform Fee alone), as ADR 0009 says.
- `docs/adr/0009-creator-earnings-off-chain.md` (Consequences) says the pool figure is "0.125% on the local chain, 0.5% on mainnet", and a dated note under its status (2026-12-10, issue #53 of this repository) corrects it: the local chain has carried the 1% config since 2026-10-25, and the exact figure with it is 0.475%.
- `docs/agents/traps/api-jobs.md`, under "The Ledger, the fees and the Burn", the bullet that starts "What a Creator earns after Graduation", said `creatorForward.poolBps` "is half the creator fee of the CPMM config"; corrected on 2026-12-10 (issue #53 of this repository), it says what the code does, which takes half of the fee less Raydium's share (`poolBps` of `creatorForward` in the `/v1/platform` route of `apps/api/src/index.ts`).
  The same bullet's second line ("the devnet rehearsal still reads") cites a rehearsal wording in `apps/web/src/lib/fees.ts` that is no longer there.
- The "Pool creator fee" row of `/fees` says it is paid in "the asset going into the pool: the Quote Asset on a buy, the coin on a sell" (its `asset` in `FeesPage` in `apps/web/src/app/(terminal)/fees/page.tsx`); the launch shape pins the CPMM creator fee to the quote side and the graduation sell test's title says "the creator fee in SOL".
- `tests/backend/src/graduation.test.ts`, in "sells in the CPMM pool at exactly the quote, the pool fee taken in coins and the creator fee in SOL", comments "0.25% of the SOL out goes to the pool's creator"; with the 1% config it is 1%.
- "`/fees` is the only page with a percentage": `/announcements`, the fee-change banner (every page while a change is pending) and `/operator` print the announced rates from the API, and `/api` prints two constants (see [Referrals](referrals.md)).
- The comment on `cpswapConfig` in `PlatformConfigArgs` in `tools/mainnet/platform-config.ts` said the CPMM config "fixes the post-Graduation Platform Fee for good"; the IDL has a `CpSwapConfig` update variant (unbuilt and untested here), so "for good" holds per graduated pool, not provably for the platform, and the comment says so since 2026-12-10 (issue #53 of this repository).
- `creatorShareOf` in `apps/web/src/lib/fees.ts` has no caller in `apps/web` (searched the repository).

## History

- 2026-09-27: curve trading with fee rates read from the chain (`loadFeeRates`), commit 8a2f9549 (no PR number in the log).
- 2026-09-28: the operator view and fee-change announcements (stoker#22), commit af3d90c3.
- 2026-10-01: `tools/mainnet/platform-config.ts`, PR stoker#36.
- 2026-10-02: ADR 0001 superseded by ADR 0007 (0.75% Platform Fee, 0.25% Creator Fee); built in PR stoker#56 on 2026-10-03.
- 2026-10-08: ADR 0009, 1.00% and 0%, the claim flow removed (stoker#85, PR stoker#87); `tools/mainnet/fee-change.ts` first appears in that commit.
- 2026-10-25: the launch summary and "the trader's whole fee, from the chain" (PR stoker#117): `poolCreatorFeeShareBps` and `raydiumFee` join `GET /v1/platform`, the local chain takes the data of mainnet's 1% CPMM config, and Raydium's 5% share of the pool creator fee is found.
- 2026-10-30: the owner's verdict that `/fees` alone shows fee figures; built as PR stoker#158, merged 2026-11-02 (the Fees page, `pct`, `apps/web/src/lib/jupiterReferral.ts`).
- 2026-11-09 and 2026-11-10: the Budget Table (stoker#187) and the Creator Ladder (stoker#188, PR stoker#192) add their sections to `/fees` and their objects to `GET /v1/platform`.
- 2026-11-12 to 2026-11-16: `/fees` gains the Volume Rebates' terms (PR stoker#198), the Reward Burn (PR stoker#207), the Reward Liquidity (PR stoker#217) and the Stoke Tax row (PR stoker#219).
- 2026-11-23: ADR 0027 accepted (stoker#235).
- 2026-11-29: each EVM chain's figures on `GET /v1/platform` (`evm`) and its card on `/fees` (stoker#256, PR stoker#307).
- 2026-12-10: this record written for issue #23 of this repository, from the code as copied at 2a3ec870: Solana on LaunchLab and CPMM, nothing of it moved to Meteora yet.
- 2026-12-10, #21: the fees are read from the chain through the venue (`docs/features/venue-seam.md`) and the API's rate conversions live in one file; every figure is unchanged.
- 2026-12-10, #12: the fee model on Meteora: the venue's figures under the oldest names, `feeModel` on `GET /v1/platform` with Meteora's shares, six more stored figures, and a test that holds them to the config and to what the programs took.
- 2026-12-17, #18: the Fees page's rows by venue from `feeModel`, with Meteora's part of each fee, the referral it pays itself and what it keeps at a Graduation; `/risk`, `/terms` and `/api` state no rate; `poolBpsAt` reads `creatorForward` alone.
- 2026-12-17, #84: the curve fee on Meteora is 1.25%, the owner's verdict: a trader pays what they pay on LaunchLab and the platform collects 1.00%; devnet's program was asked again about all 36 configs (simulated, nothing sent) and takes them.
- 2026-12-18, #90: a changed fee on Meteora reaches every pairing at its next launch, and the figures of `GET /v1/platform` are those of the config that launch uses.
