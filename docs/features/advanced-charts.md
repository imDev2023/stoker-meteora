# Advanced Charts on the coin page

- In one line: The coin page's main panel is a chart drawn by TradingView's Advanced Charts library, served from our own origin and fed from our own candles.
- Venue: Any: candles come from indexed trades

## What it does

The coin page's dominant panel is a chart drawn by TradingView's Advanced Charts library, served from our own origin and fed from our own candles.
The component is `apps/web/src/components/CoinChart.tsx`, used by the Solana coin page (`apps/web/src/components/CoinMarket.tsx`) and the EVM coin page (`apps/web/src/components/EvmCoinMarket.tsx`).

What a visitor sees:

- A head above the plot that is the site's own: the title ("Price" or "Market cap"), the market cap and the 24h volume in the unit chosen, then the controls.
- "Chart shows": Price or Market cap (the price times the coin's own supply, read from the launch summary).
- "Currency": the Quote Asset or USD.
  USD is the Quote Asset's latest USD price, taken once when the series is opened and kept for the chart's life, so history and the live candle convert alike.
  The USD button is disabled, with a title that says why, while the Quote Asset has no USD price.
- "Candle interval": six buttons, 1m, 5m, 15m, 1h, 4h and 1d; the page opens on 1m.
  The library's own bottom bar offers five ranges (1D, 5D, 1M, 3M, 1Y), each on one of the six intervals, and picking one moves the head's control with it.
- "Marks on the chart" ("Trades" and "Posts"), once the coin has traded and the region gate does not withhold them, with a legend under the plot.
- The library's own toolbars, indicators, drawing tools, chart types and legend (open, high, low, close), with its symbol search, compare, interval menu, save and load, study templates and market status switched off.
- The chart follows the site's light or dark scheme and its theme, and draws its scales in the site's monospace font.
- The time scale is in the visitor's own time zone.

Before a coin's first trade the library is not loaded at all: the plot holds one note, "The chart starts with the first trade.", and, when the coin has a price, a second line.
On Solana the second line is "The curve opens at (price) (Quote Asset) a coin."; on an EVM chain it is "The coin starts at (price) (Quote Asset) a coin.".
When the library cannot be loaded for a coin that has traded (the script fails, or defines no widget), the plot says "The chart could not load. Reload the page to try again.".

The live candle follows the page's own refresh: the chart's read rides in the same burst as the page's other reads, every four seconds and at once after the visitor's own trade.

Out of scope: the asset page's market chart (`apps/web/src/components/MarketChart.tsx`, stoker#124) is TradingView's free widget web component loaded from TradingView's servers, a different thing with no part in this record.

## The rule it follows

ADR 0017, `docs/adr/0017-advanced-charts-fetched-at-build-time.md`, and for the marks ADR 0018, `docs/adr/0018-chart-marks-and-x-mentions.md`.
The chart is a pure client of the public API (ADR 0003, `docs/adr/0003-server-built-transactions.md`).

The owner's decisions:

- 2026-10-26: Advanced Charts with our own data is the upgrade path from the earlier Lightweight Charts chart (ADR 0017).
- 2026-10-27: the owner's GitHub account was granted TradingView's private repository `tradingview/charting_library` (ADR 0017).
- 2026-11-05: "Integrate Tradingview Advanced Charts which we got access too" (`docs/agents/history.md`), with the go of 2026-11-05 and 2026-11-06 (ADR 0017), stoker#126.
- 2026-10-31: the ask for marks on the chart, stoker#160 (ADR 0018).
- 2026-11-09: the mentions are off; `TWITTERAPI_API_KEY` stays unset on every Worker, so the chart shows the Trade Marks alone, and the posts are switched on by that one secret only if the community asks (ADR 0018, `docs/agents/settled.md`).

The licence terms ADR 0017 records:

- The licence allows use on our own site only.
- This repository is public, so the library can never be committed here, published to a public CDN, or served from anywhere but our own origin.
- The library's own attribution stays as the library draws it.

What was decided in the build and recorded in ADR 0017, with no separate owner's verdict recorded for each: fetching one pinned release at build time (over a private submodule or a private fork), a JavaScript datafeed in the web app (over a UDF adapter on the API), typings written by hand, the `before` and `limit` paging on the candles endpoint, joining the live read to the page's four-second refresh, and painting the chart from the site's tokens.
ADR 0017's status line reads "waiting for the owner's review", and a dated note under it (2026-12-10) records the merge of 2026-11-08, as `docs/agents/history.md` does.
The owner's verdict of 2026-12-10 (issue #30 of this repository) is in a second note there: the licence covers this project's workers.dev target.

The marks' standing rules: `TWITTERAPI_API_KEY` is never set from a session, and the mentions code is never removed (ADR 0018, the project's hard rules).

