# Referrals and the referral share fee

- In one line: A coin's page opened with `?ref=<wallet>` names a referrer, and a curve trade made from it pays that wallet a share of the venue's own part of the fee.
- Venue: DBC, on the curve alone (ADR 0031); on EVM chains the hook's Referrer Fee (ADR 0027)

## What it does

A referral link is a coin's page with `?ref=<wallet>`: `/coin/<mint>?ref=<Solana address>`.
Nothing on the site makes such a link for a visitor; the `/api` page documents the parameter and a referrer writes the link by hand.
The coin page takes `ref` only when it looks like a Solana address (for an EVM coin, an EVM address) and hands it to the trade panel.
The referrer lives in that page's props alone: it is not stored in a cookie or local storage, so it is gone once the visitor leaves the linked page.
The trade panel drops the referrer when it is the connected wallet itself.
Otherwise it sends `referrer` with every quote request and every prepare request.
The API resolves the referral against where the coin trades now.
On a curve, DBC itself pays the referrer a fifth of Meteora's own part of the fee, which is 0.05% of a trade at today's 1.25% curve fee.
It comes out of Meteora's part, so the trader pays exactly what an unreferred trade pays, receives the same coins, and the platform collects the same; that is all the chain allows, and there is no rate of ours to set.
The quote carries `referral: { referrer, applies: true, bps, fee, reason: null }`.
A buy and a sell both pay it, on every Quote Asset, and so does a buy paid with SOL on a coin paired with another asset.
The prepared transaction opens the referrer's associated token account of the Quote Asset if it is missing (the trader pays its rent) and names it in the trade; a referrer paid in SOL receives wrapped SOL there, theirs to unwrap.
After Graduation no referral is paid, and the quote says `applies: false` with "This coin trades in its pool now, which pays no referral fee."
DAMM v2 could pay a referrer the same way out of Meteora's part of a pool trade; extending the referral to the pool is a product decision nobody has made.
A Creator's First Buy is never referred, and the platform's own curve buys (buybacks) name no referrer.
`POST /v1/trades/prepare` refuses a referrer equal to the trader (400); the quote endpoint does not.
The Indexer stores the fee and the referrer on the trade row, and `GET /v1/launches/:mint/trades` returns `referral: { referrer, fee }` per trade.
Nothing aggregates what a referrer has earned: there is no referrer page, endpoint or total (searched; not found), and the site's trade history does not show the referral.
`feeModel.referral` on `GET /v1/platform` states the rate new coins launch with, and `referralShare: { allowed, bps }` on `GET /v1/quotes` and `GET /v1/quotes/:mint` says the same for every Quote Asset; a coin on an older config is quoted its own config's figure.
The asset's page says "Allowed" in words and links to `/fees`, which shows the rate.
The Budget Table's `referrals` row is a different thing: an off-chain program "on every pair", paid by the platform, not built, 0 today.
On an EVM chain the counterpart is the Referrer Fee (ADR 0027): the same `?ref=` link with an EVM address, a fee on top of the trade named in the swap's `hookData`, capped by the Launch's `referrerFeeCapBps` (copied from the Quote Asset's Listing at launch), recorded as a Credit to the referrer and paid out by a Payout Call, with a `referrer_fee` Ledger entry.
The API names the same `REFERRAL_SHARE_BPS` there unless the caller passes `referrerFeeBps`, never above the cap.

## The rule it follows

- Settled, "Referral share fee (#21, ADR 0031)": DBC pays a referred curve trade's referrer a fifth of Meteora's own part of the fee, on every Quote Asset, buys and sells alike; after Graduation no referral is paid.
- ADR 0031 does not name the referral share; its home is that settled bullet, stoker#21 (the public API with referrals, landed 2026-09-28) and issue #12, which took DBC's own referral account as the mechanism.
- `CONTEXT.md` has no entry of its own for it; it appears as "Referral share (Solana's mechanism, stoker#21)" in the avoid list of **Referrer Fee**, and the Budget Table entry names "referrals on every pair" as a trader program.
- Owner, 2026-10-30: the asset page's referral share says it in words and links to `/fees` (`docs/agents/history.md`, the verdicts paragraph).
- Owner, 2026-11-09 (stoker#187): "referrals on every pair" is a row of the Budget Table, never a share taken on its own.
- ADR 0027 (owner, 2026-11-23, stoker#235) for EVM: the Referrer Fee is on top, capped by the Listing, and "naming yourself gains nothing".
- Reusing `REFERRAL_SHARE_BPS` as the API's default Referrer Fee on EVM: a code comment in `apps/api/src/evm/trade.ts`, not an ADR.

## Settings

| Setting | Home | Value today | Who changes it |
| --- | --- | --- | --- |
| The share of a curve trade | DBC's own: `METEORA_SHARES.referralShareBps` in `packages/chain/src/meteora/fees.ts` (`HOST_FEE_PERCENT` in its SDK) of Meteora's part of the fee the coin's config carries | A fifth of Meteora's 0.25%, 0.05% of a trade | Meteora, by a program upgrade; the figure moves with the curve fee too |
| `REFERRAL_SHARE_BPS` (EVM alone: the Referrer Fee the API names when the caller passes none, never above the coin's cap) | Environment, read by `bps()` in `apps/api/src/env.ts` (whole bps, 0..10000) | Default 50; `apps/api/wrangler.jsonc` "50" in the default vars and in `env.devnet`; test stack 50 (`tools/stack/src/index.ts`) | The owner (deploy config) |
| Self-referral rule | `PrepareTradeRequest` refinement in `packages/contract/src/trades.ts` | Refused at prepare; the web also drops it | A code edit |
| Link parameter | `referrerFrom` in `apps/web/src/app/(terminal)/coin/[mint]/page.tsx` | `ref`, a base58 string of 32 to 44 characters (EVM: `0x` plus 40 hex) | A code edit |
| Budget Table row `referrals` | Table `budget_tables`, column `referrals_bps` | 0 in version 1 | The operator, by an announced version (see [the Budget Table](budget-table.md)) |
| EVM: cap per Listing | `QuoteRegistry` Listing field `referrerFeeCapBps`, at most `MAX_REFERRER_FEE_CAP_BPS` | Max 500; 100 on the test stack (`REFERRER_FEE_CAP_BPS` in `tools/stack/src/evm.ts`) and in the testnet rehearsal config; no cap is written in `contracts/script/config/robinhood.json` | The Admin (registry write); a launched coin keeps its own |
| EVM: largest rate a request may name | `referrerFeeBps` in `packages/contract/src/evm.ts` | `.max(500)` | A code edit |

## Where the code lives

- The plan a quote carries and the account a prepared trade names: `curveReferral`, `noPoolReferral` and `referralAccount` in `apps/api/src/venues/meteora/market.ts`, reached through the trade route's `quoteMarket` and `routedMarket` in `apps/api/src/routes/trades.ts`.
- The rate per Quote Asset: `referralShare` in `apps/api/src/venues/meteora/platform.ts`, published by `toQuoteAsset` in `apps/api/src/quotes/assets.ts`.
- The chain package: `curveSwapIx` in `packages/chain/src/meteora/instructions.ts`, which passes the account to the swap, and `curveFeeBps` in `packages/chain/src/meteora/fees.ts`, which works out the rate.
- The Indexer: `indexTrade` in `apps/api/src/indexer.ts` stores the referrer and what they were paid, from the trade's own event (`apps/api/src/venues/meteora/decode.ts`).
- Endpoints: `GET /v1/launches/:mint/quote` (`referrer` query), `POST /v1/trades/prepare` (`referrer` in the body), `GET /v1/launches/:mint/trades` (`referral` per trade), `GET /v1/quotes` and `GET /v1/quotes/:mint` (`referralShare`), `GET /v1/platform` (`feeModel.referral`).
- Tables: `trades.share_fee` and `trades.referrer`.
- Contract: `TradeQuoteQuery.referrer`, `PrepareTradeRequest`, `Referral`, `Trade.referral` in `packages/contract/src/trades.ts`; `referralShare` in `packages/contract/src/quotes.ts`; `FeeModel.referral` in `packages/contract/src/index.ts`.
- Web: `apps/web/src/app/(terminal)/coin/[mint]/page.tsx` (`referrerFrom`), `apps/web/src/components/CoinMarket.tsx` (passes it on), `apps/web/src/components/TradePanel.tsx` (drops a self-referral, sends it, and names the share under the Fees line), `apps/web/src/lib/api.ts` (`getQuote`), `apps/web/src/app/(terminal)/assets/(asset)/[mint]/page.tsx` (the "Referral share" row), `apps/web/src/app/(terminal)/fees/page.tsx` (the "Referral share" row), `apps/web/src/app/(terminal)/api/reference.tsx` (the "Referrals" section).
- EVM counterpart: `contracts/src/QuoteRegistry.sol`, `contracts/src/StokerHook.sol` (`ReferrerFeeCredited`, `ReferrerFeeOverCap`, `InvalidReferrer`), `apps/api/src/evm/trade.ts` (`referrerOf`, the named rate), `packages/evm/src/fees.ts`, `apps/api/src/chains/evm/books.ts` (the `referrer_fee` Ledger entry), `apps/api/src/chains/evm/keeper.ts` (pays referrers' Credits), `apps/web/src/components/EvmTradePanel.tsx`.

## What guards it

- `referralShare` is the same for every Quote Asset, at the curve's own rate: `tests/backend/src/referral.test.ts`, "is reported for every Quote Asset alike, at the curve's own rate".
- A referred buy shows the share in the quote, gives the trader the same coins for the same fees, pays the referrer's account of the Quote Asset exactly the quoted share, and is recorded on the trade: `tests/backend/src/referral.test.ts`, "pays the referrer in the coin's own Quote Asset on a referred buy, shown in the quote and recorded on the trade".
- A referred buy paid with SOL and a referred sell pay the referrer what the quote said, and leave the platform's part unchanged: `tests/backend/src/meteora-rebates.test.ts`, "pays the referrer out of Meteora's part of the fee, on a buy paid with SOL and on a sell: the trader pays what an unreferred trade pays, and the platform collects the same".
- After Graduation: `tests/backend/src/meteora-rebates.test.ts`, "is not paid after Graduation, and the quote says why".
- A referred buy through the SOL route, paid in USDC: `tests/backend/src/meteora-fees-quotes.test.ts`, "pay a referrer in the asset on a buy paid with SOL through the SOL route, out of Meteora's part of the fee".
- A referrer equal to the trader is refused at prepare (400) and a referrer that is not an address is refused at quote (400): `tests/backend/src/referral.test.ts`, "refuses a referrer that is the trader, or not a wallet".
- `/fees` shows `feeModel.referral` and who gives it up: `tests/ui/src/pages.spec.ts`, "the Fees page lists every fee from the platform facts, and the landing's footer leads to it" (the "Referral share" row); the same test expects the Budget Table's "Referrals on every pair" row to say "Not built yet".
- The `/api` page has a "Referrals" section: `tests/ui/src/pages.spec.ts`, "the API page is the whole reference, answered live, and the header and footer link to it" (the section's title, and that the venue pays it).
- The `?ref=` link on the site (the page reading it, the trade panel sending it, dropping a self-referral): not tested (no file under `tests/ui/src` names `ref=` or `referrer` for a Solana coin).
- `REFERRAL_SHARE_BPS` validation: not tested.
- The Indexer attributing a referrer on a trade it did not build: not tested.
- The asset page's "Referral share" row: no assertion found in `tests/ui/src` (it may appear in a pixel baseline; not checked).
- EVM, briefly: `tests/backend/src/evm-trade.test.ts` ("a Reward Launch's tax and a referrer's fee are quoted as the hook books them, the referrer credited in the swap"; "a Listing whose Referrer Fee cap is nothing names nobody, and the API's own rate never passes a cap"; "a Referrer Fee named inside the window is quoted as the hook takes it: less than named at first, and never part of the Opening Fee"), `tests/backend/src/evm-indexer.test.ts` ("an exact-out buy naming a referrer appears with what the wallet paid and the Referrer Fee credited"), `tests/backend/src/evm-fees.test.ts` (the fee arithmetic), `contracts/test/unit/Referrer.t.sol` (cap, malformed `hookData`, our own contracts refused, "namingYourself_gainsNothing", payout cases) and `contracts/test/unit/NoReferrer.t.sol`.
  Of the EVM tests only the first two in `tests/backend/src/evm-trade.test.ts` were read in full for this record; the others are listed by their names.

## How to change it

- Change Solana's rate: not ours to do; it is a fifth of Meteora's part of the curve fee, so it moves only when the curve fee does ([the fee model](fee-model.md)).
- Change the Referrer Fee the API names on an EVM chain by default: `REFERRAL_SHARE_BPS` in both blocks of `apps/api/wrangler.jsonc`, and a deploy.
- Switch referrals off on Solana: `curveReferral` in `apps/api/src/venues/meteora/market.ts` is where a quote says whether one applies; there is no setting.
  An integrator building its own transaction can still name a referral account; the platform cannot prevent that, and loses nothing by it.
- Pay a referrer after Graduation too: `noPoolReferral` in the same file, and the swap's account; the owner's decision first.
  The off-chain "referrals on every pair" program is the Budget Table's `referrals` row and has no code yet.
- Make the referral last beyond the linked page (a cookie, a code instead of a wallet): new work in `apps/web`; today `referrerFrom` is the only reader and the value is a prop.
- Show a referrer what they earned: new work; the data is `trades.referrer` and `trades.share_fee`, with no index on `referrer` (not found in `packages/db/src/schema.ts`).
- Change who can refer: the refinement in `PrepareTradeRequest`; the quote endpoint parses `TradeQuoteQuery` and so does not apply it.
- What depends on it: the launch form's First Buy passes `referral: null`; EVM's Keeper and books read `trades.referrer` and `trades.share_fee` for a different purpose (Credits), so those columns are shared between the two chain families.
- What cannot be changed: DBC's share; a share already paid on-chain; the referrer on a trade row already written.
- Hazards:
  - `fees.raydium` of a quote, the venue's part, includes the referrer's share, so the two are never added together.
  - The referrer's token account is created by the trader's transaction, which adds an instruction and an account; a routed buy that no longer fits is refused with 422 ("doesn't fit in one transaction").

### Repeated figures (hazards)

- The 50 bps of `REFERRAL_SHARE_BPS`: `referralShareBps` in `config` in `apps/api/src/env.ts` (the default, and "50 unless set" in the comment in `Bindings`), the top-level `vars` and `env.devnet.vars` of `apps/api/wrangler.jsonc`, `referralShareBps` in `tools/stack/src/index.ts`, and a comment in `tests/backend/src/evm-trade.test.ts` ("0.50% on this stack"); the runbook names the variable and no figure.
- The `/api` page states no rate: the "Referrals" section of `SECTIONS` in `apps/web/src/app/(terminal)/api/reference.tsx` names the fields that carry one; `tests/ui/src/pages.spec.ts`, "the API page is the whole reference, answered live, and the header and footer link to it", fails on a percentage there.
- The self-referral rule, three homes: `PrepareTradeRequest` in `packages/contract/src/trades.ts` (prepare), `referral` in `TradePanel` in `apps/web/src/components/TradePanel.tsx` (the web), and for EVM `PrepareEvmTradeRequest` in `packages/contract/src/evm.ts` with `referral` in `EvmTradePanel` in `apps/web/src/components/EvmTradePanel.tsx`.
- EVM: the 500 bps ceiling in `contracts/src/QuoteRegistry.sol` `MAX_REFERRER_FEE_CAP_BPS = 500` and again on `referrerFeeBps` of `EvmTradeQuoteQuery` in `packages/contract/src/evm.ts` `.max(500)`; the test cap 100, `REFERRER_FEE_CAP_BPS` in `tools/stack/src/evm.ts` and `referrerFeeCapBps` under `rehearsal` in `contracts/script/config/robinhood-testnet.json`.
- Searched for and not found: any referral rate in `apps/web/src` (searched `referr`, `shareFee`, `share fee`, `ref=`); any cookie or storage of the referrer; any link builder for `?ref=`.

## History

- 2026-09-28: the public API with referrals (stoker#21), commit af3d90c3: `referralShare` per Quote Asset, `trades.share_fee` and `trades.referrer` (migration `0011_api_keys_and_announcements`), `tests/backend/src/referral.test.ts`.
- 2026-10-10: the asset page's "Referral share" row first appears (PR stoker#91, found with `git log -S`).
- 2026-10-26: the `/api` reference with its "Referrals" section (PR stoker#119).
- 2026-10-30: owner's verdict, the asset page's referral share in words with a link to `/fees`; built in PR stoker#158 (merged 2026-11-02), which also adds the "Referral share" row to `/fees`.
- 2026-11-09: "referrals on every pair" becomes a Budget Table row at 0 (stoker#187, migration `0025_budget_table`).
- 2026-11-23: ADR 0027 names the EVM Referrer Fee (stoker#235).
- 2026-11-24: the Referrer Fee in the contracts and the Quote Registry (stoker#243, PR stoker#266).
- 2026-11-28: the API and the site trade with an EVM wallet, `?ref=` and `referrerFeeBps` included (stoker#253, PR stoker#288).
- 2026-11-29: the Referrer Fee's cap on `/fees` and `GET /v1/platform` (stoker#256, PR stoker#307).
- 2026-12-10: this record written for issue #23 of this repository.
- 2026-12-10, #12: referrals on Meteora: DBC's own referral account, a fifth of Meteora's part of a curve trade's fee, stated from the chain.
- 2026-12-17, #84: the curve fee is 1.25%, so a referrer's part is 0.05% of a trade, where it was 0.04%.
- 2026-12-18, #19: Meteora is the only Solana venue; the feature ran on another venue before. `REFERRAL_SHARE_BPS` is the EVM chains' alone.
