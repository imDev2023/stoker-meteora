# Mainnet go-live runbook (#23)

This is stoker's mainnet go-live as copied on 2026-12-09, kept as a record and not rewritten: it is not this project's runbook, and nothing in it is run from here.
It describes LaunchLab, and it points at two things this repository no longer has since PR #4: an `env.production` block in either `wrangler.jsonc`, and the hostname `api-devnet.stoker.markets` in `env.devnet` (both files name only this project's own devnet Workers on workers.dev; read on 2026-12-10).
Every Worker, domain, database, bucket, webhook, key and on-chain account it names is stoker's, and none is ever used, deployed to or changed from this repository (`CLAUDE.md`, "Hard rules").
Where stoker keeps its key and secret files, and the ids of its database, its Hyperdrive and its webhook, were taken out of this copy on 2026-12-10 (#32 here): they are stoker's and are never used here.
This project's own go-live is #20 (`gh issue view 20`); every other `#N` below is `imDev2023/stoker`'s.

What it takes to put the platform on mainnet, in the order it has to happen. Everything an agent can prepare is here; the steps only the owner can do (keys, money, names, third-party accounts) are marked **owner** and gathered again at the end. Terms are `CONTEXT.md`'s; the decisions behind the steps are ADR 0001 (fees), 0002 (Cloudflare), 0003 (server-built transactions), 0004 (key custody) and 0005 (curve rules).

The API refuses to start on mainnet until the settings below are right (`apps/api/src/env.ts`, `config()`), and `GET /health` fails the same way, so a wrong deploy never looks healthy.

## 0. Before anything is created on mainnet

- **owner** #7: the product name, the domain and the Platform Token ticker. The PlatformConfig's `name`, `web` and `img` and every coin's metadata URL carry them, and none can change afterwards.
- ADR 0005 is accepted (owner, 2026-10-04): the hot operations wallet writes every curve rule, and pays the rent of a rule account for each of mainnet's 571 GlobalConfigs (about 2 SOL as counted then; section 1's funding table has today's figure).
- **owner** A devnet dress rehearsal (section 11) with the mainnet configuration flags on, since the local chain cannot prove Raydium's crank, Jupiter or Helius.

## 1. Keys and wallets (owner)

| Key | Where it lives | What it does |
| --- | --- | --- |
| Admin key | Cold: a file keypair kept offline (owner, 2026-10-06: a software key, not a hardware wallet), or a Squads multisig. Never on a server. | Creates the PlatformConfig, whose address is derived from it (`["platform_config", admin]`) and can never change (ADR 0004). Signs the rare `update_platform_config`: fee changes (#22), and re-pointing the wallet roles after a leak. |
| Operations wallet | Hot: its secret key is the Worker secret `OPERATIONS_KEY` (JSON byte array). | Every day-to-day role: fee wallet, Fee Key NFT wallet, `platform_cp_creator`, Reward Tax withdraw authority, fee-extension authority, curve rule manager, Reward Round payer, Burn and Flywheel buyer, Platform Lookup Table authority. |
| Treasury | Cold: a file keypair kept offline (owner, 2026-10-06), or a Squads vault; `TREASURY_WALLET` is only its address. | Receives the Fee Collector's sweeps. |

The owner decided (2026-10-06, prefix shortened 2026-10-09) that all three, and the Platform Token's mint (section 10), are vanity addresses starting with `Stoke` (a prefix, which stays visible when wallets and explorers truncate an address, and the brand's verb), ground on the owner's Mac with `solana-keygen grind --starts-with Stoke:4` in stoker's own key folder (started 2026-10-09 22:46 BST, logging to `grind-stoke.log`; about 424,000 keys a second on 20 threads, so about 7.4 hours a key and 30 for four; the keypairs land as `<address>.json`, the secret never printed). `Stoker` was the plan until the grind was measured: 1 in 6.6e11 keys, not 58^6, because an address starting with a letter after `J` must be a 43-character key, so 18 days a key and 72 for four (74 hours of `grind.log` found none, the expected outcome); the arithmetic is a trap in `docs/agents/traps/chain.md` and the measurement is on #23. Each is then renamed `admin.json`, `treasury.json`, `operations.json` and `platform-token.json`; the admin's address is the platform's identity for good. Keep `admin.json` and `treasury.json` on an encrypted offline medium and plug it in only to sign, put `operations.json`'s JSON array into the Worker secret `OPERATIONS_KEY`, and keep an offline copy of all three: losing the operations key strands the Reward Tax withdraw authority on every Reward Launch and the curve rule manager role until the admin re-points them. Vanity prefixes are branding only: nothing verifies them, and anyone can grind the same prefix.

With a file admin keypair, section 2's `platform-config build --sign admin.json` signs, sends and checks in one go, so no hardware wallet signing path is needed.

The four keys landed on 2026-10-10 (about 8.5 hours a key) and the owner assigned them on 2026-10-13 (#23):

| Role | Address |
| --- | --- |
| admin (`PLATFORM_ADMIN`) | `Stoke7675JniwDxRnT9rfjZ1EU3yUTEoHRBtZT6XcJb` |
| operations | `StokehV2bK8z7c3kbUmdTbdJ8HxKNR7WmHLmEpR9ZGu` |
| treasury (`TREASURY_WALLET`) | `StokezuREp73svYnkD8eWisfRLo6AQh2WtBFT4Q93B3` |
| platform-token mint | `StokeDgBjCYcTGe7VExPaJ5biH2MR6TYtQiiN7NAQX1` |

Backups (owner, 2026-10-13): each keypair file printed on a home printer straight from Terminal (`lpr <file>`, never through a document app or the clipboard, which autosave to iCloud and sync to other devices), two sets stored apart, and all four imported into a Phantom wallet made for Stoker alone and never connected to a dapp. An imported key is not covered by Phantom's recovery phrase, so the paper is the backup. The plain files stay in that key folder only until sections 2, 3 and 5 have signed with them; then delete them, exclude the folder from Time Machine (`tmutil addexclusion`) and delete its earlier backups and local snapshots.

Funding the operations wallet, in SOL, before the first refresh:

| Need | About |
| --- | --- |
| Curve rule accounts, one per GlobalConfig (ADR 0005) | 0.002 each, 1.15 for all 571: an account of two groups is 646 bytes, and the sum is in `docs/agents/traps/chain.md` |
| Platform Lookup Table (section 3) | 0.02 |
| Fee vault and token account rents as Quote Assets get their first trade, Reward Round payouts (network fees and holders' new coin accounts), Burn and Flywheel network fees | keep the `SWEEP_FLOAT_LAMPORTS` float: 1 SOL as `apps/api/wrangler.jsonc` sets it, and the variable has no default in code (`apps/api/src/env.ts` refuses a missing one) |
| A margin | 5 in total is comfortable |

The admin key needs about 0.01 SOL: the PlatformConfig's rent (0.0075) and four transaction fees.

## 2. Create the mainnet PlatformConfig (cold admin key)

Exactly what `bootstrapPlatform` in `tools/localnet/src/index.ts` does on the local chain, signed by the cold key instead. Mainnet program ids are in `packages/chain/src/programs.ts` (`programsFor("mainnet")`): LaunchLab `LanMV9sAd7wArD4vJFi2qDdfnVhFxYSUg6eADduJ3uj`, CPMM `CPMMoo8L3F4NbTegBCKVNunggL7H1ZpdTHKxQB5qKP1C`, lock `LockrWmn6K5twhz3y9w1dQERbmgSaRkfnTeTKbpofwE`.

1. **owner** Pick the CPMM config graduated pools use: list mainnet's CPMM configs (the spike's `list_cpmm_configs.ts` against a mainnet RPC) and take the one with a 1% creator fee, which is what the PRD and StonkFun use; the config fixes the post-Graduation Platform Fee for every pool for good, and half of what it collects is forwarded to the Creator (ADR 0009).
   Listed on 2026-10-04: of mainnet's 21 configs only index 11, `CRRS5ieQmBrZjWhcj99JuGrT5tyuWDaGAXLXLFjbAtjQ`, has a 1% creator fee (with a 0.25% trade fee), and it is the one StonkFun's PlatformConfigs name.
   Its `creator_fee_share_rate` is 50,000 (5%, found on 2026-10-25 when the local chain took the config's data): Raydium keeps 5% of the creator fee at every collection, so the platform receives 0.95% of a pool trade and the Creator Forward's half is 0.475%; `GET /v1/platform` reports it as `poolCreatorFeeShareBps`.
2. Build the four instructions, in one transaction, with `packages/chain`:
   - `createPlatformConfigIx(program, admin, { feeRate: 10000, creatorFeeRate: 0, name, web, img, operationsWallet, cpswapConfig })`: Platform Fee 1.00% and no on-chain Creator Fee (ADR 0009, the Creator's half is forwarded; rates use LaunchLab's 1e6 denominator), all locked-LP Fee Key rights to the platform (`migrate_nft_info.platform_scale` 1e6), no platform vesting, and the operations wallet as fee wallet, NFT wallet, transfer-fee-extension authority and vesting wallet.
   - `updatePlatformConfigIx(program, admin, { PlatformCPCreator: [operations] })`: the platform is every graduated pool's creator.
   - `updatePlatformConfigIx(program, admin, { RestrictCurveParam: [1] })`: launches must match a curve rule.
   - `updatePlatformConfigIx(program, admin, { CurveRuleManager: [operations] })`: the operations wallet writes the rules (ADR 0005).
3. Serialise it unsigned with a recent blockhash and the admin as fee payer (the same way `POST /v1/operator/fees/prepare` hands the admin a fee change), sign it on the cold device or through Squads, and send it. `tools/mainnet/platform-config.ts` does the building; nothing in the API does, since the API never holds the admin key. It takes the admin's address (or a keypair file, of which it reads only the public half) and prints the base64 transaction; it is valid for about a minute, so build it when the cold device is ready to sign:

   ```sh
   pnpm --filter @launchpad/mainnet platform-config build --rpc https://... --cluster mainnet \
     --admin <admin pubkey> --operations <operations pubkey> --cpswap-config <the 1% config> \
     --name "<name>" --web https://<domain> --img https://<domain>/icon.png
   ```

   The `--img` the chain will carry is `https://<domain>/icon.png`, which the web Worker serves from `apps/web/public/icon.png` once it is deployed on the domain (section 9); the admin can change `img` later, at the price of another cold signature.
   Simulated on mainnet on 2026-10-05 with a stand-in admin, the mainnet CPMM config and nothing sent: all four instructions pass (546 bytes, about 53,000 compute units), and the PlatformConfig's rent is 0.00544576 SOL.

   `--platform-fee-bps` defaults to 100 and `--creator-fee-bps` to 0 (ADR 0009). On devnet (section 11), where the admin can be a file keypair, `--sign admin.json` signs, sends and runs the check below in one go.
4. Verify by decoding the account, which is the acceptance criterion in #23: `pnpm --filter @launchpad/mainnet platform-config check --rpc ... --cluster mainnet --admin <admin pubkey>` prints the decoded PlatformConfig, and with the same `--operations`, `--cpswap-config`, `--name`, `--web` and `--img` as the build it names every field that differs from what was decided, or passes: `fee_rate` 10000, `creator_fee_rate` 0, `migrate_nft_info` `{1000000, 0, 0}`, `platform_vesting_scale` 0, `fee_wallet`, `nft_wallet`, `transfer_fee_extension_auth`, `vesting_wallet` and `platform_cp_creator` all the operations wallet, `curve_rule_manager` the operations wallet, `restrict_curve_param` on, `cpswap_config` the chosen config, `name`, `web` and `img` as decided in #7. (`launchlabCoder.accounts.decode("PlatformConfig", data)` from `packages/chain` is what it decodes with.) The script is proven against the local chain in `tests/backend/src/mainnet-tools.test.ts`.
5. `PLATFORM_CONFIG` is `launchlabPdas(program).platformConfig(admin)`; `PLATFORM_ADMIN` is the admin's address, and the API checks on mainnet that the one derives from the other.

Every curve rule is written by the API's Quote Registry refresh (section 6), never by the admin.

## 3. The Platform Lookup Table (operations wallet)

A launch with a First Buy only fits Solana's 1,232 bytes through an address lookup table, and a buy paid with SOL needs the same table (`docs/agents/traps/chain.md`). The table is owned by the operations wallet and holds `platformLookupAddresses(program, platformConfig, quotes)` from `packages/chain/src/lookup.ts`: 11 shared accounts plus 4 per listed Quote Asset (its GlobalConfig, mint, curve rule and platform fee vault). A table holds 256 addresses, so list SOL (required: a SOL First Buy needs SOL's own accounts) and up to 60 of the busiest Quote Assets, never all 571.

`tools/mainnet/lookup-table.ts` creates or extends it with the operations keypair from a list of quote mints (SOL is always included), reusing `ensureLookupTable` from `tools/localnet`, which works against any RPC and waits until the last extension is rooted (about 32 slots):

```sh
pnpm --filter @launchpad/mainnet lookup-table --rpc https://... --cluster mainnet \
  --operations operations.json --admin <admin pubkey> --quotes <mint>,<mint>,...
```

It prints the table's address, which is `PLATFORM_LOOKUP_TABLE`, and refuses a list that would not fit. Extending it later (a Quote Asset getting popular) is the same command with the longer list; a new address is usable a minute after it is added. Jupiter routes bring their own tables. The script is proven against the local chain in `tests/backend/src/mainnet-tools.test.ts`.

## 4. Postgres and Hyperdrive

1. **owner** A managed Postgres (Neon, Supabase, Crunchy or the like) reachable from Cloudflare, with a password (Hyperdrive refuses a URL without one).
2. Run the migrations from a machine, never from the Worker: `runMigrations(directUrl)` from `@launchpad/db/migrate` applies `packages/db/migrations`, including the trigger that makes `ledger_entries` append-only. Re-run it on every deploy that adds a migration.
   It refuses to run as a superuser or as a role with `BYPASSRLS` (stoker-meteora #39), which a host's own admin role may be: where it is, first make a plain role as that admin (`create role <name> login password '<password>' nosuperuser nobypassrls`, `alter database <database> owner to <name>`), and migrate, and connect the Hyperdrive, as that role.
3. Create a Hyperdrive configuration for the database and put its id in `wrangler.jsonc` (`hyperdrive[0].id`, binding `HYPERDRIVE`).
   It connects as the role that ran the migrations, the tables' owner: Row-Level Security does not apply to a table's owner, and it does to every other role.
4. **owner** Close the host's own HTTP API over the database, which we never use: on Supabase, Project Settings > Data API > off (it is on by default over the `public` schema, behind a key that is designed to be public).
   Check it: `curl -s -o /dev/null -w '%{http_code}\n' https://<ref>.supabase.co/rest/v1/` answers 503.
5. Row-Level Security is on for every table, with no policy (#201): migration `0030_row_level_security` enables it, every table in `packages/db/src/schema.ts` is declared with `.enableRLS()`, `pnpm lint` fails on a table without it, and `runMigrations` ends by refusing a database where a `public` table lacks it.
   So any new database has it from its first migration, and the two closures stand apart: with the Data API ever switched on again its `anon` and `authenticated` roles read and write nothing, while its `service_role` key passes Row-Level Security by design and stays a secret we never use or publish.
   Check it on any database: `select count(*) from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'public' and c.relkind = 'r' and not c.relrowsecurity` is 0, and Supabase's Security Advisor shows neither `rls_disabled_in_public` nor `sensitive_columns_exposed` (it lists `rls_enabled_no_policy` as information for each table, which is the intent: no role but the owner has any use for them).

Done on 2026-10-07: Supabase project `stoker-mainnet` (org Farhan, London, created with the Supabase CLI; its password a file in stoker's key folder), all 18 migrations applied through the session pooler (`postgres.<ref>@aws-0-eu-west-2.pooler.supabase.com:5432`), Hyperdrive `stoker-mainnet` on the direct host (`db.<ref>.supabase.co`), in `env.production`.

## 5. The API Worker: production configuration checklist

The mainnet values are in the `env.production` block of `apps/api/wrangler.jsonc` (deploy with `wrangler deploy --env production`), so the local defaults stay as they are.
`PLATFORM_CONFIG`, `PLATFORM_ADMIN`, `PLATFORM_LOOKUP_TABLE` and `TREASURY_WALLET` are empty there until sections 1 to 3 produce them; the Hyperdrive id is set (section 4). Everything below is read by `config()` and refused on mainnet when wrong.

| Variable | Mainnet value | Checked |
| --- | --- | --- |
| `CLUSTER` | `mainnet` | turns every check below on |
| `RPC_URL` | the Helius (or other provider) RPC URL with its key | must be https; never reaches a browser |
| `PUBLIC_RPC_URL` | `https://solana-rpc.publicnode.com` (owner, 2026-10-14: keyless, and it answered a request with a browser `Origin` with 200 and `access-control-allow-origin: *`); the Secure RPC URL in Helius's dashboard (keyless, 5 requests a second per IP, paid plans only) if publicnode's limits are ever hit. A URL with `?api-key=` is refused even when the key is restricted to our domain. Not `https://api.mainnet-beta.solana.com`: it answers a server but refuses every request that carries a browser `Origin` with 403 "Access forbidden" (tested 2026-10-05 with `https://stoker.markets` and with localhost), so wallets could not read balances or send trades through it | required on mainnet; https; refused if the URL carries a key, token or secret |
| `PUBLIC_API_URL` | `https://api.<our domain>` | refused if not https, or on localhost, a bare IP or `workers.dev`: every coin's metadata URL is built from it and can never change (section 8) |
| `WEB_ORIGIN` | `https://<our domain>` | CORS |
| `LAUNCHLAB_PROGRAM`, `CPMM_PROGRAM`, `LOCK_PROGRAM` | the mainnet ids in section 2 | the local defaults are devnet's |
| `PLATFORM_CONFIG`, `PLATFORM_ADMIN` | from section 2 | the config must derive from the admin |
| `PLATFORM_LOOKUP_TABLE` | from section 3 | must exist and be active |
| `GRADUATION_TARGET_LAMPORTS` | `85000000000` (85 SOL, PRD) | the local stack uses 1 SOL |
| `GRADUATION_ALERT_AFTER_SECONDS` | `300` | a stuck Graduation alert after five minutes without Raydium's crank |
| `POOL_BACKFILL_SECONDS` | `900` | for 15 minutes after a Graduation the graduation watch reads the new pool's history every minute, since a webhook takes minutes to start delivering a new address |
| `PRICE_SOURCE` | `jupiter` | `static` is refused on mainnet; drop `QUOTE_PRICES_USD` |
| `SOL_ROUTE_SOURCE` | `jupiter` (or `none` to offer no SOL payment on non-SOL Launches) | `raydium-cpmm` is refused; drop `SOL_ROUTE_POOLS`. Before the switch, prove the route against the real Jupiter: `RPC_URL=<mainnet RPC> pnpm --filter @launchpad/mainnet jupiter-route <a wallet with SOL> [quote mint]` simulates the swap and fails if it would deliver under its promised minimum |
| `TREASURY_WALLET` | the Treasury address | required on mainnet |
| `SWEEP_THRESHOLD_LAMPORTS`, `SWEEP_FLOAT_LAMPORTS`, `COLLECT_MIN_LAMPORTS` | `5000000000`, `1000000000`, `1000000` unless the owner decides otherwise (#14's open question) | float below threshold and above the rent a sweep may pay |
| `CREATOR_FORWARD_MIN_LAMPORTS` | `10000000` (0.01 SOL): what a Creator must be owed in one Quote Asset, at the Quote Registry's price, before the Creator Forward pays it (ADR 0009) | the job runs hourly, right after the Fee Collector |
| `LIQUIDITY_ADD_MIN_LAMPORTS` | `250000000` (0.25 SOL): what a coin's pot must be worth before its `liquidity` rule adds it to the pool (ADR 0011) | every addition opens a locked position of its own, whose rent the platform pays; a smaller pot waits |
| `GRADUATION_FEE_LAMPORTS` | `15000000` (0.015 SOL, owner 2026-10-30, ADR 0015): withheld from the Creator's earnings on a coin once it graduates, in the coin's Quote Asset at the Quote Registry's price, by the Fee Collector and the Creator Forward | fixed on each graduation as it is indexed; `0` charges none; the database must carry migration `0022_graduation_fee` first |
| `FEE_CHANGE_LEAD_SECONDS`, `REWARD_RULES_LEAD_SECONDS` | `86400` | the fee lead is refused under an hour on mainnet, and the rules' lead under a day (ADR 0006) |
| `KEEPER_MIN_LAMPORTS` | unset, which is `250000000` (0.25 SOL) | under it the `keeper_low` alert is open for `solana`; refused unless under `SWEEP_FLOAT_LAMPORTS` |
| `FLYWHEEL_TOP_N`, `BURN_MIN_SPEND_LAMPORTS` | `10`, `10000000` (PRD) | the Burn's and the Flywheel's shares are rows of the Budget Table, section 14, never a setting |
| `REFERRAL_SHARE_BPS` | `50` | capped per Quote Asset by its GlobalConfig |
| `ANON_RATE_LIMIT_PER_MINUTE`, `ANON_PREPARE_RATE_LIMIT_PER_MINUTE` | `300`, `25` | what one IP may do each minute without an API key |
| `TURBO_UPLOAD_URL`, `TURBO_PAYMENT_URL`, `ARWEAVE_GATEWAY_URL` | `https://upload.ardrive.io`, `https://payment.ardrive.io`, `https://arweave.net` (the local defaults name the stand-in) | https on a public host; the gateway is in every coin's on-chain URI and can never change (section 8, ADR 0008) |
| `ARWEAVE_TOP_UP_LAMPORTS` | `50000000` (0.05 SOL, about 34 launches with the largest image) | sent from the operations wallet's float to Turbo whenever an upload is refused for want of credits |
| `triggers.crons` | the five in `wrangler.jsonc` as they are | graduation watch (and the Metadata Upload with it), Quote Registry, Fee Collector (and the Creator Forward after it), Reward Engine, Burn |
| `hyperdrive[0].id`, `r2_buckets[0].bucket_name` | from section 4 and 8 | |

Secrets, set with `wrangler secret put <NAME> --env production`, never in the config file:

| Secret | Value |
| --- | --- |
| `OPERATIONS_KEY` | the operations wallet's secret key as a JSON byte array |
| `HELIUS_WEBHOOK_SECRET` | a long random string; the same one goes into the webhook's auth header (section 7) |
| `MINT_KEY_SECRET` | at least 32 random characters. Every launch's mint key is derived from it and a nonce, so a retry rebuilds the same coin address; never rotate it while any prepared launch could still be retried, and keep an offline copy |
| `ANON_RATE_LIMIT_SALT` | at least 32 random characters: the anonymous rate limit hashes each caller's IP address with it, and the API does not start without it. Rotating it only makes every caller a new caller for a minute |
| `OPERATOR_TOKEN` | a long random string; whoever holds it has the operator endpoints and the `/operator` page. **owner**: who holds it |
| `ALERT_WEBHOOK_URL` | the chat webhook (Slack, Discord, Telegram) alerts are posted to as JSON; without it alerts are only stored. **owner**: which channel |
| `JUPITER_API_KEY` | the owner's Jupiter key, `JUP_API_KEY` in `~/.config/env/global.env` (checked 2026-10-07: `api.jup.ag` answers it 200). Set it: without it prices use the keyless `lite-api.jup.ag` host, which Jupiter is retiring, and routes run keyless at 0.5 requests a second. Plans are $0 (measured 2026-10-14: a window of 10 requests, about ten seconds, told by `x-ratelimit-remaining` and `x-ratelimit-reset`), $25 a month (10 rps) and up. The first mainnet refresh failed in one second with `Jupiter /price/v3 failed: 429` on the free plan, since a refresh of 605 Quote Assets makes about thirty calls; since then the client waits for the window and retries a 429 (`apps/api/src/quotes/pricing.ts`), so a refresh takes about half a minute on the free plan. Raise the plan when a job run's duration or the portal's usage page says so |
| `HELIUS_API_KEY`, `HELIUS_WEBHOOK_ID` | optional, together: the Helius API key and the id of the raw webhook from section 7. With both, the Indexer adds each graduated pool to the webhook as it indexes the Graduation, through Helius's webhook API (`PUT /v0/webhooks/<id>`, `apps/api/src/helius.ts`); one without the other fails `/health`. Without them the webhook's addresses are edited by hand |

After the deploy: `GET https://api.<domain>/health` must answer `{"ok":true}`; any configuration error is its message.

## 6. First refresh: the Quote Registry and every curve rule

A GlobalConfig with no curve rule account is unrestricted even with `restrict_curve_param` on (ADR 0005), so nothing may launch before every GlobalConfig has a rule. The refresh writes at most 120 rules a run, missing ones first, and runs every five minutes: mainnet's 571 take five runs, about 25 minutes, or run the job by hand five times (`POST /v1/operator/jobs/quote-registry`, or the operator page's button) and check `GET /v1/operator/jobs?job=quote-registry`. Then `GET /v1/quotes` should list 571 Quote Assets, launchable where Jupiter prices them, each with a Graduation Target worth 85 SOL.

Run on 2026-10-14: mainnet had 613 GlobalConfigs by then, 586 priced by Jupiter. The first run died in a second on Jupiter's free-plan window (#100 fixed it), and the next five each reported 120 writes while only about 38 a run landed: ten sends at once with one blockhash for the run, stretched past its validity by the Helius free plan's throttling (281 "Blockhash not found", 114 fetches cancelled by the Worker's connection cap). Since then a run sends four at a time with a fresh blockhash a batch and reports `ruleWrites` (landed) and `ruleWriteFailures`; on the free RPC plan a run of 120 takes a few minutes. From 2026-10-15 to 2026-10-24 the crons rewrote 4,000 to 5,900 rules a day (about 0.03 SOL in fees) as prices crossed the 2.5% re-centre threshold, so the threshold is 5% since 2026-10-24 (ADR 0005 amended); watch `ruleWrites` on `GET /v1/operator/jobs?job=quote-registry` for the drop. The crons could not do the runs: the production Worker's five Cron Triggers had not fired once in 80 minutes while devnet's identical five fired every minute (Workers Logs, grouped by trigger), cause not found yet (`docs/agents/traps/deploy-ops.md`); the runs were made by hand.

Keep the site's launch page closed (or the DNS unpublished) until that count is right.

### The 1T launch shape (#166)

Every curve rule pins the launch shape as well as the target (ADR 0005), and since #166 the shape is 1,000,000,000,000 coins at 6 decimals with 793,100,000,000 sold on the curve (it was 1,000,000,000 with 793,100,000).
The first Quote Registry refresh after the API with the new shape is deployed rewrites every priced Quote Asset's two groups, one transaction each, at most 120 a run: on mainnet's 585 launchable assets that is five runs, about 25 minutes on the crons or five runs by hand (`POST /v1/operator/jobs/quote-registry`), and about 585 transaction fees (about 0.003 SOL; the rule accounts exist already, so no new rent).
Until an asset's groups are rewritten the API lists it as not launchable and refuses a launch against it with "open once its launch rules are set on-chain", so nothing fails on-chain in between; check `ruleWrites` and `ruleWriteFailures` on `GET /v1/operator/jobs?job=quote-registry` until a run writes nothing, and `GET /v1/quotes` lists 585 launchable again.
The mainnet API listed no launch on 2026-11-07, so deployed before go-live every mainnet coin, the Platform Token included, has the 1T supply; the devnet rehearsal's coins keep the 1B one, which the Indexer still takes as ours.
The Reward Rounds' rules are absolute coin amounts (version 1: a wallet holds at least 10,000 coins and a round opens at 100,000 coins of tax, 0.001% and 0.01% of a 1B supply), so on a 1T coin they are a thousandth of those shares (on the test stack a 1,000-lamport buy of a fresh 1T coin gets 1.5 million coins, past the minimum, so every dust wallet would be paid and a round would open on almost any tax); announcing a version 2 with 10,000,000 and 100,000,000 coins (the same shares of 1T) through `POST /v1/operator/rewards/rules` before the first Reward Launch keeps them, and is the owner's call (#166).

## 7. The Helius webhook

The Indexer reads Helius payloads as raw `getTransaction` JSON, so the webhook must be of type **raw** (the enhanced type has a different shape and is not decoded); transaction types: all. Deliveries carry `Authorization: <HELIUS_WEBHOOK_SECRET>`, and the API answers 500 for a batch it could not fully index, so Helius delivers it again and the rest are no-ops. Endpoint: `POST https://api.<domain>/v1/webhooks/helius`.

Addresses to watch (print them with `launchlabPdas(program)` from `packages/chain`):

| Address | Why |
| --- | --- |
| Our PlatformConfig | Every launch, curve trade, Graduation (migration) and `update_platform_config` on our platform names it. Watching the whole LaunchLab program instead would deliver every other platform's traffic. |
| Each graduated pool | Pool trades after Graduation. The Indexer backfills a pool's history when it indexes the Graduation, and with `HELIUS_API_KEY` and `HELIUS_WEBHOOK_ID` set (section 5) adds the pool's address to the webhook in the same delivery, before recording the Graduation, so a failed call makes Helius deliver the migration again. Helius takes minutes to start delivering a new address, so for `POOL_BACKFILL_SECONDS` after that the graduation watch reads the pool's history every minute and indexes what the webhook missed. Without the secrets, add pools by hand or watch the CPMM program (high volume). |
| The operations wallet | Optional: the jobs record their own transactions, but this catches anything sent from the wallet by hand. |

Never add the quote mints: watching a mint delivers every transaction that names it, and for wrapped SOL or USDC that is much of the chain. Quote Risk Labels (#11) follow an issuer's change at the next Quote Registry refresh, within five minutes; the Indexer also re-reads a mint that a transaction delivered for another reason marked writable.

A Helius webhook holds up to 100,000 addresses. The `POST /v1/transactions/:signature` fast path means the web app never waits for the webhook, but every trade made elsewhere does. The API keeps the webhook's URL, type and auth header as it found them when it adds addresses, so create the webhook by hand first; `tests/backend/src/helius.test.ts` proves both additions against a stand-in for Helius's API in `tools/stack`. The `POST /v1/transactions/:signature` fast path means the web app never waits for the webhook, but every trade made elsewhere does.

## 8. Permanent metadata on Arweave, and the domain

Every coin's on-chain metadata URI is `ARWEAVE_GATEWAY_URL/<id>` (`https://arweave.net/<id>`), written at launch where LaunchLab holds the update authority (ADR 0008, #44). The image and the metadata JSON are signed as Arweave data items with the operations key when the launch is prepared and posted through ArDrive Turbo once the launch is indexed, so nothing is uploaded for a launch that never lands. The document, with its image, is also served from our own domain as a cache: `PUBLIC_API_URL/metadata/<mint>.json` from Postgres and `PUBLIC_API_URL/metadata/<mint>/image` from the R2 bucket (`METADATA_BUCKET`: `stoker-metadata` in `env.production`, created in the Cloudflare account on 2026-10-07 in WEUR, empty; the rehearsal's is `stoker-metadata-devnet`), which is what the site shows.

- Turbo is paid in SOL: whenever an upload is refused for want of credits, the Metadata Upload job sends `ARWEAVE_TOP_UP_LAMPORTS` (0.05 SOL) from the operations wallet to Turbo's deposit address and Turbo credits it once finalized. Items under about 105 KiB are free. Every top-up and every paid upload is on the Ledger (`arweave_top_up`, `metadata_upload`) and the `/operator` page counts what is on Arweave and what still waits; a failed run raises `job_failed`. The float the Fee Collector leaves (1 SOL) covers many top-ups, so no extra balance is needed beyond section 1's.
- A fresh item is on `arweave.net` only once Turbo has bundled it onto Arweave, minutes after the upload; `https://turbo-gateway.com/<id>` serves it at once. Wallets that read the URI on launch day may show the image a little late; the site never waits.
- **owner** Register the domain (#7) and keep it renewed on auto-pay under an account nobody else controls; add `api.<domain>` as the API Worker's custom domain and `<domain>` as the web Worker's.
- After the deploy, before the first launch: `GET https://payment.ardrive.io/v1/account/balance/solana?address=<operations wallet>` answers 404 (no credits yet) and the first launch's run of `metadata-upload` (`GET /v1/operator/jobs?job=metadata-upload`) shows one top-up credited and both items uploaded; `https://arweave.net/<id>` resolves within the hour.

## 9. The web Worker

`NEXT_PUBLIC_API_URL=https://api.<domain>` at build time (`pnpm exec opennextjs-cloudflare build` in `apps/web`), then `pnpm exec opennextjs-cloudflare deploy --env production` (`env.production` in `apps/web/wrangler.jsonc`, with `<domain>` as its custom domain). Confirm the `/launch` page shows the 571 Quote Assets and `/operator` opens with the token. The public site needs no secret.

The web Worker renders pages on the server, and all of those requests reach the API from the Worker's own address, which the per-IP limit would count as one caller. Issue it an API key with a high limit (`POST /v1/operator/api-keys` with `name` and `rateLimitPerMinute`; 6000, the most a key can have, is 100 requests a second) and set it as the web Worker's secret `API_KEY` (`wrangler secret put API_KEY` in `apps/web`); it is only ever sent from the server. Requests made in a visitor's browser carry no key and count against the visitor's own IP.

## 10. Launch #1: the Platform Token (owner)

1. Its address starts with `Stoke` (owner, 2026-10-06, shortened 2026-10-09): the keypair is ground with the three wallets (section 1). Store it for the wallet that will launch, from the Mac that holds the file (the secret travels once, over https, to the API; it is kept encrypted under `MINT_KEY_SECRET` and never answered back):

   ```sh
   curl -X POST https://api.stoker.markets/v1/operator/mint-keys -H "authorization: Bearer $OPERATOR_TOKEN" -H "content-type: application/json" \
     -d "{\"creator\": \"<the launching wallet>\", \"secretKey\": $(cat <the Platform Token's keypair file>)}"
   ```

   That wallet's next launch takes the address (`GET /v1/operator/mint-keys` shows it `drafted` once prepared), so launch from that wallet next, and nothing else from it before. A key no draft has taken can be removed with `DELETE /v1/operator/mint-keys/<address>`. Done 2026-10-24: the owner chose the treasury `StokezuREp73svYnkD8eWisfRLo6AQh2WtBFT4Q93B3`, and `StokeDgBjCYcTGe7VExPaJ5biH2MR6TYtQiiN7NAQX1` is stored for it on `api.stoker.markets` (`drafted: false`), so the treasury's next launch, and only that launch, is STOKER. The address holds the 0.1 SOL the admin sent it on 2026-10-13; a launch on an address that already holds SOL lands (proven on the local chain with LaunchLab's program, `mint-keys.test.ts`), and the SOL becomes the mint account's.
2. Launch it from the site like any Creator, paired with SOL, standard (not a Reward Launch), with **no First Buy and no Airdrop**: a First Buy is a team allocation, and the PRD promises none. The launch transaction is public proof; publish its signature and the mint.
3. Name it for the Burn: `PUT /v1/operator/platform-token` with the mint (the Burn is idle until then).
4. Once it graduates (85 SOL raised, Raydium's crank migrates it within seconds), ask Raydium for a LaunchLab GlobalConfig with the Platform Token as quote mint; only Raydium can create one (`docs/agents/settled.md`). When it exists, the next Quote Registry refresh lists it, prices it and writes its curve rule, and the token becomes a Quote Asset with no code change.
5. If the Platform Token's GlobalConfig should be in the Platform Lookup Table, extend the table (section 3).

## 11. Before the switch: the devnet dress rehearsal (owner runs it, an agent prepares it)

Run the same deploy against real devnet (`CLUSTER=devnet`, the devnet program ids the local config already has, `PRICE_SOURCE=static` and `SOL_ROUTE_SOURCE=none` since devnet has no Jupiter), fund the wallets from the owner's CLI wallet (faucets are rate-limited), and prove what the local chain cannot:

- Raydium's crank migrates our pools (proven once on 2026-09-27 in the spike; prove it on the production code path), including a coin whose mint sorts before SOL (about 1 in 40, error 2502 when the account order is wrong).
- Graduation, pool fees and Fee Keys for a Token-2022 Quote Asset (devnet has no stock GlobalConfig, so this may only be provable on mainnet with a small amount).
- The Helius webhook end to end: a trade made from another wallet appears on the board without the fast path.
- The Fee Collector sweeps to the treasury and the Creator Forward then pays the Creator their share (ADR 0009): the Creator's wallet receives it with nothing to sign, and the forward is on the Ledger and the creator page.
- The rehearsal's PlatformConfig was created under ADR 0007 (`fee_rate` 7500, `creator_fee_rate` 2500); #85 moves it to 10000 and 0 through the fee-change flow (#22) rather than a new config, which is also the rehearsal of that flow: `pnpm --filter @launchpad/mainnet fee-change announce --api https://api-devnet.stoker.markets --token-file <the devnet operator token's file> --platform-fee-bps 100 --creator-fee-bps 0 --effective-at <a day ahead, ISO> --note "..."`, and once due `fee-change apply --api ... --token-file ... --rpc <devnet RPC> --id <the announcement's id> --sign <the devnet admin keypair's file>` (proven against the local chain in `tests/backend/src/mainnet-tools.test.ts`). The webhook delivers the change and the site's fees follow; `platform-config check` then passes with the new defaults. Done 2026-10-15: applied at 04:08:42Z, `42k4fjqJCaqEi2wF75itKQefpcqs9xES1VopDLqh3LAXzNRDHT8mwQXbcu8TYM4StoffKoQTWNh4Km8HFxA128sn`, the devnet API and site reading 1.00% / 0% and the check passing with the rehearsal's values.
- The Reward Engine pays a round, the Burn buys and burns (a SOL route is needed for the Burn: on devnet use `raydium-cpmm` pools you seed, as the local chain does).
- The Jupiter route source and `PRICE_SOURCE=jupiter` can only be exercised on mainnet: exercise them with a tiny Launch before opening the site.

The rehearsal ran on `stoker.markets` and `api.stoker.markets`, which mainnet takes over (owner, 2026-10-04).
Move it to `devnet.stoker.markets` and `api-devnet.stoker.markets`, which `env.devnet` in both `wrangler.jsonc` files now names, before the first production deploy:

1. `pnpm exec wrangler deploy --env devnet` in `apps/api`; the Worker leaves `api.stoker.markets` and answers on `api-devnet.stoker.markets`.
2. In the Helius dashboard, change the devnet webhook's URL to `https://api-devnet.stoker.markets/v1/webhooks/helius`.
3. In `apps/web`, `NEXT_PUBLIC_API_URL=https://api-devnet.stoker.markets pnpm exec opennextjs-cloudflare build`, then `pnpm exec opennextjs-cloudflare deploy --env devnet`.
4. Check `https://api-devnet.stoker.markets/health` and that a devnet trade made away from the site is indexed.

Made on 2026-10-14: both Workers deployed from main (`ed6b5f0`) with their new custom domains, the webhook's URL changed through Helius's API with its six addresses kept, `/health` ok, the site built against `api-devnet` with the fee-change banner showing. A resolver that was asked for the new hostnames before the deploy caches the negative answer for a while: check against `1.1.1.1` or with `curl --resolve`.
Since 2026-10-15 the apex `stoker.markets` shows the same rehearsal until the production web deploy takes it (owner, 2026-10-14; #104).
What it shows is devnet's chain, not a setting: Raydium's LaunchLab quotes 4 GlobalConfigs on devnet, 2 of them priced (SOL and a devnet USDC clone the site labels "community"), so the landing says "any of the 2 assets" and the launch form offers two pairs.
Built against the mainnet API the same pages read 614 Quote Assets, 585 launchable (2026-10-15): at go-live anyone can pair a coin with any of them, and the creator line reads one figure for both venues because mainnet's CPMM config carries the 1% creator fee where devnet's only has 0.25%.

## 12. Go-live checklist

1. [x] #7 decided: name, domain, ticker. ADR 0005 accepted.
2. [x] Admin key on a cold device; operations wallet and Treasury created; operations wallet funded (section 1). 2026-10-13: the four `Stoke` keys assigned (section 1's table), paper backups made, admin 1.67 SOL and operations 5.1 SOL.
3. [x] PlatformConfig created and decoded as expected (section 2). 2026-10-13: `2a6kp9vQ4X4pjkvf6isuvp8eCGBNnSdaNL8NKhqywXVA`, tx `2Fm9Dzxk8SLFCtAeGSV4tTyQR9a9rzKhz17SYoest8sy6ysScc3Ej5nziDBG7QBbe8sUXpdvYbEoYkxEcGqBW7pZ`, `platform-config check` passed.
4. [x] Platform Lookup Table created and rooted (section 3). 2026-10-13: `CPv7717aQwPXihwvbSkQvT9nhBmo3Eh7pgCJ7hbN8CHc`, 255 addresses, SOL and the 60 deepest verified markets of the 2026-10-10 snapshot (listed on #23).
5. [x] Postgres migrated; Hyperdrive configured (section 4). 2026-10-07.
6. [x] API deployed with the checklist's values and secrets; `/health` ok (section 5). 2026-10-14: `stoker-api` on `api.stoker.markets`, the eight secrets set (`RPC_URL`, `OPERATIONS_KEY`, `HELIUS_WEBHOOK_SECRET`, `MINT_KEY_SECRET`, `OPERATOR_TOKEN`, `JUPITER_API_KEY`, `HELIUS_API_KEY`, `HELIUS_WEBHOOK_ID`), `PUBLIC_RPC_URL` publicnode (#99), the database migrated to 0020 (it had 18 of 21, and every query on `quote_assets` answered "internal error" until then: `/health` never touches the database), `/v1/platform` reading 1.00% / 0%, `poolBps` 50, 85 SOL. The five Cron Triggers began firing about four hours after the schedules were re-registered through the API (2026-10-14, about 10:15Z) and have run every minute since; `ALERT_WEBHOOK_URL` set the same day.
7. [x] Quote Registry refreshed until 571 Quote Assets each have a curve rule (section 6). 2026-10-14: 613 GlobalConfigs, 586 priced, 585 launchable (GPRO is priced too low for its target to fit), the 27 unpriced with closed rules; eleven hand runs after #100 and #101, 2.25 SOL spent from the operations wallet (2.81 left).
8. [ ] Helius raw webhook on the PlatformConfig, with the secret (section 7); `HELIUS_API_KEY` and `HELIUS_WEBHOOK_ID` set so graduated pools join it on their own (section 5). 2026-10-14: the webhook made (`raw`, the PlatformConfig and the operations wallet, the auth header set) and both secrets set; proven only when the first Graduation is indexed and the pool joins the webhook.
9. [ ] Domain and R2 in place; the Arweave settings left at their mainnet defaults (section 8). R2 bucket `stoker-metadata` created 2026-10-07; the domain move (section 11) was made on 2026-10-14, so `stoker.markets` and `api.stoker.markets` are free for the production Workers. The zone's "Always Use HTTPS" (SSL/TLS > Edge Certificates) was off on 2026-10-08, so `http://` served the site and the API with 200: turn it on (owner; the agents' token only reads it).
10. [ ] Web deployed on the domain (section 9). Every non-mainnet cluster answers `noindex` (the root layout's `generateMetadata`, pinned by `tests/ui/src/empty.spec.ts`), so the rehearsal's test coins are never indexed under the brand.
11. [x] Alerts arrive in the chosen channel: `POST /v1/operator/jobs/fee-collector?fail=simulated` raises `job_failed`, the next run resolves it. 2026-10-14: raised at 06:13:40Z, posted to the Telegram approval chat by the Worker (the owner's screenshot of 2026-10-15), resolved by a real run at 06:13:44Z.
12. [ ] Platform Token launched fairly and named; GlobalConfig requested after Graduation (section 10). Step 1 done 2026-10-24: the treasury launches it (owner's choice, so the platform's own coin pays its Creator Earnings to the treasury on the Ledger) and the mint key `StokeDgBj...` is stored for it and `platform-token.json` deleted the same day (the production database holds the only copy). Steps 2 to 5 at go-live, from the treasury in Phantom.
13. [ ] After the switch (owner): a Google Search Console property for `stoker.markets` with `https://stoker.markets/sitemap.xml` submitted (the sitemap names every section, coin and asset page from the API, #83); a `www` record redirecting to the apex (none resolves); and a check that `https://stoker.markets/robots.txt` still names the sitemap once Cloudflare's managed robots.txt is merged in front of the site's own.

## Only the owner can do

- Decide the name, domain and ticker (#7), and register the domain.
- Generate and keep the admin key, the operations wallet and the Treasury; fund the operations wallet; sign the PlatformConfig transaction with the cold key.
- Choose the mainnet CPMM config (the 1% creator fee one).
- Open the Cloudflare, Helius, Jupiter (if a key is wanted) and Postgres accounts, and create the Hyperdrive configuration, the R2 bucket and the webhook.
- Choose the alert channel and who holds the operator token; set the sweep thresholds if the defaults are wrong.
- Launch the Platform Token, publish the proof, and ask Raydium for its GlobalConfig.
- Run the devnet rehearsal, and the first tiny mainnet Launch that proves Jupiter prices and routes.

## 13. The swap widget's referral account (owner)

The Swap section (`/swap`) is Jupiter's swap widget (owner, 2026-10-30, #133; first picked as the landing's hero, then given a section of its own the same day), and it takes a swap fee through Jupiter's Referral Program (https://developers.jup.ag/docs/tool-kits/referral-program): a referral account the widget names on every swap, into which Jupiter pays the fee, less the fifth it keeps.
Only the owner can create it, since the account's admin is a wallet that signs.

1. Open https://referral.jup.ag/ in the browser that holds the treasury's Phantom wallet, connect it, and create a referral account named `Stoker`.
2. Copy the referral account's address (not the wallet's), and keep it in a file beside the other mainnet settings for the deploy command.
   Done on 2026-10-30: the Ultra referral account is `8dH3nnGeyrjnkEkBW87E5QnvbCUR8Gmb2KC5ksomXQ7C` (a public address), with token accounts for SOL, USDC and USDT; a fee in any other mint is skipped until its token account is added on the dashboard.
3. Build the web with it: `NEXT_PUBLIC_JUPITER_REFERRAL=<address> NEXT_PUBLIC_API_URL=https://api.stoker.markets pnpm exec opennextjs-cloudflare build` in `apps/web`, then deploy as usual (section 12); the devnet rehearsal takes the same variable, since the widget swaps on mainnet whatever cluster the API is on.
   The fee is `NEXT_PUBLIC_JUPITER_REFERRAL_FEE_BPS`, 50 basis points (0.5%) unless set; Jupiter accepts 50 to 255.
4. Prove it: swap a small amount on the live Swap page, then see the fee land on the dashboard's referral account.
   The dashboard is where the fees are claimed (they sit in token accounts the Referral Program owns until claimed, one per asset); claiming is a wallet action, so it is the owner's too, and what is claimed goes to the treasury like any revenue (ADR 0004).

Until the account exists the widget takes no fee and its line under the frame says nothing about one; the Fees page states the rate. The landing's hero stays the live rows (the swap was its hero for an hour on 2026-10-30, `?hero=swap` still shows it).

## 14. The Budget Table (operator)

What the platform keeps after the Creators' share is divided by one table (ADR 0019): the Burn, the Flywheel, the three trader programs and the treasury, in basis points that sum to 10000.
Migration `0025_budget_table` writes version 1 (60 / 5 / 0 / 0 / 0 / 35), which is what `BURN_SHARE_BPS` and `FLYWHEEL_SHARE_BPS` gave before; those two settings are gone, so apply the migration before the API that follows it.
`GET /v1/platform` (`budgetTable`) and the Fees page show the version in force and any announced; `GET /v1/budgets` shows every version and each row's allotment, spending and remainder.

A change is announced, never deployed:

```sh
curl -sS -X POST https://api.stoker.markets/v1/operator/budget-table \
  -H "authorization: Bearer $(cat <the operator token's file>)" -H "content-type: application/json" \
  -d '{"shares":{"burn":5000,"flywheel":500,"rebates":1000,"referrals":0,"integrators":0,"treasury":3500},"effectiveAt":"2027-01-15T00:00:00.000Z","note":"volume rebates go live"}'
```

- Every row is named, the treasury included, and the six must sum to 10000; the three trader programs may take 2000 together at most (the owner's ceiling of 2026-11-09, paid by the Burn's row alone).
- `effectiveAt` is at least `FEE_CHANGE_LEAD_SECONDS` ahead (a day) and later than every earlier version's.
- A version is never edited or withdrawn: a mistake is corrected by announcing the next one, which also waits its day.
- A new version's shares count only for what is collected from `effectiveAt` on, so nothing already allotted to a row moves.
- A trader program's row gets a share only once its program is built and running; a row with a share and no spender only keeps SOL in the operations wallet.

## 15. The Creator Ladder (operator)

A Creator's share of a graduated coin's pool creator fee climbs with the coin's Active Days (ADR 0020): half from the launch, 60% after 15 Active Days, 70% after 30, a day counting when the pool traded at least 1% of the coin's Graduation Target.
Migration `0026_creator_ladder` writes that ladder as version 1 and the table of recorded tiers; apply it before the API that follows it.
Nothing is paid differently until a coin has 15 Active Days, and the Fee Collector records each tier by itself before it collects (its job summary lists them under `tiers`).
`GET /v1/platform` (`creatorForward.ladder`) and the Fees page show the version in force and any announced; `GET /v1/creator-ladder` shows every version.

A change is announced, never deployed, with the fee change's lead time (a day on mainnet), and a coin keeps every tier it has already reached:

```sh
curl -X POST https://api.stoker.markets/v1/operator/creator-ladder \
  -H "authorization: Bearer $(cat <the operator token's file>)" -H "content-type: application/json" \
  -d '{"secondBps":6000,"secondActiveDays":15,"topBps":7000,"topActiveDays":30,"activeDayFloorBps":100,"effectiveAt":"<at least a day ahead, ISO 8601>","note":"<why>"}'
```

`ACTIVE_DAY_SECONDS` exists for test stacks alone; the API refuses to start on mainnet with any length but a UTC day.

## 16. Creator Earnings Destinations

A Creator points their earnings on a coin at their wallet, the coin's holders, a buyback and burn, or liquidity, at launch and for good (ADR 0011).
Migration `0027_earnings_destination` adds the choice to drafts and Launches (every existing coin pays the wallet), the source of a Reward Round, the `creator_buybacks` table, and lets a pool have many Fee Keys; apply it before the API that follows it.
Nothing is set by an operator: the Creator Forward job applies every coin's rule on its hourly cron, right after the Fee Collector, and its job summary lists what it did under `rules` (`dividends`, `buybacks`, `belowMinimum`, `skipped`, `problems`).
The Reward Engine pays the earnings rounds the job opens, on its ten-minute cron, beside the tax rounds.

What the operations wallet pays for, out of its float, and never out of a Creator's share:

- A liquidity addition opens a locked position of its own: about 0.0062 SOL of rent (the position's record, its Fee Key's mint and account), plus once per pool the wallet's LP account and once per coin the rule's own coin account, about 0.002 SOL each. The position's fees come back as `fee_key` revenue.
- An earnings round paid in a token opens a holder's account of it when they have none, as a Quote Asset payout of Reward Tax already does.

The Platform Lookup Table needs three more addresses for a liquidity addition (the CPMM and lock programs' authorities and the pools' CPMM config; on mainnet `GpMZbSM2GgvTKHJirzeGfMFoaZ8UR2X7F4v8vHTvxFbL`, `3f7GcQFG397GAaEnv51zR6tsTVihYRydnydDD1cXekxH` and `CRRS5ieQmBrZjWhcj99JuGrT5tyuWDaGAXLXLFjbAtjQ`).
Nobody adds them by hand: the first run that needs them extends the table from the operations wallet, which is its authority, says so under `rules.skipped`, and adds the liquidity on a later run.

To prove on the first mainnet addition (it is proven on the local chain's devnet binaries alone): the lock program takes `with_metadata: false`, and the largest addition, a Reward Launch's first one paired with SOL, is 1,226 of a transaction's 1,232 bytes, so it has no room for a priority fee instruction.
If mainnet ever needs a priority fee to land these, that one case has to drop something first (the rule's account opened in a transaction of its own, say).

## 17. Volume rebates (operator)

Traders earn back part of the Platform Fees their trading paid (ADR 0021): the Budget Table's `rebates` row, split each Rebate Week (Monday 00:00 UTC to the next Monday) among the week's traders by the fees they paid, and paid in SOL once a wallet's rebates reach `REBATE_MIN_LAMPORTS` (0.01 SOL on mainnet, `apps/api/wrangler.jsonc`).
Migration `0028_rebates` adds its two tables, so apply it before the API that follows it.
The job `rebates` runs every hour after the Fee Collector and the Creator Forward, and does nothing while the row's share is 0.

Going live is one announced Budget Table version, section 14's command, with the share the owner picked on 2026-11-12: 10% from the Burn.

```sh
curl -sS -X POST https://api.stoker.markets/v1/operator/budget-table \
  -H "authorization: Bearer $(cat <the operator token's file>)" -H "content-type: application/json" \
  -d '{"shares":{"burn":5000,"flywheel":500,"rebates":1000,"referrals":0,"integrators":0,"treasury":3500},"effectiveAt":"<a Monday 00:00 UTC, at least a day ahead>","note":"volume rebates go live"}'
```

- Pick a Monday 00:00 UTC for `effectiveAt`, so the first Rebate Week is a whole one: a trade earns only from the moment the row has a share.
- `GET /v1/rebates` shows the program, the week being traded and every settled week; `GET /v1/ledger?kind=rebate` every payment; the Rewards page shows both, and a connected wallet's own rebates.
- A week is settled at the first run after it ends, Monday 00:15 UTC.
  `POST /v1/operator/jobs/rebates` runs the job by hand.
- The job fails, and raises the `job_failed` alert, when the operations wallet holds too little SOL for a payment: the row is counted in SOL at the latest prices, while revenue in other Quote Assets is not SOL in the wallet.
  The rebates wait; send SOL to the operations wallet or let the next collections cover them.
- Lowering `REBATE_MIN_LAMPORTS` pays out everything waiting above the new minimum on the next run; it can never be set under 890880, what an empty wallet must hold.
- Ending the program is another announced version with the row back at 0.
  What the row was allotted and did not give stays in the operations wallet until a later version gives the row a share again.

## 18. The Holding Weight (operator)

In a Reward Round a coin kept longer counts for more (ADR 0022), under the name Diamond Hands on the site.
Migration `0029_holding_weight` adds the lots, the checks and three columns, and counts every earlier payout's holding once, so apply it before the API that follows it.
From that deploy on, every Reward Engine run begins with the Holding Checks due: once in a UTC day per coin that can have a round, at most 25 coins a run, the never-checked first.
Nothing changes in any payout until a rules version with steps is in force, and the coins' ages run from each coin's first check, so the checks should run for at least the lead time before the first weighted round, which the lead time itself guarantees.

Going live is one announced rules version with the owner's first weights (2026-11-12): a coin kept 7 days counts one and a half times, a coin kept 30 days twice.
The version 2 the owner already owes before the first Reward Launch (section 6, the 1T shares of the minimum holding and the threshold) can carry the weights in the same announcement, which is what this command does.

```sh
curl -sS -X POST https://api.stoker.markets/v1/operator/rewards/rules \
  -H "authorization: Bearer $(cat <the operator token's file>)" -H "content-type: application/json" \
  -d '{"minHolding":"10000000000000","roundThreshold":"100000000000000","holdingWeights":[{"afterDays":7,"weightBps":15000},{"afterDays":30,"weightBps":20000}],"effectiveAt":"<at least a day ahead>","note":"1T shares and the first Holding Weights"}'
```

- A version states all of its rules: `holdingWeights` is named every time, and the API refuses an announcement without it.
  The empty list `[]` is the rule without a Holding Weight, so a later change of the minimum or the threshold must repeat the steps or it ends them.
- The steps climb: each `afterDays` and each `weightBps` above the one before, at most six steps, none above 50000 (five times), and the first above 10000 (once).
- `GET /v1/rewards/rules` shows the version in force and every one announced, each with its steps, and `holdingDaySeconds`, which is 86400 on mainnet.
  `HOLDING_DAY_SECONDS` exists for test stacks alone; the API refuses to start on mainnet with any length but a UTC day.
- To read a wallet's lots: `curl -sS https://api.stoker.markets/v1/launches/<mint>/holdings/<wallet>`.
  It answers the coin's latest Holding Check (`check`, null for a coin that can have no round), the wallet's lots oldest first, each with its `since` and the weight its coins have now, `weightedHolding`, the wallet's `weightBps` as one figure, and `flat`, which is true for the treasury alone: its lots are shown and every coin of it counts once.
  The lots are what the latest check left, not the wallet's balance now: what it bought since counts once in a round, and what it sold since comes off its newest lots.
- To see what a past round weighed, read the round itself: `GET /v1/rewards/rounds/<id>` carries `weightedTotal` and each payout's `weightedHolding`, and a payout is `pot * weightedHolding / weightedTotal`, rounded down.
- `GET /v1/operator/jobs?job=reward-rounds` shows each run's `holdingChecks`: the coins checked, the lots opened, reduced and removed, and `leftForLater`.
  A run checks 25 coins, so 3,600 a day; if `leftForLater` never reaches 0 within a day, the coins unchecked for longest still come first, and the bound (`HOLDING_CHECKS_PER_RUN` in `apps/api/src/rewards/checks.ts`) is the thing to raise.
- A check that fails is a problem of the run: the job fails and raises the `job_failed` alert, the other coins are still checked and every round is still paid.
- Ending the weights is another announced version with `"holdingWeights":[]`.
  The lots stay and keep aging, so a later version with steps finds the ages it needs.
