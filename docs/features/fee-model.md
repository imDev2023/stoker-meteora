# The fee model: the Platform Fee, the Creator Fee and the Fees page

- In one line: What a trader pays on the curve and after Graduation, what of it reaches the platform, the Creator Fee that is 0 on-chain, and the Fees page, the one page that states a rate.
- Venue: DBC and DAMM v2 (ADR 0031); on EVM chains the factory's and the hook's own fees (ADR 0027)

## What it does

A coin on its curve pays one fee, the flat rate its launch config carries, taken in the Quote Asset inside the trade: 1.25% of the trade.
DBC divides it itself: a fifth is Meteora's, 0.25% of the trade, and four fifths are the platform's, which is the Platform Fee, 1.00% of the trade.
After Graduation the coin trades in a DAMM v2 pool whose fee is the config's too, 1.25%, a fifth of it Meteora's.
The rest, 1.00% of the trade, is what the pool's positions can claim, and the pool's whole liquidity is one locked position the platform holds, so the platform collects it.
Both fees are taken in the Quote Asset, on a buy and on a sell.
Nothing is paid to the Creator on chain: the config's `creator_trading_fee_percentage` is 0, and the Creator's share is forwarded off chain (see [Creator Earnings](creator-earnings.md)).
A referred curve trade pays its referrer out of Meteora's part, never on top (see [Referrals](referrals.md)).
Meteora keeps three more things, none of them a trade's fee: 0.2% of the liquidity a Graduation moves into the pool (both sides), a fifth of what a curve raised above its Graduation Target (a raw unit of rounding on our configs), and on a taxed coin the tax rate's share of the raise, because the coins sent to the pool pay the coin's own tax and the Quote Asset left unpaired stays with the program.

Every quote (`GET /v1/launches/:mint/quote`) and every prepared trade carries the fee amounts (`fees`) and their rates (`feeBps`), read from the coin's own config, and after Graduation from its pool's account.
The field `raydium` of both is the published name of the venue's part: Meteora's on Solana.
`GET /v1/platform` states the model once, as `feeModel`, in words no venue owns: what a trader pays (`traderBps`), the venue's part (`venueBps`) and the platform's (`platformBps`) for the curve and for the pool, the Creator Fee on chain, the referral, and what the venue keeps beside its part of each trade (`venueKeeps`).
Its figures are those of the config the next standard coin paired with SOL launches on; a coin on an older config keeps that config's fees for good, and its own quotes state them.
They are served as last read from the chain, kept in `platform_settings`; the chain is asked directly only when none has been kept.

The Fees page (`/fees`) is one table of fourteen rows, every Solana figure in it read from `GET /v1/platform` as the page is rendered, then one card per EVM chain the visitor is shown, the Creator Ladder, and the Budget Table with the Volume Rebates' terms.
The rows a trade pays are drawn from `feeModel` alone: the Platform Fee on the curve with what a trader pays in all, the on-chain Creator Fee of nothing, Meteora's curve fee as its share of the fee, the referral Meteora pays, the Platform Fee in the pool, Meteora's pool fee, and what Meteora keeps at a Graduation.
The Burn's and the Flywheel's rows follow the operator's budget destination (`destinations` on `GET /v1/burns`), and how often a job runs comes from the deployment's clocks (`schedule` on `GET /v1/platform`).
Every other page says what a fee is for in words and links to `/fees` ("Every fee, explained"); the trade panel shows one "Fees" line as an amount, never a rate.

A change of the fees is for the coins launched after it, since a config on chain is never changed.
The operator announces the new figures ahead (a banner on every page plus `/announcements`), and releases the API with them when their time comes; no transaction makes the change.
Each announcement says where it stands, read against the fees new coins really launch with: `announced`, `due` (its time has come and new coins do not launch with it yet), `in_force`, or `replaced` by a later one or by other fees since.
The Quote Registry refresh records when an announced change was first in force (`fee_announcements.in_force_at`), so one that was made never reads as `due` again.
The banner speaks of a `due` change for a day (`DUE_BANNER_MS` in `apps/web/src/app/layout.tsx`), since after that it was delayed or dropped.