## Settings

The library and its fetch:

| Name | Home | Value today | Who may change it |
| --- | --- | --- | --- |
| `VERSION` | `apps/web/scripts/charting-library.mjs` | `v33.0.0` | A developer, with the typings check and a UI run (ADR 0017) |
| `REPOSITORY` | `apps/web/scripts/charting-library.mjs` | `tradingview/charting_library` (private) | Nobody here; access is TradingView's grant to the owner's GitHub account |
| The token | The environment of whoever runs the script | `GITHUB_TOKEN`, else `GH_TOKEN`, else the signed-in `gh` (names only; the script reads them in that order) | Whoever runs the build |
| `--optional` | The `dev` script in `apps/web/package.json` | Passed by `dev`, not by `build` | A developer |
| Where the library lands | `target` in `apps/web/scripts/charting-library.mjs` | The folder named charting_library under the web app's public folder; git-ignored (the root `.gitignore`) and ignored by the lint (`eslint.config.js`) | A developer, with the two ignore lists and `LIBRARY_PATH` |
| `LIBRARY_PATH` | `apps/web/src/lib/charting.ts` | `/charting_library/` | A developer, with the folder above |

The chart and its datafeed:

| Name | Home | Value today | Who may change it |
| --- | --- | --- | --- |
| `CANDLE_INTERVALS` | `packages/contract/src/trades.ts` | 1m, 5m, 15m, 1h, 4h, 1d | A developer (see the hazards below) |
| `CANDLES_MAX` | `packages/contract/src/trades.ts` | 500: the most candles one request answers, and the default `limit` | A developer |
| The endpoint's default interval | `CandleQuery` in `packages/contract/src/trades.ts` | 5m | A developer |
| `FIRST_INTERVAL` | `apps/web/src/components/CoinChart.tsx` | 1m | A developer |
| The first series | The `series` state in `apps/web/src/components/CoinChart.tsx` | The price, in the Quote Asset | A developer |
| `REFRESH_MS` (Solana coin page) | `apps/web/src/components/CoinMarket.tsx` | 4,000 ms | A developer |
| `REFRESH_MS` (EVM coin page) | `apps/web/src/components/EvmCoinMarket.tsx` | 4,000 ms | A developer |
| `POLL_CANDLES` | `apps/web/src/lib/datafeed.ts` | 50: the latest candles each live read asks for | A developer |
| `TIMEOUT_MS` | `apps/web/src/lib/datafeed.ts` | 10,000 ms for any one request | A developer |
| `SIGNIFICANT` | `apps/web/src/lib/datafeed.ts` | 4 significant digits on the price scale | A developer |
| `RESOLUTION` | `apps/web/src/lib/datafeed.ts` | 1m to `1`, 5m to `5`, 15m to `15`, 1h to `60`, 4h to `240`, 1d to `1D` | A developer |
| `TIME_FRAMES` | `apps/web/src/components/CoinChart.tsx` | 1D on 1m, 5D on 5m, 1M on 1h, 3M on 4h, 1Y on 1d | A developer |
| `DISABLED_FEATURES` | `apps/web/src/components/CoinChart.tsx` | Seven of the library's features (symbol search and its hot key, compare, the interval menu, save and load, study templates, market status) | A developer |
| `PHONE_WIDTH` | `apps/web/src/components/CoinChart.tsx` | 560 px: narrower, the drawing tools start hidden | A developer |
| The plot's height | `apps/web/src/components/CoinChart.module.css` | 500 px; 420 px up to 900 px wide; 380 px up to 560 px wide; before the first trade 420, 320 and 220 px | A developer, with the baselines |

