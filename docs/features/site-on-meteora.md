# The site on Meteora: a venue's words, its programs and the deployment's clocks

- In one line: Every word the site says of a venue comes from one module, so a coin's page names its own venue, the site names the venue new coins launch on, and no page names a venue no coin here lives on.
- Venue: Any: the module holds each venue's words; DBC and DAMM v2 are what new coins launch on (ADR 0031)

## What it does

A Solana coin keeps the venue it launched on for good, and the read API says which on every coin (`venue`).
The site reads its words for a venue from one module, `apps/web/src/lib/venue.ts`.
A coin's own page (the Graduation bar, the trade panel, the coin's facts, the holder list, the trade history, the coin card) takes the words of the coin's venue, through `venueOf`.
A page about the site (the landing's trust section and footer, the Fees page, the stats, creator, rewards, burns, announcements, operator, risk and terms pages, an asset's page and the assets directory) takes the words of the venue new coins launch on, through `siteVenue`, which is `feeModel.venue` of `GET /v1/platform`.
So on a deployment whose coins live on Meteora no page says Raydium, LaunchLab or CPMM, and where a venue is named it is Meteora: "its Meteora pool", "Meteora's fee and the Platform Fee", "Every coin trades on Meteora's programs".
Copy that needs no venue names none: the hero, the footer's tagline, the board's empty state, the share image and the site's description say "any listed asset" where they said "any asset Raydium quotes".

The module also holds the few facts of a venue's programs a page has to know to say what a trade did, none of them a fee figure.
A Meteora pool of ours takes every fee in the Quote Asset, on a buy and on a sell, so the trade panel's one Fees line names no coins on a sell there (`poolSellFeeIn`); a Raydium pool takes its own fee from the coins sold.
A program's own "slippage exceeded" code tells a failed trade's reason (`slippageCodes`): 6002 on DBC and on DAMM v2, 6004 on LaunchLab and 6005 on CPMM.
A Meteora coin's tax is final from its launch, so the coin's facts say "Fixed for good: launched with nobody able to change it" at once and link the words to the launch transaction once the API has recorded it, where a LaunchLab coin says LaunchLab holds the authority until Graduation and then that it was given up.
The coin amount of an indexed curve trade is the wallet's on Meteora and the curve's own on LaunchLab (`curveAmounts`), so a taxed Meteora coin's First Buy share is shown as indexed and a LaunchLab coin's with its tax taken off (`indexedTaxBps` in `apps/web/src/lib/coinTax.ts`).
The stats page shows a Fee Keys stream only where the venue has Fee Keys or something was once collected through one, so a deployment on Meteora alone shows no column of zeros.

The footer names the venue's own programs with their addresses, for anyone who checks a site before trusting it with money: "Dynamic Bonding Curve program" and "DAMM v2 program" on Meteora, and the PlatformConfig with LaunchLab's and CPMM's on LaunchLab.
The addresses come from the API (`venuePrograms` on `GET /v1/platform`), since `apps/web` imports nothing of a chain package or a DEX's SDK (ADR 0003).

A graduated coin's page says what the venue itself kept of the raise, as an amount in the Quote Asset: "Meteora kept 0.002 SOL of the raise at Graduation."
The rate behind it is the Fees page's, like every rate.

The site says how often a job runs and how far ahead a change is announced from the deployment's own clocks, never as fixed words.
`GET /v1/platform` carries `schedule`: `feeChangeLeadSeconds` (the setting `FEE_CHANGE_LEAD_SECONDS`), and `feeCollectorSeconds` and `rewardRoundsSeconds`, each worked out from its Cron Trigger's own expression.
`apps/web/src/lib/schedule.ts` turns them into "every hour", "about once an hour", "within about an hour" and "at least a day ahead", on the Fees, announcements, rewards, stats and creator pages and on a coin's earnings and rewards cards.
A test stack whose lead is three seconds says "at least 3 seconds ahead".

The risk disclosure and the terms state no rate: each says what a fee is for and links to the Fees page, and the three legal pages carry one "Last updated" date.
The file written for language models, `apps/web/public/llms.txt`, says the site is built on Meteora; it is a static file and is edited by hand when the venue changes.

