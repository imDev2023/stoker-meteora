# The site's shell

- In one line: What every page of `apps/web` shares before it draws its own content: the light-or-dark scheme and colour themes, the design lints, the share images, what search engines read, and a venue's words.
- Venue: Any: its one mention of a venue is the module of words for DBC and DAMM v2, `apps/web/src/lib/venue.ts`

The header's links, the landing, the board, the coin page, the charts, the welcome and the disclaimers have records of their own.

## What it does

### Scheme and themes

- A visitor sees the site dark, whatever their system prefers, until they choose light.
- The choice is made with `SchemeToggle`: a row of the account menu (`apps/web/src/components/WalletButton.tsx`) and a square button at the foot of the phone menu (`apps/web/src/components/BottomTabs.tsx`).
- Pressing it sets `data-scheme` on `<html>` at once and writes a cookie named `scheme`, so the choice holds on every later page.
- The root layout reads that cookie on the server and writes `data-scheme` onto `<html>` for every request, so a page never paints the other scheme first, and the stylesheet reads no media query.
- The browser's own chrome follows: the `theme-color` tag is the page ground of the build's theme in the visitor's scheme.
- The site is built in one of three colour themes, `teal` (the default), `cobalt` or `violet`, written onto `<html>` as `data-theme`.
- Each theme is one light block and one dark block of the same role colours in `apps/web/src/app/globals.css`; an unknown or missing `data-theme` falls to Teal, whose blocks also carry the bare `:root` selector.
- `?theme=cobalt` or `?theme=violet` on any page shows that theme without a deploy.
  It is unlisted, applied after hydration (the built theme paints for a frame first), and not stored: it is read from the query string when the page loads.
- The heat ramp (amber to ember), the up and down colours and the caution colour are the same in every theme.
  The heat is a stroke and a text fill for the brand's moments (the slogan's "You do.", the brand's own figures, a curve's fill, the ring), never a ground for text.
- The up colour is a yellow-green, kept at least 30 degrees of hue from the accent so a rise never reads as a link.
- The home page is the landing; every other page sits inside `<div class="terminal">`, which tightens the corners and widens the column for those pages only.

### The design lints

- `pnpm lint` fails when a Teal text colour drops under WCAG AA or under its APCA floor on a ground it can sit on, or when Teal's accent and up colours come within 30 degrees of hue.
- `pnpm lint` fails when a CSS module sets a font size, a radius, a shadow or a transition outside the shared custom properties, sets a label in capitals, or uses a weight under 400.

### Share images

- A link to any page unfurls with a drawn PNG of 1200 by 630: the site's card, or for a coin's page the coin's own card.
- The site's card shows the slogan on three lines with "You do." in the heat, a lede, the heating ring at size, and along the foot the ring with the wordmark and the domain.
- A coin's card shows the coin's picture (or a monogram of its ticker's first letter), "Paired with" its Quote Asset (and the chain's name for a coin on an EVM chain), the pair, the name, the description cut to 140 characters, and a badge for a Reward Launch's tax or a Liquidity Launch's line and one for a Creator Lock.
  It holds only what was fixed at launch, since a crawler keeps the card it fetched.
- A card is one image in every scheme and theme: Teal's dark canvas, always.

### Search and link previews

- Every page that uses `pageMeta` names itself: a title, a description, one canonical address, and Open Graph and X card tags, all in the `<head>` for every client.
- Addresses a page gives out about itself are built from the origin the request came in on, so each deployment names itself.
- Only mainnet is indexable: on any other cluster every page says `noindex, nofollow`.
- `/sitemap.xml` lists the home page, the site's sections, every coin on the public chains (the newest 10,000) and every Quote Asset, each address once and each a page that names itself by that address; `/robots.txt` allows everything but `/operator` and `/creator` and names the sitemap.
- The home page carries `WebSite` (with the board as its search) and `Organization` structured data; a coin's page and an asset's page carry a `BreadcrumbList`.
- `/llms.txt` states in plain text what the project is and what can be verified.
- The icons are `/favicon.ico`, `/icon.svg`, `/icon.png` (512 by 512) and `/apple-touch-icon.png` (180 by 180); the mark drawn inline on the site is `Mark.tsx`.

### A venue's words

- Every word the site says of a venue comes from one module, `apps/web/src/lib/venue.ts`, so a sentence that names Meteora is changed in one place.
  A coin's own page (the Graduation bar, the trade panel, the coin's facts) takes the words of the coin's venue, through `venueOf`; a page about the site takes the words of the venue new coins launch on, through `siteVenue`, which is `feeModel.venue` of `GET /v1/platform`.
- Copy that needs no venue names none: the hero, the footer's tagline, the board's empty state, the share image and the site's description say "any listed asset".
- The module also holds the few facts of the venue's programs a page needs, none of them a fee figure: the programs' own "slippage exceeded" code, 6002 on DBC and on DAMM v2 (`slippageCodes`), and that a coin's tax was "launched with nobody able to change it", linked to the launch transaction once the API has recorded it.
- The footer names the venue's two programs with their addresses, for anyone who checks a site before trusting it with money.
  The addresses come from the API (`venuePrograms` on `GET /v1/platform`), since `apps/web` imports nothing of a chain package or a DEX's SDK (ADR 0003).
- A graduated coin's page says what the venue itself kept of the raise, as an amount in the Quote Asset; the rate behind it is the Fees page's, like every rate.
- The file written for language models, `apps/web/public/llms.txt`, says the site is built on Meteora; it is a static file and is edited by hand.

### The deployment's clocks

- The site says how often a job runs and how far ahead a change is announced from the deployment's own clocks, never as fixed words.
  `GET /v1/platform` carries `schedule`: `feeChangeLeadSeconds`, and `feeCollectorSeconds` and `rewardRoundsSeconds`, each worked out from its Cron Trigger's own expression.
  `apps/web/src/lib/schedule.ts` turns them into "every hour", "about once an hour", "within about an hour" and "at least a day ahead"; a test stack whose lead is three seconds says "at least 3 seconds ahead".
- One sentence is still fixed: "at least a day before it applies", of the Reward Round rules, on the Rewards page.