The colours:

| Name | Home | Value today | Who may change it |
| --- | --- | --- | --- |
| The chart's colours | The tokens on the page's root element, defined in `apps/web/src/app/globals.css` and read by `chartLook` in `apps/web/src/lib/chartTheme.ts` | `--surface`, `--surface-2`, `--surface-3`, `--line`, `--ink`, `--ink-2`, `--ink-3`, `--accent`, `--up`, `--down`, and `--font-mono` for the type | The design's owner; the chart follows without a change of its own |
| The volume bars' opacity | `chartStudiesOverrides` in `apps/web/src/lib/chartTheme.ts` | 0.4 of the up and down colours | A developer |
| The area style's fill | `chartOverrides` in `apps/web/src/lib/chartTheme.ts` | The accent at 0.28 and 0.02 | A developer |
| The pane's top margin | `chartOverrides` in `apps/web/src/lib/chartTheme.ts` | 22, room for the marks stacked on the highest candle | A developer |

The marks:

| Name | Home | Value today | Who may change it |
| --- | --- | --- | --- |
| `TWITTERAPI_API_KEY` | A Worker secret | Unset on every Worker, so no Mention is ever found | The owner alone; never set from a session |
| `CHART_MARKS_FEATURE` | `apps/web/src/components/CoinChart.tsx` | `chart-marks`, the name a row of the operator's region gates withholds | A developer for the name; the operator for a row |
| The marks shown at first | The `shown` state in `apps/web/src/components/CoinChart.tsx` | The key wallets' trades and the posts | A developer |
| `MARKS_PER_CANDLE` | `packages/contract/src/marks.ts` | 10, the most the library draws on a bar | A developer; the library's own limit stands behind it (ADR 0018) |
| `TRADE_MARKS_MAX` | `packages/contract/src/marks.ts` | 2000 trade marks in one answer | A developer |
| `TOP_HOLDERS` | `apps/api/src/routes/marks.ts` | 10 largest holders by their trades | A developer |
| `MARK_SIZE`, `TEXT_MAX`, the long word's length | `apps/web/src/lib/chartMarks.ts` | 18 px, 160 characters of a post, 25 characters before a word is shortened | A developer |

## Where the code lives