On an EVM chain the same endpoint and page report that chain's figures, read from its contracts: the factory's `platformFeeBps` (1.00%, for the coin's life), no Graduation Fee, the Referrer Fee's cap range across Listings, the tax rates, the Opening Fee and Uniswap's protocol fee on the chain's Stoker pools.
A chain that cannot be read is listed with `figures: null` and the page shows its name and no figure.

## The rule it follows

- ADR 0031 (`docs/adr/0031-solana-on-meteora-dbc-and-damm-v2.md`), accepted by the owner on 2026-12-09: traders pay 1.25% before and after Graduation, Meteora keeps 20% of every trading fee, the platform collects 1.00%, and there is no opening fee.
  Its "Fees" first gave 1.00% for the curve; the owner settled it at 1.25% on 2026-12-17 (#84), and a dated note under its status says so.
- ADR 0009 (`docs/adr/0009-creator-earnings-off-chain.md`), accepted by the owner on 2026-10-08 (stoker#85): the Creator Fee on chain is 0 and the Creator's share is forwarded off chain.
- Settled, "Fee figures in one place (owner, 2026-10-30)": `/fees` is the only page that shows a percentage or a rate, every one read from `GET /v1/platform` and `GET /v1/burns` at render.
- ADR 0027 (`docs/adr/0027-evm-fees.md`), accepted by the owner on 2026-11-23 (stoker#235): on EVM 1.00% for life, a Referrer Fee on top, no Graduation Fee, Uniswap's protocol fee shown as Uniswap's.
- An agent's calls: serving the figures from `platform_settings` rather than an RPC read per request, and letting the standard coin paired with SOL stand for every new launch, which holds because every config is made with the same fees.
- The share of the Platform Fee that is the Creator's (half, then the Creator Ladder), the Graduation Fee and the Budget Table have records of their own ([Creator Earnings](creator-earnings.md), [the Creator Ladder](creator-ladder.md), [the Graduation Fee](graduation-fee.md), [the Budget Table](budget-table.md)); this one covers what a trade pays and how the figures are shown.

## Settings

| Setting | Home | Value today | Who changes it |
| --- | --- | --- | --- |
| A trader's fee on the curve | `METEORA_FEES.curveBps` in `packages/chain/src/meteora/config.ts`, written into every config `buildConfig` makes; read back from the config's account (`poolFees.baseFee.cliffFeeNumerator`) | `125` (1.25%) | A code change, for configs made after it (see "How to change it") |
| A trader's fee after Graduation | `METEORA_FEES.graduatedPoolBps` in `packages/chain/src/meteora/config.ts`, the config's `migratedPoolFeeBps` | `125` (1.25%) | The same |
| The Creator Fee on chain | `METEORA_FEES.creatorTradingFeePercentage` in `packages/chain/src/meteora/config.ts` | `0` | The same; ADR 0009 says it stays 0 |
| Meteora's shares | `METEORA_SHARES` in `packages/chain/src/meteora/fees.ts`, from the constants the DBC SDK carries (`PROTOCOL_FEE_PERCENT`, `HOST_FEE_PERCENT`, `PROTOCOL_LIQUIDITY_MIGRATION_FEE_BPS`, `PARTNER_AND_CREATOR_SURPLUS_SHARE`); a graduated pool's own share is in its account (`poolFees.protocolFeePercent`) | A fifth of every fee, a fifth of that to a referrer, 0.2% of the graduated liquidity, a fifth of a surplus | Meteora, by a program upgrade; an SDK update then carries the new figure |
| The figures as last read | Table `platform_settings`, the one row `fee_model` (`SETTING` in `apps/api/src/fees/model.ts`) | Written by the Quote Registry refresh on every run | Nobody by hand: a cache of the chain's figures |
| `FEE_CHANGE_LEAD_SECONDS` | Environment, default `FEE_CHANGE_LEAD_DEFAULT_SECONDS` in `apps/api/src/env.ts` | Default 86400; `apps/api/wrangler.jsonc` 86400 in both blocks; test stack 3; refused under 3600 on mainnet | The owner (deploy config) |
| Largest rate an announcement may name | `AnnounceFeeChange` in `packages/contract/src/operator.ts` | 10000 for the curve and for the pool | A code edit |
| Percentage format on the site | `pct` in `apps/web/src/lib/fees.ts` | At most three decimals, trailing zeros dropped | A code edit |
| Swap page fee (Jupiter's referral fee to the platform) | Build-time env `NEXT_PUBLIC_JUPITER_REFERRAL` and `NEXT_PUBLIC_JUPITER_REFERRAL_FEE_BPS`, read in `apps/web/src/lib/jupiterReferral.ts` | Account unset (""), fee 50 bps clamped to 50..255 | The owner, at web build time |
| Jupiter's cut of that fee | Constant `JUPITER_REFERRAL_KEEP_BPS` in `apps/web/src/lib/jupiterReferral.ts` | 2000 (a fifth) | A code edit; it is Jupiter's rule, not read from anywhere |
| EVM Platform Fee | `StokerFactory.platformFeeBps`, immutable, bounded 1..1000 in the constructor; copied into each Launch's terms | 100 in `contracts/script/config/robinhood.json`, `contracts/script/config/robinhood-testnet.json` and `contracts/script/config/decided.json`; 100 on the test stack (`PLATFORM_FEE_BPS` in `tools/stack/src/evm.ts`) | Only a new factory deployment; never for a launched coin |
| EVM fee figures cache | `FEES_MS` in `apps/api/src/evm/site.ts` | 30000 ms in the Worker's memory | A code edit |

Figures the same endpoint and page carry, each with its home in another record: `CREATOR_SHARE_BPS` (5000, `apps/api/src/fees/creatorShares.ts`), the Creator Ladder version, `GRADUATION_FEE_LAMPORTS`, `CREATOR_FORWARD_MIN_LAMPORTS`, the Budget Table version, `ROUTE_TOLERANCE_BPS`.

## Where the code lives

- The figures: `packages/chain/src/meteora/fees.ts`, where `curveFeeBps` and `graduatedPoolFeeBps` divide a rate into the trader's whole, Meteora's part, the platform's and a referrer's, and `METEORA_SHARES` is what Meteora keeps beside a trade's fee.
- The display path (what `GET /v1/platform` states): `apps/api/src/fees/model.ts`.
  - `feeModel(db, cfg, operations)` serves the model as last kept, and asks the chain once when none is.
  - `refreshFeeModel` reads it through the venue (`Venue.feeModel`) and keeps it.
  - Meteora's side is `feeModel` in `apps/api/src/venues/meteora/platform.ts`: it reads the config the next standard coin paired with SOL launches on (`nextConfig`, [the config registry](config-registry.md)), or what that config will be built with until a launch makes it.
- The per-trade path (what a trade really pays): `tradeMarket` in `apps/api/src/venues/meteora/market.ts`, from the coin's own config, and after Graduation from its pool's account.
- Announcements: `apps/api/src/fees/announcements.ts` (`announcementRoutes`, `operatorFeeRoutes`), and the go-live script `tools/mainnet/fee-change.ts` (`announceFeeChange`, `listFeeChanges`), which calls the same API with the operator token and changes nothing on chain.
- Endpoints: `GET /v1/platform` in `apps/api/src/index.ts`; `GET /v1/launches/:mint/quote` and `POST /v1/trades/prepare` in `apps/api/src/routes/trades.ts`; `GET /v1/announcements` and `POST /v1/operator/fees/announce` in `apps/api/src/fees/announcements.ts`; `GET /v1/operator/overview` in `apps/api/src/routes/operator.ts`, which carries the model too.
- Job: the Quote Registry refresh (`refreshQuoteRegistry` in `apps/api/src/quotes/registry.ts`) calls `refreshFeeModel` first on every run.
- Tables (`packages/db/src/schema.ts`): `platform_settings`, `fee_announcements`, and the per-trade columns `trades.protocol_fee`, `trades.platform_fee`, `trades.creator_fee`.
- Contract: `FeeModel` and `PlatformInfo` in `packages/contract/src/index.ts`; `TradeFees`, `TradeFeeRates`, `TradeQuote` in `packages/contract/src/trades.ts`; `AnnounceFeeChange`, `FeeAnnouncement`, `FeeAnnouncementState` in `packages/contract/src/operator.ts`; `EvmChainFees` in `packages/contract/src/evmSite.ts`.
- Web: `apps/web/src/app/(terminal)/fees/page.tsx` (the page: `venueFees` draws the rows a trade pays, and `EvmChainFeesCard` an EVM chain's), `apps/web/src/lib/fees.ts` (`pct`, `graduationFeeSol`), `apps/web/src/lib/ladder.ts` (`poolBpsAt`), `apps/web/src/lib/venue.ts` (`siteVenue`, the venue's words), `apps/web/src/lib/jupiterReferral.ts`, `apps/web/src/components/TradePanel.tsx` (the one Fees line), `apps/web/src/components/FeeChangeBanner.tsx` (rendered from `apps/web/src/app/layout.tsx`), `apps/web/src/app/(terminal)/announcements/page.tsx`, `apps/web/src/components/OperatorView.tsx`, `apps/web/src/app/(terminal)/api/reference.tsx` (the `GET /platform` entry).
- EVM: `evmPlatformFees` and `readFees` in `apps/api/src/evm/site.ts`; the per-trade fee arithmetic in `packages/evm/src/fees.ts`; the rate itself in `contracts/src/StokerFactory.sol` and `contracts/src/StokerHook.sol`.

## What guards it

- The fee model equals the config's and the program's own figures, its parts add up to what a trader pays, and the First Buy's own event shows the program took exactly that fee with a fifth of it Meteora's: `tests/backend/src/meteora-fees.test.ts`, "is the config's and the program's own: what a trader pays, Meteora's fifth, what the platform collects, and what Meteora keeps at a Graduation".
- A curve buy costs 1.25% and leaves the platform 1.00% of it to claim, both read from the curve's own account: `tests/backend/src/meteora-fees.test.ts`, "charges a trader 1.25% of a curve buy, and leaves the platform 1.00% of it to claim (the owner's verdict, #84)".
- A curve trade's and a pool trade's fee are the quote's, to the lamport: `tests/backend/src/meteora-tracer.test.ts`, "buys and sells on the curve at the quote, and reads from the board, the coin, the trades and the candles" and "trades on in its DAMM v2 pool at the quote, and reads on from the same endpoints".
- The platform's part of a surplus is the SDK's own figure: `tests/backend/src/meteora-fees.test.ts`, "finds no surplus to speak of on a config of ours: DBC refuses a buy that would take a curve past its target, and what rounding leaves is claimed with the curve's last fees".
- What a config is built with: `packages/chain/test/meteora/config.test.ts` holds `METEORA_FEES` to 125, 125, 0 and 0.
- A fee changed by a deploy, end to end, from an earlier fee to today's and back: `tests/backend/src/meteora-config-change.test.ts`, "states the new fee and the new config everywhere once the first refresh has run, before anyone has launched on it" and "quotes and indexes a coin on the old config at that config's own fee and on its own curve".
- An announcement is public at once, refused inside the lead time, changes no fee by itself, and says where it stands: `tests/backend/src/operator.test.ts`, "are public from the moment they are made, refused inside the lead time, change no fee by themselves, and say whether new coins launch with the figures yet".
- The go-live script announces and lists: `tests/backend/src/mainnet-tools.test.ts`, "announces new fees as the operator, no sooner than the lead time, and lists where each announcement stands".
- `creatorForward` on `GET /v1/platform` is derived from the fees of the chain: `tests/backend/src/creator-forward.test.ts`, "tells every client what the platform forwards, from the fees the chain has".
- The Fees page shows the API's figures, fourteen rows by name: `tests/ui/src/pages.spec.ts`, "the Fees page lists every fee from the platform facts, and the landing's footer leads to it".
- The Fees page's look: `tests/ui/src/visual.spec.ts`, "fees page" (pixel baseline, the `time` element masked).
- The trade panel shows one Fees line and no rate, and its link goes to `/fees`: `tests/ui/src/trading.spec.ts`, "a trader buys, then sells half, and sees both in the history and the chart".
- No rate on the pages that used to state one: `tests/ui/src/pages.spec.ts`, "the risk and terms pages state no rate and link to the Fees page, and the three legal pages carry one date".
- EVM figures on `GET /v1/platform` equal the contracts': `tests/backend/src/evm-site.test.ts`, "/v1/platform carries each EVM chain's fees as its contracts have them, and none for a site that names no EVM chain" (skips by name without a fork).
- The EVM section of `/fees` shows only API figures, and no other page shows an EVM fee figure: `tests/ui/src/evmSite.spec.ts`, "/fees has the chain's section with only the figures GET /v1/platform read from the chain, and its unaudited statement" and "no page but /fees shows a fee figure for the chain: the coin's page, the board, the contracts page and the asset's page".
- The 0.2% of the graduated liquidity and the taxed coin's share of the raise are stated from the SDK's constant and the spike's devnet measurement (`spike/meteora-dbc-devnet/README.md`): no test of the fee model reads them back from a Graduation.
- "No page but `/fees` shows a percentage" for every Solana page: not tested beyond the pages named above.
- `FEE_CHANGE_LEAD_SECONDS` refused under an hour on mainnet: not tested (`tests/backend/src/config.test.ts` has no case for it).
- The Swap page's fee actually charged by Jupiter's widget: not tested (the UI test only expects the literal "0.5% of every swap").

## How to change it

- Change the curve's or the pool's fee:
  1. Announce it: `POST /v1/operator/fees/announce` with `curveBps`, `poolBps` and an `effectiveAt` at least `FEE_CHANGE_LEAD_SECONDS` ahead, or `pnpm --filter @launchpad/mainnet fee-change announce`.
  2. Change `METEORA_FEES` in `packages/chain/src/meteora/config.ts` and nothing else, and release the API with it when the time comes.
  The registry offers a config only while it is the one today's terms make, so every pairing's next launch makes a new config at the new fee, for its rent, and the old one keeps its row (#90, [the config registry](config-registry.md)).
  A coin already launched keeps its config's fee for good: its quotes state it, its trades pay it, and the pool it graduates into carries its config's pool fee.
  `GET /v1/platform` and `/fees` state the new figure, and the announcement reads `in_force`, from the first Quote Registry refresh after the deploy, within five minutes; `POST /v1/operator/jobs/quote-registry` runs one at once.
  A launch prepared before the deploy lands at the old fee if its Creator had signed it, and is refused, "Start a new launch.", if it is prepared again.
  The tests that name the rate, and change with it: `tests/backend/src/meteora-tracer.test.ts`, `tests/backend/src/meteora-fees.test.ts`, "charges a trader 1.25% of a curve buy, and leaves the platform 1.00% of it to claim (the owner's verdict, #84)", `tests/backend/src/creator-forward.test.ts` and `packages/chain/test/meteora/config.test.ts`; the others read it from the config or from `GET /v1/platform`.
  `EARLIER_CURVE_BPS` in `tests/backend/src/fixtures/earlier-terms/terms.ts` must differ from `METEORA_FEES.curveBps`.
  Then run `packages/chain/test/fixtures/simulate-configs.ts` again, so the recorded answers of devnet's program are for the new configs, and shoot the UI baselines again: every price, chart and position after a trade moves with the fee.
- Meteora's own shares cannot be changed by us; if Meteora changes one, the SDK update that carries it changes `METEORA_SHARES`, and the fee tests fail until the figures agree with what the programs pay.
- Change the announcement lead: `FEE_CHANGE_LEAD_SECONDS` in the wrangler vars; under 3600 is refused on mainnet.
- Add, remove or reword a row on `/fees`: edit `venueFees` or `rows` in `apps/web/src/app/(terminal)/fees/page.tsx`, the rows named in `tests/ui/src/pages.spec.ts`, and the `fees.png` baselines (`pnpm test:ui --update-snapshots=changed`, then a plain run).
- Add a figure to `GET /v1/platform`: `PlatformInfo` in `packages/contract/src/index.ts`, the handler in `apps/api/src/index.ts`, and the `GET /platform` paragraph in `apps/web/src/app/(terminal)/api/reference.tsx`.
- Add a figure to the fee model: `FeeModel` in `packages/contract/src/index.ts` and `feeModel` in `apps/api/src/venues/meteora/platform.ts`; a kept model that lacks it no longer parses, so the chain is asked again by itself.
- Turn the Swap page's fee on: build the web with `NEXT_PUBLIC_JUPITER_REFERRAL` set (runbook section 13).
- What depends on this feature: Creator Earnings and the Creator Forward (half of `trades.platform_fee`), the Fee Collector, the Volume Rebates (by Platform Fee paid), the Budget Table (the Platform Net), the launch form's First Buy quote, and every client of `feeBps` on a quote.
- What cannot be changed: a config on chain, and so the fees of every coin launched on it, its graduated pool included; the fee amounts already written on `trades` rows; an EVM factory's `platformFeeBps` and the terms of a coin already launched there.
- Hazards worth knowing first:
  - Two read paths: `/fees` reads the kept model while quotes read the chain, so after a deploy the page can lag a quote until the next Quote Registry run.
  - `apps/web` must stay a pure client of the API (ADR 0003): the page never reads the chain itself.

### Repeated figures (hazards)

- The rates as literals in tests: `tests/backend/src/meteora-tracer.test.ts` and `tests/backend/src/meteora-fees.test.ts` (`{ raydium: 25, platform: 100, creator: 0 }` and `{ traderBps: 125, venueBps: 25, platformBps: 100, creatorBps: 0 }`), and `packages/chain/test/meteora/config.test.ts`.
- The Creator's pool share at a tier is worked out twice: `poolBpsAt` in `apps/web/src/lib/ladder.ts` and `ofPoolTrade` in `tests/ui/src/pages.spec.ts`.
- The `pct` format written three times: `pct` in `apps/web/src/lib/fees.ts`, in `tests/ui/src/pages.spec.ts`, "the Fees page lists every fee from the platform facts, and the landing's footer leads to it", and in `tests/ui/src/evmSite.spec.ts`, "/fees has the chain's section with only the figures GET /v1/platform read from the chain, and its unaudited statement".
- "Half" as copy on `/fees`, where the figure beside it is read from the API but the word is not: `venueFees` in `apps/web/src/app/(terminal)/fees/page.tsx` (the rows "Platform Fee on the curve" and "Platform Fee in the pool"), the page's lead ("Half of what the platform collects") and the Creator Ladder's card ("half of what the platform collects on its trades"); `tests/ui/src/pages.spec.ts`, "the Fees page lists every fee from the platform facts, and the landing's footer leads to it" expects "Half of it".
  The same word is on the landing, the launch form, the coin page and `/creator` (listed in [Creator Earnings](creator-earnings.md); settled says the wording stays until the owner picks the ladder's pitch).
- Jupiter's fee: `JUPITER_REFERRAL_FEE_BPS` in `apps/web/src/lib/jupiterReferral.ts` default `"50"` and `JUPITER_REFERRAL_KEEP_BPS = 2_000`; the words "a fifth" in `FeesPage` in `apps/web/src/app/(terminal)/fees/page.tsx`, in the note and the `receives` of the row with `pct(JUPITER_REFERRAL_FEE_BPS)`; `tests/ui/src/pages.spec.ts`, "the Fees page lists every fee from the platform facts, and the landing's footer leads to it" `"0.5% of every swap"`; `docs/runbooks/mainnet.md`, under "13. The swap widget's referral account (owner)", "50 basis points unless set".
- Figures in prose that the code reads from the chain: `docs/agents/settled.md`, under "Fees and Creator Earnings", and ADR 0031's note of 2026-12-17.
- EVM: `PLATFORM_FEE_BPS = 100` in `tools/stack/src/evm.ts` beside `"platformFeeBps": 100` in the three files under `contracts/script/config`; `tests/backend/src/evm-trade.test.ts`, "a Reward Launch's tax and a referrer's fee are quoted as the hook books them, the referrer credited in the swap" expects `platform: 100` of `sell.quote`.

### Docs and copy that disagree with the code

- `docs/adr/0027-evm-fees.md` says "On Solana a trader pays 1.00% before Graduation and 1.25% after"; it is 1.25% on both.
- "`/fees` is the only page with a percentage": `/announcements`, the fee-change banner (every page while a change is pending) and `/operator` print the announced rates from the API.
- `creatorShareOf` in `apps/web/src/lib/fees.ts` has no caller in `apps/web`.

## History

- 2026-09-28: the operator view and fee-change announcements (stoker#22), commit af3d90c3.
- 2026-10-08: ADR 0009, the Creator Fee on chain is 0 and the claim flow removed (stoker#85, PR stoker#87).
- 2026-10-30: the owner's verdict that `/fees` alone shows fee figures; built as PR stoker#158, merged 2026-11-02 (the Fees page, `pct`, `apps/web/src/lib/jupiterReferral.ts`).
- 2026-11-09 to 2026-11-16: `/fees` gains the Budget Table (stoker#187), the Creator Ladder (PR stoker#192), the Volume Rebates' terms (PR stoker#198), the Reward Burn (PR stoker#207), the Reward Liquidity (PR stoker#217) and the Stoke Tax row (PR stoker#219).
- 2026-11-29: each EVM chain's figures on `GET /v1/platform` (`evm`) and its card on `/fees` (stoker#256, PR stoker#307).
- 2026-12-10: this record written for issue #23 of this repository; the fees are read from the chain through the venue (#21), and `feeModel` states Meteora's (#12).
- 2026-12-17, #18: the Fees page's rows are drawn from `feeModel`; `/risk`, `/terms` and `/api` state no rate.
- 2026-12-17, #84: the curve fee is 1.25%, the owner's verdict; devnet's program was asked again about all 36 configs (simulated, nothing sent) and takes them.
- 2026-12-18, #90: a changed fee reaches every pairing at its next launch, and the figures of `GET /v1/platform` are those of the config that launch uses.
- 2026-12-18, #19: Meteora is the only Solana venue; the feature ran on another venue before. `feeModel` is the one statement of the fees, and an announced change is made by a release for the coins launched after it, with no admin key and no transaction.
