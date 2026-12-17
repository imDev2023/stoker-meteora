# The Region gate and the disclaimer

- In one line: The site is open in every country, says plainly whom it is not for, and one table can remove one feature from one country when someone asks.
- Venue: Any: no venue in its code; the legal pages name the venue new coins launch on, from the API

## What it does

Two halves, one stance: the site is open in every country, it says plainly whom it is not for, and one table can remove one feature from one country when someone asks.

### The Region gate

- Every feature works in every country until the operator adds a row for it.
  The table starts empty, and a new database has no row at all.
- The API reads the visitor's country and answers `GET /v1/region` with `{ country, withheld }`: the country as a two-character code (or null when it could not be read) and the names of the features withheld there.
- The country is Cloudflare's reading of the request: `request.cf.country`, else the `cf-ipcountry` header.
  It is trimmed, written in capitals and kept only when it is two characters of A to Z or 0 to 9 (so `T1` for Tor and `XX` for unknown pass); anything else is null.
- A null country is withheld nothing by name.
- The answer is one visitor's own: it is sent with `cache-control: private, no-store`, and the web asks it with `cache: "no-store"`.
- The web asks from the browser, never from a server render, once when the root layout's providers mount (`RegionProvider`).
  Until the API has answered, the region is "unknown" and nothing gated is shown or fetched.
  If the request fails, the region stays unknown for that page load.
- The operator reads the table with `GET /v1/operator/region-gates` and replaces it whole with `PUT /v1/operator/region-gates`, both behind the operator token; the operator view (`/operator`) has a "Region gates" section that does the same.
  A feature left out of the next write is shown everywhere again.
- One feature names itself to the gate today: `chart-marks`, the Chart Marks on a coin's chart, on a coin of either chain family.
  Where it is withheld the chart asks the API for no marks and offers no "Trades" or "Posts" control and no legend.
  While the region is unknown the chart asks for no marks, but it does show the control.
- The gate lives in the web alone.
  The API refuses nothing by region: no endpoint except `GET /v1/region` reads the table or the country, so the marks endpoint (`GET /v1/launches/:mint/marks`) still answers a caller in a withheld country.
- A feature reads the gate through `useRegion()`; there is no wrapper component (`Gated`, which nothing used, was removed in #33).

### The disclaimer and the welcome

- The disclaimer is the site's country notice (the glossary's word for it, in `CONTEXT.md`, under "Unaudited statement"): it names the excluded regions and blocks nobody.
- The excluded regions are the United States, the United Kingdom, Canada, Switzerland and sanctioned countries: one list for the whole site and every visitor, whatever chains they are shown.
- The welcome opens on a visitor's first page, in any country: a modal dialog (a sheet from the foot of the window on a phone, under 768 pixels) with a picture, the title "Welcome to Stoker", three lines (the open half of the pitch, one risk sentence, the excluded regions), one "Continue" button, and a caption linking Terms, the Privacy notice and the Risk disclosure, each in a new tab, with "confirm you are over 18".
- The welcome blocks nothing: Continue, Escape and a press outside the dialog all accept it.
  It mounts closed and opens after hydration, so the server render and the first paint are the same with or without it.
- Acceptance is recorded once per browser in `localStorage`, key `launchpad.disclaimer.v1`, value `accepted`.
  Where storage is unavailable the acceptance holds for the open dialog only, and the welcome returns on the next page load.
- The launch and trade disclaimers ("Before you launch", "Before you trade") stand in only when that record is gone, for example after the visitor cleared the site's data: pressing the launch action or "Review buy" opens a dialog with three paragraphs, a checkbox ("I'm not in an excluded country, and I understand the risks.") and Cancel and Continue.
  Continue is disabled until the box is checked; Cancel and Escape close it and nothing is prepared; Continue records the same acceptance and carries on with the launch or the trade.
  The same dialog serves the Solana and the EVM launch forms and trade panels.
- The footer carries the notice on every page: the landing's full footer opens with the risk sentence in bold and names the excluded regions, with a link to `/risk`; every other page's one-row footer says the same risk sentence in bold and then "Not for the US, UK, Canada, Switzerland or sanctioned countries."
- `/risk` (Risk disclosure) and `/terms` (Terms of use) each say whom the site is not offered to, from the same list; `/privacy` says the acknowledgement is kept in the browser's own storage and that the API may read the country a request comes from.
  All three are drafts the owner approves before the site opens.