The owner is `apps/web/src/components/CoinChart.tsx`, with `apps/web/src/components/CoinChart.module.css`.
Its interface: `CoinChart({ launch, quote, poll, hasTrades, coinDecimals, marks })`, the exported `idle` (what the page's refresh calls while no chart is drawn) and `CHART_MARKS_FEATURE`.
It sets `data-chart` on the plot (`empty`, `loading`, `ready` or `failed`) and `data-marks` (the count of marks answered), which the UI suite waits on.

How the library gets there:

- `apps/web/scripts/charting-library.mjs` downloads the pinned release of the private repository as a tarball through GitHub's API, unpacks it beside the target, and moves only its charting_library folder into place whole, so an interrupted fetch leaves nothing half done.
  A folder that already holds the pinned release (read from the library's own package description) is left alone, so only the first run of a checkout downloads anything.
- `apps/web/package.json`: `pnpm build` runs the script first and fails without it; `pnpm dev` runs it with `--optional`, which warns and goes on.
- `tools/stack/src/index.ts`: a stack started with the web (the UI suite's, through `tests/ui/src/global-setup.ts`) runs the script before it starts the web, and stops at once with "the web needs TradingView's charting library" when it fails.
- Without a token, or with one that cannot read the private repository, the script exits with an error that names the three token sources; under `--optional` it exits cleanly and the chart of a traded coin then shows its "could not load" note.
- `docs/agents/run-and-test.md` says a deploy's OpenNext build runs `pnpm run build`, which fetches the library first; this is not established from the code in this repository (`apps/web/open-next.config.ts` sets no build command).
- Served from our own origin: ADR 0017 records that OpenNext copies the public folder into the web Worker's static assets.

How it is loaded and typed:

- `apps/web/src/lib/charting.ts`: `loadChartingLibrary()` adds one script element for `charting_library.standalone.js` under `LIBRARY_PATH`, once per page.
  The promise lives outside any mount, and a failed load is forgotten so the next mount tries again.
- The same file types, by hand, the few parts of the library's API the page uses (`Datafeed`, `Bar`, `Mark`, `WidgetOptions`, `ChartWidget`, `ChartApi` and others), because the library's own typings ship inside the library.
  ADR 0017 records that they were checked against the pinned release's `charting_library.d.ts` by assigning one to the other.

The datafeed, `apps/web/src/lib/datafeed.ts`:

- `createDatafeed(coin, live)` returns `{ datafeed, poll, dispose }`; every chart gets its own.
- One symbol per series of one coin: `tickerOf(mint, series)` is the mint, the measure and the currency joined by underscores.
- History: `getBars` calls `getCandles` in `apps/web/src/lib/api.ts`, which is `GET /v1/launches/:mint/candles` with `before` set to the library's `to` and `limit` set to its `countBack`, held between 1 and `CANDLES_MAX`.
  Fewer candles than asked for tells the library there is no older data.
- Live: `poll` reads the latest `POLL_CANDLES` of each interval drawn, once per interval, and sends what changed.
  A candle before the newest drawn that changed, or a full read with a gap, resets the series instead (`resetData`).
- The page owns the clock: `CoinChart` puts `poll` into the ref the page hands it, and the page's `refresh` awaits it beside its other reads on `REFRESH_MS`.
- Bars: a candle's prices times the supply for a market cap and times the USD rate for USD; the volume from the Quote Asset's raw units into whole units.

The colours, `apps/web/src/lib/chartTheme.ts`:

- The library draws in a same-origin frame of its own, so no page CSS reaches it.
- `chartLook()` reads the tokens from the root element, normalised through a canvas into a form the library parses.
- They go in three ways: the theme (light or dark, from `data-scheme`), `chartOverrides` and `chartStudiesOverrides` for the canvas, and the library's `--tv-color-*` custom properties for its toolbars and menus.
- `paintChart` applies them; `CoinChart` calls it again whenever `data-scheme` or `data-theme` changes on the root element.
- `shareFonts` copies the page's `@font-face` rules into the frame with absolute addresses.

The marks:

Marks plug into the datafeed: it answers `supports_marks`, and its `getMarks` reads `GET /v1/launches/:mint/marks` (`apps/api/src/routes/marks.ts`, shapes in `packages/contract/src/marks.ts`) for the bars the library names, with the visitor's wallet.
`apps/web/src/lib/chartMarks.ts` turns the answer into the library's marks: a ring in the up or down colour for a Trade Mark, the accent for a Mention, a picture inside, a sentence as the tooltip, at most `MARKS_PER_CANDLE` on a bar.
A click on a Mention's mark opens the post on X.
The Trade Marks are live; the Mentions stay built but off, because `TWITTERAPI_API_KEY` is unset, is never set from a session, and the mentions code is never removed.
The marks themselves, the Mentions and the mentions job (`apps/api/src/mentions.ts`) have a record of their own, `docs/features/chart-marks.md`.

The API side that serves candles:

- `apps/api/src/routes/trades.ts`: `GET /v1/launches/:mint/candles`, with `interval`, `before` (Unix seconds, exclusive, compared with where a candle starts) and `limit`.
- Nothing is stored: each request groups the rows of the `trades` table (`packages/db/src/schema.ts`, written by the Indexer) for that coin into buckets with `date_bin`.
  A candle opens at the price before its first trade, closes at the price after its last, and its volume is the sum of `quote_amount`.
- The answer is the latest `limit` candles, oldest first; the shapes are `Candle`, `CandleQuery` and `CandleList` in `packages/contract/src/trades.ts`.
- An EVM coin's candles come from the same route and table (`EVM_COIN_READS` in `apps/api/src/index.ts`).

The public reference of both endpoints is `apps/web/src/app/(terminal)/api/reference.tsx`.

CI and cloud sessions (`.github/workflows/ci.yml`):

- The CI has three jobs, `check` (lint and typecheck), `backend` and `contracts`.
  None builds the web, runs the UI suite or fetches the library, and the workflow sets none of the three token sources for any step.
- The web's typecheck needs no library, since the typings are in `apps/web/src/lib/charting.ts`.
- A session without access to the private repository can lint, typecheck and run the backend suite, but cannot build the web or run the UI suite (`docs/agents/run-and-test.md`, ADR 0017).

Traps already met are in `docs/agents/traps/web.md` (the TradingView section) and `docs/agents/traps/ui-tests.md`.

## What guards it

`tests/ui/src/trading.spec.ts` (run locally only; the UI suite never runs in CI):

- "a trader buys, then sells half, and sees both in the history and the chart": before the first trade the plot is `empty`, the note shows and no frame exists; after the first trade the chart reaches `ready`, the library's legend names the series and shows the page's price; the live candle follows a sell without a reload; another interval redraws; Market cap and USD change the series and the head's figures.
- "the chart marks who traded, the visitor's own trades among them, and the posts on X that named the coin": the marks request carries the visitor's wallet, `data-marks` counts what was answered, the legend and its "Show every trade" switch work, the toggles clear marks, and a Mention's tooltip and click work (against the stand-in for X).
- "the chart follows the header's light or dark toggle": the frame's `--tv-color-platform-background` equals the card's surface and changes with the scheme.

`tests/ui/src/visual.spec.ts`:

- The coin page shots mask the whole plot once a coin has traded, so the baselines hold the head, the legend and the plot's size, not the candles; before the first trade the note is shown.
- "a post's mark on the chart and its tooltip" holds `chart-post-mark.png` and `chart-post-tooltip.png` (desktop looks only).

`tests/ui/src/evmSite.spec.ts`: "a row in the region gate hides the chart's marks on a coin of either family, and nowhere else" proves no marks request is made where `chart-marks` is withheld.

`tests/ui/src/fixtures.ts` serves Google Analytics empty, which the library asks for on about one chart load in fifty, so no run fails on it.

`tests/backend/src/trade.test.ts`, "curve progress, trade history and candles": the candle's open, high, low, close and volume follow the indexed trades; `before` answers a candle whole or not at all; `limit` keeps the latest; `limit=0`, `limit=501` and a non-numeric `before` answer 400.

`tests/backend/src/graduation.test.ts` proves a coin's curve trades and its pool trades after Graduation form one series of candles.
`tests/backend/src/evm-indexer.test.ts` and `tests/backend/src/evm-robustness.test.ts` prove an EVM coin's candles follow its trades, two trades in one block ordered by the log.

`tests/backend/src/marks.test.ts`: the marks endpoint's grouping, roles and limits, and "calls nothing without TWITTERAPI_API_KEY, on the cron or by hand".
`tests/backend/src/evm-site.test.ts` reads an EVM coin's marks with their roles.

Not tested:

- The fetch script itself: no test covers a missing token, a failed download, the version check or `--optional`; it is exercised only when a stack with the web starts.
- That `pnpm build` fails without a token.
- The "could not load" note and the `failed` state.
- The USD button disabled while the Quote Asset has no USD price.
- The datafeed paging back through more than one request of history in the browser (the API's `before` and `limit` are tested; the datafeed's use of them is not).
- The datafeed's reset on a changed earlier candle or a gap, and the request timeout.
- The candle, volume and scale colours (the plot is masked in every baseline); only the toolbar's background is asserted.
- The bottom bar's ranges moving the head's interval control, the hidden drawing tools on a phone, the fonts copied into the frame, and the time zone.
- The EVM note before the first trade ("The coin starts at ...") by its text.
- The hand-written typings against the library's own: the check ADR 0017 describes is done by hand, with no script in the repository.

## How to change it

A new release of the library:

1. Change `VERSION` in `apps/web/scripts/charting-library.mjs`.
2. Run the script (or `pnpm dev` in `apps/web`), which replaces the folder because its version no longer matches.
3. Check the typings in `apps/web/src/lib/charting.ts` against the new release's `charting_library.d.ts` by assigning one to the other (ADR 0017).
4. Run `pnpm test:ui`, and look at a real coin page, since the baselines mask the plot.
5. Update the copies of the version listed under the hazards.

Add or remove a candle interval:

1. Change `CANDLE_INTERVALS` in `packages/contract/src/trades.ts`.
2. Give it a bucket in `BUCKET` in `apps/api/src/routes/trades.ts` and a width in `BUCKET_SECONDS` in `apps/api/src/routes/marks.ts`.
3. Give it a resolution in `RESOLUTION` in `apps/web/src/lib/datafeed.ts` and a label in `INTERVAL_LABEL` in `apps/web/src/components/CoinChart.tsx`; check `TIME_FRAMES` still names intervals that exist.
4. Update the copies in words listed under the hazards.
5. Rerun `tests/backend/src/trade.test.ts` and `tests/ui/src/trading.spec.ts`, and re-shoot the coin page baselines, since the head's interval control changes.

Change how often the live candle is read: change `REFRESH_MS` in `apps/web/src/components/CoinMarket.tsx` and in `apps/web/src/components/EvmCoinMarket.tsx`; it is the whole page's refresh, not the chart's alone.

Change how many candles a request answers: change `CANDLES_MAX` in `packages/contract/src/trades.ts`; the datafeed follows it, and the `limit=501` case in `tests/backend/src/trade.test.ts` must move with it.

Change a colour: change the token in `apps/web/src/app/globals.css`; the chart reads it at the next paint.
A colour of the canvas that no token covers is a path in `chartOverrides`; read `docs/agents/traps/web.md` first, since a path the library's typings list can still warn in the console.

Change the head, the legend or the plot's size: edit `apps/web/src/components/CoinChart.tsx` or its stylesheet, then run `pnpm test:ui --update-snapshots=changed`, look at every changed image under `tests/ui/screenshots/darwin`, and prove it with a second, plain run.

Switch the marks off:

- In one country: the operator adds a `chart-marks` row to the region gates; nothing is redeployed.
- For one page: pass `marks={false}` to `CoinChart`.
- The Mentions are already off; switching them on is the owner's alone, by setting `TWITTERAPI_API_KEY` on the Worker, and it starts paid calls.

A new build machine or deploy target: it needs a GitHub token that can read `tradingview/charting_library`, as `GITHUB_TOKEN`, `GH_TOKEN` or a signed-in `gh`.

Hazards: the same figure written in more than one place.

- The pinned version: its home is `VERSION` in `apps/web/scripts/charting-library.mjs`; it is repeated in the header comment of `apps/web/src/lib/charting.ts`, twice in `docs/adr/0017-advanced-charts-fetched-at-build-time.md` and once in `docs/agents/code-map.md`.
- The interval list: its home is `CANDLE_INTERVALS`; it is written out again in `BUCKET` and in the 400 error's sentence in `apps/api/src/routes/trades.ts`, in `BUCKET_SECONDS` in `apps/api/src/routes/marks.ts`, in `RESOLUTION` in `apps/web/src/lib/datafeed.ts`, in `INTERVAL_LABEL` and `TIME_FRAMES` in `apps/web/src/components/CoinChart.tsx`, and in the candles entry of `apps/web/src/app/(terminal)/api/reference.tsx`.
  `RESOLUTION` is written with a type assertion, not as a checked record, and the error's sentence and the reference are plain text, so none of those three is held to the list by the type checker.
- The default interval 5m: `CandleQuery` in `packages/contract/src/trades.ts`, and again as a literal in the candles route in `apps/api/src/routes/trades.ts`.
- The refresh interval: `REFRESH_MS` is declared separately in `apps/web/src/components/CoinMarket.tsx` and `apps/web/src/components/EvmCoinMarket.tsx`, and "every four seconds" is written in comments in `apps/web/src/lib/datafeed.ts` and `apps/web/src/components/CoinChart.tsx`, in ADR 0017 and in `docs/agents/code-map.md`.
- The 500-candle limit: `CANDLES_MAX`, and again in words in `apps/web/src/app/(terminal)/api/reference.tsx`, ADR 0017 and `docs/agents/run-and-test.md`.
- The marks' ten a candle: `MARKS_PER_CANDLE`, and again in the legend's sentence "Every trade, up to ten a candle." in `apps/web/src/components/CoinChart.tsx`.
- The phone's width: `PHONE_WIDTH` in `apps/web/src/components/CoinChart.tsx` and the `560px` media query in `apps/web/src/components/CoinChart.module.css`.
- The folder's name: `target` in the fetch script, `LIBRARY_PATH` in `apps/web/src/lib/charting.ts`, the root `.gitignore` and `eslint.config.js`.
- A colour hard-coded beside the tokens: the generated wallet avatar's gradient (saturation and lightness `70% 56%` and `72% 38%`) is written in `apps/web/src/lib/chartMarks.ts`, in `apps/api/src/pictures.ts` and in `apps/web/src/components/WalletButton.tsx`, with no single home; the hues come from `avatarHues` in `packages/contract/src/marks.ts`, whose arithmetic `apps/web/src/components/WalletButton.tsx` writes out again.

What depends on this feature:

- Both coin pages and every coin page shot in the UI suite.
- The chart's marks, which have no other place to draw.
- `GET /v1/launches/:mint/candles` is public and documented on the site's API page, so another client may read it; changing its shape changes the contract.

What the Meteora rebuild will move: nothing in the chart's own code reads a chain, a DEX's SDK or LaunchLab.
The candles are built from the `trades` table alone, so they follow whatever the Indexer writes there (`price_before`, `price_after`, `quote_amount`, `slot`, `block_time`).
The one LaunchLab-shaped word in the chart is the Solana note before the first trade, "The curve opens at ...".

What cannot be changed:

- The library is never committed to this public repository, never published to a public CDN and never served from another origin (the licence, ADR 0017).
- The library's attribution stays as it draws it.
- `TWITTERAPI_API_KEY` is never set from a session, and the mentions code is never removed.
- Candles are not stored, so a coin's history on the chart is exactly its rows in `trades`; there is nothing else to correct or backfill.

## History

- 2026-09-27, commit ca0fe281: the coin page's first chart, `PriceChart` on Lightweight Charts, added with trading.
- 2026-10-26: the owner's verdict that Advanced Charts with our own data is the upgrade path (ADR 0017).
- 2026-10-27: the owner's GitHub account granted access to `tradingview/charting_library` (ADR 0017).
- 2026-10-31, stoker#134: the coin page rebuilt around the chart as its dominant panel (`docs/agents/code-map.md`).
- 2026-11-08, stoker#126, PR stoker#175 (09a8ccde): Advanced Charts on the coin pages, the library fetched at build time, the datafeed over our candles, `before` and `limit` on the candles endpoint, ADR 0017 (built 2026-11-06).
- 2026-11-08, stoker#166, PR stoker#178: the market-cap series multiplies by the coin's own supply from the launch summary.
- 2026-11-09, stoker#160, PR stoker#180 (48770052): the chart's marks, ADR 0018; the mentions left off by the owner's word the same day.
- 2026-11-12, PR stoker#202: an answer for marks as they were before the visitor changed them is dropped (`apps/web/src/lib/datafeed.ts`).
- 2026-11-12: two full UI runs in a row failed on the library's own request to Google Analytics, which the fixtures now serve empty (`tests/ui/src/fixtures.ts`; the date of that change is not established).
- 2026-11-28, stoker#253, PR stoker#288: the chart takes a coin's own decimals and says "The coin starts at ..." before an EVM coin's first trade.
- 2026-11-29, stoker#256, PR stoker#307: the marks on EVM coins, behind the region gate's `chart-marks` on either chain family.
- 2026-12-10, #25: this record written, describing the code as copied from stoker at 2a3ec870; nothing changed.
