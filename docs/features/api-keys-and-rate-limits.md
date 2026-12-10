# API keys and rate limits

- In one line: One middleware on every `/v1` route decides who the caller is and whether this minute's request is one too many.
- Venue: Any: names no venue

`CONTEXT.md` has no entry for this feature; the words used here are the code's own: API key, integrator, operator, caller.

## What it does

Every route under `/v1` of the API passes one middleware, `apiKeyMiddleware`, which decides who the caller is and whether this minute's request is one too many.

A caller without a key:

- Reads stay open: no key is needed for any public endpoint.
- The caller is counted by IP address, read from the `cf-connecting-ip` header, in two buckets: every request (300 a minute), and the prepare requests (25 a minute), which are the `POST` requests that have the API build a transaction for a wallet, known by the end of their path: `/prepare`, or `/lock/claim` for a Creator Lock's claim.
- A prepare request is counted in both buckets, the general one first.
- A request is counted before it is judged, so a refused request, or one the route itself answers with 400, still uses up the minute.
- Not counted at all: a request with no `cf-connecting-ip` header, an `OPTIONS` request, and any path under `/v1/webhooks/` or `/v1/operator/` (Helius's deliveries and the operator's endpoints have their own authentication; this holds with a key too, below).
- Routes outside `/v1` (`GET /health`, the metadata and avatar routes) never reach the middleware: they are neither counted nor keyed.

A caller with a key:

