# Referrals and the referral share fee

- In one line: A coin's page opened with `?ref=<wallet>` names a referrer, and a curve trade made from it pays that wallet the referral share fee where the Quote Asset's config allows one.
- Venue: LaunchLab; DBC since #12 (ADR 0031)

## What it does

A referral link is a coin's page with `?ref=<wallet>`: `/coin/<mint>?ref=<Solana address>`.
Nothing on the site makes such a link for a visitor; the `/api` page documents the parameter and a referrer writes the link by hand.
The coin page takes `ref` only when it looks like a Solana address (for an EVM coin, an EVM address) and hands it to the trade panel.
The referrer lives in that page's props alone: it is not stored in a cookie or local storage, so it is gone once the visitor leaves the linked page.
The trade panel drops the referrer when it is the connected wallet itself.
Otherwise it sends `referrer` with every quote request and every prepare request.
The API resolves the referral against where the coin trades now.
On a curve whose Quote Asset's LaunchLab `GlobalConfig` has a `max_share_fee_rate` above zero, the trade pays the referrer the smaller of the platform's rate (`REFERRAL_SHARE_BPS`, 0.5%) and that cap.
The quote then carries `referral: { referrer, applies: true, bps, fee, reason: null }` and the trader receives slightly fewer coins: the share fee is charged on top of Raydium's fee and the Platform Fee, which are not reduced by it.
On a curve whose GlobalConfig allows none (most Quote Assets, every tokenized stock), the quote says `applies: false`, `bps: 0`, `fee: "0"` and a reason naming the Quote Asset; the trade goes ahead unreferred.
After Graduation the same answer comes back with the reason "This coin trades in its Raydium pool now, which pays no referral fee."
The prepared transaction opens the referrer's associated token account of the Quote Asset if it is missing (the trader pays its rent) and names it in the trade; LaunchLab pays the share fee into it inside the trade.
A referrer paid in SOL receives wrapped SOL in that account, theirs to unwrap.
The code applies the share fee to buys and sells alike, and to a buy paid with SOL on a coin paired with another asset.
A Creator's First Buy is never referred, and the platform's own curve buys (buybacks) name no referrer.
`POST /v1/trades/prepare` refuses a referrer equal to the trader (400); the quote endpoint does not.
The Indexer stores the fee and the referrer on the trade row, and `GET /v1/launches/:mint/trades` returns `referral: { referrer, fee }` per trade.
Nothing aggregates what a referrer has earned: there is no referrer page, endpoint or total (searched; not found), and the site's trade history does not show the referral.
`GET /v1/quotes` and `GET /v1/quotes/:mint` say per Quote Asset whether it applies (`referralShare: { allowed, bps }`); the asset's page says "Allowed" or "None" in words and links to `/fees`, and `/fees` shows the rate from `GET /v1/platform` (`referralShareBps`).
The Budget Table's `referrals` row is a different thing: an off-chain program "on every pair", paid by the platform, not built, 0 today.
On an EVM chain the counterpart is the Referrer Fee (ADR 0027): the same `?ref=` link with an EVM address, a fee on top of the trade named in the swap's `hookData`, capped by the Launch's `referrerFeeCapBps` (copied from the Quote Asset's Listing at launch), recorded as a Credit to the referrer and paid out by a Payout Call, with a `referrer_fee` Ledger entry.
The API names the same `REFERRAL_SHARE_BPS` there unless the caller passes `referrerFeeBps`, never above the cap.

### On Meteora (ADR 0031, #12)

DBC pays a referrer itself: a trade that names a referral account pays into it a fifth of Meteora's own part of the fee, which is 0.05% of a trade at today's 1.25% curve fee.
It comes out of Meteora's part, so the trader pays exactly what an unreferred trade pays, receives the same coins, and the platform collects the same; that is all the chain allows, and there is no rate of ours to set.
The account is the referrer's own account of the Quote Asset, opened by the trader when the referrer has none, as on LaunchLab: a referrer paid in SOL gets it wrapped there, theirs to unwrap.
A buy and a sell both pay it, on every Quote Asset.
After Graduation no referral is paid, as on LaunchLab, and the quote says "This coin trades in its pool now, which pays no referral fee."
DAMM v2 could pay a referrer the same way out of Meteora's part of a pool trade; extending the referral to the pool is a product decision nobody has made, so the code keeps the rule that the referral is the curve's.
The read API states the share from the chain: `feeModel.referral` and `referralShareBps` on `GET /v1/platform`, `referralShare` on every Quote Asset, and each quote's own `referral`.

## The rule it follows

- Settled, "Referral share fee (stoker#21)": "a trade names `share_fee_rate` and the referrer's Quote Asset account (the account before the system program among the remaining accounts); the rate is capped by the GlobalConfig's `max_share_fee_rate` (SOL 1%, most configs including every stock 0), so `referralShare` on a Quote Asset says whether it applies."
- No ADR covers Solana's referral share; the rule's home is that settled bullet and stoker#21 (the public API with referrals, landed 2026-09-28).
- `CONTEXT.md` has no entry of its own for it; it appears as "Referral share (Solana's mechanism, stoker#21)" in the avoid list of **Referrer Fee**, and the Budget Table entry names "referrals on every pair" as a trader program.
- Owner, 2026-10-30: the asset page's referral share says it in words and links to `/fees` (`docs/agents/history.md`, the verdicts paragraph).
- Owner, 2026-11-09 (stoker#187): "referrals on every pair" is a row of the Budget Table, never a share taken on its own.
- ADR 0027 (owner, 2026-11-23, stoker#235) for EVM: the Referrer Fee is on top, capped by the Listing, "naming yourself gains nothing", and "Solana's are 1% on SOL and 0 on most other assets".
- The 0.5% rate: an agent's default as far as the docs show (the env default and the runbook's table carry it; no dated owner verdict found for the figure itself).
- Reusing `REFERRAL_SHARE_BPS` as the API's default Referrer Fee on EVM: a code comment in `apps/api/src/evm/trade.ts`, not an ADR.
- On Meteora, ADR 0031 (Solana on Meteora, accepted by the owner on 2026-12-09, not built): the ADR does not name the referral share; issue #12 of this repository pays a referred trade's referrer through DBC's own referral account and states the share from the chain, and updates this record.

## Settings

| Setting | Home | Value today | Who changes it |
| --- | --- | --- | --- |
| `REFERRAL_SHARE_BPS` (the rate a referred trade pays, before the cap) | Environment, read by `bps()` in `apps/api/src/env.ts` (whole bps, 0..10000) | Default 50; `apps/api/wrangler.jsonc` "50" in the default vars and in `env.devnet`; test stack 50 (`tools/stack/src/index.ts`) | The owner (deploy config) |
| The cap per Quote Asset | Each LaunchLab `GlobalConfig`, field `max_share_fee_rate` (1e6 denominator) | Devnet SOL template: 10000 (1%). Mainnet snapshot of 2026-10-10: 3 of 605 configs at 10000 (SOL, `USD1ttGY1N17NEEHLmELoaybftRBUSErhqYiQzvEmuB`, `9McvH6w97oewLmPxqQEoHUAv3u5iYMyQ9AeZZhguYf1T`), 602 at 0. | Raydium only |
| The cap on the local chain | Patched into each planted GlobalConfig by `globalConfigFixtures` in `tools/localnet/src/index.ts` | Test set (`cases`): template's 10000 for every quote except JTO, forced to 0. Development set (`mainnet`): each config's own figure from `tools/localnet/fixtures/mainnet/quotes.json`. | A code or fixture edit |
| The cached cap | Column `quote_assets.max_share_fee_rate` (`packages/db/src/schema.ts`), default 0 | Rewritten by every Quote Registry refresh | Nobody by hand |
| Self-referral rule | `PrepareTradeRequest` refinement in `packages/contract/src/trades.ts` | Refused at prepare; the web also drops it | A code edit |
| Link parameter | `referrerFrom` in `apps/web/src/app/(terminal)/coin/[mint]/page.tsx` | `ref`, a base58 string of 32 to 44 characters (EVM: `0x` plus 40 hex) | A code edit |
| Decoder's account positions | `SHARE_RECEIVER_ACCOUNT` and `TRADE_ACCOUNTS_WITH_SHARE` in `packages/chain/src/decode.ts` | 15 and 18 | A code edit (LaunchLab's layout) |
| Budget Table row `referrals` | Table `budget_tables`, column `referrals_bps` | 0 in version 1 | The operator, by an announced version (see [the Budget Table](budget-table.md)) |
| EVM: cap per Listing | `QuoteRegistry` Listing field `referrerFeeCapBps`, at most `MAX_REFERRER_FEE_CAP_BPS` | Max 500; 100 on the test stack (`REFERRER_FEE_CAP_BPS` in `tools/stack/src/evm.ts`) and in the testnet rehearsal config; no cap is written in `contracts/script/config/robinhood.json` | The Admin (registry write); a launched coin keeps its own |
| EVM: largest rate a request may name | `referrerFeeBps` in `packages/contract/src/evm.ts` | `.max(500)` | A code edit |

On Meteora there is no setting: the share is DBC's own (`HOST_FEE_PERCENT` in its SDK, `METEORA_SHARES.referralShareBps` in `packages/chain/src/meteora/fees.ts`) of the fee the coin's config carries.
`REFERRAL_SHARE_BPS` is LaunchLab's alone.

## Where the code lives

- The owning function for "does it apply, and at what rate": the venue's `Venue.referralShare(cfg, maxShareFeeRate)` since #21, LaunchLab's in `apps/api/src/venues/launchlab/rates.ts`, returning `{ allowed, bps }`.
- The trade route: `apps/api/src/routes/trades.ts` (`quoteMarket`, `routedMarket`) over the venue's market, `apps/api/src/venues/launchlab/market.ts` (`referralPlan` and the two `referral` closures of `tradeMarket`).
- The chain package: `packages/chain/src/trade.ts` (`prepareTrade` with `TradeRequest.referral`, the private `shareAccounts`, `curveTradeIx`), `packages/chain/src/instructions.ts` (`tradeExactInIx`, `buyExactOutIx`, `TradeParams.share`, `tradeKeys`), `packages/chain/src/route.ts` (the routed buy's `referral`), `packages/chain/src/curve.ts` (`FeeRates.share`, `TradeFees.share`), `packages/chain/src/quotes.ts` (`listGlobalConfigs`, `GlobalConfigInfo.maxShareFeeRate`), `packages/chain/src/decode.ts` (`TradeExecuted.shareFeeReceiver`, `referrer`, `fees.share`).
- The Indexer: `indexTrade` in `apps/api/src/indexer.ts`.
- The Quote Registry: `apps/api/src/quotes/registry.ts` writes `maxShareFeeRate`; `toQuoteAsset` in `apps/api/src/quotes/assets.ts` publishes `referralShare`.
- Endpoints: `GET /v1/launches/:mint/quote` (`referrer` query), `POST /v1/trades/prepare` (`referrer` in the body), `GET /v1/launches/:mint/trades` (`referral` per trade), `GET /v1/quotes` and `GET /v1/quotes/:mint` (`referralShare`), `GET /v1/platform` (`referralShareBps`).
- Tables: `trades.share_fee` and `trades.referrer`, `quote_assets.max_share_fee_rate`.
- Contract: `TradeQuoteQuery.referrer`, `PrepareTradeRequest`, `Referral`, `Trade.referral` in `packages/contract/src/trades.ts`; `referralShare` in `packages/contract/src/quotes.ts`; `referralShareBps` in `packages/contract/src/index.ts`.
- Web: `apps/web/src/app/(terminal)/coin/[mint]/page.tsx` (`referrerFrom`), `apps/web/src/components/CoinMarket.tsx` (passes it on), `apps/web/src/components/TradePanel.tsx` (drops a self-referral, sends it, adds the fee to the Fees line), `apps/web/src/lib/api.ts` (`getQuote`), `apps/web/src/app/(terminal)/assets/(asset)/[mint]/page.tsx` (the "Referral share" row), `apps/web/src/app/(terminal)/fees/page.tsx` (the "Referral share" row), `apps/web/src/app/(terminal)/api/reference.tsx` (the "Referrals" section).
- Local chain: `globalConfigFixtures` in `tools/localnet/src/index.ts`, the snapshot's `maxShareFeeRate` in `tools/localnet/src/snapshot.ts`.
- EVM counterpart: `contracts/src/QuoteRegistry.sol`, `contracts/src/StokerHook.sol` (`ReferrerFeeCredited`, `ReferrerFeeOverCap`, `InvalidReferrer`), `apps/api/src/evm/trade.ts` (`referrerOf`, the named rate), `packages/evm/src/fees.ts`, `apps/api/src/chains/evm/books.ts` (the `referrer_fee` Ledger entry), `apps/api/src/chains/evm/keeper.ts` (pays referrers' Credits), `apps/web/src/components/EvmTradePanel.tsx`.

On Meteora (#12): `curveReferral` and `referralAccount` in `apps/api/src/venues/meteora/market.ts` (the plan a quote carries, and the account a prepared trade names), `referralShare` in `apps/api/src/venues/meteora/platform.ts` (the Quote Registry's figure), and `curveSwapIx` in `packages/chain/src/meteora/instructions.ts`, which passes the account to `swap2`.
The Indexer stores the referrer and what they were paid from the trade's own event (`apps/api/src/venues/meteora/decode.ts`).

## What guards it

- `referralShare` is reported per Quote Asset, allowed with the platform's rate on SOL and not allowed on a config with a zero cap: `tests/backend/src/referral.test.ts`, "is reported per Quote Asset: allowed where the GlobalConfig has a share fee rate, not where it is zero".
- A referred buy shows the fee in the quote, gives the trader fewer coins than an unreferred one, pays the referrer's wrapped-SOL account exactly the quoted fee on-chain, and is recorded on the trade: `tests/backend/src/referral.test.ts`, "pays the referrer the share fee on a referred buy, shown in the quote and recorded on the trade".
- On a Quote Asset that allows none, the quote says so with the asset's name, the prepared trade still lands, and the referrer receives nothing: `tests/backend/src/referral.test.ts`, "does not apply on a Quote Asset whose GlobalConfig allows none, and the quote says so".
- A referrer equal to the trader is refused at prepare (400) and a referrer that is not an address is refused at quote (400): `tests/backend/src/referral.test.ts`, "refuses a referrer that is the trader, or not a wallet".
- `/fees` shows `referralShareBps` from the API: `tests/ui/src/pages.spec.ts`, "the Fees page lists every fee from the platform facts, and the landing's footer leads to it" (the "Referral share" row); the same test expects the Budget Table's "Referrals on every pair" row to say "Not built yet".
- The `/api` page has a "Referrals" section: `tests/ui/src/pages.spec.ts`, "the API page is the whole reference, answered live, and the header and footer link to it" (the section title only).
- The `?ref=` link on the site (the page reading it, the trade panel sending it, dropping a self-referral): not tested (no file under `tests/ui/src` names `ref=` or `referrer` for a Solana coin).
- A referred sell: not tested (the test's `referredTrade` only buys).
- A referred buy paid with SOL through the SOL route: not tested.
- The answer after Graduation ("pays no referral fee"): not tested.
- The cap binding below the platform's rate (a GlobalConfig cap between 0 and 50 bps): not tested (only 1% and 0 exist on the test chain).
- `REFERRAL_SHARE_BPS` validation, and setting it to 0 to switch referrals off: not tested.
- The Indexer attributing a referrer on a trade it did not build: not tested.
- The asset page's "Referral share" row: no assertion found in `tests/ui/src` (it may appear in a pixel baseline; not checked).
- EVM, briefly: `tests/backend/src/evm-trade.test.ts` ("a Reward Launch's tax and a referrer's fee are quoted as the hook books them, the referrer credited in the swap"; "a Listing whose Referrer Fee cap is nothing names nobody, and the API's own rate never passes a cap"; "a Referrer Fee named inside the window is quoted as the hook takes it: less than named at first, and never part of the Opening Fee"), `tests/backend/src/evm-indexer.test.ts` ("an exact-out buy naming a referrer appears with what the wallet paid and the Referrer Fee credited"), `tests/backend/src/evm-fees.test.ts` (the fee arithmetic), `contracts/test/unit/Referrer.t.sol` (cap, malformed `hookData`, our own contracts refused, "namingYourself_gainsNothing", payout cases) and `contracts/test/unit/NoReferrer.t.sol`.
  Of the EVM tests only the first two in `tests/backend/src/evm-trade.test.ts` were read in full for this record; the others are listed by their names.

On Meteora (#12), `tests/backend/src/meteora-rebates.test.ts`, "a referred trade on Meteora": a referred buy paid with SOL and a referred sell pay the referrer what the quote said, into their wrapped-SOL account; the trader gets the same coins and pays the same fee as unreferred, and the platform's part is unchanged; the trade's event and its row in the trade list name the referrer; after Graduation the quote says no referral is paid and none is.
`tests/backend/src/meteora-fees-quotes.test.ts` holds a referred buy paid with SOL for a coin paired with USDC, through the SOL route: the referrer is paid in USDC what the quote said, the trader gets the same coins as unreferred, and the transaction fits.

## How to change it

- Change the rate: set `REFERRAL_SHARE_BPS` in both blocks of `apps/api/wrangler.jsonc` and redeploy the API.
  `/fees`, quotes and `referralShare` follow, because all three read the one config value.
  Also edit the four other copies listed under Repeated figures, the `/api` page's sentence above all.
  The same value becomes the API's default Referrer Fee on EVM chains.
  A GlobalConfig's cap still wins: above 100 bps the rate changes nothing on SOL.
- Switch referrals off on Solana: `REFERRAL_SHARE_BPS` "0" makes `referralShare` return `allowed: false` everywhere, so no trade names a share fee.
  `referralPlan` then reports `applies: false` with `reason: null` on a curve whose config allows one (read from the code, not tested), and `/fees` would show "0% of a referred trade".
  An integrator building its own LaunchLab transaction can still name a share fee up to the GlobalConfig's cap; the platform cannot prevent that.
- Allow it on another Quote Asset: not ours to do; the cap is Raydium's field on that asset's GlobalConfig.
  The off-chain "referrals on every pair" program is the Budget Table's `referrals` row and has no code yet.
- Make the referral last beyond the linked page (a cookie, a code instead of a wallet): new work in `apps/web`; today `referrerFrom` is the only reader and the value is a prop.
- Show a referrer what they earned: new work; the data is `trades.referrer` and `trades.share_fee`, with no index on `referrer` (not found in `packages/db/src/schema.ts`).
- Change who can refer: the refinement in `PrepareTradeRequest`; the quote endpoint parses `TradeQuoteQuery` and so does not apply it.
- What depends on it: the trade panel's Fees line adds `referral.fee`; the launch form's First Buy passes `referral: null`; EVM's Keeper and books read `trades.referrer` and `trades.share_fee` for a different purpose (Credits), so those columns are shared between the two chain families.
- What cannot be changed: a GlobalConfig's cap; a share fee already paid on-chain; the referrer on a trade row already written.
- Hazards:
  - The share fee is on top, so a referred SOL-paired curve trade costs the trader 1.75% in all at today's values (derived from `totalRate` in `packages/chain/src/curve.ts`; no test states the total).
  - A trade's limit is checked against the wallet-side figure; the referred quote already prices the share fee in (`rates.share`), so always quote with the same `referrer` you prepare with.
  - The referrer's token account is created by the trader's transaction, which adds an instruction and an account; a routed buy that no longer fits is refused with 422 ("doesn't fit in one transaction").
  - `TRADE_ACCOUNTS_WITH_SHARE` is 18, but an unreferred trade built by `tradeKeys` already has 18 accounts (15 fixed, the system program, two fee vaults) and a referred one 19.
    For an unreferred trade the decoder therefore reads the system program as `shareFeeReceiver`; it finds no token-account owner for it, and the Indexer stores a referrer only when the share fee is above zero, so nothing wrong is written today.
    Anyone reusing `shareFeeReceiver` should fix the constant first (reasoned from the code; not proven against a transaction).
  - `docs/agents/traps/chain.md`: trades must name both fee vaults (6018); the referrer's account goes before the system program among the remaining accounts.

### Repeated figures (hazards)

- The 50 bps rate, five homes since #18 took it out of the `/api` page: `referralShareBps` in `config` in `apps/api/src/env.ts` `bps(env.REFERRAL_SHARE_BPS, "REFERRAL_SHARE_BPS", 50)` (and the comment on `REFERRAL_SHARE_BPS` in `Bindings`, "50 unless set"); the top-level `vars` and `env.devnet.vars` of `apps/api/wrangler.jsonc` `"REFERRAL_SHARE_BPS": "50",`; `tools/stack/src/index.ts` `const referralShareBps = 50;`; `docs/runbooks/mainnet.md`, under "5. The API Worker: production configuration checklist", `` | `REFERRAL_SHARE_BPS` | `50` | ``; `tests/backend/src/evm-trade.test.ts`, the comment in "a Reward Launch's tax and a referrer's fee are quoted as the hook books them, the referrer credited in the swap", "0.50% on this stack".
- The `/api` page states no rate since #18: the "Referrals" section of `SECTIONS` in `apps/web/src/app/(terminal)/api/reference.tsx` names the fields that carry one (`referralShare` on `GET /quotes`, `feeModel.referral` on `GET /platform`) and who gives the share up on each venue; `tests/ui/src/pages.spec.ts`, "the API page is the whole reference, answered live, and the header and footer link to it", fails on a percentage there.
  It contradicts the settled "every fee shown comes from the chain, never a constant" and "`/fees` is the only page with a percentage"; no test reads that sentence.
- The 1% cap on SOL as prose or a literal: `docs/agents/settled.md` ("SOL 1%"), the comment on `maxShareFeeRate` in `packages/chain/src/quotes.ts` ("1% on SOL's"), `globalConfigFixtures` in `tools/localnet/src/index.ts` (the comment that starts "SOL's config allows a 1% share (referral) fee") and its `!== 10_000n` (a layout guard on the template), `docs/adr/0027-evm-fees.md` ("1% on SOL and 0 on most other assets"), the "Referrals" section of `SECTIONS` in `apps/web/src/app/(terminal)/api/reference.tsx`.
- "Most others, every tokenized stock among them, allow none" as copy, not read from the API: the note of the row "Referral share" in `launchlabFees` in `apps/web/src/app/(terminal)/fees/page.tsx` (true of the 2026-10-10 snapshot: 602 of 605 at 0); on Meteora every pairable asset allows the referral, and the row says who pays it.
- The self-referral rule, three homes: `PrepareTradeRequest` in `packages/contract/src/trades.ts` (prepare), `referral` in `TradePanel` in `apps/web/src/components/TradePanel.tsx` (the web), and for EVM `PrepareEvmTradeRequest` in `packages/contract/src/evm.ts` with `referral` in `EvmTradePanel` in `apps/web/src/components/EvmTradePanel.tsx`.
- The referrer's account derivation, twice: `receiver` in `shareAccounts` in `packages/chain/src/trade.ts` and in `prepareRoutedBuy` in `packages/chain/src/route.ts`.
- The rate conversion bps to 1e6, in `rateOf` in `apps/api/src/venues/launchlab/rates.ts` and the reverse in `referralShare` in the same file (`maxBps`).
- EVM: the 500 bps ceiling in `contracts/src/QuoteRegistry.sol` `MAX_REFERRER_FEE_CAP_BPS = 500` and again on `referrerFeeBps` of `EvmTradeQuoteQuery` in `packages/contract/src/evm.ts` `.max(500)`; the test cap 100, `REFERRER_FEE_CAP_BPS` in `tools/stack/src/evm.ts` and `referrerFeeCapBps` under `rehearsal` in `contracts/script/config/robinhood-testnet.json`.
- Searched for and not found: any referral rate in `apps/web/src` other than the `/api` sentence (searched `referr`, `shareFee`, `share fee`, `ref=`); any cookie or storage of the referrer; any link builder for `?ref=`.

## History

- 2026-09-28: the public API with referrals (stoker#21), commit af3d90c3: `share_fee_rate` in the trade builders, `referralShare` per Quote Asset, `trades.share_fee` and `trades.referrer` (migration `0011_api_keys_and_announcements`), `tests/backend/src/referral.test.ts`.
- 2026-10-10: the mainnet snapshot records each GlobalConfig's `maxShareFeeRate` for the development chain (PR stoker#92).
- 2026-10-10: the asset page's "Referral share" row first appears (PR stoker#91, found with `git log -S`).
- 2026-10-26: the `/api` reference with its "Referrals" section (PR stoker#119).
- 2026-10-30: owner's verdict, the asset page's referral share in words with a link to `/fees`; built in PR stoker#158 (merged 2026-11-02), which also adds the "Referral share" row to `/fees`.
- 2026-11-09: "referrals on every pair" becomes a Budget Table row at 0 (stoker#187, migration `0025_budget_table`).
- 2026-11-10: `packages/chain/src/trade.ts` last touched, by the Creator Earnings Destinations PR stoker#193 (`buyExactOutInstructions`; the referral code unchanged as far as the log shows).
- 2026-11-23: ADR 0027 names the EVM Referrer Fee (stoker#235).
- 2026-11-24: the Referrer Fee in the contracts and the Quote Registry (stoker#243, PR stoker#266).
- 2026-11-28: the API and the site trade with an EVM wallet, `?ref=` and `referrerFeeBps` included (stoker#253, PR stoker#288).
- 2026-11-29: the Referrer Fee's cap on `/fees` and `GET /v1/platform` (stoker#256, PR stoker#307).
- 2026-12-10: this record written for issue #23 of this repository, from the code as copied at 2a3ec870: Solana on LaunchLab and CPMM, nothing of it moved to Meteora yet.
- 2026-12-10, #21: the share's rule and the trade's referral moved behind the venue seam (`docs/features/venue-seam.md`); nothing a referrer or a trader sees changed.
- 2026-12-10, #12: referrals on Meteora: DBC's own referral account, a fifth of Meteora's part of a curve trade's fee, stated from the chain.
- 2026-12-17, #84: the curve fee on Meteora is 1.25%, so a referrer's part is 0.05% of a trade, where it was 0.04%.
