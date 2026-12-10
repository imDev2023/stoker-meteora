# Chart Marks and Mentions

- In one line: Circles on a coin's candles that say who traded at what market cap (the Trade Marks, live) and which post on X named the coin (the Mentions, built and switched off).
- Venue: Any: reads indexed trades

## What it does

A coin's chart carries Chart Marks: circles on the candles, each with a picture in it, that say who traded at what market cap and which post on X named the coin.

Live today, the Trade Marks:

- `GET /v1/launches/:mint/marks` answers one Trade Mark per candle, wallet and side, with how many trades it stands for, the coins and the Quote Asset summed over them, the signature and time of the last one, and the market cap right after it (its price after, times the supply).
- Nothing is stored for them: they are computed from the indexed trades on every request.
- By default (`trades=key`) only the key wallets' trades are marked: the visitor's own wallet (`wallet=`), the Notable Wallets, the Creator, the Snipers and the ten largest holders by their trades, each mark saying why in `roles`.
- `trades=all` marks every trade and `trades=none` marks none.
- A candle carries ten marks at most, the key wallets kept before the rest and then the largest trades, and one answer carries 2,000 Trade Marks at most, the latest candles first.
- A Notable Wallet is a wallet the operator names after its owner's X account; its Trade Marks carry the handle, the name and the picture the operator gave, which the API copies into its bucket once.
- Every other wallet's picture is its generated avatar, two hues from its address, served as an SVG at `/avatars/wallet/:wallet`; copied pictures are served at `/avatars/x/:id` and `/avatars/notable/:wallet`.
- On the coin's page the chart's head has a "Trades" toggle once the coin has traded, a legend under the plot says what the rings mean and whose trades are marked, and "Show every trade" switches to every trade.
- A "Posts" toggle joins it, pressed, and "Post on X" joins the legend, once the coin has a post to show: from the first post a marks answer carries, and from then on for that visit.
- A buy's ring is the up colour, a sell's the down colour, a post's the accent; a tooltip says who, what and at what market cap.
- An EVM coin's chart has the same marks, with the Snipe Window counted in the seconds its Opening Fee runs.
- The region gate can withhold the marks in a country under the feature name `chart-marks`; the chart then asks for none and shows no toggle and no legend.

Built, and switched off, the Mentions:

- The mentions job (`mentions`, on the ten-minute cron) searches X through twitterapi.io, a paid service, for each Solana coin that traded in the last half hour, ten coins a run at most, for posts naming the coin's mint address, its page's link or its ticker as a cashtag.
- Each post found is stored once per coin with the market cap the coin stood at when it was posted, its author's picture is copied into the bucket, and the marks endpoint answers it as a Mention on the candle it falls in.
- The job runs only when `TWITTERAPI_API_KEY` is set.
  It is set on no Worker, so nothing is searched, on the cron or by hand, and no coin has Mentions.
- While the Mentions are off no coin has a post, so no chart offers the "Posts" toggle or the legend's "Post on X" (#33; until then every traded coin showed both, pressed, with nothing behind them).
  The site has no way to ask the API whether the Mentions are on, so the chart goes by what it is answered: a coin with no stored post looks the same whether they are off or on.
- Nothing the job does moves on chain or reaches the Ledger.

## The rule it follows

- ADR 0018 (`docs/adr/0018-chart-marks-and-x-mentions.md`), accepted for stoker#160, the owner's ask of 2026-10-31: the chart tells a coin's story the way other terminals do.
- The owner's verdict of 2026-11-09 (`docs/agents/settled.md`, "Chart marks"): the Trade Marks alone are live; the Mentions stay built but off, and are switched on only if the community asks for them.
- The same verdict, and a hard rule of `CLAUDE.md`: `TWITTERAPI_API_KEY` is never set from a session, the mentions code is never removed, and the search is never replaced with another paid source without the owner's word.
- The owner's rule on spending: every paid call is asked for first, which is why the job cannot start on its own without the key.
- The Snipe Window and the Snipers are ADR 0013's (`docs/adr/0013-trust-figures-from-indexed-trades.md`), and the marks count them as Bundle Radar does.
- The region gate is ADR 0014's: nothing is withheld upfront, and a row is written only on request.
- `apps/web` stays a pure client of the API (ADR 0003): the marks, the roles and the pictures all come from the API.
- The words are `CONTEXT.md`'s: Chart Mark, Trade Mark, Mention, Notable Wallet, Sniper, Snipe Window.
- An agent's calls inside the ADR, never ruled on by the owner one by one: the ten largest holders as a key role, the half hour and the ten coins a run, the two minutes of overlap between searches, the retry counts.

