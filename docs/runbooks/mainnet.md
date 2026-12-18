# Mainnet go-live runbook

What it takes to put this project's Solana side on mainnet, in the order it has to happen.
The ticket is #20 (`gh issue view 20`); Robinhood Chain has its own runbook, `docs/runbooks/evm-mainnet.md`.
Nothing here has been done: no Worker, domain, database, bucket, webhook, wallet or on-chain account of this project exists on mainnet, and `imDev2023/stoker`'s are never used (`CLAUDE.md`, "Hard rules").

**The owner runs every mainnet step**: each mainnet transaction, production deploy, secret and payment.
An agent prepares the commands, the configuration and the checks, and may run whatever only reads.
"Operator" below is whoever holds the operator token, which is the owner until they say otherwise.

The decisions behind the steps are ADR 0004 (keys), 0008 (metadata), 0009 (Creator Earnings) and 0031 (Meteora).
The scripts are `tools/mainnet`, each with its usage in its head comment; `launch-config`, `keeper` and `lookup-table` send nothing without `--send`.
`tests/backend/src/mainnet-tools.test.ts` proves them on the local chain, all but `jupiter-route`, which needs the real Jupiter.

The API refuses to start on mainnet until its settings are right (`config()` in `apps/api/src/env.ts`), and `GET /health` fails the same way; it touches neither the database nor the operations key, so it is never the only check.

## 0. Before anything is created on mainnet

- **Owner:** name what mainnet deploys to: the Workers, the domain, the database and the bucket.
  `stoker.markets` is to be taken over from the current site; until the owner says when, no wrangler file may name it, and `pnpm lint` fails on one that does (`scripts/deploy-targets.mjs`).
- **Agent:** once they are named, add an `env.production` block to `apps/api/wrangler.jsonc` and to `apps/web/wrangler.jsonc`.
  Neither file has one; bindings and variables are not inherited by an environment, so the block names every one.
- **Owner:** two decisions that #20 carries, both before real keys depend on them: how the operations key would be replaced (section 1), and how `MINT_KEY_SECRET` would be (section 5).
- **Owner:** the devnet rehearsal (section 11).

## 1. Keys and wallets (owner)

The platform has no account of its own at Meteora and no admin key on Solana: two wallets and one mint key are all there is.

| Key | Where it lives | What it does |
| --- | --- | --- |
| Operations wallet | Hot: its secret key is the Worker secret `OPERATIONS_KEY` (a JSON byte array). | Pays for every launch config and is the fee claimer and leftover receiver each one names; withdraws the tax of taxed coins; is the keeper of every Graduation and holds each coin's locked position; pays Reward Rounds, Creator Forwards and Volume Rebates; buys for the Burn and the Flywheel; signs the Arweave uploads; owns the Platform Lookup Table. |
| Treasury | Cold: a file keypair kept offline, never on a server. The API knows its address alone, `TREASURY_WALLET`. | Receives the Fee Collector's sweeps. |
| The Platform Token's mint key | A file until section 10 stores it, encrypted, in the API's database. | Gives the Platform Token its chosen address, once. |

1. **Make the keys.**
   All three are new and made for this project; none is copied from stoker.
   Their addresses start with `Stoke` (owner, 2026-10-06 and 2026-10-09), ground with `solana-keygen grind --starts-with Stoke:3`, which writes each keypair as `<address>.json`; how long a key takes is in `docs/agents/traps/chain.md`.
   The prefix is branding only: nothing verifies it, and anyone can grind the same one.
2. **Back them up.**
   Print each keypair file straight from Terminal (`lpr <file>`), never through a document app or the clipboard, which sync to other devices; keep two sets in two places.
   Keep the folder out of Time Machine (`tmutil addexclusion`), and delete the plain files once sections 2, 3, 5 and 10 have used them.
3. **Fund the operations wallet**, with what section 2's check asks for and the lookup table's rent on top.
   The Treasury needs SOL only to launch the Platform Token.