## The rule it follows

- ADR 0031 (`docs/adr/0031-solana-on-meteora-dbc-and-damm-v2.md`), accepted by the owner on 2026-12-09: the venue is DBC graduating into DAMM v2, and `/fees` stays the only page with a percentage.
- Issue #18 of this repository, the slice of the PRD (#7) that moved the site: "every place that names Raydium, LaunchLab or CPMM name Meteora where the coin lives there".
- The owner, 2026-12-10, from #30's gaps, as a criterion on #18: the risk and terms pages carry no percentage and no rate, and the three legal pages are dated the day that landed.
- The triage of #43 and #45 (2026-12-10, on #18): "at least a day ahead" and "every hour" come from the settings.
- ADR 0003: the web is a pure client of the API, which is why the programs' addresses are the API's to say.
- Agent's calls, each the owner's to overrule (recorded on #18): venue-free words ("any listed asset") where a sentence needs no venue; both venues kept in the module until LaunchLab leaves (#19), so a coin of either reads truly; the stats page hiding an empty Fee Keys stream; the periods derived from the cron expressions rather than a second constant; one date for the three legal pages; `llms.txt` written for Meteora outright, since it cannot read the API.

## Settings

| Setting | Home | Value today | Who changes it |
| --- | --- | --- | --- |
| The venue the site speaks of | `LAUNCH_VENUE` of the API, read by the site as `feeModel.venue` | `launchlab` where unset; `meteora` on the UI suite's stack | The operator, by a deploy |
| A venue's words and program facts | `VENUES` in `apps/web/src/lib/venue.ts` | One entry each for `meteora` and `launchlab` | A code change in that file alone |
| The venue's programs' addresses | `programs` in `apps/api/src/venues/meteora/platform.ts` and in `apps/api/src/venues/launchlab/platform.ts` | Meteora: DBC and DAMM v2, the same on every cluster; LaunchLab: `LAUNCHLAB_PROGRAM` and `CPMM_PROGRAM` | Nobody on Meteora; a deploy's settings on LaunchLab |
| The lead a change is announced with | `FEE_CHANGE_LEAD_SECONDS`, published as `schedule.feeChangeLeadSeconds` | A day unless set; 3 seconds on a test stack | The operator, by a deploy |
| How often the Fee Collector and the Reward Engine run | `CRONS` in `apps/api/src/index.ts`, held to `apps/api/wrangler.jsonc` by the lint, read through `cronEverySeconds` in `apps/api/src/schedule.ts` | 3600 and 600 seconds | A deploy that changes the Cron Triggers |
| The legal pages' date | `LEGAL_UPDATED` in `apps/web/src/lib/legal.ts` | The day the pages last changed | Whoever changes the text of any of the three |

## Where the code lives

- `apps/web/src/lib/venue.ts`: `VenueWords`, `VENUES`, `siteVenue` and `venueOf`; the one place a venue's words are.
- `apps/web/src/lib/schedule.ts`: `every`, `aboutOnce`, `withinAbout`, `span` and `leadAhead`.
- `apps/api/src/schedule.ts`: `cronEverySeconds`, which refuses an expression whose period it does not know.
- `apps/api/src/index.ts`: `GET /v1/platform` fills `venuePrograms` and `schedule`.
- `apps/api/src/venues/venue.ts`: `programs` on the `Venue` interface.
- `packages/contract/src/index.ts`: `venuePrograms` and `schedule` on `PlatformInfo`.
- A coin's page: `apps/web/src/components/CurveProgress.tsx`, `apps/web/src/components/TradePanel.tsx`, `apps/web/src/components/CoinFacts.tsx`, `apps/web/src/components/Holders.tsx`, `apps/web/src/components/TradeHistory.tsx`, `apps/web/src/components/CoinCard.tsx`.
- The site's own pages: `apps/web/src/components/Ideas.tsx`, `apps/web/src/components/SiteFooter.tsx`, `apps/web/src/components/StatsDashboard.tsx`, `apps/web/src/components/CreatorDashboard.tsx`, `apps/web/src/components/OperatorView.tsx`, `apps/web/src/components/AssetDirectory.tsx`, `apps/web/src/app/(terminal)/fees/page.tsx`, `apps/web/src/app/(terminal)/risk/page.tsx`, `apps/web/src/app/(terminal)/terms/page.tsx`, `apps/web/src/app/(terminal)/rewards/page.tsx`, `apps/web/src/app/(terminal)/burns/page.tsx` and `apps/web/src/app/(terminal)/announcements/page.tsx`.
- The Fees page's rows are in [The fee model](fee-model.md); the launch form's Creator Lock steps in [The Creator Lock on Meteora](creator-lock-meteora.md).

## What guards it

- `tests/ui/src/pages.spec.ts`, "no page names Raydium, LaunchLab or CPMM where the coins live on Meteora, and the site says Meteora where it names a venue": nineteen pages and `llms.txt` hold none of the three words, the landing and its footer name Meteora and its two programs, and a graduated coin's page names its Meteora pool and what Meteora kept.
- `tests/ui/src/pages.spec.ts`, "the risk and terms pages state no rate and link to the Fees page, and the three legal pages carry one date".
- `tests/ui/src/pages.spec.ts`, "the Fees page lists every fee from the platform facts, and the landing's footer leads to it": the clocks' words on the Fees page are the published `schedule`.
- `tests/ui/src/graduation.spec.ts`, "a coin graduates from the curve to its Meteora pool and keeps trading on the same page": the words at each stage, a trade invoking the curve's program and then the pool's as `venuePrograms` names them, and a pool sell whose fees are all in SOL.
- `tests/backend/src/meteora-fees.test.ts`, "the fee model the read API states for Meteora", and `tests/backend/src/graduation.test.ts`, "shows a sold-out Launch as graduating, then graduated once Raydium's migrate wallet moves it to its pool": `venuePrograms` are the owners of a coin's curve and of its pool, on each venue.
- `tests/backend/src/budget-table.test.ts`, "are published with the platform's facts: the lead a change is announced with, and each job's period as its Cron Trigger has it".
- `tests/ui/src/flows.spec.ts`, "no DEX's SDK, no Anchor and no chain package ships to the browser": no program id of either venue is in the site's scripts.
- `tests/ui/src/taxedCoins.spec.ts`, "the About's First Buy on a Reward Launch is the share the launch summary promised": a taxed Meteora coin's tax is not taken off its indexed First Buy a second time.
- `tests/ui/src/liquidityLaunch.spec.ts`, "a Creator launches a Liquidity Launch on the form, which sends its tax alone, and the coin's page says the tax goes to the pool": the tax is said to be fixed from the launch before the API has recorded it.
- Not tested: the LaunchLab entry of `VENUES` on a page, since the UI suite's stack launches on Meteora; the backend suite still holds the API's LaunchLab path, and the entry leaves with it (#19).

## How to change it

- A sentence that names a venue: change it in `VENUES` in `apps/web/src/lib/venue.ts`; a new sentence is a new field there, with one string for each venue, never a branch in a component.
- A third venue: one more name in the contract's `LAUNCH_VENUES`, one more entry of `VENUES` (the type refuses a missing one), a `programs` on its `Venue`, and a rows function in the Fees page (`VENUE_FEES` in `apps/web/src/app/(terminal)/fees/page.tsx`).
- LaunchLab leaving (#19): delete the `launchlab` entry of `VENUES` and `launchlabFees` on the Fees page; nothing else on the site names it.
- A job's period: change its Cron Trigger; the words follow. A cron of a new shape must first be taught to `cronEverySeconds`, which otherwise fails `GET /v1/platform`.
- The lead: `FEE_CHANGE_LEAD_SECONDS`; the words follow.
- The legal pages' text: change it, then move `LEGAL_UPDATED`; the three pages are drafts the owner approves before the site opens.
- What cannot change: a coin's venue, which is the coin's for good.

## History

- 2026-12-17, issue #18: the module and the words, `venuePrograms` and `schedule` on `GET /v1/platform`, the legal pages without rates, and the UI suite on a stack that launches on Meteora.