## Settings

Nothing of this project is deployed, so "today" is the code's default unless a line says otherwise.

| Setting | Its one home | Today | Who may change it |
|---|---|---|---|
| The Mentions' switch | The Worker secret `TWITTERAPI_API_KEY`, declared in `apps/api/src/env.ts` (`mentionsConfig`) | Unset everywhere; a test stack sets the stand-in's own key | The owner alone |
| Where the job searches | `TWITTERAPI_API_URL` in `apps/api/src/env.ts`, falling back to the constant of the same name there | `https://api.twitterapi.io`; a test stack names its stand-in; refused when `CLUSTER` is `mainnet` | Tests only |
| Coins searched a run | `MENTIONS_COINS_MAX` in `apps/api/src/env.ts` | 10 unless set, a whole number from 1 to 100; no wrangler file sets it; a test stack sets 100 | The owner, since it caps a run's cost |
| How lately a coin must have traded | `MENTIONS_ACTIVE_SECONDS` in `apps/api/src/env.ts` | 1800 unless set; no wrangler file sets it | The owner, since it decides how many coins are searched |
| The job's clock | `CRONS.rewardRounds` in `apps/api/src/index.ts`, shared with the Reward Engine | `*/10 * * * *` | A code change, with the copies below |
| Overlap between two searches of a coin | `OVERLAP_SECONDS` in `apps/api/src/mentions.ts` | 120 seconds | A code change |
| A stored post's text | `TEXT_MAX` in `apps/api/src/mentions.ts` | 1,000 characters | A code change |
| Tries of one search, the longest wait, the timeout | `ATTEMPTS`, `RETRY_MAX_MS`, `REQUEST_TIMEOUT_MS` in `apps/api/src/mentions.ts` | 3 tries, 5 seconds, 15 seconds | A code change |
| A ticker searched as a cashtag | `CASHTAG` in `apps/api/src/mentions.ts` | A letter, then up to nine letters or digits; any other ticker is searched by address and link alone | A code change |
| The site's address in the link searched | `WEB_ORIGIN` (its first entry), `apps/api/wrangler.jsonc` | `http://localhost:3100` in development | Whoever deploys |
| Marks on one candle | `MARKS_PER_CANDLE` in `packages/contract/src/marks.ts` | 10, the most the chart library draws on a bar | A code change; more is never drawn |
| Trade Marks in one answer | `TRADE_MARKS_MAX` in `packages/contract/src/marks.ts` | 2,000 | A code change |
| The roles and their order | `MARK_ROLES` in `packages/contract/src/marks.ts` | you, notable, creator, sniper, holder; the order is which mark a full candle keeps | A code change |
| Largest holders marked | `TOP_HOLDERS` in `apps/api/src/routes/marks.ts` | 10 | A code change |
| The Snipe Window on Solana | `SNIPE_WINDOW_SLOTS`, default `SNIPE_WINDOW_DEFAULT_SLOTS` in `apps/api/src/env.ts`; the trust figures own it (`docs/features/indexer.md`) | 5 slots; 40 on the backend stack, 100,000 on the UI stack | The operator |
| The Snipe Window on an EVM chain | The factory's Opening Fee seconds, read by `evmSnipeSeconds` in `apps/api/src/evm/coinReads.ts` | 20 seconds on the test fork | The chain's deployment |
| The Notable Wallets | Rows of `notable_wallets`, written by `POST /v1/operator/notable-wallets` | Empty until the operator adds one | The operator, with `OPERATOR_TOKEN` |
| A Notable Wallet's handle, name and picture address | `XHandle` and `NotableWalletInput` in `packages/contract/src/marks.ts` | At most 15, 50 and 500 characters; a Solana address only | A code change |
| A copied picture | `PICTURE_MAX_BYTES` and `FETCH_TIMEOUT_MS` in `apps/api/src/pictures.ts` | 1 MB, 10 seconds; PNG, JPEG, GIF or WebP by its first bytes; https only on mainnet | A code change |
| How long a browser keeps a picture | `servePicture` and `walletAvatar` in `apps/api/src/pictures.ts` | A day for a copied picture; a year, immutable, for a generated avatar | A code change |
| The generated avatar | `avatarHues` in `packages/contract/src/marks.ts`, drawn at 64 by 64 in `apps/api/src/pictures.ts` | Two hues from the address | A code change, with the copies below |
| The marks' size, tooltip length and words | `MARK_SIZE`, `TEXT_MAX`, `LONG_WORD` and `ROLE_WORDS` in `apps/web/src/lib/chartMarks.ts` | 18 pixels; 160 characters; a word of 25 characters or more is shortened | A code change, then the baselines |
| What the chart opens on | The `shown` state in `apps/web/src/components/CoinChart.tsx` | The key wallets' trades and the posts | A code change |
| When the "Posts" toggle is offered | The `hasPosts` state in `apps/web/src/components/CoinChart.tsx`, set by the datafeed's `onMarks` | From the first post an answer carries; never while the Mentions are off | A code change |
| The region gate's name for the marks | `CHART_MARKS_FEATURE` in `apps/web/src/components/CoinChart.tsx` | `chart-marks`; no country withholds it | The operator writes the row |