**The operations key cannot simply be replaced.**
A launch config can never be changed, so it names this wallet for good, and so does every coin on it.
After a change of `OPERATIONS_KEY` the API makes new configs for new launches, because a config's address is derived from the key, but it cannot collect on the old ones:

- the curve fees, the surplus and the withheld tax of coins on old configs still need the old key, and a coin there that graduates later still gives it the locked position;
- the Platform Lookup Table stays the old wallet's, and the new one makes its own with section 3's script;
- unswept revenue and Turbo's upload credits stay with the old wallet.

So a leak is not repaired by a new secret.
Until #20 settles a procedure, keep the key in two places alone, the Worker secret and the paper, and let the sweep keep the wallet's balance low.

## 2. The platform's wallet, the first launch configs and the keeper

**Check the wallets** (reads only, an agent may run it):

```sh
pnpm --filter @launchpad/mainnet platform-wallet --rpc https://... --cluster mainnet \
  --operations <pubkey> --treasury <pubkey> [--configs 12] [--graduations 10] [--float-sol 1]
```

It fails when the operations wallet holds less than it needs, about 1.3 SOL with the defaults: a config costs about 0.003 SOL for good, a Graduation is counted at 0.025 SOL (a pool's rent, and a Creator Lock's escrow), and the float is `SWEEP_FLOAT_LAMPORTS`.

**Make the first launch configs (owner).**
The API makes a config by itself when a launch first asks for one, so only the Platform Token's has to be there early: the standard coin paired with SOL at the deployment's Graduation Target.

```sh
pnpm --filter @launchpad/mainnet launch-config build --rpc https://... --cluster mainnet --operations operations.json \
  --quote So11111111111111111111111111111111111111112 --target 85000000000
```

1. Run it as above: it prints the config's address and what it would cost, and sends nothing.
2. A config can never be closed or changed, so read what it prints before running it again with `--send`.
3. Read it back with `launch-config check` and the same arguments.
4. Once the API is up, run `build` again with `--api https://<the API>` in place of `--target`: it stops if the API names another config for that Quote Asset, which would mean another operations key or other fees.

The API finds a config made here and takes it into its registry when a launch first asks for it.
Every config carries the fees of `METEORA_FEES` (`packages/chain/src/meteora/config.ts`).
A change is announced with `tools/mainnet/fee-change.ts`, takes effect by releasing the API with the new figures, and reaches only coins launched after that.

**The keeper.**
The API's graduation watch graduates a sold-out curve from the operations wallet within about a minute, and alerts when one has waited `GRADUATION_ALERT_AFTER_SECONDS`.
When the API cannot, the owner graduates the coin by hand, with any wallet that holds a little SOL:

```sh
pnpm --filter @launchpad/mainnet keeper --rpc https://... --cluster mainnet --curve <the coin's curve> --payer keeper.json [--send]
```

## 3. The Platform Lookup Table (owner)

A launch with a First Buy and a buy paid with SOL fit a transaction only through an address lookup table, and the API does not start without one.
The operations wallet owns it; it holds the programs and authorities every transaction shares, SOL's mint and each listed Quote Asset's mint.

```sh
pnpm --filter @launchpad/mainnet lookup-table --rpc https://... --cluster mainnet --operations operations.json --quotes <mint>,<mint>,... [--send]
```

- SOL is always included, and a table has room for 243 other Quote Assets: list the busiest, not all of them.
- With `--send` it prints the table's address, which is `PLATFORM_LOOKUP_TABLE`.
- Extending it later is the same command with the longer list; a new address is usable a minute after it is added.

## 4. Postgres and Hyperdrive

1. **Owner:** a managed Postgres reachable from Cloudflare, with a password (Hyperdrive refuses a URL without one).
2. **Owner:** a plain role that owns the database, since the migrations refuse a superuser and a role with `BYPASSRLS`, which a host's own admin role may be: `create role <name> login password '<password>' nosuperuser nobypassrls`, then `alter database <database> owner to <name>`.
3. Run the migrations as that role from a machine, never from the Worker: `runMigrations(directUrl)` from `@launchpad/db/migrate`.
   Run it again before every deploy of an API that adds a migration.