## The rule it follows

The owner's decisions:

- 2026-10-28 (stoker#130, the decisions after the design research): "a pattern is never refused on research grounds" (`docs/adr/0014-region-gate.md`).
- 2026-10-29: "nothing is withheld upfront anywhere; every feature works in every country and the disclosure does its job; a feature is removed from one country only when someone (a regulator, say) asks for it there, by a row in the operator's region-gates table (`PUT /v1/operator/region-gates`, the operator view's 'Region gates'), never by a deploy and never ahead of a request" (`docs/agents/settled.md`; ADR 0014, accepted by the owner on 2026-10-28 and sharpened on 2026-10-29).
- "The disclaimer's excluded list (US, UK, Canada, sanctioned countries) is confirmed by the owner; the words are `EXCLUDED_REGIONS` in `apps/web/src/lib/legal.ts`, one source for every page" (`docs/agents/settled.md`; the date of the confirmation is not established from the repository).
- ADR 0014's consequence: the excluded regions "are a notice, not a gate: the site stays open everywhere, and the table decides feature by feature".
- 2026-10-30 (stoker#156): "the first visit shows the welcome: our words, one Continue, the terms under it, accepted once per browser; it blocks nothing, so Escape and a press outside accept too" (`docs/agents/settled.md`).
  The shape was learned from a competitor's welcome, never its words (`apps/web/src/lib/legal.ts`).
- 2026-11-02: the welcome's picture, "Ember dawn", is the owner's pick from the marketing folder's round (`apps/web/src/components/Welcome.tsx`).
- 2026-11-23 (stoker#235, `docs/adr/0028-evm-quote-assets-and-the-registry.md`): "When the EVM version goes live the disclaimer's list (`EXCLUDED_REGIONS`) gains Switzerland, for the whole site. Nothing is withheld or hidden there, and the region gate's table stays empty (ADR 0014 stands)."
- 2026-12-10 (on #30, written on #33): make the disclaimer match ADR 0028, so that a visitor shown Solana alone sees Switzerland named; the region gate stays applied in the web alone, and the unused `Gated` export goes.
- The legal pages' text is the owner's to approve before the site opens (the comments in the three pages; `docs/design/principles.md`).

What the documents do not attribute to the owner by name (the mechanism of ADR 0014's "Decision" section, built in stoker#131, and the code's own choices):

- The table kept as one `platform_settings` row and replaced whole, the shapes of a feature name and a country code, a null country withholding nothing, the test header refused on mainnet, the browser-side ask and `private, no-store`.
- `chart-marks` as the first and only gated name, and the gate being applied inside the chart (stoker#256, PR stoker#307).
- Switzerland being named on every deployment, whether or not it shows an EVM chain yet (#33's call): ADR 0028 dates it from "when the EVM version goes live", a moment the code cannot know, and a list that followed the deployment's chains would change every baseline with the test stack's fork.
- The record's value `accepted`, the disclaimers' three paragraphs, and "over 18" in the welcome's caption.

## Settings

| Name | Home | Value today | Who may change it |
| --- | --- | --- | --- |
| The gates table | The row with key `region_gates` of the `platform_settings` table (the key is `REGION_GATES_SETTING` in `apps/api/src/region.ts`); its value is the JSON of `{ feature: [countries] }` | No row on a new database, which reads as empty; what a live deployment holds is not established from the code | The operator, with `PUT /v1/operator/region-gates` or the operator view |
| `OPERATOR_TOKEN` | A secret of the API Worker (`apps/api/src/env.ts`) | A secret; the operator endpoints answer 401 without it | The owner |
| A feature's name | `FeatureName` in `packages/contract/src/region.ts` | A lowercase slug: a letter, then up to 39 of a to z, 0 to 9 or a hyphen | A code change |
| A country's code | `CountryCode` in `packages/contract/src/region.ts` | Two characters of A to Z or 0 to 9 | A code change |
| The features the web gates | `CHART_MARKS_FEATURE` in `apps/web/src/components/CoinChart.tsx` | `chart-marks`, the only one | A code change; there is no list of gateable names anywhere, the API accepts any slug |
| `COUNTRY_HEADER` | An environment variable of the API (`apps/api/src/env.ts`), set only by the test stack in `tools/stack/src/index.ts` | `x-test-country` on the test stack; unset in `apps/api/wrangler.jsonc`; the API refuses to start with it on mainnet | Whoever configures a stack; never mainnet |
| The answer's caching | The header literal in `apps/api/src/routes/region.ts` and `getRegion` in `apps/web/src/lib/api.ts` | `cache-control: private, no-store`; `cache: "no-store"` | A code change |
| `EXCLUDED_REGIONS` | `apps/web/src/lib/legal.ts` | "the United States, the United Kingdom, Canada, Switzerland or sanctioned countries" | The owner (the confirmed list, and ADR 0028 for Switzerland); a code change |
| `EXCLUDED_REGIONS_SHORT`, the one-row footer's form | `apps/web/src/lib/legal.ts` | "the US, UK, Canada, Switzerland or sanctioned countries" | A code change, with `EXCLUDED_REGIONS` |
| `RISK_SENTENCE` | `apps/web/src/lib/legal.ts` | "Coins launched here are speculative and can lose all their value." | A code change |
| `DISCLAIMER_KEY` | `apps/web/src/lib/legal.ts` | `launchpad.disclaimer.v1` | A code change; a new key asks every browser again |
| The record's value | The literal in `hasAcceptedDisclaimer` and `acceptDisclaimer`, `apps/web/src/components/Disclaimer.tsx` | `accepted` | A code change |
| `WELCOME` | `apps/web/src/lib/legal.ts` | The title "Welcome to Stoker", three lines, the button "Continue" | A code change |
| The welcome's caption | The literal in `apps/web/src/components/Welcome.tsx` | "By continuing you accept the Terms, the Privacy notice and the Risk disclosure, and confirm you are over 18." | A code change |
| The welcome's picture | `apps/web/public/welcome.jpg` | 1248 by 624, drawn in a 2:1 panel | The owner's pick; made in the marketing folder, never here |
| The legal links | `LEGAL_LINKS` in `apps/web/src/lib/site.ts` | `/terms`, `/privacy`, `/risk`, `/fees`, in that order | A code change |
| "Last updated" | A literal in each of the three legal pages | "29 October 2026" | Whoever edits the page |

## Where the code lives

The Region gate:

- `apps/api/src/region.ts` owns it: `regionGates(db)` reads the table (a stored value that does not parse, JSON of another shape or text that is not JSON at all, counts as empty and is logged), `saveRegionGates(db, gates)` replaces it, `visitorCountry(req, cfg)` reads the country, `regionOf(country, gates)` builds the answer.
- `apps/api/src/routes/region.ts` - `GET /v1/region`, `GET /v1/operator/region-gates`, `PUT /v1/operator/region-gates` (400 with the zod issues for a table that does not parse).
- `apps/api/src/index.ts` - mounts both routers; the middleware on `/v1/operator/*` answers 401 without the operator token.
- `apps/api/src/env.ts` - `COUNTRY_HEADER`, read into `countryHeader`, and its refusal on mainnet in `refuseLocalOnlySettingsOnMainnet`.
- `packages/contract/src/region.ts` - the shapes: `CountryCode`, `FeatureName`, `RegionGates`, `RegionGatesView`, `Region`.
- `packages/db/src/schema.ts` - `platformSettings` (`platform_settings`: key, value, updated_at; Row-Level Security on), created by `packages/db/migrations/0010_platform_settings.sql`.
  The gate has no table and no migration of its own.
- `apps/web/src/components/RegionGate.tsx` - `RegionProvider` and `useRegion()` (`known`, `country`, `withheld`).
- `apps/web/src/components/Providers.tsx` - wraps the whole site in `RegionProvider`.
- `apps/web/src/components/CoinChart.tsx` - the one user: `useRegion()` and `CHART_MARKS_FEATURE`.
- `apps/web/src/components/RegionGatesEditor.tsx` - the operator view's "Region gates" section, mounted by `apps/web/src/components/OperatorView.tsx` on `apps/web/src/app/(terminal)/operator/page.tsx`.
- `apps/web/src/lib/api.ts` - `getRegion`, `getRegionGates`, `putRegionGates`.
- `apps/web/src/app/(terminal)/api/reference.tsx` - the public reference's entry for `GET /region`.

The disclaimer and the welcome:

- `apps/web/src/lib/legal.ts` owns the words: `EXCLUDED_REGIONS`, `EXCLUDED_REGIONS_SHORT`, `RISK_SENTENCE`, `DISCLAIMER_KEY` and `WELCOME`.
- `apps/web/src/components/Disclaimer.tsx` - `hasAcceptedDisclaimer()`, `acceptDisclaimer()` and the `Disclaimer` dialog (`action` is `launch` or `trade`), styled by `apps/web/src/components/Disclaimer.module.css`.
- `apps/web/src/components/Welcome.tsx` - the welcome, styled by `apps/web/src/components/Welcome.module.css`, mounted once in `apps/web/src/app/layout.tsx`.
- The four callers of the dialog: `apps/web/src/components/LaunchForm.tsx`, `apps/web/src/components/TradePanel.tsx`, `apps/web/src/components/EvmLaunchForm.tsx`, `apps/web/src/components/EvmTradePanel.tsx`.
- `apps/web/src/components/SiteFooter.tsx` - both footers' sentences.
- `apps/web/src/app/(terminal)/risk/page.tsx`, `apps/web/src/app/(terminal)/terms/page.tsx`, `apps/web/src/app/(terminal)/privacy/page.tsx` - the legal pages.
- `apps/web/src/lib/site.ts` - `LEGAL_LINKS`, `FOOTER_GROUPS`, `COMPACT_FOOTER_LINKS`.

No job and no Indexer code touches this feature.

## What guards it

`tests/backend/src/region.test.ts` (the backend suite, over HTTP with the test header):

- "answers the visitor's country and withholds only what the operator gated there": the table starts empty; the country comes back as named, a lowercase header in capitals; no header withholds nothing; a `PUT` is answered with the table and read back the same; each country is withheld exactly its rows' features and another country none; the table is replaced whole.
- "refuses a malformed table and anyone without the operator token": 400 for a name that is not a slug, a three-letter country, an array and a missing `gates`; 401 for `GET` and `PUT` without the token; the table is unchanged afterwards.
- "is saved from the operator page: a browser's preflight of the cross-origin PUT is allowed": an `OPTIONS` request from the web's origin asking for `PUT` with the `authorization` and `content-type` headers answers 204, names the origin and lists `GET`, `POST`, `PUT` and `DELETE`; the `PUT` that follows is answered with the origin allowed; another origin is not allowed.
- "counts a stored table that is not JSON as empty, and every page still gets its answer": with the row set to text that is not JSON, to an empty string, to JSON of another shape, to `null` and to an array, `GET /v1/region` and `GET /v1/operator/region-gates` answer 200 with nothing gated, and the operator's next save works.

`tests/ui/src/evmSite.spec.ts` (the first two need the stack's EVM chain and the preview cookie; the third runs on any stack):

- "a row in the region gate hides the chart's marks on a coin of either family, and nowhere else": with `chart-marks` gated in `CH`, a visit from `CH` makes no request for marks on an EVM coin's page or a Solana coin's, and a visit from `DE` does.
- "the disclaimer names Switzerland when the site shows an EVM chain": `/terms` says "Canada, Switzerland or sanctioned countries" and the footer names Switzerland.
- "a visitor shown Solana alone reads Switzerland in the disclaimer too, and has no contracts page": without the preview cookie `/terms` and `/risk` carry `EXCLUDED_REGIONS` word for word, the one-row footer its short form and the landing's footer the full one.

`tests/ui/src/empty.spec.ts`, "a first visit":

- "is welcomed once, and Continue is remembered": the welcome's three lines and caption word for word, its three links, Continue focused, the record written as `accepted` under `launchpad.disclaimer.v1`, and no dialog on the next page.
- "Escape continues too: the welcome is a notice, never a gate": Escape closes it, writes the record, and a reload shows no dialog.

`tests/ui/src/flows.spec.ts`, "a browser without the welcome's record meets the disclaimer before a first launch, and is not asked again": the dialog names the excluded regions word for word; Cancel and Escape close it with nothing sent to the wallet; Continue is disabled until the box is checked (`acceptDisclaimer` in `tests/ui/src/launchPage.ts`); once accepted, the next launch goes straight to the wallet.

`tests/ui/src/trading.spec.ts`, "a trader buys, then sells half, and sees both in the history and the chart": without the record, "Review buy" opens "Before you trade", and accepting it carries on to the review.

`tests/ui/src/pages.spec.ts`, "the landing ends with the full footer, every terminal page with one row, and the legal pages answer": the full footer links "Read the risk disclosure" to `/risk`, the one-row footer links Terms, `/terms`, `/privacy` and `/risk` each answer with their heading, and the full footer, the one-row footer and the first words of `/risk` are the same risk sentence.

`tests/ui/src/visual.spec.ts`, pixel baselines under `tests/ui/screenshots/darwin` at 1440 and 390, light and dark: `disclaimer-welcome.png` ("welcome"), `trade-disclaimer.png` ("trade panel, buy and sell, quote and review") and `launch-disclaimer.png` ("launch form, one page from empty to signing").
Every full-page baseline also carries a footer, and so the risk sentence and the excluded regions.

`tests/ui/src/fixtures.ts` writes the acceptance before every page load (its own `DISCLAIMER_KEY`), so no other test or baseline meets the welcome; `firstVisit` and `forgetDisclaimer` are the two ways a test meets a dialog.

Not tested:

- Cloudflare's own reading (`request.cf.country` and the `cf-ipcountry` header): every test names the country through the test header.
- The `cache-control: private, no-store` header on `GET /v1/region`.
- The refusal of `COUNTRY_HEADER` on mainnet (`tests/backend/src/config.test.ts` lists the other refused settings, not this one).
- A stored value of an older shape reading as empty.
- The operator view's "Region gates" section in a browser (the load, "Add a feature", "Save the table").
- That a withheld chart offers no "Trades" and "Posts" control and no legend (the test asserts the requests, not the controls), and what the chart shows while the region is unknown.
- A press outside the welcome accepting it, and storage being unavailable.
- The launch and trade disclaimers on the EVM launch form and trade panel.
- The words of `/privacy` (only its heading), and of `/risk` beyond its heading, its first sentence and the regions.

## How to change it

Withhold a feature somewhere, or give it back (no deploy):

1. Open `/operator`, give the operator token, and in "Region gates" add or edit the row: the feature's slug and the countries as two-letter codes, separated by commas or spaces.
   Or send `PUT /v1/operator/region-gates` with the whole table as `{ "gates": { "chart-marks": ["CH"] } }` and the token as a Bearer header.
2. The write replaces the whole table, so send every row that should stay.
3. A slug the web does not name gates nothing, silently: the API accepts any slug, and the only name in the code is `chart-marks`.
4. The gate hides the feature in the web only; the feature's own API endpoints keep answering everyone.

Gate a new feature:

1. Give it a slug that passes `FeatureName` and keep it in one exported constant beside the feature, as `CHART_MARKS_FEATURE` is.
2. Read `useRegion()` where the feature is drawn or fetched, as the chart does: show and fetch nothing until `known` is true and the name is not in `withheld`, and check the page still reads well in that first moment.
3. Add a UI test in the manner of `tests/ui/src/evmSite.spec.ts`: gate the slug for one country, visit with the `x-test-country` header on the browser's `**/v1/region` request, and put the table back to `{}` in a `finally`.
4. If a regulator's request must also stop the API from answering, that is new code: read `visitorCountry` and `regionGates` in the feature's route; nothing does so today.

Change the excluded regions (the owner's list):

1. Edit `apps/web/src/lib/legal.ts`: `EXCLUDED_REGIONS` and its short form `EXCLUDED_REGIONS_SHORT`, the only two places the site writes the list.
2. Update the tests that quote it: `tests/ui/src/empty.spec.ts` (the welcome's line), `tests/ui/src/flows.spec.ts` (the launch disclaimer) and `tests/ui/src/evmSite.spec.ts` (both `/terms` tests).
3. Rerun `pnpm test:ui --update-snapshots=changed` and look at every changed image: `disclaimer-welcome.png`, `trade-disclaimer.png`, `launch-disclaimer.png` and every full-page baseline, since each has a footer.
4. Update the words in `docs/agents/settled.md`, `docs/adr/0014-region-gate.md` and the project's `CLAUDE.md`, and the "Last updated" line of `/terms` and `/risk`.

Change the welcome's words, the risk sentence or a disclaimer's paragraph: edit `WELCOME` or `RISK_SENTENCE` in `apps/web/src/lib/legal.ts`, or the paragraphs in `apps/web/src/components/Disclaimer.tsx`; `tests/ui/src/empty.spec.ts` quotes the welcome's lines and caption word for word; then the same baselines as above.

Ask every browser again (after a material change of the terms): change `DISCLAIMER_KEY` in `apps/web/src/lib/legal.ts` (the `v1` is there for this), and with it the copy in `tests/ui/src/fixtures.ts` and the two literals in `tests/ui/src/empty.spec.ts`, or the whole UI suite meets the welcome on every page.

Switch the welcome off: remove `<Welcome />` from `apps/web/src/app/layout.tsx`; the launch and trade disclaimers then ask on a first launch or trade instead, and the two "a first visit" tests and the `disclaimer-welcome.png` baselines go.
Switching the gate off is an empty table, which is how it starts.

Hazards: the same figure written more than once.

- The excluded countries are written twice in `apps/web/src/lib/legal.ts`, in full as `EXCLUDED_REGIONS` and in short as `EXCLUDED_REGIONS_SHORT`; `WELCOME.lines` builds its last line from the first.
  Copies outside the file: `tests/ui/src/empty.spec.ts`, "is welcomed once, and Continue is remembered"; `tests/ui/src/flows.spec.ts`, "a browser without the welcome's record meets the disclaimer before a first launch, and is not asked again"; `tests/ui/src/evmSite.spec.ts`, "the disclaimer names Switzerland when the site shows an EVM chain" and "a visitor shown Solana alone reads Switzerland in the disclaimer too, and has no contracts page" (`regions`, and the footer's short form); `docs/agents/settled.md` and the project's `CLAUDE.md`; and `docs/adr/0014-region-gate.md`, which gives the list as it was when that decision was made, before ADR 0028 added Switzerland.
- The risk sentence: `RISK_SENTENCE` is the full footer's, the one-row footer's and `/risk`'s; `tests/ui/src/pages.spec.ts` quotes it once. The welcome's second line and the disclaimer's second paragraph say the risk in words of their own.
- The storage key `launchpad.disclaimer.v1`: home `DISCLAIMER_KEY` in `apps/web/src/lib/legal.ts`; copies in `tests/ui/src/fixtures.ts` (`DISCLAIMER_KEY`); `tests/ui/src/empty.spec.ts`, "is welcomed once, and Continue is remembered" and "Escape continues too: the welcome is a notice, never a gate"; and `docs/agents/code-map.md`.
  The value `accepted` is a literal twice in `apps/web/src/components/Disclaimer.tsx` (`hasAcceptedDisclaimer` and `acceptDisclaimer`) and again in `tests/ui/src/fixtures.ts` (the `context` fixture) and `tests/ui/src/empty.spec.ts`.
- The feature name `chart-marks`: home `CHART_MARKS_FEATURE` in `apps/web/src/components/CoinChart.tsx`; the copy in `tests/ui/src/evmSite.spec.ts`, "a row in the region gate hides the chart's marks on a coin of either family, and nowhere else", would keep passing its first half against a renamed feature only by accident, so change both.
- The slug's shape: `FeatureName` in `packages/contract/src/region.ts` and the input's `pattern` in `RegionGatesEditor`, `apps/web/src/components/RegionGatesEditor.tsx`.
- The country's shape: `CountryCode` in `packages/contract/src/region.ts` and the same expression in `visitorCountry`, `apps/api/src/region.ts`.
- The test header `x-test-country`: home `COUNTRY_HEADER` in `startStack`, `tools/stack/src/index.ts`; copies in `tests/backend/src/region.test.ts` (`region`) and `tests/ui/src/evmSite.spec.ts`, "a row in the region gate hides the chart's marks on a coin of either family, and nowhere else" (`visitFrom`).
- The setting's key `region_gates`: home `apps/api/src/region.ts`; named in `docs/adr/0014-region-gate.md` and `docs/design/principles.md`.
- `apps/web/src/components/Welcome.tsx` takes Terms, Privacy and Risk from `LEGAL_LINKS` by position, so reordering `LEGAL_LINKS` in `apps/web/src/lib/site.ts` silently relabels the welcome's links.
- "Last updated 29 October 2026." is a literal in all three legal pages, and the pages' text has changed since then.

Things to know before relying on it:

- The operator view saves with a `PUT` from the browser, across origins, so the API's CORS rule in `apps/api/src/index.ts` must name `PUT` (it does since #34; it named `GET`, `POST` and `DELETE` alone, and every browser refused to send the save).
  A method the web starts sending from a browser must be added to that rule, and the backend test asks as a browser does, with a preflight; no UI test opens the section itself.
- `docs/agents/code-map.md` and `docs/design/principles.md` said features compose `Gated`, and none did; both were corrected on 2026-12-10, with a dated note under ADR 0014's status, on the owner's verdict of that day that the gate is applied in the web alone (issue #30 of this repository), and #33 removed the export.

What depends on this feature: the Chart Marks (ADR 0018) read the gate; every page carries the footer; the launch forms and trade panels of both chain families wait on the acceptance; the UI suite's fixture depends on the key; `/privacy` describes both the stored acknowledgement and the country read.

What the Meteora rebuild moved (#18): nothing in the gate or in the regions named in `apps/web/src/lib/legal.ts` changed, and the copy beside the notice names the venue new coins launch on, read from the API through `siteVenue` in `apps/web/src/lib/venue.ts`: the footer's "an interface to Meteora's programs on Solana" with the two programs' addresses, and the risk and terms pages.
Those two pages state no rate any more (the owner's criterion of 2026-12-10 on #18): each says what a fee is for and links to the Fees page.
The three legal pages carry one date, `LEGAL_UPDATED` in `apps/web/src/lib/legal.ts`, moved whenever the text of any of them is; the pages are still drafts the owner approves before the site opens.

What cannot be changed: nothing here is on a chain.
An acceptance already recorded in a browser stays until the key changes or the visitor clears it; the owner's rule (nothing withheld upfront, a notice and never a block) is settled and is not a code decision.

## History

- 2026-09-27, commits 56c4ff6b and ca0fe281 (no pull request number in the log): the launch disclaimer arrives with the web app, then the trade disclaimer with trading.
- 2026-10-28, stoker#130: the owner's decisions after the design research; ADR 0014 accepted.
- 2026-10-29, stoker#131, PR stoker#150 (phase 1a): the two footers and the `/terms` and `/risk` pages; the owner sharpens the rule the same day (nothing is withheld upfront).
- 2026-11-02, PR stoker#154 (phase 1b of stoker#131, merged with the landing): the Region gate lands whole: ADR 0014, `GET /v1/region`, the operator endpoints and editor, `RegionProvider` and `Gated`, and `tests/backend/src/region.test.ts`.
- 2026-11-02, PR stoker#163 (stoker#156; owner, 2026-10-30): the welcome on a first visit, `apps/web/src/lib/legal.ts` as the one home of the legal words, the "Ember dawn" picture.
- 2026-11-23, stoker#235: ADR 0028 accepted; Switzerland is to join the disclaimer's list when the EVM version goes live.
- 2026-11-29, PR stoker#307 (stoker#256): `excludedRegions` and `excludedRegionsShort` name Switzerland where an EVM chain is shown; the chart's marks become the first feature behind the gate (`chart-marks`); the three tests of `tests/ui/src/evmSite.spec.ts` above.
- 2026-12-10, #25: this record written, describing the code as copied from stoker at 2a3ec870; nothing changed.
- 2026-12-10, #33 (owner's verdicts of the same day on #30): Switzerland is on the one list every visitor reads, `EXCLUDED_REGIONS` with `EXCLUDED_REGIONS_SHORT` beside it, and `excludedRegions`, `excludedRegionsShort` and `welcomeLines` are gone; the one-row footer says `RISK_SENTENCE`; the unused `Gated` is removed.
- 2026-12-10, #34: the API's CORS rule allows `PUT`, so the operator view's save passes a browser's preflight, and `regionGates` reads a stored value that is not JSON as empty; two tests in `tests/backend/src/region.test.ts`.
- 2026-12-17, #18: the risk and terms pages state no rate and name the venue from the API; `LEGAL_UPDATED` dates the three legal pages.