What switching the Mentions on would cost (ADR 0018, at the defaults above): twitterapi.io charges about $0.15 per thousand posts returned and at least $0.00015 a request.
A run is at most ten pages of twenty posts, about $0.03, so at most about $0.18 an hour and $4.30 a day, reached only when ten coins trade all day and each is named by twenty new posts every ten minutes.
A quiet coin costs one empty request a run while it trades, and nothing once it stops.

## Where the code lives

The API owns the feature; its interface is one read endpoint, three operator endpoints, one job and three picture routes.

- `packages/contract/src/marks.ts` - the contract: `MarkQuery`, `MarkList`, `TradeMark`, `MentionMark`, `MarkRole`, the Notable Wallet shapes, the two limits and `avatarHues`.
- `apps/api/src/routes/marks.ts` - `GET /v1/launches/:mint/marks` (`markRoutes`: the Trade Marks from `trades`, the key wallets in `keyWallets`, the Mentions from `coin_mentions`) and the operator's `GET`, `POST` and `DELETE /v1/operator/notable-wallets` (`operatorMarkRoutes`).
- `apps/api/src/mentions.ts` - the mentions job: `pollMentions`, and `mentionQuery`, the one place the search is worded.
- `apps/api/src/pictures.ts` - `copyPicture`, `servePicture`, `walletAvatar` and the bucket keys (`x-avatars/<author id>`, `notable-avatars/<wallet>`).
- `apps/api/src/index.ts` - mounts both routers, serves the three `/avatars/` routes outside `/v1`, runs the job on the cron only when the key is set, and offers `POST /v1/operator/jobs/mentions`; an EVM coin's marks pass through `EVM_COIN_READS` there.
- `apps/api/src/env.ts` - `mentionsConfig`: null without the key, which is how the job knows to call nothing.
- `apps/api/src/evm/coinReads.ts` - `evmSnipeSeconds`, the Snipe Window of an EVM coin.
- `packages/db/src/schema.ts` - `coin_mentions` (one row per coin and post), `mention_polls` (where each coin's search last reached) and `notable_wallets`; created by `packages/db/migrations/0024_chart_marks.sql`, each given its `chain` column by `packages/db/migrations/0035_chains.sql`.
  No code sets or reads those three `chain` columns, and every row holds the default, `solana`, which is true of every row there can be (#40, looked at and left): the mentions job searches Solana's coins alone (`l.chain = 'solana'` in `apps/api/src/mentions.ts`), and a Notable Wallet is a base58 address (`NotableWalletInput`).
  The marks route needs no chain to find a coin's rows, since a coin's address is one chain's.
  Whoever brings the Mentions or the Notable Wallets to an EVM chain writes the column then: the job's two inserts from the coin's own row, and the operator's from the address's form.
- The bucket is `METADATA_BUCKET`, the one the coin images use (`docs/features/permanent-metadata.md`); the pictures sit under prefixes of their own.
- `tools/stack/src/x.ts` - the stand-in for twitterapi.io: its advanced search with twitterapi.io's shapes, a 401 without its key, a 429 on request, the authors' pictures, and `POST /stand-in/posts`, `POST /stand-in/rate-limit` and `GET /stand-in/requests` for tests.
- `tools/stack/src/index.ts` - starts the stand-in on every stack and gives the API its address and key, so no test or stack job ever reaches twitterapi.io.
- `pnpm stand-ins` (`tools/stack/src/stand-ins.ts`) does not start it, so a development API has no key and shows no Mentions.
- `apps/web/src/lib/api.ts` - `getMarks`, the site's one read of the endpoint.
- `apps/web/src/lib/datafeed.ts` - the datafeed's `getMarks`, which the chart library calls range by range; it drops an answer that arrives after the visitor changed what the marks show or connected another wallet.
- `apps/web/src/lib/chartMarks.ts` - `toChartMarks`: each mark's ring, picture, label, tooltip sentence and click target, and the draw order on a bar.
- `apps/web/src/components/CoinChart.tsx` - the "Trades" toggle, the "Posts" toggle once the coin has a post, the legend, "Show every trade", the region gate's check (`useRegion`, the gate's only reader), the click that opens a post on X, and `data-marks` on the plot with the count drawn.
- `apps/web/src/components/CoinMarket.tsx` and `apps/web/src/components/EvmCoinMarket.tsx` mount the chart for each chain family.
- `apps/web/src/app/(terminal)/api/reference.tsx` - the public reference's words for the marks endpoint and the Notable Wallets.

What it reads from other features: the indexed trades and a Launch's Creator, supply and launch slot (`docs/features/indexer.md`), the candle intervals of the candles endpoint (`BUCKET` in `apps/api/src/routes/trades.ts`), and the chart library itself, Advanced Charts, which another record covers.

## What guards it

On a Meteora coin, `tests/backend/src/meteora-indexer.test.ts` holds the marks to the trades the test sent straight to DBC and DAMM v2: every wallet's trades on each side summed, with the `creator` and `sniper` roles, before and after Graduation (issue #16).

`tests/backend/src/marks.test.ts`, black box over the API and the stand-in:

- "marks the key wallets' trades by candle, wallet and side, every trade on request, and a notable wallet by its X account" proves the grouping, the sums, the last signature and the market cap against the trades list; the roles of the Creator, two Snipers, the holders, a Notable Wallet and the visitor's own wallet, and that a wallet with no role is left out by default; the Notable Wallet's handle and copied picture, byte for byte; the generated avatar's two hues; an empty range and `trades=none`; the operator's list; and a removal taking the name, the role and the picture away.
- The same test proves ten marks a candle with the key wallets kept, on the one day's candle all its trades share.
  It runs at any hour (#40): a hook before the test waits for the next UTC day when the day has less left than the test's own four minutes, where until then a run across midnight skipped the part without saying so; "waits for the next UTC day only when the day ends before a test of one day's candle could" holds the wait's arithmetic.
- "refuses a bad request, an unknown coin and an operator call without the token" proves the 400 for an unknown interval and for `to` before `from`, the 404 for an unknown coin, the 401 without `OPERATOR_TOKEN`, and the 400 for a bad handle and for a picture that is no image.
- "searches the coins that traded lately, stores each post once with its author's picture, tries a 429 again and leaves the Ledger alone" proves the search's three terms and its `since_time`, that a coin that never traded is not searched, that another coin's post and a post from before the coin existed are not this coin's, the stored author, link, text, market cap and candle, the copied picture, a second run storing nothing twice and searching from later, a persistent 429 ending the run early as a success, and the Ledger untouched.
- "calls nothing without TWITTERAPI_API_KEY, on the cron or by hand" proves the switch: an API started without the key answers the manual run with a reason and no search, and its ten-minute cron reaches the stand-in with nothing.

Other suites:

- `tests/backend/src/evm-site.test.ts`, "trust figures and the chart's marks: the Snipe Window is the Opening Fee's seconds": an EVM coin's Creator, Sniper and the visitor's wallet carry their roles; skipped by name on a stack with no fork.
- `tests/backend/src/evm-robustness.test.ts` runs the mentions job with EVM coins on the board and expects it to succeed.
- `tests/ui/src/trading.spec.ts`, "the chart marks who traded, the visitor's own trades among them, and the posts on X that named the coin": a traded coin with no post offers the "Trades" toggle alone and a legend without "Post on X"; once a post names it the "Posts" toggle is there, pressed, and stays when switched off; the chart asks for the key marks with the connected wallet, draws each of them and the post (`data-marks`), the legend's entries and sentence, "Show every trade" and back, both toggles, a post's tooltip with its long word shortened, and a click opening the post on X (answered inside the test).
- `tests/ui/src/visual.spec.ts`, "a post's mark on the chart and its tooltip": the baselines `chart-post-mark.png` and `chart-post-tooltip.png` at the desktop width, light and dark, from the post `tests/ui/src/seed.setup.ts` seeds; the phone looks only prove the mark is drawn.
- `tests/ui/src/evmSite.spec.ts`, "a row in the region gate hides the chart's marks on a coin of either family, and nowhere else": no marks request from a withholding country; skipped on a stack with no fork, so the gate on the marks has no test on a Solana-only stack.
- `tests/ui/src/fixtures.ts` holds the helpers: `postOnX`, `runMentions`, `postMarkAt`, `hoverMark`, `markTooltip`.

Not tested:

- The 2,000 Trade Marks an answer carries at most, and the largest-trade order among marks of the same rank.
- Ten Mentions a candle at most, and a post from before the first trade sitting on the first candle.
- A 402, 401 or 403 from twitterapi.io failing the run, a server error tried again, and a refused search listed under `failed`.
- `MENTIONS_COINS_MAX` as a cap (every stack sets 100) and its bounds, and a coin that last traded more than `MENTIONS_ACTIVE_SECONDS` ago being left out.
- `TWITTERAPI_API_URL` refused on mainnet.
- That the mentions job searches no EVM coin; only that it succeeds beside them.
- That the cron runs the job when the key is set; every test runs it by hand.
- A stored post's text cut to 1,000 characters, a picture over 1 MB, an http picture on mainnet, and the cache lifetimes.
- Replacing a Notable Wallet, and a new post without a picture deleting the old one.
- The generated avatar for an EVM address and the 404 for a string that is no wallet.
- A Trade Mark's tooltip words, the draw order on a bar, and a late answer dropped by the datafeed (`docs/agents/traps/web.md` tells how it was found).

## How to change it

Switching the Mentions on:

1. It is the owner's alone, and it starts a paid service: no session sets the key, on any Worker or stack.
2. The owner sets the Worker secret `TWITTERAPI_API_KEY`; no code changes and nothing is redeployed.
3. From the next ten-minute cron the job searches, and `GET /v1/operator/jobs` shows each run's summary (`searched`, `found`, `rateLimited`, `failed`).
4. A 402, 401 or 403 fails the run and raises the `job_failed` alert, so credits running out reach the operator.
5. Deleting the secret switches it off again.
   Posts already stored stay in `coin_mentions` and stay on the charts, since the marks endpoint reads the table whether or not the key is set.
   The web needs no switch of its own: a chart offers "Posts" as soon as its coin has one.
6. This project has no Worker yet (`CLAUDE.md`, hard rules), so today there is nowhere to set it.

Offering "Posts" on every traded coin again, post or no post: drop `hasPosts` from the three places `apps/web/src/components/CoinChart.tsx` reads it, and re-shoot every traded coin's page.
A switch the API answers (a field of `GET /v1/platform`) would let the chart tell "off" from "no post yet"; nothing asks for one today.

Changing the coins a run or the window:

1. Set `MENTIONS_COINS_MAX` or `MENTIONS_ACTIVE_SECONDS` on the Worker; neither is in `apps/api/wrangler.jsonc` today.
2. Both move the cost ceiling, so it is the owner's call, and ADR 0018's cost paragraph is rewritten with the new figures.
3. The defaults, 10 and 1800, are literals inside `mentionsConfig` in `apps/api/src/env.ts`, repeated in that file's comments and in the ADR's text.

Adding or removing a Notable Wallet:

1. `POST /v1/operator/notable-wallets` with `OPERATOR_TOKEN`: `wallet`, `handle`, and optionally `name` and `avatarUrl`.
2. Posting the same wallet again replaces what is known of it; without `avatarUrl` the stored picture is deleted.
3. `DELETE /v1/operator/notable-wallets/:wallet` removes the name and the picture.
4. Only a Solana address is taken: the contract's wallet is base58, and so is `/avatars/notable/:wallet`.

Changing which wallets are key, or adding a role:

1. `MARK_ROLES` in `packages/contract/src/marks.ts` (its order is the keeping order), then `keyWallets` in `apps/api/src/routes/marks.ts`.
2. `ROLE_WORDS` in `apps/web/src/lib/chartMarks.ts` is typed by the role, so the typecheck fails until the new role has its words.
3. By hand: the legend's sentence in `apps/web/src/components/CoinChart.tsx`, which `tests/ui/src/trading.spec.ts` expects word for word, the reference's text, `CONTEXT.md` and ADR 0018.

A new kind of mark:

1. A new array on `MarkList` and its query switch in the contract, filled in `apps/api/src/routes/marks.ts`.
2. Drawn in `toChartMarks` with a place in `rankOf`, a toggle and a legend entry in `CoinChart.tsx`.
3. `pnpm test:ui --update-snapshots=changed`, every changed image looked at, then a plain run.

Withholding the marks in a country: the operator writes a row for `chart-marks` in the region gate (`PUT /v1/operator/region-gates`), on request only.

Dropping the cashtag from the search, which ADR 0018 names as the answer to noise from another chain's coin: `mentionQuery` in `apps/api/src/mentions.ts`, then the expectation in `tests/backend/src/marks.test.ts`.

Hazards, figures that live in more than one place:

- The cron: `CRONS` in `apps/api/src/index.ts` must match the `crons` lists in `apps/api/wrangler.jsonc`, which appear twice there, and `tests/backend/src/marks.test.ts` spells `*/10 * * * *` itself.
- The generated avatar: `avatarHues` is written out a second time in `apps/web/src/components/WalletButton.tsx` (`Avatar`), and the two colour stops (`70% 56%` and `72% 38%`) are spelled in `apps/api/src/pictures.ts`, `apps/web/src/lib/chartMarks.ts`, `WalletButton.tsx` and the backend test.
- The candle widths: `BUCKET_SECONDS` in `apps/api/src/routes/marks.ts` repeats, in seconds, `BUCKET` of `apps/api/src/routes/trades.ts`; a new interval needs both.
- Ten a candle: `MARKS_PER_CANDLE` is also the words "Every trade, up to ten a candle." in `CoinChart.tsx` and in `tests/ui/src/trading.spec.ts`.
- Ten holders: `TOP_HOLDERS` is this route's own; the trust card's "Top 10" is a literal of its own in `apps/web/src/components/TrustCard.tsx`.
- The picture limit: `PICTURE_MAX_BYTES` is also the words "under 1 MB" in the refusal in `apps/api/src/routes/marks.ts`.
- The backend stack's Snipe Window, 40, is set in `tools/stack/src/index.ts` and repeated as `SNIPE_WINDOW_SLOTS` in `tests/backend/src/marks.test.ts`.
- The search's wording: the stand-in's parser in `tools/stack/src/x.ts` reads exactly what `mentionQuery` writes, and holds twitterapi.io's twenty posts a page as a literal.
- The region gate's name: `CHART_MARKS_FEATURE` is also a literal in `tests/ui/src/evmSite.spec.ts`.
- `TEXT_MAX` names two different figures: 1,000 stored (`apps/api/src/mentions.ts`) and 160 shown (`apps/web/src/lib/chartMarks.ts`).

What depends on this feature: the coin page's chart of both chain families, the public reference, and the UI seed's post on Harbor Lights, which two baselines show.

What the Meteora rebuild touches (ADR 0031): nothing in this feature names LaunchLab or Raydium.
The marks read only the indexed `trades` rows (trader, side, amounts, `price_after`, slot, block time) and a Launch's Creator, supply, decimals and launch slot.
Issue #16, the Indexer on DBC and DAMM v2, must keep writing those for the marks, the Snipers and the stored market caps to stay true; issue #18, the site, finds no venue's name in the chart's words.

What cannot change:

- The mentions code is never removed, and the key is never set from a session (owner, 2026-11-09).
- The search is never replaced with another paid source without the owner's word.
- A post is stored once per coin, keyed by the coin and the post's id, with the market cap of that moment; a later run never rewrites it.
- The chart library draws ten marks on a bar at most, whatever the API answers.

## History

- 2026-10-31: the owner asks for trades and posts on X as marks on the coin's chart (stoker#160).
- 2026-11-08: built in the relay's charts lane, with ADR 0018, migration `0024` and the stand-in for twitterapi.io.
- 2026-11-09, stoker#180: merged by the owner's word; on stoker's devnet the same day.
- 2026-11-09, stoker#182: the owner's verdict recorded: the Trade Marks alone are live, the Mentions stay built and off, `TWITTERAPI_API_KEY` unset on every Worker.
- 2026-11-09: the backend test's wait for the Snipe Window counted in slots, after a loaded machine made a Notable Wallet's trades count as snipes (`docs/agents/traps/dev-stacks.md`).
- 2026-11-12: the datafeed drops an answer that arrives after the visitor changed what the marks show (`docs/agents/traps/web.md`).
- 2026-11-25, stoker#272 (stoker#252): the three tables get a `chain` column, and the mentions job searches Solana's coins alone.
- 2026-11-29, stoker#307 (stoker#256): an EVM coin has marks, its Snipe Window the Opening Fee's seconds; the region gate's `chart-marks`; a generated avatar for an EVM address.
- The X-linked names of stoker#160's third part wait on sign-in (stoker#159); until then the Notable Wallets are the only source of an X name on a trade.
- 2026-12-10, #22: this record written, as the product stands.
- 2026-12-10, #33: the "Posts" toggle and the legend's "Post on X" are offered only once the coin has a post, so nothing shows them while the Mentions are off; the unused `Gated` export leaves `RegionGate.tsx` (owner, 2026-12-10).
- 2026-12-10, issue #16: the marks of a coin on Meteora are held by a test, with trades the API never built.
- 2026-12-10, #40: the ten-marks-a-candle part of `marks.test.ts` runs at any hour; the unset `chain` columns of `coin_mentions`, `mention_polls` and `notable_wallets` are said for what they are.