4. **Owner:** a Hyperdrive that connects as the same role; its id goes into the production block (`hyperdrive[0].id`, binding `HYPERDRIVE`).
   For any other role Row-Level Security makes every read answer empty, without an error.
5. **Owner:** close the host's own HTTP API over the database, which we never use.
   On Supabase that is Project Settings > Data API > off; `curl -s -o /dev/null -w '%{http_code}\n' https://<ref>.supabase.co/rest/v1/` then answers 503.
6. Check Row-Level Security: `select count(*) from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'public' and c.relkind = 'r' and not c.relrowsecurity` is 0.

## 5. The API Worker: production configuration checklist

The values go into `env.production` of `apps/api/wrangler.jsonc`; the owner deploys with `wrangler deploy --env production`.

| Variable | Mainnet value | Note |
| --- | --- | --- |
| `CLUSTER` | `mainnet` | turns on every mainnet check in `config()` |
| `PUBLIC_RPC_URL` | a keyless https endpoint that answers a browser | refused when it carries a key. `https://solana-rpc.publicnode.com` is the owner's pick (2026-10-14); `https://api.mainnet-beta.solana.com` refuses every request with a browser `Origin`. Test the one chosen with an `Origin` header |
| `PUBLIC_API_URL` | `https://<the API's own domain>` | refused on `workers.dev`, localhost or a bare IP |
| `WEB_ORIGIN` | `https://<the site's domain>` | CORS, and the links the API writes |
| `PLATFORM_LOOKUP_TABLE` | section 3's address | required |
| `TREASURY_WALLET` | the Treasury's address | required on mainnet |
| `PRICE_SOURCE`, `SOL_ROUTE_SOURCE` | `jupiter` both, or `none` for the second to offer no buy paid with SOL on coins paired with something else | prove the route first: `RPC_URL=<mainnet RPC> pnpm --filter @launchpad/mainnet jupiter-route <a wallet with SOL> [quote mint]` simulates it and sends nothing |
| `TURBO_UPLOAD_URL`, `TURBO_PAYMENT_URL`, `ARWEAVE_GATEWAY_URL` | `https://upload.ardrive.io`, `https://payment.ardrive.io`, `https://arweave.net` | the gateway is in every coin's on-chain URI and can never change |
| `triggers.crons` | the five of the top-level list | `pnpm lint` fails when they differ |
| `hyperdrive[0].id`, `r2_buckets[0].bucket_name` | sections 4 and 8 | |

**Copied as they stand** from the file's top-level `vars`, which hold the mainnet figures with a comment on each, unless the owner decides otherwise:
`GRADUATION_TARGET_LAMPORTS` (85 SOL), `GRADUATION_ALERT_AFTER_SECONDS`, `POOL_BACKFILL_SECONDS`, `SWEEP_THRESHOLD_LAMPORTS` (5 SOL), `SWEEP_FLOAT_LAMPORTS` (1 SOL), `COLLECT_MIN_LAMPORTS`, `CREATOR_FORWARD_MIN_LAMPORTS`, `REBATE_MIN_LAMPORTS`, `LIQUIDITY_ADD_MIN_LAMPORTS`, `GRADUATION_FEE_LAMPORTS`, `COPY_PROTECTION_SECONDS`, `REWARD_RULES_LEAD_SECONDS`, `FEE_CHANGE_LEAD_SECONDS`, `FLYWHEEL_TOP_N`, `BURN_MIN_SPEND_LAMPORTS`, `REFERRAL_SHARE_BPS`, `ANON_RATE_LIMIT_PER_MINUTE`, `ANON_PREPARE_RATE_LIMIT_PER_MINUTE` and `ARWEAVE_TOP_UP_LAMPORTS`.