- The key is sent in the `x-api-key` header on every request.
- An unknown or revoked key is refused on every `/v1` route but the unmetered paths with 401 and `{ "error": "unknown or revoked API key" }`.
- A known key is counted against its own per-minute limit (60 unless the operator chose another, 6000 at most) in place of the IP buckets: a keyed caller has no IP limit and no separate prepare limit, its prepare requests counting against the key's one limit like any other (whether a key should have a tighter prepare limit of its own is not written anywhere, and was left to the owner on #30).
- The exemption for `/v1/webhooks/` and `/v1/operator/` holds for a request that carries a key too (since #34): the middleware passes those paths on before it looks at any key, so a key sent there is neither looked up nor counted, and a key past its limit, or one nobody issued, changes nothing: the path's own authentication answers.
- `GET /v1/keys/me` answers the key's id, name, limit and its requests over the last 60 minutes, by minute, newest first; it stays reachable past the limit, and answers 401 without a key.
- A key changes nothing else: no endpoint other than `GET /v1/keys/me` needs one, and nothing outside `apps/api/src/apiKeys.ts` reads the key's context, so a Launch or a trade prepared with a key is not marked as the integrator's.

What a refused call gets back:

- Status 429, a `retry-after` header holding the whole seconds left in the current UTC minute (1 to 60), and a JSON body with one `error` sentence.
- Without a key: `Rate limit of 300 requests a minute reached; try again in N seconds, or use an API key`, or `Rate limit of 25 prepare requests a minute reached; try again in N seconds, or use an API key`.
- With a key: `API key rate limit of 60 requests a minute reached; try again in N seconds`.
- The numbers in the sentences are the limits in force, not constants.
- No other rate-limit header is sent.

The window is the UTC clock minute, not a sliding one: counts start again at second 0 of every minute.

The store is Postgres, through the Worker's `HYPERDRIVE` binding: one row per caller per minute in `api_key_usage`, written by an upsert on every counted request.
There is no KV namespace, Durable Object or Cloudflare rate-limiting binding in `apps/api/wrangler.jsonc`.

How a key is made and kept:

- The operator issues it (`POST /v1/operator/api-keys` with `name` and an optional `rateLimitPerMinute`, or the API keys card of the `/operator` page); the site's `/api` page tells an integrator to write to the site's contact address (`SITE_LINKS.email`) with what they are building and the rate they need.
- The key is `lp_` followed by 40 random letters and digits, answered once in the 201 response and never again.
- Only its SHA-256 (hex) is stored, in `api_keys.hash`; the row's id is `key_` plus the first 8 characters of the key's random part.
- `GET /v1/operator/api-keys` lists the newest 200 keys (id, name, limit, issued, revoked) without the key.
- `DELETE /v1/operator/api-keys/:id` revokes one by setting `revoked_at`; an unknown or already revoked id answers 404 `no such active key`.
- A key's name and limit are fixed when it is issued: no endpoint edits a key or brings a revoked one back.
- An anonymous caller's IP address is never stored: the row's id is `ip:` plus the first 32 hex characters of the address's HMAC-SHA-256 under a secret salt (`ANON_RATE_LIMIT_SALT`), with `:prepare` appended for the prepare bucket.
  A plain hash of an address is the address in another spelling, since anyone can hash every IPv4 address there is; under the salt only its holder can say which address an id stands for, and one address stays one caller for as long as the salt does.
- There is no limiter without the salt: with none, or one under 32 characters, `config()` throws, `GET /health` answers 500 and so does every route under `/v1`, the error in the Worker's log naming the variable.

How the site calls the API:

- `apiFetch` in `apps/web/src/lib/api.ts` adds `x-api-key` from the web server's `API_KEY` environment variable when the code runs on the server (`typeof window === "undefined"`), so pages rendered on the server are counted against the site's own key and not as one anonymous IP.
- In a browser `API_KEY` is never read: the visitor's requests carry no key and count against the visitor's own IP.
- Without `API_KEY` the site's server-side requests go out with no key.
- The web app has no handling of its own for 429: `read` in the same file throws an `ApiRequestError` with the API's sentence and the status.

## The rule it follows

- No ADR and no bullet of `docs/agents/settled.md` covers API keys or rate limits.
- The code names two tickets as its origin: stoker#21 (API keys: "the public API is open to read, and a key identifies an integrator, meters its usage and bounds it with a per-minute rate limit") and stoker#45 (the per-IP limits and the site's own key).
  Their text is not in this repository, so which of the figures (300, 25, 60, 6000, the one-minute window, a day of kept counts) were the owner's and which an agent's is not established from the code.
- Owner's decision on record (owner, 2026-10-25, `docs/api.md`): the API's reference is a page of the site, "everything on the page, nothing left here to link out to", so the keys and limits are documented on `/api` and nowhere else.
- Owner's decision on record (`docs/agents/settled.md`, stoker#201, 2026-11-13): "every table has it, with no policy and never forced, since migration `0030`", which covers `api_keys` and `api_key_usage`.
- ADR 0003 (`docs/adr/0003-server-built-transactions.md`) makes the web app a client of the API like any other, which is why the site needs a key of its own.
- The deploy step (issue the site a key at 6000 a minute and set it as the web Worker's secret `API_KEY`) is section 9 of `docs/runbooks/mainnet.md`, an agent-written runbook for stoker.

## Settings

| Name | Home | Value today | Who may change it |
| --- | --- | --- | --- |
| `ANON_RATE_LIMIT_PER_MINUTE` | A Worker variable, named once per environment in `apps/api/wrangler.jsonc` | 300 (local and `devnet`) | Whoever deploys the API Worker; a deploy is needed |
| `ANON_PREPARE_RATE_LIMIT_PER_MINUTE` | The same file, once per environment | 25 (local and `devnet`) | The same |
| The fallback when either variable is unset or empty | `perMinute` calls in `config()`, `apps/api/src/env.ts` | 300 and 25; any other value must be a whole number above zero or `config()` throws | A code change |
| The test stack's anonymous limits | `tools/stack/src/index.ts` | 1000000 for both, so no suite meets them by accident | A code change |
| `ANON_RATE_LIMIT_SALT` | A secret of the API Worker, checked by `anonRateLimitSalt` in `apps/api/src/env.ts`; for the dev API, the ignored `.dev.vars` file beside `apps/api/wrangler.jsonc` | Not set anywhere by this project, which has deployed nothing; at least 32 characters (`ANON_RATE_LIMIT_SALT_MIN_LENGTH` in the same file); the test stack makes a random one for each stack | The owner (a secret) |
| `API_KEY_RATE_LIMIT_DEFAULT` | `packages/contract/src/apiKeys.ts` | 60 requests a minute | A code change |
| `API_KEY_RATE_LIMIT_MAX` | `packages/contract/src/apiKeys.ts` | 6000 requests a minute | A code change |
| One key's limit | `api_keys.rate_limit_per_minute`, a database row | Whatever the operator chose at issue, 1 to 6000 | Nobody through the API; issue a new key and revoke the old one |
| A key's name | `CreateApiKey` in `packages/contract/src/apiKeys.ts` | 1 to 80 characters, trimmed | Fixed at issue |
| `API_KEY_HEADER` | `packages/contract/src/apiKeys.ts` | `x-api-key` | A code change; every integrator would have to follow |
| `KEY_PREFIX` and the key's length | `apps/api/src/apiKeys.ts` | `lp_` and 40 random characters | A code change; issued keys keep working, since only hashes are compared |
| The window | `minuteOf` and `secondsLeft` in `apps/api/src/apiKeys.ts` | One UTC minute (the literal 60_000) | A code change |
| `USAGE_WINDOW_MINUTES` | `apps/api/src/apiKeys.ts` | 60: what `GET /v1/keys/me` shows | A code change |
| `USAGE_KEPT_MS` | `apps/api/src/apiKeys.ts` | 24 hours: older counts are deleted by `pruneUsage` on every run of the Quote Registry cron (`*/5 * * * *`) | A code change |
| `IP_HEADER` | `apps/api/src/apiKeys.ts` | `cf-connecting-ip` | A code change |
| `UNMETERED` | `apps/api/src/apiKeys.ts` | Paths under `/v1/webhooks/` and `/v1/operator/`, with a key or without | A code change |
| `PREPARE` | `apps/api/src/apiKeys.ts` | A path ending in `/prepare` or `/lock/claim`, on `POST` | A code change |
| The operator's list length | `operatorKeyRoutes.get("/api-keys")` in `apps/api/src/apiKeys.ts` | The newest 200 keys | A code change |
| `API_KEY` | The web server's environment; a secret of the web Worker when deployed | Not set anywhere by this project, which has deployed nothing; the test stack issues a key named "Web server" at 6000 and passes it | The owner (a secret) |
| `OPERATOR_TOKEN` | A secret of the API Worker | Not recorded here | The owner (a secret) |

## Where the code lives

The owner is `apps/api/src/apiKeys.ts`, which exports:

- `apiKeyMiddleware`: the identification, the counting and the 401 and 429 refusals.
- `keyRoutes`: `GET /v1/keys/me`.
- `operatorKeyRoutes`: `POST /v1/operator/api-keys`, `GET /v1/operator/api-keys`, `DELETE /v1/operator/api-keys/:id`.
- `pruneUsage(db, now)`: deletes counts older than a day.
- `ApiKeyContext`: what the middleware sets as `apiKey` in the request's variables (`AppEnv` in `apps/api/src/env.ts`).

What uses it:

- `apps/api/src/index.ts` mounts the middleware on `/v1/*` after the one that opens the database and reads the configuration, mounts `keyRoutes` under `/v1` and `operatorKeyRoutes` under `/v1/operator` behind the check of `OPERATOR_TOKEN`, and calls `pruneUsage` in the scheduled handler's Quote Registry branch.
- The key middleware runs before the operator's check and passes the operator's and the webhook's paths straight on, so an `x-api-key` sent there, right or wrong, changes nothing.
- `apps/api/src/env.ts` declares the two variables and reads them into `anonRateLimitPerMinute` and `anonPrepareRateLimitPerMinute`.
- `packages/contract/src/apiKeys.ts` holds the header's name, the default and the maximum, and the shapes `CreateApiKey`, `ApiKeyInfo`, `IssuedApiKey`, `ApiKeyList` and `ApiKeyUsage`.
- `packages/db/src/schema.ts` declares `apiKeys` (table `api_keys`: `id`, `hash` unique, `name`, `rate_limit_per_minute`, `created_at`, `revoked_at`) and `apiKeyUsage` (table `api_key_usage`: `key_id`, `minute`, `count`, primary key on `key_id` and `minute`, no foreign key to `api_keys`).
- `packages/db/migrations/0011_api_keys_and_announcements.sql` creates both tables; `packages/db/migrations/0030_row_level_security.sql` enables Row-Level Security on them.
- `apps/web/src/lib/api.ts`: `apiFetch` (the site's own key), and `listApiKeys`, `createApiKey` and `revokeApiKey` for the operator's page.
- `apps/web/src/components/OperatorView.tsx`: the API keys card of the `/operator` page (`apps/web/src/app/(terminal)/operator/page.tsx`), a client component, so its requests carry no key.
- `apps/web/src/app/(terminal)/api/reference.tsx`: the "API keys and limits" section, the 401 and 429 rows of "Errors" and the last row of "The operator's endpoints".
- `tools/stack/src/index.ts`: sets the test stack's limits, issues the web server's key when a stack has the web, and exports `startApi`, which a test uses to start a second API with small limits.

CORS is not part of this module: it is one line of `apps/api/src/index.ts` that allows `GET`, `POST`, `PUT` and `DELETE` from the origins listed in `WEB_ORIGIN`.

## What guards it

`tests/backend/src/api-keys.test.ts`:

- "are issued by the operator, shown once, and identify the caller on every request": the key matches `lp_` and at least 32 letters or digits, `GET /v1/keys/me` answers its id and name, the operator's list holds the id and no entry has a `key` field, a made-up key gets 401 on `/v1/keys/me` and on `/v1/launches`, and `/v1/launches` answers 200 with no key.
- "lets an integrator launch a coin for their user through the Launch API": `POST /v1/launches/prepare` with a key answers a launch that lands on the chain, and the key's usage is at least 1.
- "rejects requests past the key's rate limit with 429 and a retry-after, and counts usage per minute": a key issued at 3 gets 200, 200, 200, 429, 429, a `retry-after` above zero and an error matching "rate limit"; `/v1/keys/me` still answers 200 past the limit and shows at least 6 requests, so refused requests are counted.
- "can be revoked by the operator, after which the key is refused": the `DELETE` answers 200, the key then gets 401, and issuing without the operator's bearer secret gets 401.

`tests/backend/src/rate-limits.test.ts` (a second API on the same database with limits of 6 and 2):

- "refuses a caller without a key past the limit, prepare requests sooner, and lets it back in the next minute": the third prepare request gets 429 with the exact prepare sentence, a trade's prepare and a Creator Lock's claim counting in the one bucket, in either order; the prepare requests count toward the general limit; the seventh request gets 429 with the exact sentence and a `retry-after` of 1 to 60 that matches it; a key, the operator's list and both a wrong and a right Helius delivery are answered on their own while the IP is refused; `GET /health` answers 200; the next minute lets the caller back in.
- "never counts or refuses the operator's and Helius's requests for an API key they carry": with a key past its limit of 2, the operator's list and a Helius delivery that carry it are answered on their own authentication (200, and 401 for a wrong webhook secret), as they are with a key nobody issued; the key's usage does not rise by any of them, and a made-up key is still refused with 401 on a public route.
- "leaves the shared API, with limits out of reach, open to a burst": 40 parallel reads of the suite's own stack all answer 200.
- "counts two requests from one address together, under a hash only the salt's holder can compute": two requests from one address and one from another leave counts of 2 and 1 in `api_key_usage` under the ids the test computes with the stack's salt, no row under either address's plain SHA-256 or under another salt, and no row that holds an address.
- "does not start without the salt, or with a short one, and names the variable": an API started without `ANON_RATE_LIMIT_SALT`, and one with 16 characters of it, answer 500 on `/health` and on `/v1/platform`, and their log says `ANON_RATE_LIMIT_SALT must be a secret of at least 32 characters`.

`tests/ui/src/operator.spec.ts`, "the operator issues an API key, sees it once, and revokes it": the card issues a key at 120 a minute, shows it once, the key answers `/v1/keys/me` with that limit, a reload lists it without the key anywhere in the page, and after Revoke the key gets 401.

`tests/ui/src/serverKey.spec.ts`, "the web server calls the API with its own key, and the browser never sees it": the "Web server" key's usage rises by more than 2 over two page loads, no browser request to the API carries `x-api-key`, and the page's HTML does not contain the key.

`tests/ui/src/pages.spec.ts`, "the API page is the whole reference, answered live, and the header and footer link to it": the `/api` page has a region named "API keys and limits".

`tests/ui/src/visual.spec.ts`, "api page": the pixel baselines of `/api` at both widths, light and dark (`tests/ui/screenshots/darwin/visual-desktop-dark/api.png` and its three siblings), which show the section's figures.

`tests/backend/src/row-security.test.ts` and the lint's `scripts/row-security.mjs` hold Row-Level Security on every table, these two included.

Not tested:

- That a key issued without `rateLimitPerMinute` gets 60: both suites issue one without it and never assert the figure.
- That a limit above 6000, a limit below 1 or an empty name is refused with 400.
- That `DELETE` of an unknown or already revoked id answers 404.
- That `GET /v1/keys/me` without a key answers 401.
- That the usage view goes back 60 minutes and no further.
- `pruneUsage`: nothing asserts that counts older than a day are deleted, or that the cron calls it.
- That only the hash of a key reaches the database: no test reads `api_keys`.
- That a request without `cf-connecting-ip`, or an `OPTIONS` request, is not counted.
- That a bad value of either variable makes `config()` throw and `GET /health` fail.
- That the operator's list stops at 200.
- What the site shows a visitor whose browser gets a 429.

## How to change it

Change an anonymous limit:

1. Set `ANON_RATE_LIMIT_PER_MINUTE` or `ANON_PREPARE_RATE_LIMIT_PER_MINUTE` in `apps/api/wrangler.jsonc`, once for the top-level (local) variables and once for every environment, since an environment does not inherit variables.
2. Keep the copies in step, which nothing checks (the hazards below).
3. The API Worker must be redeployed for a hosted value to change; this project has deployed nothing yet.
4. Rerun `tests/backend/src/rate-limits.test.ts` (it sets its own limits, so it passes on any value) and re-baseline the four `api.png` images with `pnpm test:ui --update-snapshots=changed`, then prove them with a plain run.

Change the default or the highest limit of a key:

1. Edit `API_KEY_RATE_LIMIT_DEFAULT` or `API_KEY_RATE_LIMIT_MAX` in `packages/contract/src/apiKeys.ts`; the API and the operator's form both read them.
2. Keys already issued keep the limit stored in their row.
3. A maximum under 6000 breaks every stack with the web until `tools/stack/src/index.ts` asks for less: it fails loudly at start with "issuing the web server's API key failed".
4. Update the copies below and re-baseline `api.png` if the default changed.

Change one key's limit or name: there is no endpoint for it; issue a new key, hand it over, then revoke the old one.

Give a deployed site its key: issue a key with a high limit through `POST /v1/operator/api-keys`, and set it as the web Worker's secret `API_KEY` (section 9 of `docs/runbooks/mainnet.md`); a secret is always the owner's.

Exempt a route, or put one under the prepare limit: edit `UNMETERED` or `PREPARE` in `apps/api/src/apiKeys.ts` and extend `tests/backend/src/rate-limits.test.ts`.
An endpoint that builds a transaction falls under the tighter limit only if `PREPARE` matches the end of its path on `POST`: a new one either ends in `/prepare` or is added to that expression, as `POST /v1/launches/:mint/lock/claim` was (#34), with a line in the test.
Nothing finds such an endpoint by what it does, so the `/api` page's "Preparing transactions" section and `PREPARE` are kept in step by hand.

Switch the limits off: there is no switch.
An unset variable means the default and 0 is refused, so the only way is a number out of reach, as the test stack's 1000000.
The key check cannot be switched off.

Rotate the limiter's salt: the owner writes a new `ANON_RATE_LIMIT_SALT` secret.
Every caller is then a new caller, so a caller past its limit gets one fresh minute's allowance; nothing else reads the ids, and the old rows go with the day's pruning.
Never shorten it under 32 characters or leave it out: the API does not start.
A test that starts an API with variables of its own, and not the stack's `apiVars`, must name the salt (`tests/backend/src/config.test.ts` does).

Change the window or how long counts are kept: `minuteOf`, `secondsLeft`, the column name `rate_limit_per_minute`, both variables' names, the three error sentences and the `/api` page all say "a minute".
`USAGE_KEPT_MS` must stay at least `USAGE_WINDOW_MINUTES`, or `GET /v1/keys/me` shows less than it promises.
A burst test must not straddle two minutes (`docs/agents/traps/backend-tests.md`: `nextMinute` and `clearOfMinuteEnd`).

Change a table: edit `packages/db/src/schema.ts`, keep `.enableRLS()`, and run `pnpm --filter @launchpad/db generate`.

Repeated figures (hazards: nothing keeps these in step):

- 300 and 25, whose home is the Worker variables in `apps/api/wrangler.jsonc` (`ANON_RATE_LIMIT_PER_MINUTE` and `ANON_PREPARE_RATE_LIMIT_PER_MINUTE` in the top-level `vars`, and the same two in `env.devnet.vars` for `devnet`): the fallbacks in `config` in `apps/api/src/env.ts` (`anonRateLimitPerMinute` and `anonPrepareRateLimitPerMinute`), the comments in the same file above the two variables in `Bindings`, the prose of the `keys` section of `SECTIONS` in `apps/web/src/app/(terminal)/api/reference.tsx` ("300 requests a minute, and 25 prepare requests a minute"), and the table row of `docs/runbooks/mainnet.md`, under "5. The API Worker: production configuration checklist" (the row that starts "`ANON_RATE_LIMIT_PER_MINUTE`").
- 60, the default of a key (`API_KEY_RATE_LIMIT_DEFAULT` in `packages/contract/src/apiKeys.ts`): the `keys` section of `SECTIONS` in `apps/web/src/app/(terminal)/api/reference.tsx`, in "60 unless the operator set another" and "60 by default".
- 6000, the most a key can have (`API_KEY_RATE_LIMIT_MAX` in `packages/contract/src/apiKeys.ts`): the request body in `startStack` in `tools/stack/src/index.ts` (`rateLimitPerMinute: 6000`), and `docs/runbooks/mainnet.md`, under "9. The web Worker", which also says "100 requests a second".
- 80, the longest name (`name` in `CreateApiKey` in `packages/contract/src/apiKeys.ts`): `maxLength={80}` on the Name input of `OperatorView` in `apps/web/src/components/OperatorView.tsx`.
- 60 minutes of usage (`USAGE_WINDOW_MINUTES` in `apps/api/src/apiKeys.ts`): "its last hour of usage by minute" in the `keys` section of `SECTIONS` in `apps/web/src/app/(terminal)/api/reference.tsx`, and the comment above `ApiKeyUsage` in `packages/contract/src/apiKeys.ts`.

What depends on this feature:

- The site: without `API_KEY` every page rendered on the server is a keyless request.
- Every integrator's client, through the header's name and the 401 and 429 answers.
- The `/operator` page's API keys card and the `/api` reference.
- The table's size depends on the Quote Registry cron: `pruneUsage` runs only there.
- Every counted request costs a write to Postgres (a keyed one a read as well).

What cannot be changed:

- A key cannot be shown again or recovered: only its hash exists.
- A revoked key cannot be restored through the API.
- Replacing SHA-256, or what is hashed, makes every issued key unknown.

What the Meteora rebuild will move: nothing here.
`apps/api/src/apiKeys.ts` imports nothing from `packages/chain` and knows the prepare endpoints only by the end of their path.

## History

- 2026-09-28, stoker#21 (commit af3d90c3, which names no pull request): API keys issued, listed and revoked by the operator, the per-minute limit with 429 and `retry-after`, `GET /v1/keys/me`, the contract's shapes, migration `0011` and `tests/backend/src/api-keys.test.ts`.
- 2026-10-01, pull request stoker#35: the API keys card on the `/operator` page, `DELETE` allowed through CORS for the revoke, and `tests/ui/src/operator.spec.ts`.
- 2026-10-02, pull request stoker#54 (stoker#45): the per-IP limits for callers without a key, the tighter prepare limit, the two variables, `pruneUsage`, the site's own key through `apiFetch`, `tests/backend/src/rate-limits.test.ts` and `tests/ui/src/serverKey.spec.ts`.
- 2026-10-04, pull requests stoker#60 and stoker#69: the Worker's environments each name the two variables.
- 2026-10-26, pull request stoker#119 (owner, 2026-10-25): the reference, the keys and limits among it, moved from `docs/api.md` to the site's `/api` page.
- 2026-11-13, pull request stoker#204 (stoker#201): Row-Level Security on `api_keys` and `api_key_usage`, migration `0030`.
- 2026-11-16, pull request stoker#218: `tests/backend/src/api-keys.test.ts` waits when the minute is nearly over (`clearOfMinuteEnd`), after a burst straddled two minutes in CI; no API code changed.
- 2026-12-09, #4: `apps/api/wrangler.jsonc` keeps one environment, `devnet`, of this project's own, with the limits at 300 and 25.
- 2026-12-10, #25: this record written, describing the code as copied from stoker at 2a3ec870; nothing changed.
- 2026-12-10, #39: an anonymous caller's address is hashed with HMAC-SHA-256 under `ANON_RATE_LIMIT_SALT`, and the API refuses to start without the salt; until then it was the address's plain SHA-256. The fixed UTC minute and the write for every counted request stay (#30).
- 2026-12-10, #34: a Creator Lock's claim counts as a prepare request (`PREPARE`); the operator's and Helius's paths are passed on before any key is looked at, so a key is neither counted nor refused there; the CORS rule allows `PUT`. A separate prepare limit for a key was left to the owner (#30).