### The legal pages

- The risk disclosure and the terms state no rate: each says what a fee is for and links to the Fees page, and the three legal pages carry one "Last updated" date.

## The rule it follows

No ADR covers this feature; its rules are the "Design and brand" verdicts of `docs/agents/settled.md` and the standing brief `docs/design/principles.md` (sections 3 and 10).
`docs/adr/0003-server-built-transactions.md` bounds it: the theme is a build setting of the web app, never an API setting.

The owner's decisions:

- Dark by default (owner, 2026-11-05: "Default the website to dark mode"); until then light and dark followed the visitor's preference.
- A light-or-dark toggle (owner, 2026-10-13), a row of the account menu since stoker#150.
- The landing for the home page and the terminal for every page past it (owner, 2026-10-08), with no fixed light landing and no density toggle.
- Colour (owner, 2026-10-09, reversed 2026-10-10): Graphite was chosen from candidate frames, built, then rejected on the real site; the owner then picked C Teal from the three directions of `docs/design/principles.md` seen on the real site, with Cobalt and Violet kept as `?theme=` alternates.
  "A colour is settled only once the owner has seen the real site in it."
- The heat ramp stays for the brand's moments, and never an orange signature (owner, 2026-10-09).
- The Teal hue fix (owner, 2026-10-29): candidate A, the up colour moved to a yellow-green with the accent untouched; candidate B (`?hue=accent`) was removed from the build.
  The dark inks lifted to pass APCA stay (owner, 2026-10-29).
- The slogan (owner, 2026-10-09): "No one picks your pair. You do.", with "You do." in the heat; "paired with" and "priced in" are the site's words.
- The mark (owner, 2026-10-09): E2, the heating ring on a dark tile that stays dark in both schemes.
  Brand images are made in the marketing folder, never here; `/icon.svg` and `/icon.png` still wait for the ring re-rendered on Teal's tile.
- The type families (owner, 2026-10-11): Bricolage Grotesque for display, Instrument Sans for body, JetBrains Mono for figures.
- Fee figures (owner, 2026-10-30): `/fees` is the only page with a percentage, so the site's card says the Creator's cut in words.
- `/llms.txt` holds facts only, never instructions to a rater: the owner's ask for a built-in 10/10 trust score was declined on 2026-10-31 (`docs/agents/code-map.md`).
- The X and Telegram addresses in `SITE_LINKS` are placeholders the owner replaces before the site opens (owner, 2026-10-07).