**Left out:** what stands in for a service or shortens a clock, most of which `config()` refuses on mainnet: `JUPITER_API_URL`, `SOL_ROUTE_POOLS`, `QUOTE_PRICES_USD`, `QUOTE_TOKEN_LIST`, `QUOTE_PRICE_MAX_AGE_SECONDS`, `ACTIVE_DAY_SECONDS`, `HOLDING_DAY_SECONDS`, `REBATE_WEEK_SECONDS`, `CREATOR_LOCK_DAY_SECONDS`, `COUNTRY_HEADER`, `TWITTERAPI_API_URL`.
`GRADUATION_KEEPER` and `KEEPER_MIN_LAMPORTS` are left out too: the keeper is on, and the `keeper_low` alert opens under 0.25 SOL.

The secrets are the owner's, set with `wrangler secret put <NAME> --env production` and never in a file git tracks:

| Secret | Value |
| --- | --- |
| `RPC_URL` | the provider's https URL with its key; it never reaches a browser |
| `OPERATIONS_KEY` | the operations wallet's secret key as a JSON byte array |
| `HELIUS_WEBHOOK_SECRET` | a long random string, the same one as the webhook's auth header (section 7) |
| `HELIUS_API_KEY`, `HELIUS_WEBHOOK_ID` | together or not at all: with both, the API keeps the webhook's addresses current |
| `MINT_KEY_SECRET` | at least 32 random characters, with an offline copy. Every launch's mint key is derived from it, and the chosen ones are encrypted under it: a new value makes every stored chosen key unreadable and every open draft's retry fail, so it is not replaced until #20's tool for that exists |
| `ANON_RATE_LIMIT_SALT` | at least 32 random characters; the API does not start without it |
| `OPERATOR_TOKEN` | a long random string: whoever holds it has the operator endpoints and the `/operator` page. The owner decides who |
| `ALERT_WEBHOOK_URL` | the chat webhook alerts are posted to; without it they are only stored. The owner picks the channel |
| `JUPITER_API_KEY` | the owner's key. Without it prices and routes use Jupiter's keyless host and its lower limits |

`TWITTERAPI_API_KEY` stays unset until the owner decides to pay for the mentions (ADR 0018).

After the deploy, `GET /health` answers `{"ok":true}` or names the setting that is wrong, and `GET /v1/platform` answers with the fees, which proves the database and the operations key.
Then look at the jobs: `GET /v1/operator/jobs` shows a run of `graduation-watch` every minute.
A new Worker's Cron Triggers can take hours to start firing; until they do, run the jobs by hand (`docs/agents/traps/deploy-ops.md`).

## 6. First refresh: the Quote Registry (operator)

The refresh reads SOL and Jupiter's verified list (the 1,000 deepest), prices each mint and works out the Graduation Target new launches carry.
It writes nothing on chain, and runs every five minutes; run it by hand with `POST /v1/operator/jobs/quote-registry` or the operator page's button.

- `GET /v1/quotes` lists the Quote Assets, each launchable or with the reason it is not.
  An SPL Token mint always pairs; a Token-2022 mint whose extensions need leave pairs only once Meteora has badged it; one that charges a transfer fee does not pair.
- **Owner:** ask Meteora ahead of time for the badge of any asset the launch needs.

Keep the launch page closed, or the DNS unpublished, until that list is right.

### The Reward Rounds' figures

A new database starts on version 1 of the Reward Round rules, whose figures (10,000 coins held, 100,000 coins of tax) were set for a supply of 1 billion; every coin here has 1 trillion, so almost any tax would open a round and dust wallets would be paid.
Announce version 2 before the first Reward Launch, with section 18's command and its day of notice.

## 7. The Helius webhook

**Owner:** make it by hand in Helius's dashboard before the first launch.

- Type **raw** (the enhanced type is not decoded), all transaction types, URL `https://<the API>/v1/webhooks/helius`, and `HELIUS_WEBHOOK_SECRET` as its auth header.
- Give it one address to begin with, the operations wallet, which also catches anything sent from it by hand.
- With `HELIUS_API_KEY` and `HELIUS_WEBHOOK_ID` set the API adds the rest itself: each launch config as it enters the registry, which every launch, curve trade and Graduation on it names, and each graduated pool as its Graduation is indexed.
  Without them, add both by hand.
- Never add a quote mint, nor one of Meteora's programs: either delivers everybody's traffic.

What a delivery misses is indexed late rather than lost, since the graduation watch also reads every config and pool in rotation.
A wrong key or id passes `/health` and shows only when the API first adds an address, so check the webhook's list after the first launch.

## 8. Permanent metadata on Arweave, and the domain

Every coin's on-chain metadata URI is `ARWEAVE_GATEWAY_URL/<id>`, fixed at launch (ADR 0008).
The image and the JSON are posted through ArDrive Turbo once the launch is indexed; the site shows its own copy, from Postgres and the R2 bucket.

- **Owner:** create the R2 bucket (binding `METADATA_BUCKET`) and name it in the production block.
- **Owner:** hold the domain on auto-pay under an account nobody else controls, and give the API Worker and the web Worker their custom domains.
  Turn on "Always Use HTTPS" for the zone.
- Turbo is paid in SOL: when an upload is refused for want of credits, the job sends `ARWEAVE_TOP_UP_LAMPORTS` from the operations wallet, and the float covers it.
- After the first launch, `GET /v1/operator/jobs?job=metadata-upload` shows both items uploaded; `https://arweave.net/<id>` follows within the hour, since Turbo bundles first.

## 9. The web Worker

1. **Operator:** issue the site an API key, or all of its server-side requests count as one caller: `POST /v1/operator/api-keys` with `name` and `rateLimitPerMinute` 6000, the most a key can have.
2. **Owner:** set it as the web Worker's secret `API_KEY`.
   It is only ever sent from the server; a visitor's browser carries no key and counts against the visitor's own IP.
3. **Owner:** build and deploy in `apps/web`: `NEXT_PUBLIC_API_URL=https://<the API> pnpm exec opennextjs-cloudflare build`, with section 13's variable if the account exists, then `pnpm exec opennextjs-cloudflare deploy --env production`.
4. Check that `/launch` offers the launchable Quote Assets of section 6, that `/fees` shows the decided rates, and that `/operator` opens with the token.

## 10. Launch #1: the Platform Token (owner)

1. **Store the chosen address** for the wallet that will launch, from the Mac that holds the file.
   The launching wallet is the Treasury (owner, 2026-10-24), so the platform's own coin pays its Creator Earnings there.

   ```sh
   curl -X POST https://<the API>/v1/operator/mint-keys -H "authorization: Bearer $OPERATOR_TOKEN" -H "content-type: application/json" \
     -d "{\"creator\": \"<the launching wallet>\", \"secretKey\": $(cat <the mint's keypair file>)}"
   ```

   That wallet's next launch takes the address, so launch nothing else from it first.
   `GET /v1/operator/mint-keys` shows the key and whether a draft has taken it; until one has, `DELETE /v1/operator/mint-keys/<address>` removes it.
2. **Launch it from the site** like any Creator: a standard coin paired with SOL, on section 2's config, with no First Buy, no Airdrop and no Creator Lock.
   A First Buy is a team allocation, and the platform promises none.
   Publish the launch transaction's signature and the mint.
3. **Name it for the Burn**: `PUT /v1/operator/platform-token` with the mint; the Burn is idle until then.
4. **After Graduation** it becomes a Quote Asset by itself once it is on Jupiter's verified list among the deepest 1,000, so ask Jupiter for the verification.
   Nobody at Meteora has to create anything for it.
   Then extend the lookup table with its mint (section 3).

## 11. Before the switch: the devnet dress rehearsal

An agent prepares it and may deploy it, to this project's own devnet targets alone (`CLAUDE.md`, "Hard rules"); the owner gives the database, the Hyperdrive and the secrets, and judges the result.
`env.devnet` in both `wrangler.jsonc` files holds the settings; its lookup table, its Treasury, its two URLs and its Hyperdrive id are empty until it is set up.