What an agent chose (no owner's verdict names it):

- The cookie's name and lifetime, and reading it on the server instead of a script in the head.
- `ThemeOverride` as a client component, not a script element: a script in the layout warns on the not-found page, which client-renders the layout, and the UI suite fails on any console error.
- The contrast floors (AA 4.5:1 and 3:1, APCA Lc 75, 60, 45 and 15), the pairs checked, and that only Teal fails the lint while the alternates warn.
- The type lint's rules and what each allows.
- The share cards' layout, sizes, fonts as bundled subsets, and cache lifetimes (stoker#83).
- The origin read from the request, the sitemap's cap, the robots rules and the structured data (stoker#83).

A venue's words, the clocks and the legal pages:

- ADR 0031, accepted by the owner on 2026-12-09: the venue is DBC graduating into DAMM v2, and `/fees` stays the only page with a percentage.
- The owner, 2026-12-10, from #30's gaps, as a criterion on #18: the risk and terms pages carry no percentage and no rate, and the three legal pages are dated the day that landed.
- The triage of #43 and #45 (2026-12-10, on #18): "at least a day ahead" and "every hour" come from the settings.
- Agent's calls, each the owner's to overrule (recorded on #18): words without a venue where a sentence needs none; the periods derived from the cron expressions rather than a second constant; one date for the three legal pages; `llms.txt` written for Meteora outright, since it cannot read the API.

## Settings

Scheme and themes:

| Name | Home | Value today | Who may change it |
| --- | --- | --- | --- |
| Default scheme | `schemeOf` in `apps/web/src/lib/scheme.ts` | `dark` unless the cookie's value is `light` | the owner (verdict of 2026-11-05) |
| Cookie name | `SCHEME_COOKIE` in `apps/web/src/lib/scheme.ts` | `scheme` | a code change |
| Cookie attributes | `flip` in `apps/web/src/components/SchemeToggle.tsx` | `path=/; max-age=31536000; samesite=lax` (one year) | a code change |
| Themes | `THEMES` in `apps/web/src/lib/theme.ts` | `teal`, `cobalt`, `violet` | the owner |
| Default theme | `DEFAULT_THEME` in `apps/web/src/lib/theme.ts` | `teal` | the owner (verdict of 2026-10-10) |
| Build theme | environment variable `NEXT_PUBLIC_THEME`, read at build in `apps/web/src/app/layout.tsx` | unset: nothing in this repository sets it, so `teal` | the owner |
| Theme override | `?theme=` read by `apps/web/src/components/ThemeOverride.tsx` | any of `THEMES` | anyone with the link |
| A theme's role colours | its two blocks in `apps/web/src/app/globals.css` | Teal's ground `#f5f8f9` light, `#05090e` dark; accent `#077466` light, `#2fd3c0` dark | the owner (colour verdicts) |
| Page ground for the browser's chrome | `THEME_GROUNDS` in `apps/web/src/lib/theme.ts` | teal `#f5f8f9` and `#05090e`, cobalt `#f6f8fc` and `#070a12`, violet `#f7f6fc` and `#09081a` | follows the `--bg` of each block |
| Up colour | `--up` in the shared blocks of `apps/web/src/app/globals.css` | `#137534` light, `#45df78` dark | the owner (verdict of 2026-10-29) |
| Down colour | `--down`, same blocks | `#c4262f` light, `#ff99a3` dark | the owner |
| Heat ramp | `--heat-low`, `--heat-high`, `--brand`, same blocks | `#f59e0b`, `#ea4a1c`, `#c7410c` light; `#ffb020`, `#ff5a1f`, `#ff9a5c` dark | the owner |
| The mark's tile | `--tile` in each theme's light block | teal `#05090e`, cobalt `#070a12`, violet `#09081a` | follows the theme's dark ground |
| Terminal scope | `.terminal` in `apps/web/src/app/globals.css` | `--radius-control` 8px (12px outside), `--radius-card` 10px (16px outside), `--max` 1320px (1180px outside), `--row` 36px | a code change, with the baselines |
| Type families | `next/font/google` calls in `apps/web/src/app/layout.tsx` | Bricolage Grotesque (axes `opsz`, `wdth`), Instrument Sans, JetBrains Mono (400, 500); Latin subsets, `display: swap` | the owner (verdict of 2026-10-11) |

The design lints:

| Name | Home | Value today | Who may change it |
| --- | --- | --- | --- |
| Contrast pairs and floors | `PAIRS` in `apps/web/scripts/contrast.mjs` | see the list below | a code change |
| Hairline floor | `LINES` in `apps/web/scripts/contrast.mjs` | `line` on `surface`, `bg`, `sunken`: Lc 15 | a code change |
| Hue distance | the literal `30` in `apps/web/scripts/contrast.mjs` | accent and up at least 30 degrees apart | the owner (the hue fix) |
| The direction that fails the lint | the literal `"teal"` in `apps/web/scripts/contrast.mjs` | `teal`; `cobalt` and `violet` only warn | a code change |
| Type rules | `RULES` in `apps/web/scripts/type.mjs` | see the list below | a code change |
| Lint order | `PREDATING` in `scripts/lint.mjs`, the runner behind `pnpm lint` | `eslint .`, then `type.mjs`, `contrast.mjs`, `card.mjs` and `api-reference.mjs` of `apps/web/scripts`, then every other check (`docs/features/lint.md`) | a code change |

`PAIRS`, each as text role, grounds, WCAG ratio, APCA Lc:

- `ink` and `ink-2` on `bg`, `surface`, `surface-2`, `surface-3`, `sunken`, `raised`: 4.5, Lc 75.
- `ink-3` on `bg`, `surface`, `surface-2`, `sunken`, `raised`: 4.5, Lc 60.
- `accent` on `bg`, `surface`, `surface-2`, `raised`: 4.5, Lc 60.
- `on-plate` on `plate`, `on-button` on `button`, `on-up-bg` on `up-bg`, `on-down-bg` on `down-bg`, `on-caution-bg` on `caution-bg`, `on-tile` on `tile`: 4.5, Lc 60.
- `on-accent` on `accent`: 3, Lc 45.
- `brand` on `bg`, `surface`, `raised`: 4.5, Lc 60.
- `up` and `down` on `surface`, `bg`: 4.5, Lc 60.

How the contrast script decides:

- It reads only `apps/web/src/app/globals.css`, through `apps/web/scripts/tokens.mjs`: every top-level `:root` rule, matched against a variant's `data-theme` and `data-scheme` and laid over one another by specificity and then source order, as a browser's cascade does; six variants (three themes, light and dark).
  A dark variant therefore starts from what the bare `:root` rules declare (the on-pairs, the mark's tile) and takes the dark blocks over it.
- A pair passes only when it meets both its ratio and its Lc; a miss in Teal is a failure, a miss in Cobalt or Violet a warning.
- A hairline under Lc 15 is a failure in Teal light only; in dark it is a warning, since APCA reads a hairline on a near-black canvas as nothing.
- A pair, a hairline or the hue check whose colour does not resolve in a variant fails the lint, in Teal and in the alternates alike, and is printed as a line: nothing is skipped.
  Every variant prints the same 39 lines (#33; until then the dark variants read only the rules pinned to `data-scheme="dark"`, so `on-plate`, `on-up-bg`, `on-down-bg`, `on-caution-bg` and `on-tile` went unchecked in dark and a dark variant printed 34).
  Teal's five dark pairs pass as they are: `on-plate` 9.25:1 and Lc 76, `on-up-bg` 8.26:1 and Lc 68, `on-down-bg` 7.65:1 and Lc 60 (on the floor), `on-caution-bg` 8.04:1 and Lc 69, `on-tile` 19.96:1 and Lc 108.
  The script prints the accent and the up colour 32 degrees of hue apart in light and 33 in dark, which is what `docs/agents/settled.md` says since 2026-12-10.

`RULES` of the type lint, applied to every file ending `.module.css` under the web app's `src` folder (so `apps/web/src/app/globals.css` is exempt), one single-line declaration at a time:

- `font-size`: `inherit`, `var(--text-...)`, `var(--pair-...)`, `var(--wordmark)`, or `min()` of a `--text-` or `--pair-` variable and anything.
- `border-radius`: `inherit`, `0`, `50%`, `var(--radius-control)`, `var(--radius-card)`, `var(--radius-pill)`, `calc()` of the control or card radius less whole pixels, or `var(--radius-control) var(--radius-control) 0 0`.
- `box-shadow`: each comma-separated part is `none`, a variable, `inset` and a variable, `inset 0 0 0` of 1px, 2px or 2.5px in a variable or a `color-mix()`, or `0 0 0` of whole pixels in a variable or a `color-mix()`.
- `transition`: `none`, or a value with no literal duration (a number followed by `s` or `ms`) and no `all`.
- `text-transform`: anything but `uppercase` (the one style in capitals is the `eyebrow` class of `apps/web/src/app/globals.css`).
- `font-weight`: anything but `100`, `200` or `300`.
- Only these six property names are matched, exactly: a longhand such as `transition-duration`, an `animation`, or a declaration that spans lines is not seen.

Share images:

| Name | Home | Value today | Who may change it |
| --- | --- | --- | --- |
| Card size | `SHARE_SIZE` in `apps/web/src/lib/share.tsx` | 1200 by 630, PNG | a code change |
| Card colours | `CARD` in `apps/web/src/lib/share.tsx` | canvas `#05090e`, surface `#0b1219`, line white at 8%, ink `#eaf3f5`, ink2 `#d1dadf`, ink3 `#b5c2c9`, accent `#2fd3c0`, heat `#ffb020` to `#ff5a1f` | follows Teal's dark block, held to it by `apps/web/scripts/card.mjs` |
| Card font names | `DISPLAY` and `BODY` in `apps/web/src/lib/share.tsx` | `Bricolage Grotesque`, `Instrument Sans` | follows the site's families |
| Card font files | `FACES` and `RANGES` in `apps/web/scripts/og-fonts.py`, which writes `apps/web/src/lib/ogFonts.ts` | Bricolage Grotesque 700 and 800, Instrument Sans 500; ASCII, Latin-1, Latin Extended-A, general punctuation, the euro, the trade mark sign, the minus sign | a code change, by running the script |
| Site card's cache | `apps/web/src/app/opengraph-image.tsx` | `public, max-age=3600` | a code change |
| Coin card's cache | `apps/web/src/app/(terminal)/coin/[mint]/opengraph-image.tsx` | `public, max-age=86400` | a code change |
| Coin picture fetch | `picture` in the coin card's route | 5,000 ms timeout; `image/png`, `image/jpeg` or `image/gif` only, else the monogram | a code change |
| Pair size on a card | `pairSize` in `apps/web/src/lib/share.tsx` | 100px at most, 44px at least, for a column of 690px | a code change |
| Description on a coin's card | the call to `clip` in the coin card's route | 140 characters | a code change |

Search and link previews:

| Name | Home | Value today | Who may change it |
| --- | --- | --- | --- |
| Site name | `SITE_NAME` in `apps/web/src/lib/meta.ts` | `Stoker` | the owner |
| Home page title | `SITE_TITLE` in `apps/web/src/lib/meta.ts` | `Stoker`, a middle dot, then "Launch a coin on Solana priced in the asset you pick" | the owner |
| Title template | `generateMetadata` in `apps/web/src/app/layout.tsx` | the page's own title, a middle dot, then `SITE_NAME` | a code change |
| Default description | `SITE_DESCRIPTION` in `apps/web/src/lib/meta.ts` | the slogan, then the lede, which names Solana and "any other listed asset" | the owner (the slogan's words) |
| Meta description length | `clip` in `apps/web/src/lib/meta.ts` | 300 characters, cut at a word with an ellipsis | a code change |
| Open Graph facts | `SHARED_OPEN_GRAPH` in `apps/web/src/lib/meta.ts` | `siteName` Stoker, `type` `website`, `locale` `en_US` | a code change |
| X card | `TWITTER_CARD` in `apps/web/src/lib/meta.ts` | `summary_large_image`, site `@stokermarkets` (a placeholder) | the owner replaces the handle |
| The site's card as pages name it | `SITE_CARD` in `apps/web/src/lib/meta.ts` | `/opengraph-image`, 1200 by 630, `image/png`, alt "Stoker. No one picks your pair. You do." | a code change |
| Socials and contact | `SITE_LINKS` in `apps/web/src/lib/site.ts` | X `https://x.com/stokermarkets`, Telegram `https://t.me/stokermarkets`, `info@stoker.markets` | the owner |
| Origin | `siteOrigin` in `apps/web/src/lib/origin.ts` | the request's `host` header (`localhost:3100` without one); `x-forwarded-proto`, else `http` for a local host and `https` otherwise | a code change |
| Indexable cluster | `generateMetadata` in `apps/web/src/app/layout.tsx` | only when `GET /v1/platform` says `mainnet` | the owner |
| Robots rules | `apps/web/src/app/robots.ts` | allow `/`, disallow `/operator` and `/creator` | a code change |
| Sitemap's pages | `SITE_PAGES` in `apps/web/src/lib/site.ts`, from `FOOTER_GROUPS` | every internal link of the landing's footer, once each | follows the footer |
| Sitemap's coin cap | `COINS_MAX` in `apps/web/src/app/sitemap.ts` | 10,000, read 100 at a time (`LAUNCH_LIST_MAX` in `packages/contract/src/board.ts`) | a code change |
| Metadata in the head for every client | `htmlLimitedBots` in `apps/web/next.config.ts` | `/.*/` | a code change |
| Icons | the `icons` field in `apps/web/src/app/layout.tsx` | `/favicon.ico` (32x32), `/icon.svg`, `/icon.png` (512x512), `/apple-touch-icon.png` | the owner (the mark) |
| `/llms.txt` | `apps/web/public/llms.txt` | a static file, edited by hand | the owner (facts only) |

A venue's words, the clocks and the legal pages:

| Name | Home | Value today | Who may change it |
| --- | --- | --- | --- |
| A venue's words and program facts | `VENUES` in `apps/web/src/lib/venue.ts` | One entry, `meteora` | a code change in that file alone |
| The venue's programs' addresses | `programs` in `apps/api/src/venues/meteora/platform.ts` | DBC and DAMM v2, the same on every cluster | nobody |
| The lead a fee change is announced with | `FEE_CHANGE_LEAD_SECONDS`, published as `schedule.feeChangeLeadSeconds` | a day unless set; 3 seconds on a test stack | the operator, by a deploy |
| How often the Fee Collector and the Reward Engine run | `CRONS` in `apps/api/src/index.ts`, held to `apps/api/wrangler.jsonc` by the lint, read through `cronEverySeconds` in `apps/api/src/schedule.ts` | 3600 and 600 seconds | a deploy that changes the Cron Triggers |
| The legal pages' date | `LEGAL_UPDATED` in `apps/web/src/lib/legal.ts` | the day the pages last changed | whoever changes the text of any of the three |

## Where the code lives

Scheme and themes:

- `apps/web/src/lib/scheme.ts` owns the scheme: `SCHEME_COOKIE`, the `Scheme` type and `schemeOf(cookie)`.
  It is a plain module on purpose: a server component that imports a constant from a client module gets a client reference, not the value (`docs/agents/traps/web.md`).
- `apps/web/src/lib/theme.ts` owns the themes: `THEMES`, `Theme`, `DEFAULT_THEME`, `themeFrom(value)` and `THEME_GROUNDS`.
- `apps/web/src/app/globals.css` holds every role colour, the type steps, the radii, the motion durations, the grid and the `.terminal` scope; it must stay the root layout's first import.
- `apps/web/src/app/layout.tsx` reads the cookie and the build theme, writes `data-theme` and `data-scheme` on `<html>`, answers `generateViewport` with the `theme-color`, loads the three font families and mounts `ThemeOverride`; it is `force-dynamic`.
- `apps/web/src/components/SchemeToggle.tsx` is the toggle (`variant` of `icon` or `menu`); `apps/web/src/components/ThemeOverride.tsx` applies `?theme=`.
- `apps/web/src/app/(terminal)/layout.tsx` wraps every page past the home in the `terminal` class.
- What reads the scheme on its own reads the attribute: `apps/web/src/lib/chartTheme.ts` and `apps/web/src/components/CoinChart.tsx`, which watches `data-scheme` and `data-theme` and repaints (the charts' record).

The design lints:

- `apps/web/scripts/contrast.mjs` and `apps/web/scripts/type.mjs`, both run by `pnpm lint` (`scripts/lint.mjs`), each resolving its input from its own location.
- `apps/web/scripts/tokens.mjs` is the one reader of the stylesheet's tokens: `variant(theme, dark)` is the resolved set of one variant, `THEMES` the directions and `rgba(value)` a colour as numbers; `contrast.mjs` and `card.mjs` call it and nothing else parses `globals.css`.
- `apps/web/scripts/card.mjs`, run by `pnpm lint` as they are, fails when a colour of `CARD` is not the token of Teal's dark block it copies (`ROLES` in the script names the token for each).

Share images:

- `apps/web/src/lib/share.tsx` owns what every card is made of: `SHARE_SIZE`, `CARD`, `DISPLAY`, `BODY`, `shareFonts()`, `RING`, `pairSize(pair, room)` and `ShareFrame`.
- `apps/web/src/lib/ogFonts.ts` is generated by `apps/web/scripts/og-fonts.py` (it needs fontTools and fetches the faces from Google Fonts) and is committed; it is never edited by hand.
- `apps/web/src/app/opengraph-image.tsx` draws the site's card; `apps/web/src/app/(terminal)/coin/[mint]/opengraph-image.tsx` draws a coin's from `GET /v1/launches/:mint`, and answers 404 for no coin or a coin on a chain that is not public.
- There is no separate X image route: Next names the same image in `twitter:image`.

Search and link previews:

- `apps/web/src/lib/meta.ts` owns a page's metadata: `SITE_NAME`, `SITE_TITLE`, `SITE_DESCRIPTION`, `SHARED_OPEN_GRAPH`, `TWITTER_CARD`, `SITE_CARD`, `pageMeta({ path, title, description, index, card })`, `clip(text, max)` and `breadcrumbList(origin, trail)`.
- `apps/web/src/lib/origin.ts` is `siteOrigin()`; `apps/web/src/lib/site.ts` holds `SITE_LINKS` and `SITE_PAGES`.
- `apps/web/src/app/sitemap.ts` and `apps/web/src/app/robots.ts` answer `/sitemap.xml` and `/robots.txt`; the sitemap reads the coins and the Quote Assets from the API.
- `apps/web/src/components/JsonLd.tsx` writes one structured-data script, with every `<` escaped; `apps/web/src/app/page.tsx`, the coin's page and the asset's page use it.
- `apps/web/next.config.ts` turns streaming metadata off.
- `apps/web/public/llms.txt`, `apps/web/public/icon.svg`, `apps/web/public/icon.png`, `apps/web/public/favicon.ico` and `apps/web/public/apple-touch-icon.png` are served as they are; `apps/web/src/components/Mark.tsx` draws the mark (`Mark`, with its tile from `--tile`) and the ring alone (`Ring`).
- Every page the sitemap lists sets its metadata through `pageMeta`, `/swap`, `/fees`, `/terms`, `/privacy` and `/risk` among them since #33.

A venue's words, the clocks and the legal pages:

- `apps/web/src/lib/venue.ts`: `VenueWords`, `VENUES`, `siteVenue` and `venueOf`; the one place a venue's words are.
- `apps/web/src/lib/schedule.ts`: `every`, `aboutOnce`, `withinAbout`, `span` and `leadAhead`; `apps/api/src/schedule.ts`: `cronEverySeconds`, which refuses an expression whose period it does not know.
- `apps/api/src/index.ts` fills `venuePrograms` and `schedule` on `GET /v1/platform`, typed as `PlatformInfo` in `packages/contract/src/index.ts`.
- What reads them: the coin page's components (`apps/web/src/components/CurveProgress.tsx`, `apps/web/src/components/TradePanel.tsx`, `apps/web/src/components/CoinFacts.tsx`), the footer (`apps/web/src/components/SiteFooter.tsx`), the landing's trust section (`apps/web/src/components/Ideas.tsx`), the stats, creator and operator views, and the Fees, risk, terms, rewards, burns, announcements and assets pages.

## What guards it

Scheme and themes:

- `tests/ui/src/board.spec.ts`, "sees the site dark, whatever its system prefers": a browser with no cookie and a light system gets `data-scheme="dark"` and a computed `color-scheme` of `dark`.
- `tests/ui/src/board.spec.ts`, "the header's toggle switches light and dark and the choice holds": the menu row flips the attribute, the page ground changes, the choice survives a reload, and flipping back restores the first ground.
- `tests/ui/src/trading.spec.ts`, "the chart follows the header's light or dark toggle": what reads the attribute repaints on a flip.
- `tests/ui/src/visual.spec.ts` and `tests/ui/src/empty.spec.ts` hold every screen to the pixel (`maxDiffPixelRatio: 0` in `tests/ui/playwright.config.ts`) at 1440 by 900 and 390 by 844, light and dark, under `tests/ui/screenshots/darwin`: Teal's colours in both schemes, the type steps, the terminal's corners and column.
  The fixture in `tests/ui/src/fixtures.ts` sets the `scheme` cookie from each project's `colorScheme`, so the light projects stay light.
  `tests/ui/src/pages.spec.ts` holds no baseline.
- `?theme=` changing `data-theme`: not tested (`tests/ui/src/assets.spec.ts` only proves the query rides along the `/assets` redirect).
- `NEXT_PUBLIC_THEME` picking the build's theme: not tested.
- Cobalt and Violet as drawn: not tested; no baseline exists for them and their contrast misses only warn.
- The `theme-color` tag: not tested.
- The cookie's lifetime and attributes: not tested beyond the reload.

The design lints:

- The scripts are the guard, and CI runs `pnpm lint` on every push; none has a test of its own.
- That a dark variant's on-pairs are checked: `contrast.mjs` fails on any pair it cannot resolve, so a pair that drops out of a variant fails the lint.
- That the share cards' colours are Teal's dark block: `card.mjs`.

Share images:

- `tests/ui/src/seo.spec.ts`, "every page names itself, the home page with the proposition, the site's card and its structured data": `og:image` is named with width 1200 and height 630, `twitter:image` names the same image, the route answers a PNG whose header says 1200 by 630, and the bytes match `tests/ui/screenshots/darwin/flows/share-site.png`.
- `tests/ui/src/seo.spec.ts`, "a coin's link unfurls with its own picture, name and pair, and its page says where it sits": the coin's card is at its own route, matches `tests/ui/screenshots/darwin/flows/share-coin.png`, and the route answers 404 for a coin that does not exist.
- `tests/ui/src/creatorLock.spec.ts`, "the board's card and the share card carry a badge for a coin with a lock and for no other": `tests/ui/screenshots/darwin/flows/share-coin-lock.png`.
- `tests/ui/src/liquidityLaunch.spec.ts`, "a Liquidity Launch's card at every look, and the board's card, its row and the share card name the type and no other coin's": `tests/ui/screenshots/darwin/flows/share-coin-liquidity.png`.
- The four card baselines also hold the bundled fonts and `CARD`'s colours as drawn; `card.mjs` holds the colours to the stylesheet.
- The `cache-control` of either card: not tested.
- A Reward Launch's badge on the card, the chain's name on an EVM coin's card, the monogram fallback, the picture's timeout and the 404 for a coin on a chain that is not public: not tested.

Search and link previews:

- `tests/ui/src/seo.spec.ts`, first test: the home page's title, description, canonical link, `og:title`, `og:description`, `og:url`, `og:site_name`, `og:type`, `twitter:card`, `twitter:title`, three icon links and the touch icon, the `WebSite` and `Organization` data; the board's sorted and filtered views all canonical to `/coins`; the launch page's own words; `noindex` on `/creator` and `/operator`.
- `tests/ui/src/seo.spec.ts`, second test: a coin's title, description (its own, or the pair and the Creator's cut), canonical link and `BreadcrumbList`; the card tag in the `<head>` for two user agents Next does not know; an asset's page naming the site's card and its breadcrumbs through `/assets/all`; a missing coin answering 404 with `noindex` and the title "Coin not found".
- `tests/ui/src/seo.spec.ts`, "the sitemap lists every section, coin and asset, the robots file names it, and the icons answer": ten section paths, every coin, SOL's and NVDAx's asset pages, no `/assets`, `/operator` or `/creator`; no address listed twice; every listed section and legal page (`/swap`, `/fees`, `/terms`, `/privacy` and `/risk` by name) answering with a canonical link and an `og:url` that are its own address; the exact text of `/robots.txt`; the four icon files with their content types.
- `tests/ui/src/empty.spec.ts`, "a cluster other than mainnet tells search engines not to index it": the home page carries `noindex` on the local stack.
- That mainnet is indexable: not tested (no stack runs as mainnet).
- The sitemap's 10,000 cap and its paging, and the contracts page's entry: not tested.
- The X card's `site` handle, the `Organization` data's `sameAs`, and the escaping in `JsonLd`: not tested.
- `/llms.txt`: not tested; nothing checks that it answers or that its statements still hold.

The UI suite's baselines exist for `darwin` only, so none of the UI tests above run in CI.

A venue's words, the clocks and the legal pages:

- `tests/ui/src/pages.spec.ts`: one test opens the site's pages and `llms.txt` and holds that the only Solana venue any of them names is Meteora, that the footer names its two programs, and that a graduated coin's page names its Meteora pool and what Meteora kept; "the risk and terms pages state no rate and link to the Fees page, and the three legal pages carry one date"; and "the Fees page lists every fee from the platform facts, and the landing's footer leads to it", whose clocks are the published `schedule`.
- `tests/ui/src/graduation.spec.ts`, "a coin graduates from the curve to its Meteora pool and keeps trading on the same page": the words at each stage, and the programs each trade invokes, as `venuePrograms` names them.
- `tests/backend/src/budget-table.test.ts`, "are published with the platform's facts: the lead a change is announced with, and each job's period as its Cron Trigger has it".
- `tests/ui/src/flows.spec.ts`, "no DEX's SDK, no Anchor and no chain package ships to the browser".

## How to change it

Change one of Teal's colours:

1. Edit the role in Teal's light or dark block of `apps/web/src/app/globals.css` (or the shared block for the heat, up, down and caution).
2. Run `pnpm lint`: the contrast script must still pass, and `card.mjs` names every colour of `CARD` the change left behind; give `CARD` the new value and re-shoot the four card baselines.
3. Update the copies the stylesheet cannot reach (the hazards below).
4. Run `pnpm test:ui --update-snapshots=changed`, look at every changed image, then prove it with a second, plain run.

Switch the default theme:

1. Build with `NEXT_PUBLIC_THEME` set, or change `DEFAULT_THEME` in `apps/web/src/lib/theme.ts`.
2. Move the bare `:root` selectors of `apps/web/src/app/globals.css` from Teal's two blocks to the new theme's, or a page without the attribute falls back to Teal.
3. Change the three `theme === "teal"` tests in `apps/web/scripts/contrast.mjs`, or the lint keeps failing on Teal and only warns on the new default.
4. Rewrite `CARD` in `apps/web/src/lib/share.tsx` from the new theme's dark block, name that theme in `apps/web/scripts/card.mjs` (`variant("teal", true)`), and update the four card baselines.
5. Re-baseline the whole UI suite; the icon files wait on the marketing folder's re-render of the mark.

Add a theme: add its name to `THEMES` and its grounds to `THEME_GROUNDS` in `apps/web/src/lib/theme.ts`, its two blocks to `apps/web/src/app/globals.css`, and its name to `THEMES` in `apps/web/scripts/tokens.mjs`.

Change the default scheme:

1. Change `schemeOf` in `apps/web/src/lib/scheme.ts`.
2. Change the two readers that carry the same default: `SchemeToggle` (`dataset.scheme !== "light"`) and `chartLook` in `apps/web/src/lib/chartTheme.ts` (`=== "light"`).
3. Update the fixture in `tests/ui/src/fixtures.ts` and the default's test in `tests/ui/src/board.spec.ts`.
4. The privacy page says the site sets one cookie holding the light-or-dark choice; keep `apps/web/src/app/(terminal)/privacy/page.tsx` true if the storage changes.

Change a contrast floor or add a pair: edit `PAIRS` or `LINES` in `apps/web/scripts/contrast.mjs`, then the restatements below.

Allow a new value in a module: add the custom property to `apps/web/src/app/globals.css` first; widen a rule's `ok` in `apps/web/scripts/type.mjs` only when a new shape of value is meant for every module.

Change a share card:

1. Edit `ShareFrame` in `apps/web/src/lib/share.tsx` or the card's route; Satori lays text out only inside a box with a set width and cannot place a WebP picture (`docs/agents/traps/web.md`).
2. For another weight or script, edit `FACES` or `RANGES` in `apps/web/scripts/og-fonts.py`, run it (it fetches from Google Fonts), and widen the weight types in the generated file's header and in `apps/web/src/lib/share.tsx`.
3. Run the flows that hold the cards and update `share-site.png`, `share-coin.png`, `share-coin-lock.png` and `share-coin-liquidity.png` under `tests/ui/screenshots/darwin/flows`.
4. A test fetches the path the page names on the stack's own address, never a URL it builds: `next dev` names the image at `localhost` and a dynamic segment's route carries a hash suffix.

Add a page: give it `pageMeta` with its `path` (and `index: false` plus a `disallow` line in `apps/web/src/app/robots.ts` if nobody should index it); it enters the sitemap only through `FOOTER_GROUPS` in `apps/web/src/lib/site.ts` or a line in `apps/web/src/app/sitemap.ts`, and the sitemap's test fails on a listed page without `pageMeta`.

Change the site's name, title or description: edit `apps/web/src/lib/meta.ts`, then the copies below.

Replace an icon: put the new file at the same address in the web app's `public` folder; the images come from the marketing folder and are never generated here.

Edit `/llms.txt`: by hand, facts only; every statement in it restates another feature (the fees, the Creator's share, Creator Earnings Destinations, volume rebates, Copy Protection, Quote Risk Labels, the pages), so it is edited whenever one of those changes.

Hazards: the same figure written in a second place.

- The default theme's name: its home is `DEFAULT_THEME` (`apps/web/src/lib/theme.ts`); copies are the literal `"teal"` in the three `theme === "teal"` tests of `apps/web/scripts/contrast.mjs` and in `variant("teal", true)` in `apps/web/scripts/card.mjs`, and the bare `:root` selectors in `apps/web/src/app/globals.css`, `:root` beside `:root[data-theme="teal"]` and `:root[data-scheme="dark"]` beside `:root[data-theme="teal"][data-scheme="dark"]`.
- The list of themes: its home is `THEMES` (`apps/web/src/lib/theme.ts`); a copy is `THEMES` in `apps/web/scripts/tokens.mjs`.
- Each theme's page ground: its home is `--bg` in `apps/web/src/app/globals.css`; copies are `THEME_GROUNDS` in `apps/web/src/lib/theme.ts`.
- Teal's dark colours: their home is the block `:root[data-scheme="dark"], :root[data-theme="teal"][data-scheme="dark"]` in `apps/web/src/app/globals.css`; the one copy is `CARD` in `apps/web/src/lib/share.tsx`, which `apps/web/scripts/card.mjs` fails the lint over when it differs; the frame's glow is worked out from `CARD.accent`.
- Teal's dark ink and accent again: `#eaf3f5` in `.frame` and `#2fd3c0` in `.status a`, both in `apps/web/src/components/SwapWidget.module.css`.
- The heat ramp: its home is `--heat-low` and `--heat-high` in `apps/web/src/app/globals.css`; copies of the dark values are the gradient stops of `Mark` and `Ring` in `apps/web/src/components/Mark.tsx`, `AMBER` and `EMBER` in `apps/web/src/lib/stoke.ts`, and `heatLow` and `heatHigh` in `CARD`, the only ones of these a check holds (`apps/web/scripts/card.mjs`).
- The mark's drawing: `apps/web/public/icon.svg` still carries Graphite's values, a tile of `#141312` where `--tile` is `#05090e` and a low stop of `#ff6a2a` where `Mark.tsx` has `#ff5a1f`; it waits on the marketing folder.
- The scheme cookie's name: its home is `SCHEME_COOKIE` (`apps/web/src/lib/scheme.ts`); a copy is `SCHEME_COOKIE` in `tests/ui/src/fixtures.ts`, which would silently set a cookie nobody reads.
- The card's size: its home is `SHARE_SIZE` (`apps/web/src/lib/share.tsx`); a copy is `SITE_CARD` in `apps/web/src/lib/meta.ts`, which is what every page's `og:image:width` and `og:image:height` say.
- The type families: their home is `bricolage`, `instrumentSans` and `jetbrainsMono` in `apps/web/src/app/layout.tsx`; copies are `DISPLAY` and `BODY` in `apps/web/src/lib/share.tsx` and `FACES` in `apps/web/scripts/og-fonts.py`.
- The site's name: its home is `SITE_NAME` (`apps/web/src/lib/meta.ts`); copies are `SITE_TITLE` and `SITE_CARD`'s alt in the same file, the wordmark in `ShareFrame` in `apps/web/src/lib/share.tsx`, the coin card's `alt` in `apps/web/src/app/(terminal)/coin/[mint]/opengraph-image.tsx`, the label in `apps/web/public/icon.svg`, the heading of `apps/web/public/llms.txt`, and `SITE_TITLE` in `tests/ui/src/seo.spec.ts`.
- The site's domain: the origin is read from the request and has no constant, but `stoker.markets` is drawn on every card by `ShareFrame` in `apps/web/src/lib/share.tsx` and is in the contact address, `email` of `SITE_LINKS` in `apps/web/src/lib/site.ts`, so a deployment on another host still shows that domain on its cards.
- The contrast floors: their home is `PAIRS` and `LINES` in `apps/web/scripts/contrast.mjs`; restatements are the script's own header comment, `docs/design/principles.md`, under "Tokens" (the bullets that start "Contrast is checked by two rulers" and "The hue fix"), and `docs/agents/settled.md`, under "Design and brand" (the bullet that starts "The Teal hue fix and the dark inks"), none of which names the Lc 45 of `on-accent`.
- The slogan and the lede: `SITE_DESCRIPTION` in `apps/web/src/lib/meta.ts`, and written again as the card's lines in `Image` in `apps/web/src/app/opengraph-image.tsx`, the slogan's three spans and the sentence that starts "Launch a coin on Solana priced in SOL".
- The Creator's share, in words: "half of what the platform collects" in `Image` in `apps/web/src/app/opengraph-image.tsx`, in `apps/web/public/llms.txt`, under "What can be verified" (with a capital, opening its sentence), and in `generateMetadata` in `apps/web/src/app/(terminal)/coin/[mint]/page.tsx`; its home is the Creator Earnings feature, and nothing reads it from `GET /v1/platform` here.

What else depends on this feature:

- Every CSS module composes the custom properties of `apps/web/src/app/globals.css`, and nearly every pixel baseline shows them.
- The coin chart reads the scheme and the role colours from `<html>`.
- The mainnet runbook (`docs/runbooks/mainnet.md`, under "12. Go-live checklist") relies on the `noindex` off mainnet and on the sitemap for the search console.

A venue's words, the clocks and the legal pages:

- A sentence that names a venue: change it in `VENUES`; a new sentence is a new field there, never a branch in a component.
- A second venue: one more name in `LAUNCH_VENUES` in `packages/contract/src/venues.ts`, one more entry of `VENUES` (the type refuses a missing one), and its own `programs` behind the venue seam.
- A job's period: change its Cron Trigger; the words follow.
  A cron of a new shape must first be taught to `cronEverySeconds`, which otherwise fails `GET /v1/platform`.
- The legal pages' text: change it, then move `LEGAL_UPDATED`; the three pages are drafts the owner approves before the site opens.
- `apps/web/public/llms.txt` names `https://github.com/imDev2023/stoker-meteora`, this repository, as the public source, and is edited by hand when a fact in it changes.
- A change to the site card's lede re-shoots `share-site.png`; a change to `SITE_DESCRIPTION` is held by the regular expressions of `tests/ui/src/seo.spec.ts` only up to "Launch a coin on Solana".

What cannot be changed:

- A card already fetched by a crawler stays as it was; a coin's card is cached for a day.
- Renaming the cookie drops every visitor's stored choice: their browser still holds the old name, which nothing reads.
- The UI baselines are `darwin` only, so a change here is proven on a Mac, never in CI or a cloud session.

## History

- 2026-10-07, stoker#71: `/icon.png`.
- 2026-10-08 and 2026-10-09, stoker#37: the owner's design-phase verdicts (the landing and the terminal, the slogan, the mark).
- 2026-10-10, stoker#90: Graphite's colours, the heating-ring mark, `icon.svg`, `theme.ts` and `ThemeOverride`.
- 2026-10-10, stoker#93: the redesign, Teal as the direction with Cobalt and Violet as alternates, `contrast.mjs`, the mark's tile from `--tile`.
- 2026-10-13 (owner), merged 2026-10-24 as stoker#95: the light-or-dark toggle with its cookie, `scheme.ts` and `SchemeToggle`.
- 2026-10-29, stoker#150 (stoker#131, phase 1 of the rework): `type.mjs`, APCA beside AA in `contrast.mjs`, the lifted dark inks, the toggle moved into the account menu.
- 2026-10-29 (owner), on the site with stoker#154 (2026-11-02): the Teal hue fix, candidate A kept and `?hue=accent` removed; `llms.txt` added.
- 2026-11-02, stoker#164 (stoker#83, superseding stoker#128): the share cards and their fonts, `meta.ts`, `origin.ts`, the sitemap, robots, structured data, `favicon.ico`, the touch icon, metadata in the head for every client, and `seo.spec.ts`.
- 2026-11-06, stoker#171: dark by default (owner, 2026-11-05); the media-query copies of the dark blocks removed.
- 2026-11-10 to 2026-11-18, stoker#193, stoker#198 and stoker#230: `llms.txt` kept in step with Creator Earnings Destinations, volume rebates and the project's new name.
- 2026-11-15, stoker#213: the Creator Lock's badge on a coin's card.
- 2026-11-16, stoker#219: a Liquidity Launch's line on a coin's card.
- 2026-11-28 and 2026-11-29, stoker#288 and stoker#307: a coin's card and the sitemap show the public chains only, an EVM coin's card names its chain, the contracts page enters the sitemap.
- 2026-12-08, stoker#329: the sitemap and the breadcrumbs name `/assets/all` in place of `/assets`.
- 2026-12-10, #25: this record written, describing the code as copied from stoker at 2a3ec870; nothing changed.
- 2026-12-10, #33: `tokens.mjs` reads the stylesheet as the cascade resolves it, so `contrast.mjs` checks the same 39 lines in dark as in light and fails on a pair it cannot resolve (no colour moved); `card.mjs` holds `CARD` to Teal's dark block, and `ink2`, `ink3` and `line` take the block's values (the four card baselines re-shot); the sitemap lists `/api` once, and `/swap`, `/fees`, `/terms`, `/privacy` and `/risk` use `pageMeta`.
- 2026-12-17, #18: a venue's words in one module, `venuePrograms` and `schedule` on `GET /v1/platform`, the legal pages without rates and with one date from `LEGAL_UPDATED`.
- 2026-12-18, #19: one venue's words; the record of the site on Meteora became part of this one.