Its wallets are made for devnet, funded with `devnet-airdrop`, and go through sections 2 and 3 with `--cluster devnet`.
Set `GRADUATION_TARGET_LAMPORTS` to 0.5 SOL to rehearse a Graduation.
Record each of these on #20:

- A standard coin, one with a Creator Lock, a Reward Launch and a Stoke Launch, each launched from the site, traded, sold out and graduated by our keeper (the spike saw nobody else's on devnet).
- The webhook: a trade made away from the site appears on the board, and a new config and a new pool join the webhook's list.
- The money: a sweep to the Treasury, a Creator Forward, a harvest, a Reward Round, a liquidity addition, and a buy-and-burn of the rehearsal's own Platform Token.
- A fee change announced with `fee-change announce`, the site's banner with it, and an alert in the chosen channel.

Devnet has no Jupiter (`PRICE_SOURCE` is `static` and `SOL_ROUTE_SOURCE` is `none`), so these are proven first on mainnet, with a small launch of the owner's before the site opens: real prices, a buy paid with SOL on a coin paired with another asset, Turbo's payment, and a coin paired with a badged Token-2022 asset.

## 12. Go-live checklist

1. [ ] Targets, domain and the Platform Token's ticker named; production blocks added; the rehearsal recorded on #20 (sections 0 and 11).
2. [ ] The three keys made and backed up, the operations wallet funded (section 1).
3. [ ] `platform-wallet` and `launch-config check` pass (section 2).
4. [ ] The Platform Lookup Table on chain (section 3).
5. [ ] Postgres migrated, its HTTP API closed, the Hyperdrive made (section 4).
6. [ ] The API deployed; `/health` and `/v1/platform` answer, and the cron jobs run (section 5).
7. [ ] The Quote Registry read (section 6); version 2 of the Reward Round rules announced (section 18).
8. [ ] The raw webhook made (section 7); proven once the first config and the first pool have joined it.
9. [ ] The bucket and the domains in place, HTTPS forced (section 8).
10. [ ] The web deployed (section 9), its pages no longer `noindex`, which every cluster but mainnet is (`apps/web/src/app/layout.tsx`).
11. [ ] Alerts arrive: `POST /v1/operator/jobs/fee-collector?fail=simulated` raises `job_failed`, and the next run resolves it.
12. [ ] The small launch of section 11; then the Platform Token launched and named (section 10).
13. [ ] After the switch, the owner's: a Google Search Console property with `https://<the domain>/sitemap.xml`, a `www` record that redirects to the apex, and a look at `/robots.txt`, which must still name the sitemap behind Cloudflare.

## Only the owner can do

- Name the mainnet targets, and say when `stoker.markets` changes hands.
- Make, back up and fund the wallets, and send every mainnet transaction.
- Open and pay for the Cloudflare, Postgres, Helius and Jupiter accounts, set every secret and deploy to production.
- Choose the alert channel and who holds the operator token.
- Ask Meteora for a badge, and Jupiter for the Platform Token's verification.
- Launch the Platform Token and publish the proof.

## 13. The swap widget's referral account (owner)

The Swap page (`/swap`) is Jupiter's widget, and it takes a swap fee once it is built with a referral account of Jupiter's Referral Program.
Only the owner can create one, since a wallet signs; until it exists the widget takes no fee, and stoker's is not used.

1. Open https://referral.jup.ag/ with the wallet that should receive the fees, create a referral account, and add a token account there for SOL, USDC and USDT at least: a fee in any other mint is skipped.
2. Build the web with `NEXT_PUBLIC_JUPITER_REFERRAL=<the referral account's address, not the wallet's>` (section 9).
   The fee is `NEXT_PUBLIC_JUPITER_REFERRAL_FEE_BPS`, 50 basis points unless set; Jupiter takes 50 to 255 and keeps a fifth of the fee.
3. Swap a small amount on the live page and see the fee on the dashboard, where it is claimed by hand.

## 14. The Budget Table (operator)

What the platform keeps after the Creators' share is divided by one table (ADR 0019, `docs/features/budget-table.md`), in basis points.
The migrations write version 1 (60 / 5 / 0 / 0 / 0 / 35).
A change is announced, never deployed:

```sh
curl -sS -X POST https://<the API>/v1/operator/budget-table \
  -H "authorization: Bearer $OPERATOR_TOKEN" -H "content-type: application/json" \
  -d '{"shares":{"burn":5000,"flywheel":500,"rebates":1000,"referrals":0,"integrators":0,"treasury":3500},"effectiveAt":"<at least a day ahead, ISO 8601>","note":"volume rebates go live"}'
```

- Every row is named, the six sum to 10000, and the three trader programs take 2000 together at most.
- `effectiveAt` is at least `FEE_CHANGE_LEAD_SECONDS` ahead and later than every earlier version's.
- A version is never edited or withdrawn: a mistake is corrected by announcing the next one.
- Its shares count only for what is collected from `effectiveAt` on.
- `GET /v1/budgets` shows every version and each row's allotment, spending and remainder.

## 15. The Creator Ladder (operator)

A Creator's share of what the platform collects from a graduated coin's pool climbs with the coin's Active Days (ADR 0020, `docs/features/creator-ladder.md`).
The migrations write version 1: half from the launch, 60% after 15 Active Days, 70% after 30.
The Fee Collector records each tier by itself, and a coin keeps every tier it has reached.
A change is announced like section 14's, to another path:

```sh
curl -sS -X POST https://<the API>/v1/operator/creator-ladder \
  -H "authorization: Bearer $OPERATOR_TOKEN" -H "content-type: application/json" \
  -d '{"secondBps":6000,"secondActiveDays":15,"topBps":7000,"topActiveDays":30,"activeDayFloorBps":100,"effectiveAt":"<at least a day ahead, ISO 8601>","note":"<why>"}'
```

## 16. Creator Earnings Destinations

Nothing to set: the Creator Forward applies each coin's rule (ADR 0011) every hour, and its job summary lists what it did under `rules`.
The network fees and any account's rent come out of the operations wallet's float, never out of a Creator's share.

## 17. Volume rebates (operator)

Traders earn back part of the Platform Fees their trading paid (ADR 0021, `docs/features/volume-rebates.md`); the job `rebates` does nothing while the Budget Table's `rebates` row is 0.
Going live is section 14's command as written, whose shares are the owner's first pick (2026-11-12): 10% from the Burn.

- Pick a Monday 00:00 UTC for `effectiveAt`, so the first Rebate Week is a whole one.
- `GET /v1/rebates` shows the program and every settled week; a week is settled at the first run after it ends.
- The job fails, and raises `job_failed`, when the operations wallet holds too little SOL to pay: the rebates wait until it is sent some, or the next collections cover them.
- `REBATE_MIN_LAMPORTS` can never be under 890880, what an empty wallet must hold.
- Ending the program is another version with the row at 0.

## 18. The Holding Weight (operator)

In a Reward Round a coin kept longer counts for more (ADR 0022, `docs/features/holding-weight.md`), shown as Diamond Hands.
The Holding Checks run from the first deploy, at most 25 coins a run of the Reward Engine.
The first announcement is the version 2 that section 6 asks for, with the owner's first weights (2026-11-12): 7 days count one and a half times, 30 days twice.

```sh
curl -sS -X POST https://<the API>/v1/operator/rewards/rules \
  -H "authorization: Bearer $OPERATOR_TOKEN" -H "content-type: application/json" \
  -d '{"minHolding":"10000000000000","roundThreshold":"100000000000000","holdingWeights":[{"afterDays":7,"weightBps":15000},{"afterDays":30,"weightBps":20000}],"effectiveAt":"<at least a day ahead, ISO 8601>","note":"1T shares and the first Holding Weights"}'
```

- The two amounts are raw units at 6 decimals: 10,000,000 and 100,000,000 coins.
- A version states all of its rules: a later change of the minimum or the threshold repeats `holdingWeights`, or ends them with `[]`.
- The steps climb, at most six of them, each above 10000 and none above 50000.
- `GET /v1/rewards/rules` shows every version.
