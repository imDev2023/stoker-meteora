# The test bed

- In one line: The three things every backend and UI test runs on, and local development too: the local chain, the throwaway stack and the stand-ins.
- Venue: LaunchLab and CPMM for the backend suite's stack, with a second API for Meteora; DBC and DAMM v2 for the UI suite's (#18); Uniswap v4 on the EVM fork

## What it does

The test bed is the three things every backend and UI test runs on, and that local development runs on too: the local chain, the throwaway stack and the stand-ins.
Nobody outside the project sees it; a developer, an agent session and CI rely on it.

### The local chain (`tools/localnet`)

- A fresh Solana chain that runs Raydium's real devnet programs from files committed under `tools/localnet/fixtures/programs`, so no test depends on devnet being reachable.
  The four programs are LaunchLab (`DRay6f...`), CPMM (`DRaycp...`), the LP lock (`DRay25...`) and Metaplex Token Metadata (`metaqb...`); each file's name is the program id it is loaded at.
- Two runtimes play it (`localnetRuntime` in `tools/localnet/src/index.ts`): `solana-test-validator` when it is on `PATH`, otherwise Surfpool (`@solana/surfpool` 1.6.0) embedded in the test process, offline, a block every 400 ms.
  `LOCALNET_RUNTIME` forces one; any other value throws.
  Where the validator is only the default and does not run one of Meteora's programs as devnet deploys it, the chain starts on Surfpool instead and says so in one line (#82, `docs/features/local-chain-meteora-programs.md`).
- The validator takes a block of ports derived from its RPC port (RPC, the websocket one above, the faucet 1,000 above, gossip 2,000 above, thirty more above that) and is ready only when the chain answering is this validator (its identity is compared), so two chains never share or kill each other.
  Without a chosen port it picks a free block between 20,000 and 39,950.
  Surfpool picks its own ports, so the chain is reached through two forwarded ports side by side (web3.js expects the websocket one above the RPC): a free pair, or a chosen port and the one above it, refused before anything starts when either is taken (since #34; before it any chosen port was refused).
  Surfpool finds its own two ports free, lets them go and binds them later, so now and then something else on the machine has one by then.
  When its start fails for that, with "Address already in use", the start is made again after a pause, five times in all, each time on two new ports, and a line says so (`retryPortTaken`, since #61); after the fifth the first error is given back as it came, and any other failure at once.
  The API's start is made again the same way (`startApi` in `tools/stack/src/index.ts`, #89): its port is found free by the caller and bound seconds later, and a runtime that lost it left wrangler up and silent until the stack gave up after 90 seconds.
  The retry cannot help a port lost earlier in Surfpool's start, before Surfpool's own check of it: Surfpool then prints `Error: RPC port N is already in use` and its start never returns, which is #68.
- At start the chain is loaded with account files (`accountFiles`): the devnet accounts in `tools/localnet/fixtures/accounts`, the Quote Asset mints in `tools/localnet/fixtures/quotes` with the local admin key written in as their mint authority, and a GlobalConfig planted for every Quote Asset.
  The GlobalConfigs are copies of devnet's SOL GlobalConfig (`7ZR4zD...`) with three fields patched: the quote mint, the migrate wallet (a local stand-in key, since only that wallet may migrate and there is no Raydium crank locally) and, where the set says so, the referral allowance.
- Two sets of Quote Assets (`QuoteSet`): `cases`, the six the tests pin (SOL, USDC, NVDAx, JTO, BULLWHALE and the taxed `TAXQ`), and `mainnet`, the snapshot of mainnet's 605 Quote Assets in `tools/localnet/fixtures/mainnet` beside the cases.
  Every stack runs `cases`; `pnpm localnet` runs `mainnet` unless `LOCALNET_QUOTES=cases`.
  On `cases` JTO's GlobalConfig allows no referral share, standing in for the mainnet configs that allow none; BULLWHALE is left without a price so it cannot be launched against.
- The platform bootstrap (`bootstrapPlatform`) creates on chain, once: the taxed Token-2022 quote `TAXQ` (6 decimals, a 1% transfer fee withheld by the admin key, its name in the mint's own metadata), our LaunchLab PlatformConfig (1.00% Platform Fee, 0% Creator Fee, named "Stoker (localnet)", the operations wallet in every day-to-day role, its pool creator and curve rule manager among them, curve rule enforcement on, the CPMM config `DHHEU8...`), the migrate wallet's lookup table for migrations and the Platform Lookup Table owned by the operations wallet.
  It writes no curve rule: the API's Quote Registry refresh does, which is why one `GET /__scheduled` must run before anything can launch.
- On request (`unluckyQuote`) the chain also quotes the unlucky Quote Asset: an SPL Token mint (ticker `UNLUCKY`, 6 decimals, the admin key as mint and freeze authority) searched for at start, whose account for that checkout's operations wallet has an address that takes at least 14 tries to derive.
  It is in no lookup table, so a coin paired with it launches without a First Buy and is never migrated.
- `migrateCurve` plays Raydium's crank for one sold-out curve: `migrate_to_cpswap` signed by the local migrate wallet, as a v0 transaction through that wallet's lookup table.
  `startCrank` does it for every sold-out curve of our platform every three seconds; only `pnpm localnet` runs it, and tests migrate explicitly.
- `tools/localnet/src/routes.ts` holds no HTTP route: it is the SOL route pools, two Raydium CPMM pools (SOL against USDC and SOL against JTO, 1,000 SOL each) seeded by a local liquidity key, standing in for the market a buy paid with SOL routes through (Jupiter on mainnet).
  NVDAx has none on purpose, so a Quote Asset with no route can be tested.
  `swapThroughSolRoute` lets a test move a route's price.
- Four local keypairs (admin, operations, migrate, liquidity) are generated on first use into a git-ignored keys folder inside the localnet tool and reused, so addresses stay stable in a checkout.
- `pnpm localnet` (`tools/localnet/src/cli.ts`) starts the development chain on port 8899, bootstraps it with an 85 SOL Graduation Target, seeds the route pools, runs the crank and writes a state file named `state.json` into the tool's git-ignored ledger folder.
  The state file holds the RPC URL, the LaunchLab program, the PlatformConfig, the SOL GlobalConfig, the Platform Lookup Table, the admin, the operations wallet, the Graduation Target in lamports, the quote set with its count, and the route pools by quote mint.
  It always asks for a chosen port, which both runtimes take: `LOCALNET_RUNTIME=surfpool pnpm localnet` runs the development chain on a machine without `solana-test-validator` (proven by hand on 2026-12-10 with the `mainnet` quote set, #34).
  A chain on a chosen port keeps its ledger folder for inspection; one on a picked port removes it on stop.

### The throwaway stack (`tools/stack`)

`startStack` (`tools/stack/src/index.ts`) starts the whole system as a black box and returns `env` and a `stop` that tears everything down in reverse order, every cleanup run even when one fails.
In order it starts:

1. Postgres: a `postgres:17-alpine` container named `launchpad-test-pg-<pid>-<time>` on a port Docker picks, or, with `STACK_DATABASE_URL` (a server whose user is a superuser), a fresh database `launchpad_test_<pid>_<time>` on that server.
   Either way the database belongs to the plain role `launchpad_stack` (no superuser, no bypass of Row-Level Security), which runs the migrations (`runMigrations` in `packages/db/src/migrate.ts`) and is the role the API connects as.
   A start first removes the containers or databases of runs whose process is dead, told apart by the pid in the name.
2. The local chain on a free block of ports (or `rpcPort`), on the `cases` set, bootstrapped with a 1 SOL Graduation Target unless `graduationTargetSol` says otherwise, then the SOL route pools.
3. The stand-ins: the alert sink, ArDrive Turbo with the Arweave gateway, twitterapi.io and Helius's webhook API, each on a free port.
4. The EVM side, when `ROBINHOOD_RPC_URL` is set and `STACK_EVM` is not `off`: anvil forking Robinhood Chain at L2 block 120,800,000 on a free port, the fork's clock set to now, our contracts deployed from `@launchpad/evm/bytecode` (`deployStoker` in `tools/stack/src/evm.ts`), anvil's first account the Admin and its next three the round key, the ladder key and the Keeper.
   Without it `env.evm` is null and the EVM tests skip by name.
   The real RPC URL carries a key: it is taken out of every log the stack keeps, and the API and the tests get only the fork's local URL.
5. The API under `wrangler dev --test-scheduled` on a free port (`startApi`), every setting passed as a `--var`, then one Quote Registry refresh through `/__scheduled` so every Quote Asset has its curve rule.
6. With `web: true`, the web under `next dev` on a free port: an API key issued for the web server, TradingView's library fetched (`apps/web/scripts/charting-library.mjs`), a build folder of its own per run, and the fork's chain as a preview chain only.
   A start first removes the build folders of dead runs, told by whether anything answers on the port in the folder's name.

`startApi` is exported so a test can start a second API on the suite's database that differs in one setting.
`STACK_LOG_DIR` streams each process's output to a file named after it.
`pnpm --filter @launchpad/stack evm-fork` (`tools/stack/src/evm-fork.ts`) starts the same fork on port 8796 for a dev API and prints the variables to give it.

### The stand-ins

| Stand-in | Stands in for | What it answers | What it records and how a test drives it |
|---|---|---|---|
| Alert sink (`startAlertSink` in `tools/stack/src/index.ts`) | The operator's chat webhook (`ALERT_WEBHOOK_URL`) | 204 to any JSON posted | `GET` on `env.alertSinkUrl` lists every body received |
| Helius (`startHeliusStandIn`, same file) | Helius's webhook API (`HELIUS_API_URL`) | `GET` and `PUT /v0/webhooks/:id?api-key=` on one raw webhook, created on the PlatformConfig alone; 401 on a wrong key, 404 on another id | A test reads the webhook back with `env.heliusApiUrl`, `env.heliusApiKey` and `env.heliusWebhookId`; only the fields Helius keeps are stored, so a `PUT` that drops one shows as a lost field |
| Turbo (`tools/stack/src/turbo.ts`) | ArDrive Turbo's upload and payment services and the Arweave gateway (`TURBO_UPLOAD_URL`, `TURBO_PAYMENT_URL`, `ARWEAVE_GATEWAY_URL`) | `GET /v1/info`, `POST /v1/tx/solana` (a signed ANS-104 item, parsed and verified by `packages/arweave`; free up to 107,520 bytes, charged above, 402 without credits), `GET` and `POST /v1/account/balance/solana`, `GET /v1/price/bytes/:n`, `GET /v1/price/solana/:n`, `GET /<id>` | `GET /stand-in/items` lists what it holds with each item's upload count; credits are bought with SOL sent on the local chain to `env.turbo.depositAddress` |
| X (`tools/stack/src/x.ts`) | twitterapi.io's advanced search (`TWITTERAPI_API_URL`) | `GET /twitter/tweet/advanced_search` in twitterapi.io's shapes (twenty posts a page, newest first, 401 without the key), and authors' pictures at `/pictures/<handle>.png` | `POST /stand-in/posts` adds posts, `POST /stand-in/rate-limit` makes the next `count` searches answer 429, `GET /stand-in/requests` lists every search with its query and status |
| Market (`tools/stack/src/market.ts`) | Jupiter's Price API v3 and Tokens API v2 (`JUPITER_API_URL`) | `GET /price/v3?ids=` and `GET /tokens/v2/search?query=` from the mainnet snapshot, behind Jupiter's window of 10 requests per 10 seconds, the very first price request refused with 429 | Records nothing; only `pnpm stand-ins` starts it, no stack does |
| RPC (`tools/stack/src/rpc.ts`) | An EVM chain's RPC provider on a bad day | A JSON-RPC proxy in front of a fork: `maxLogRange` refuses a wider `eth_getLogs` in Alchemy's free-tier words, `lagBlocks` and `headLagBlocks` answer as a node behind, `delayMs` adds latency, a rule answers a JSON-RPC error, an HTTP status or a result of its own | `fail(rule)` returns how many calls it answered; `logRanges`, `logReads` and `calls` record what was asked; over HTTP `POST /stand-in/behaviour`, `GET /stand-in/state`, `POST /stand-in/reset`; a test starts it itself with `startRpcStandIn` and a second API |
| Solana RPC (`tests/backend/src/solana-rpc.ts`) | A Solana RPC provider, for one API, on a chain's bad day | A JSON-RPC proxy in front of a stack's local chain: `skipPreflight` sends every transaction without the node's preflight, so one that fails lands and fails; `beforeSend` is awaited with each transaction before it goes on, so a test's own trade lands between a transaction's signing and its landing; `pinBlockhash` answers every `getLatestBlockhash` with one blockhash; `accounts` answers an account's data as changed (a pool read as paused); `clock` dates every block so many seconds earlier, or gives no block time at all (#89) | `sent` lists every transaction that went through with its static account keys; a test starts it itself with `startSolanaRpcStandIn` and puts a second API behind it with `startApiBehind` |

A stack's API never reaches twitterapi.io, Helius, Turbo or Jupiter: prices and logos come from static tables (`PRICE_SOURCE` is `static`) and buys paid with SOL go through the local route pools (`SOL_ROUTE_SOURCE` is `raydium-cpmm`).
Nothing in the stack delivers Helius's webhook: a backend test posts the chain's raw transactions to `POST /v1/webhooks/helius` itself (`deliverWebhook` in `tests/backend/src/client.ts`).
`pnpm stand-ins` (`tools/stack/src/stand-ins.ts`) starts two of them for development, against the chain from `pnpm localnet`: Turbo on 8797 and the market stand-in on 8798, the ports the dev API's settings in `apps/api/wrangler.jsonc` name.

### How the two suites use it

- `pnpm test:backend` runs vitest in `tests/backend`.
  Its global setup (`tests/backend/src/harness.ts`) starts one stack for every file with a ten-second Active Day and Holding Day, a thirty-second Rebate Week and the unlucky Quote Asset, and provides `env` as `harness`; a file reads it through `env()` in `tests/backend/src/client.ts`.
  Files never run in parallel (`fileParallelism: false` in `tests/backend/vitest.config.ts`) and share the one chain, database and API, in an order that changes between runs (`docs/agents/traps/backend-tests.md`).
  Four files start a whole second stack from inside when the suite's stack has a fork (`evm-site.test.ts`, `evm-rewards.test.ts`, `evm-ladder-rebates.test.ts` and a block of `evm-robustness.test.ts`), because they move a fork's clock or run jobs that spend what other files assert; `onStack` points every helper at it.
  With `UNITS_REPORT` set the teardown writes the compute-unit report first (`tests/backend/src/units.ts`).
- `pnpm test:ui` runs Playwright in `tests/ui`.
  Its global setup (`tests/ui/src/global-setup.ts`) starts one stack with the web, a Snipe Window of 100,000 slots, a sixty-second Rebate Week and a three-second Holding Day, and hands `env` to the workers as the `LAUNCHPAD_STACK` environment variable (`stackEnv` in `tests/ui/src/fixtures.ts`).
  Since #18 that stack's new launches go to Meteora (`launchVenue: "meteora"` of `startStack`, which sets the API's `LAUNCH_VENUE` and routes buys paid with SOL through the chain's DAMM v2 pools), so every coin the UI suite launches is on a Dynamic Bonding Curve, graduates into a DAMM v2 pool when a test runs the graduation watch (`graduate` in `tests/ui/src/fixtures.ts`), and the site is shown as a deployment on Meteora shows it.
  The backend suite's own stack stays on LaunchLab until #19, and a backend file that launches on Meteora still starts its second API (`startMeteoraApi`).
  Projects run in a fixed order on one worker (`tests/ui/playwright.config.ts`): the empty board at four looks, the seed (`tests/ui/src/seed.setup.ts`, a fixed set of coins and trades through the public API, with `tests/ui/src/seedData.ts`), the visual shots, then the flows.
  The test wallets: a Wallet Standard wallet named "Test Wallet" whose key stays in Node and signs through an exposed function, so a test approves, declines or holds each request (`tests/ui/src/wallet.ts`); a test that asks for `wallet` gets one on a fresh key funded with 5 SOL by airdrop; fixed keys (`SEED_CREATOR`, `fixedKeypair`) own what the shots show; an EIP-6963 wallet answered in Node serves the EVM flows (`tests/ui/src/evmWallet.ts`).
  Pixel baselines exist for `darwin` only (`tests/ui/screenshots/darwin`), so the UI suite never runs in CI.
- CI (`.github/workflows/ci.yml`, `docs/features/ci.md`): five `share` jobs each run their part of `pnpm test:backend` (`BACKEND_SHARE`) on Surfpool (`LOCALNET_RUNTIME: surfpool`, runners have no validator) against a `postgres:17-alpine` service of their own through `STACK_DATABASE_URL`, with anvil installed and `ROBINHOOD_RPC_URL` from the repository's secret; without the secret the EVM tests skip by name.
  Each share starts a whole stack of its own, and the `backend` job is the verdict on all five.
  The `check` job runs lint and typecheck; no job runs the UI suite.

## The rule it follows

No ADR governs the test bed itself; it grew with the features it serves.

The owner's decisions and the settled verdicts it carries:

- Ports (the project's hard rules, restated in `docs/agents/run-and-test.md`): 8791, 3100, 8796, 8797, 8798, 8899 and 5442 are this code's dev ports, a worktree's own stack takes 8793 and 3101, and 8787, 3000 and 8792 belong to other projects or sessions.
  A stack another folder started is never stopped, reloaded or migrated under.
- No paid call from a test (ADR 0018, the owner's ask of 2026-10-31, merged 2026-11-09 as stoker#180): "Every test and every job on the test stack searches the stand-in in `tools/stack/src/x.ts`, never twitterapi.io".
  `TWITTERAPI_API_KEY` is never set from a session.
- Permanent metadata (ADR 0008, accepted by the owner on 2026-10-03, stoker#44): "Local development and tests run against the stand-in in `tools/stack` (`pnpm stand-ins`), which plays the upload service, the payment service and the gateway on one port and sells credits for SOL sent on the local chain."
- One creator figure for both venues (owner, 2026-10-25, quoted in `tools/localnet/src/index.ts`): the local PlatformConfig names the data of mainnet's CPMM config index 11, so the local site reads what mainnet will.
- Row-Level Security (stoker#201, 2026-11-13, `docs/agents/settled.md`): "The API reaches Postgres through Hyperdrive as the tables' owner, whom it does not apply to".
  That the stack's database therefore belongs to a plain role, so a suite proves something about it, is the code's own consequence (the comment on `DATABASE_OWNER`).
- The UI baselines are `darwin` only, so the UI suite never runs in CI or a cloud session; sources under `apps/api`, `packages` and `tools` are never edited during a backend run, nor `apps/web` during a UI run, since both servers hot-reload.
- Test-stack figures an ADR names: a 45-second Copy Protection window (ADR 0012), a Snipe Window of 40 slots for the backend suite and 100,000 for the UI suite (ADR 0013), the `x-test-country` header (ADR 0014), a 0.001 SOL Graduation Fee (ADR 0015), and the shortened Active Day, Rebate Week and Holding Day (ADR 0020, 0021, 0022), which mainnet refuses, as it does the country header.

An agent's calls, as far as the repository shows: the Surfpool fallback, the port blocks and the identity check, planting GlobalConfigs from a patched template, a separate migrate wallet "so nothing local can lean on a power the platform does not have on a real cluster", the unlucky Quote Asset (stoker#282), the shape and controls of every stand-in, the cleanup of dead runs, and every other figure in the tables below.
Whether the owner chose black-box testing over HTTP and the chain is not established from the code or the docs read for this record.

## Settings

### Ports

| Port | What listens | Home | Who may change it |
|---|---|---|---|
| 8899 | The development chain's RPC (8900 its websocket, and the validator's derived block above) | `RPC_PORT` default in `tools/localnet/src/cli.ts` | The owner (the ports rule) |
| 8797 | The Turbo and gateway stand-in for development | `TURBO_PORT` default in `tools/stack/src/stand-ins.ts` | The owner |
| 8798 | The market (Jupiter) stand-in for development | `MARKET_PORT` default in `tools/stack/src/stand-ins.ts` | The owner |
| 8796 | The dev fork of Robinhood Chain | `EVM_FORK_PORT` default in `tools/stack/src/evm-fork.ts` | The owner |
| 8791 | The dev API | The `dev` script in `apps/api/package.json` | The owner |
| 3100 | The dev web | The `dev` script in `apps/web/package.json` | The owner |
| 5442 | The development Postgres (container `launchpad-postgres`) | `docker-compose.yml` | The owner |
| 8793, 3101 | A worktree's own API and web | `docs/agents/traps/dev-stacks.md` (typed by hand, in no code) | The owner |
| free ports | Everything a throwaway stack starts | `freePort` in `tools/stack/src/index.ts`, `freeRpcPort` in `tools/localnet/src/index.ts` | Nobody needs to |

### The local chain

| Name | Home | Value today | Who may change it |
|---|---|---|---|
| The four program ids | `packages/chain/src/programs.ts` (`DEVNET`, `METADATA_PROGRAM`); the fixture files carry them as names | LaunchLab `DRay6fNdQ5J82H7xV6uq2aV3mNrUZ1J4PgSKsWgptcm6`, CPMM `DRaycpLY18LhpbydsBWbVJtxpNv9oXPgjRSfpF2bWpYb`, LP lock `DRay25Usp3YJAi7beckgpGUC7mGJ2cR1AVPxhYfwVCUX`, Metaplex `metaqbxxUerdq28cj1RbAWkYQm3ybzjb6a8bt518x1s` | Raydium and Metaplex; a session only re-dumps |
| Program and account fixtures | `tools/localnet/fixtures/programs`, `tools/localnet/fixtures/accounts`, taken by `tools/localnet/refresh-fixtures.sh` (`solana program dump` and `solana account` against devnet) | Dumped 2026-09-27 (`tools/localnet/fixtures/README.md`) | A session, only when Raydium upgrades the devnet programs |
| `SOL_GLOBAL_CONFIG` | `tools/localnet/src/index.ts` | `7ZR4zD7PYfY2XxoG1Gxcy2EgEeGYrpxrwzPuwdUBssEt`, the template of every planted GlobalConfig | Tied to the fixture |
| `CPSWAP_CONFIG` | `tools/localnet/src/index.ts` | `DHHEU8YC277qyBsc3hjZsHkQY1zdDhzumBZdErv6qEes`: mainnet index 11's data (0.25% trade fee, 1% creator fee) at the address index 11 derives under the devnet CPMM | The owner (it sets the creator figure the local site shows) |
| `ROUTE_POOL_CONFIG` | `tools/localnet/src/index.ts` | `5MxLgy9oPdTC3YgkiePHqr3EoCRD9uLVYRQS2ANAs7wy`, devnet index 0 (0.25% trade fee, 0.25% creator fee) | A session |
| Quote cases | `tools/localnet/fixtures/quotes`, cloned from mainnet on 2026-09-27; `LOCAL_QUOTES` names them | USDC, NVDAx, JTO, BULLWHALE, plus the Metaplex metadata accounts of USDC and JTO | A session: a mint added there becomes a Quote Asset of the tests |
| Mainnet snapshot | `tools/localnet/fixtures/mainnet`, taken by `tools/localnet/src/snapshot.ts` (`pnpm --filter @launchpad/localnet snapshot`, needs a mainnet `RPC_URL`, takes `JUPITER_API_KEY`) | Taken 2026-10-10: 605 quote mints (257 with Metaplex metadata), 585 priced, 605 on Jupiter's list | A session, when Raydium adds Quote Assets worth seeing locally |
| `TAXED_QUOTE_FEE_BPS` | `tools/localnet/src/index.ts` | 100 (1%), with `TAXED_QUOTE_DECIMALS` 6 | A session; tests import it |
| `UNLUCKY_QUOTE_TRIES` | `tools/localnet/src/index.ts` | 14, with `UNLUCKY_QUOTE_DECIMALS` 6 | A session (each try more doubles the search) |
| `LOCAL_QUOTE_PRICES_USD` | `tools/localnet/src/index.ts` | SOL 150, USDC 1, NVDAx 180, JTO 2.5, TAXQ 1; BULLWHALE none | A session |
| `LOCAL_QUOTE_TOKEN_LIST`, `LOCAL_QUOTE_LOGOS` | `tools/localnet/src/index.ts` | The stand-in for Jupiter's list (verified flag, liquidity, tags) and a drawn mark per priced asset | A session |
| `LOCAL_SOL_ROUTES` | `tools/localnet/src/routes.ts` | USDC and JTO, 1,000 SOL each; what a pool holds of its asset is worked out from `LOCAL_QUOTE_PRICES_USD` when it is opened (`solRouteQuoteAmount`): 150,000 USDC and 60,000 JTO at today's prices | A session |
| `LOOKUP_QUOTES_FROM_SNAPSHOT` | `tools/localnet/src/index.ts` | 40 of the snapshot's deepest markets in the lookup tables | A session |
| Local PlatformConfig | `bootstrapPlatform` in `tools/localnet/src/index.ts` | Fee rate 10,000 (1.00%), Creator Fee rate 0, name "Stoker (localnet)", web and image at `LOCAL_WEB_URL` (`http://localhost:3100`, the dev web's own port) | A session; fixed once created on a chain |
| Bootstrap airdrops | same | Admin 100 SOL, operations 10 SOL, migrate 100 SOL | A session |
| Crank interval | `startCrank` | 3 s, a failing curve retried after up to 60 s | A session |
| Start waits | `startTestValidator`, `startSurfpool` | 60 s for the validator, 30 s for Surfpool | A session |
| `SURFPOOL_START_TRIES`, `SURFPOOL_START_PAUSE_MS` | `tools/localnet/src/index.ts` | 5 tries of Surfpool's start when it loses a port, 200 ms apart | A session; the tests import both |
| `LOCALNET_RUNTIME` | Environment | Unset locally (validator when installed and it runs Meteora's programs, else Surfpool), `surfpool` in CI | Whoever runs it |
| `RPC_PORT`, `GRADUATION_TARGET_SOL`, `LOCALNET_QUOTES`, `CRANK` | Environment, read by `tools/localnet/src/cli.ts` | 8899, 85, `mainnet`, on (`off` leaves curves graduating) | Whoever runs it |

### The throwaway stack

| Name | Home | Value today | Who may change it |
|---|---|---|---|
| `STACK_DATABASE_URL` | Environment | Unset (Docker); CI sets its service's URL | Whoever runs it |
| `STACK_LOG_DIR` | Environment | Unset (output kept in memory for a failure's message) | Whoever runs it |
| `ROBINHOOD_RPC_URL` | Environment, a secret in CI | An archive endpoint, or unset for Solana alone | The owner |
| `STACK_EVM` | Environment | Unset; `off` skips the fork | Whoever runs it |
| `EVM_FORK_PORT`, `TURBO_PORT`, `MARKET_PORT`, `RPC_URL` | Environment, read by `tools/stack/src/evm-fork.ts` and `tools/stack/src/stand-ins.ts` | 8796, 8797, 8798, `http://127.0.0.1:8899` | Whoever runs it |
| `TEST_RPC_PORT` | Environment, read by both global setups | Unset; pins the chain's port, on either runtime | Whoever runs it |
| `UNITS_REPORT` | Environment, read by `tests/backend/src/harness.ts` | Unset | Whoever runs it |
| `TEST_CHAIN_LAG_SECONDS` | Environment, read by `tests/backend/src/harness.ts` | Unset; holds Surfpool's clock for that many seconds at the start, so the whole run's chain is that far behind the wall clock | Whoever runs it |
| `GITHUB_TOKEN`, `GH_TOKEN` or the signed-in `gh` | Read by `apps/web/scripts/charting-library.mjs` | Needed by a stack with the web (ADR 0017) | The owner |
| Database role | `DATABASE_OWNER` in `tools/stack/src/index.ts` | `launchpad_stack` | A session |
| Postgres image | `tools/stack/src/index.ts` | `postgres:17-alpine` | A session |
| `FORK_BLOCK` | `tools/stack/src/evm.ts` | 120,800,000 (2026-11-22), the contracts' fork tests' block | A session, together with the contracts' |
| The fork's deployment settings | Constants in `tools/stack/src/evm.ts` | The contracts' tests' figures, `BUY_BAND` 100 instead of their 0, `ROUND_DELAY` 86,400 s, `logBlockRange` 2,000 | A session |
| Readiness waits | `tools/stack/src/index.ts` | Postgres 60 s, EVM fork 120 s, API 90 s then 30 s, web 180 s | A session |
| Suite timeouts | `tests/backend/vitest.config.ts`, `tests/ui/playwright.config.ts` | vitest 90 s a test and 180 s a hook; Playwright 90 s a test and 15 s an expectation | A session |
| CI limit | `.github/workflows/ci.yml` | `timeout-minutes: 20` on `share`, one share of the suite; `docs/features/ci.md` says how it is sized | A session |
| Stand-in constants | `tools/stack/src/turbo.ts`, `tools/stack/src/market.ts` | Turbo: 12,500 winc a byte, 17.9e12 winc a SOL, 107,520 free bytes; market: 10 requests per 10,000 ms | A session |
| Stack credentials | Constants in `tools/stack/src/index.ts` and `tools/stack/src/x.ts` (`WEBHOOK_SECRET`, `OPERATOR_TOKEN`, `HELIUS_API_KEY`, `HELIUS_WEBHOOK_ID`, `X_API_KEY`) | Fixed test values, valid on a stack alone | A session |

`StackOptions`: `rpcPort`, `graduationTargetSol` (1), `graduationAlertAfterSeconds` (5), `snipeWindowSlots` (40), `activeDaySeconds`, `holdingDaySeconds`, `rebateWeekSeconds` (each a UTC day or week unless set), `unluckyQuote`, `evmDeployment` (`maxVaultCoins`) and `web`.

What the stack sets on the API beside the addresses, each a figure of another feature made small or short for a test:

| API variable | Stack value | Elsewhere: the dev API's default in `apps/api/wrangler.jsonc`, or what the stack's own comments call production's |
|---|---|---|
| `GRADUATION_TARGET_LAMPORTS` | 1 SOL | 85 SOL |
| `GRADUATION_ALERT_AFTER_SECONDS` | 5 | 300 |
| `POOL_BACKFILL_SECONDS` | 8 | 900 |
| `INDEXER_POLL_SECONDS` | 86,400, so the Indexer's poll never reads a pool a LaunchLab test left unindexed on purpose | 900 when unset |
| `GRADUATION_FEE_LAMPORTS` | 1,000,000 | 15,000,000 |
| `COPY_PROTECTION_SECONDS` | 45 | 604,800 |
| `REWARD_RULES_LEAD_SECONDS` | 60 | 86,400 |
| `FEE_CHANGE_LEAD_SECONDS` | 3 | 86,400 |
| `SNIPE_WINDOW_SLOTS` | 40 (100,000 on the UI stack) | 5 |
| `SWEEP_THRESHOLD_LAMPORTS`, `SWEEP_FLOAT_LAMPORTS` | 5 SOL, 2 SOL | 5 SOL, 1 SOL |
| `COLLECT_MIN_LAMPORTS`, `CREATOR_FORWARD_MIN_LAMPORTS`, `LIQUIDITY_ADD_MIN_LAMPORTS`, `BURN_MIN_SPEND_LAMPORTS` | 100,000 each | 1,000,000; 10,000,000; 250,000,000; 10,000,000 |
| `REBATE_MIN_LAMPORTS` | 1,000,000 | 10,000,000 |
| `ARWEAVE_TOP_UP_LAMPORTS` | 20,000,000 | 50,000,000 |
| `FLYWHEEL_TOP_N` | 3 | 10 |
| `REFERRAL_SHARE_BPS` | 50 | 50 |
| `ANON_RATE_LIMIT_PER_MINUTE`, `ANON_PREPARE_RATE_LIMIT_PER_MINUTE` | 1,000,000 each | 300, 25 |
| `ANON_RATE_LIMIT_SALT` | 64 random hex characters, new for each stack | a secret the owner sets; the API does not start without one (#39) |
| `MENTIONS_COINS_MAX` | 100 | 10, the default in `apps/api/src/env.ts` |
| `COUNTRY_HEADER` | `x-test-country` | refused on mainnet |
| `PRICE_SOURCE`, `SOL_ROUTE_SOURCE` | `static`, `raydium-cpmm` | `jupiter`; both stack values refused on mainnet |
| `QUOTE_PRICES_USD` | The local prices, the unlucky asset at 1, and ETH's twin on Solana at 3,000 | not used with `jupiter` |
| `TREASURY_WALLET` | A fresh address per stack | The cold treasury |

What `env` (`StackEnv`) hands a test: `apiUrl`, `webUrl`, `rpcUrl`, `databaseUrl` (the plain role) and `databaseAdminUrl` (the server's superuser), `webhookSecret`, `operatorToken`, `alertSinkUrl`, `heliusApiUrl` with its key and webhook id, `turbo` (URL and deposit address), `x` (URL and key), the figures above as the API has them, `platform` (the chain's state, as in the state file), `unluckyQuote`, `solRoutes`, `webApiKey`, `apiVars` (every variable the API was started with) and `evm` (the fork's URL, chain id, contract addresses, the Admin, the Destinations and the server keys, or null).

## Where the code lives

- `tools/localnet/src/index.ts` owns the local chain.
  Its interface: `startLocalnet`, `localnetRuntime`, `bootstrapPlatform`, `migrateCurve`, `startCrank`, `ensureLookupTable`, `localnetKeys`, `mintLocalQuote`, `airdrop`, `send`, `localQuoteMints`, `unluckyQuoteMint`, `accountAddressTries`, `mainnetMarketSnapshot`, and the constants `LOCAL_QUOTES`, `SOL_GLOBAL_CONFIG`, `CPSWAP_CONFIG`, `ROUTE_POOL_CONFIG`, `TAXED_QUOTE_FEE_BPS`, `UNLUCKY_QUOTE_TRIES`, `LOCAL_QUOTE_PRICES_USD`, `LOCAL_QUOTE_TOKEN_LIST` and `LOCAL_QUOTE_LOGOS`.
- `tools/localnet/src/routes.ts`: `createSolRoutes`, `swapThroughSolRoute`, `LOCAL_SOL_ROUTES`, and since #11 `createMeteoraSolRoutes`: the same two pools as Meteora DAMM v2 pools (0.25%), for an API whose `SOL_ROUTE_SOURCE` is `meteora-damm-v2`; a stack hands them out as `meteoraSolRoutes`, and `pnpm localnet` writes them to its state file.
- `tools/localnet/src/meteora.ts`: `tokenBadgeFixtures` plants Meteora's token badge for every quote mint of the chain that needs one and charges no transfer fee (NVDAx among the cases), standing in for Meteora's operator as the GlobalConfigs stand in for Raydium's admin. The taxed quote gets none.
- `tests/backend/src/priceStandIn.ts`: a price source a backend test moves by hand, in Jupiter's shapes, for an API started with `PRICE_SOURCE` `jupiter` (`tests/backend/src/meteora-quotes.test.ts`).
- `tools/localnet/src/cli.ts` is `pnpm localnet`; `tools/localnet/src/snapshot.ts` and `tools/localnet/refresh-fixtures.sh` take the fixtures; `tools/localnet/fixtures/README.md` says what each fixture is.
- The chain's instruction builders come from `packages/chain`: `createPlatformConfigIx`, `updatePlatformConfigIx`, `launchlabPdas`, `launchlabCoder`, `platformLookupAddresses`, `sharedMigrationAccounts`, `prepareMigration` (`packages/chain/src/migrate.ts`), `programsFor` (`packages/chain/src/programs.ts`) and, for the route pools, the CPMM builders.
- `tools/stack/src/index.ts` owns the stack: `startStack`, `startApi`, `freePort`, the cron constants (`QUOTE_REGISTRY_CRON`, `GRADUATION_WATCH_CRON`, `FEE_COLLECTOR_CRON`, `REWARD_ROUNDS_CRON`, `BURN_CRON`), the alert sink and the Helius stand-in, and the re-exports of `runMigrations`, the EVM helpers and `startRpcStandIn`.
- `tools/stack/src/evm.ts`: `deployStoker`, `deploymentOf`, `forkArgs`, `serverKeyVars`, `QUOTE_CANDIDATES`, `FORK_BLOCK`; `tools/stack/src/evm-fork.ts` is the dev fork.
- `tools/stack/src/turbo.ts`, `tools/stack/src/x.ts`, `tools/stack/src/market.ts`, `tools/stack/src/rpc.ts` are the stand-ins; `tools/stack/src/stand-ins.ts` is `pnpm stand-ins`.
- `tests/backend/src/solana-rpc.ts` is the Solana RPC stand-in (`startSolanaRpcStandIn`, `startApiBehind`), kept with the tests that use it and started by no stack.
- The root `package.json` holds `localnet`, `stand-ins`, `test:backend` and `test:ui`; it has no `evm-fork` script.
- `docker-compose.yml` is the development Postgres alone; no stack uses it.
- What the API refuses of all this on mainnet is in `apps/api/src/env.ts`.
- Users: `tests/backend/src/harness.ts` and `tests/backend/src/client.ts`, `tests/ui/src/global-setup.ts` and `tests/ui/src/fixtures.ts`, and `.github/workflows/ci.yml`.
- The long form for running it is `docs/agents/run-and-test.md`; what went wrong before is in `docs/agents/traps/dev-stacks.md`, `docs/agents/traps/backend-tests.md`, `docs/agents/traps/ui-tests.md` and `docs/agents/traps/chain.md`.

## What guards it

The test bed has no suite of its own: every backend and UI test starts it, so a stack that does not start fails everything.
What holds each part to the real thing:

| Promise | Test | What it proves |
|---|---|---|
| The bootstrap creates the PlatformConfig the product expects | `tests/backend/src/mainnet-tools.test.ts`, "decodes the platform's own PlatformConfig as bootstrapPlatform created it" | 1.00% and 0%, the operations wallet as curve rule manager, enforcement on, `CPSWAP_CONFIG` |
| The same builders work against the chain as the go-live scripts use them | `tests/backend/src/mainnet-tools.test.ts`, the `platform-config`, `lookup-table` and `fee-change` blocks | An unsigned creation lands and decodes; a lookup table is created and extended |
| Every planted GlobalConfig is a Quote Asset | `tests/backend/src/quotes.test.ts`, "lists the quote mint of every GlobalConfig on the chain, with its metadata, after a refresh" | The Quote Registry lists exactly the chain's GlobalConfigs, each case with its decimals and program |
| `migrateCurve` moves a sold-out curve into its CPMM pool as Raydium's crank would | `tests/backend/src/graduation.test.ts`, "shows a sold-out Launch as graduating, then graduated once Raydium's migrate wallet moves it to its pool", and the pool trades after it | Raydium's own `migrate_to_cpswap` runs, and the coin trades in the pool at the quote |
| `TAXQ` withholds 1% as a real taxed Quote Asset | `tests/backend/src/transfer-fee.test.ts`; `tests/backend/src/labels.test.ts` reads the fee from the mint | Buys, sells and a First Buy fill as quoted with the fee allowed for |
| The unlucky Quote Asset is unlucky | `tests/backend/src/fee-collector.test.ts`, the block "a Quote Asset whose account for the operations wallet has an unlucky address" | At least `UNLUCKY_QUOTE_TRIES` tries, and the Platform Fee claim still lands |
| The route pools stand in for a SOL route | `tests/backend/src/pay-with-sol.test.ts` | A buy paid with SOL swaps through the local pool; NVDAx says it has no route |
| The route pools open at the stack's prices | `tests/backend/src/local-chain.test.ts` | `solRouteQuoteAmount` gives today's reserves from today's prices and other reserves from other prices, refuses a price that is not a plain decimal above zero, and each pool on the suite's chain has the LP supply those reserves make |
| Surfpool takes a chosen port | `tests/backend/src/local-chain.test.ts` | A second chain, on Surfpool, answers on the port asked for, a third asked onto the same port is refused by name, and the port is free again after the stop |
| Surfpool's start is retried when it loses a port | `tests/backend/src/local-chain.test.ts` | A chain starts on Surfpool though its start failed twice with CI's own "Address already in use" before Surfpool's real start ran; the retry alone takes a third try after two pauses and says so each time, gives the first error back after `SURFPOOL_START_TRIES` tries that all lost a port, and makes no second try after any other failure |
| The local PlatformConfig names the dev web | `tests/backend/src/local-chain.test.ts` | Its `web` is the API's local `WEB_ORIGIN` (`http://localhost:3100`) and its `img` the icon under it |
| The alert sink receives what the operator would | `tests/backend/src/graduation.test.ts`, "alerts the operator once about a Launch stuck sold out past the threshold, and resolves it when Raydium migrates" | One alert posted, its text the alert's message |
| The Helius stand-in keeps a webhook as Helius does | `tests/backend/src/helius.test.ts` | The pool is added on Graduation, the other fields travel back unchanged, a wrong key answers 401 |
| The Turbo stand-in takes, charges and serves items | `tests/backend/src/arweave.test.ts` | The on-chain URI resolves, nothing uploads twice, a large image is paid in SOL through the deposit address |
| The X stand-in is the only thing searched | `tests/backend/src/marks.test.ts`, the block "The mentions job" | Posts stored once, a 429 tried again, and no search without `TWITTERAPI_API_KEY` |
| The RPC stand-in behaves as a provider on a bad day | `tests/backend/src/evm-provider.test.ts`, `tests/backend/src/evm-logs-rpc.test.ts`, also `tests/backend/src/evm-robustness.test.ts`, `tests/backend/src/evm-jobs.test.ts`, `tests/backend/src/evm-keeper-safety.test.ts` | The Indexer survives `-32603`, a rate limit, a refused range, a node behind |
| The Solana RPC stand-in changes what it says it changes | `tests/backend/src/reward-engine-faults.test.ts` | A payout and a sale sent through it land and fail on chain, a pool reads as paused through it and as open on the chain itself, two payouts signed through it on a pinned blockhash would share a signature, and `sent` names the transactions that touched a pool |
| The stack's database role is plain | `tests/backend/src/row-security.test.ts`, "leaves the API as it was: it connects as the tables' owner, a role that is neither a superuser nor exempt" | The role the stack makes is what the hosted databases have |
| No stand-in or local setting reaches mainnet | `tests/backend/src/config.test.ts`, "refuses the settings that only work on the local chain: static prices, local route pools, a plain-http RPC, the Turbo and Jupiter stand-ins" | A mainnet API with any of them does not start |
| The stack with the web serves real pages to a real wallet flow | The whole UI suite, from `tests/ui/src/global-setup.ts` | A page with a browser error fails its test (`browserErrors` in `tests/ui/src/fixtures.ts`) |

Not tested:

- That the committed program fixtures still equal what devnet or mainnet runs: not tested; the refresh is a manual step.
- That any stand-in answers as the real service does today (Helius, ArDrive Turbo, the Arweave gateway, twitterapi.io, Jupiter, Alchemy): not tested; each was written by hand to the real service's shapes.
- The market stand-in: not tested, and no suite starts it; only its URL being refused on mainnet is.
- The two runtimes against each other: not tested; CI runs the backend suite on Surfpool and a machine with the validator installed runs it on the validator, and nothing compares them.
- `pnpm localnet` itself, `pnpm stand-ins`, the dev fork, the crank (`startCrank`), the `mainnet` quote set and `tools/localnet/src/snapshot.ts`: not tested; they serve development alone (the chain start `pnpm localnet` makes, a chosen port on either runtime, is).
- A port really lost by Surfpool: not tested in the suite, where the lost port is played by a starter that throws Surfpool's error; the real loss, and the retry on it, were measured by hand in a container on 2026-12-10 (#61, #68).
- A start of Surfpool that never returns (#68): not guarded; nothing ends it but the time limit of whatever runs it, 20 minutes for a share in CI (`docs/features/ci.md`).
- The cleanup of dead runs' containers, databases and web build folders, and `STACK_LOG_DIR`: not tested.
- The UI suite in CI: it never runs there, so a change that breaks only the stack's web side is caught on a Mac alone.

## How to change it

- More or fewer tries of Surfpool's start, or a longer pause: `SURFPOOL_START_TRIES` and `SURFPOOL_START_PAUSE_MS` in `tools/localnet/src/index.ts`, nowhere else.
  A try costs a start of Surfpool, about 0.15 s, and no try can last longer than Surfpool lets it: see #68 before raising either to cure a stuck run.
  When Surfpool is moved to another version, read how its SDK takes its ports (`get_free_port` in `crates/sdk/src/surfnet.rs`) and what its failure says: the retry knows a lost port by the words "Address already in use" or `AddrInUse`.

What the Meteora rebuild will move, as the code shows it today, is everything LaunchLab-specific here:

- The fixtures: the three Raydium programs under `tools/localnet/fixtures/programs`, the devnet SOL GlobalConfig, the two CPMM configs, the CPMM create-pool fee account and permission PDA under `tools/localnet/fixtures/accounts`, and `tools/localnet/refresh-fixtures.sh`, which dumps them by id.
  The quote mint fixtures and the mainnet snapshot are mints and Jupiter's data; but `tools/localnet/src/snapshot.ts` finds the mints by listing LaunchLab's GlobalConfigs on mainnet (`listGlobalConfigs`) and stores each one's `max_share_fee_rate`.
- The planted GlobalConfigs: `globalConfigFixtures` patches LaunchLab's account layout by byte offset (`QUOTE_MINT_OFFSET`, `MIGRATE_TO_CPSWAP_WALLET_OFFSET`, `MAX_SHARE_FEE_RATE_OFFSET`).
- The bootstrap: `bootstrapPlatform` builds a LaunchLab PlatformConfig (`createPlatformConfigIx`, `updatePlatformConfigIx`) and both lookup tables from LaunchLab and CPMM addresses, and `LocalnetState` names `launchlab`, `platformConfig` and `solGlobalConfig`.
- `migrateCurve`, `startCrank` and the migrate wallet: `migrate_to_cpswap`, the `PoolState` status offset and the migrate wallet's lookup table.
- The SOL route pools in `tools/localnet/src/routes.ts` are Raydium CPMM pools on a CPMM config, and the stack's `SOL_ROUTE_SOURCE` is `raydium-cpmm`. The DAMM v2 pools beside them (#11) take over when LaunchLab's path leaves (#19).
- In the stack: the `PLATFORM_CONFIG`, `PLATFORM_ADMIN` and `PLATFORM_LOOKUP_TABLE` variables, the Helius stand-in created on the PlatformConfig, and `env.platform`.
- Every backend file that calls `migrateCurve`, and `graduate` in `tests/ui/src/fixtures.ts`.
- Not LaunchLab-specific: the two runtimes and the port handling, `TAXQ`, the unlucky Quote Asset's search, the quote cases' mints, Postgres and its role, the alert sink, the Helius, Turbo, X, market and RPC stand-ins, and the whole EVM side.

The changes most likely to be asked for:

- Add a Quote Asset to the tests: dump its mint into `tools/localnet/fixtures/quotes` (extend `tools/localnet/refresh-fixtures.sh`), name it in `LOCAL_QUOTES`, give it a price, a list entry and a logo in the three `LOCAL_QUOTE_` tables, then rerun the backend suite and the UI suite; the UI's pages list every Quote Asset, so baselines change.
- Refresh the program fixtures after a Raydium upgrade: `pnpm --filter @launchpad/localnet refresh-fixtures`, check the offsets still hold (the patchers throw "GlobalConfig layout changed" when they do not), rerun the backend suite with `UNITS_REPORT` and read `docs/agents/traps/chain.md` before sizing a limit.
  An account dumped as JSON must have `rentEpoch` written as 0, and a mainnet account cloned in must have its owner and its PDA moved to the devnet program's.
- Retake the mainnet snapshot: `pnpm --filter @launchpad/localnet snapshot` with a mainnet `RPC_URL`; it serves `pnpm localnet` alone, so no suite changes.
- Change a test-stack figure (a window, a minimum, a lead time): edit the one line in `startStack`, or add a `StackOptions` field when only one suite needs it, as `snipeWindowSlots` is; then rerun both suites, since every file shares the figure, and update the ADR that restates it (ADR 0012, 0013, 0015).
- Add a stand-in: a server on a free port in `tools/stack/src`, its URL passed to the API as a variable that `apps/api/src/env.ts` refuses on mainnet, a field on `StackEnv`, a cleanup pushed in `startStack`, and a case in `tests/backend/src/config.test.ts`.
- Change the fork block: `FORK_BLOCK` in `tools/stack/src/evm.ts` together with every copy listed below, or the stack and the contracts' fork tests prove facts about different blocks and CI's cache keys go stale.
- Switch the EVM side off for a run: `STACK_EVM=off`.
- Change a dev port: every copy below at once, and the owner's ports rule.

What else depends on it: every file under `tests/backend` and `tests/ui`, CI's `share` jobs (`docs/features/ci.md`), local development (`docs/agents/run-and-test.md`), the go-live scripts' proof in `tests/backend/src/mainnet-tools.test.ts`, and each ADR's "implemented on the local chain".

What cannot be changed or must be respected:

- The program ids the fixtures load at are Raydium's devnet ids; LaunchLab checks a CPMM config is its index's PDA and owned by the CPMM it runs, so a cloned config must be moved and re-owned (`docs/agents/traps/chain.md`).
- A PlatformConfig, a lookup table or `TAXQ` already created on a running chain stays as it was made (`bootstrapPlatform` leaves an existing PlatformConfig alone); a change shows on a fresh chain.
- `tests/backend/src/labels.test.ts` gives up `TAXQ`'s fee authority for good on its chain, so the fee cannot be moved after it in a run.
- The keys in the localnet tool's keys folder are shared by every stack and script run from a checkout: replacing them under a running suite swaps the admin, migrate and mint-authority keys under the tests (`docs/agents/traps/dev-stacks.md`).
- Sources under `apps/api`, `packages` and `tools` are never edited while a backend run is in progress, a comment included, nor `apps/web` during a UI run.
- A process list shows the fork's RPC URL with its key (`--fork-url`): never paste one.

Hazards: the same figure written in more than one place.
None of these is fixed here.

- Port 8899: home the `RPC_PORT` default in `tools/localnet/src/cli.ts`; copies `rpcUrl` in `tools/stack/src/stand-ins.ts` and `RPC_URL` in `apps/api/wrangler.jsonc`.
- Port 8797: home the `TURBO_PORT` default in `tools/stack/src/stand-ins.ts`; copies `TURBO_UPLOAD_URL`, `TURBO_PAYMENT_URL` and `ARWEAVE_GATEWAY_URL` in the top-level `vars` of `apps/api/wrangler.jsonc`.
- Port 8798: home the `MARKET_PORT` default in `tools/stack/src/stand-ins.ts`; copy `JUPITER_API_URL` in `apps/api/wrangler.jsonc`.
- Port 8791: home the `dev` script in `apps/api/package.json`; copies `PUBLIC_API_URL` in the top-level `vars` of `apps/api/wrangler.jsonc` and `API_URL` in `apps/web/src/lib/api.ts`.
- Port 3100: home the `dev` script in `apps/web/package.json`; copies `WEB_ORIGIN` in the top-level `vars` of `apps/api/wrangler.jsonc`, `siteOrigin` in `apps/web/src/lib/origin.ts` and `LOCAL_WEB_URL` in `tools/localnet/src/index.ts`, which `tests/backend/src/local-chain.test.ts` holds to the wrangler file's.
- Port 5442: home `docker-compose.yml`; copy `localConnectionString` in `apps/api/wrangler.jsonc`.
- Port 8796: home `PORT` in `tools/stack/src/evm-fork.ts`; restated in `docs/agents/run-and-test.md`.
- Every dev port is restated in `docs/agents/run-and-test.md` and the project's instructions file, and 8793 and 3101 exist in `docs/agents/traps/dev-stacks.md` alone.
- The fork block 120,800,000: `FORK_BLOCK` in `tools/stack/src/evm.ts`, in `contracts/test/fork/ForkBase.sol`, in `contracts/test/fork/ForkDeploymentGate.t.sol` and in `spike/evm-robinhood-fork/test/Base.t.sol`, and four cache keys in `.github/workflows/ci.yml` (the `key` and the two `restore-keys` that start `backend-fork-4663-120800000` in the `share` job, and the `key` `contracts-fork-4663-120800000` in the `foundry` job).
- The fork's deployment settings in `tools/stack/src/evm.ts` (tick spacing, fee and tier shares, Opening Fee, Tax Vault pieces, Reference Price, start tick, multiple, Referrer Fee cap, hook flags) repeat `contracts/test/utils/StokerTestBase.sol`.
- The program ids: home `DEVNET` in `packages/chain/src/programs.ts`; copies in the fixture file names, the `solana program dump` loop of `tools/localnet/refresh-fixtures.sh`, `LAUNCHLAB_PROGRAM`, `CPMM_PROGRAM` and `LOCK_PROGRAM` in both the top-level `vars` and `env.devnet.vars` of `apps/api/wrangler.jsonc`, `LAUNCHLAB` and `CPMM` in `tests/ui/src/graduation.spec.ts`, which fail loudly if they drift, and `forbidden` in `tests/ui/src/flows.spec.ts`, "no DEX's SDK, no Anchor and no chain package ships to the browser", where a drifted id matches nothing and the test still passes.
- The local prices: home `LOCAL_QUOTE_PRICES_USD` in `tools/localnet/src/index.ts`; the route pools' reserves follow it since #34 (a pool already opened on a running chain keeps what it was opened with); the comment above `QUOTES` in `tests/ui/src/fixtures.ts` and the header comment of `tests/backend/src/pay-with-sol.test.ts` ("seeds it at SOL = 150 USDC") restate them.
- The route pools' addresses: derived in `tools/localnet/src/routes.ts`, and written out as the dev API's default `SOL_ROUTE_POOLS` in `apps/api/wrangler.jsonc`.
- The 85 SOL Graduation Target of development: the `GRADUATION_TARGET_SOL` default in `tools/localnet/src/cli.ts` and `GRADUATION_TARGET_LAMPORTS` in the top-level `vars` of `apps/api/wrangler.jsonc`.
- The cron strings: the API's top-level `triggers` in `apps/api/wrangler.jsonc`, copied as the constants `QUOTE_REGISTRY_CRON`, `GRADUATION_WATCH_CRON`, `FEE_COLLECTOR_CRON`, `REWARD_ROUNDS_CRON` and `BURN_CRON` in `tools/stack/src/index.ts`.
- The Postgres image `postgres:17-alpine`: `docker-compose.yml`, `startPostgres` in `tools/stack/src/index.ts` and `.github/workflows/ci.yml` (the `postgres` service of the `share` job).
- The taxed quote's 1%: home `TAXED_QUOTE_FEE_BPS`; `tests/backend/src/labels.test.ts` asserts the words "withholds 1%" beside importing the constant.
- The EVM fork's readiness wait of two minutes: `tools/stack/src/index.ts` (`startEvmFork`, 120,000 ms) and `tools/stack/src/evm-fork.ts` (400 tries of 300 ms).
- The test-stack figures restated in ADR 0012, 0013 and 0015 and in `docs/agents/traps/backend-tests.md`.

## History

- 2026-12-10, issue #16: `startMeteoraApi` hands back the API's operations wallet; the stack sets `INDEXER_POLL_SECONDS` to a day; `rawTransaction` asks the node for transactions up to version 1, as the Indexer does (`tests/backend/src/meteora-indexer.test.ts`).
- 2026-12-10, issue #10: `tests/backend/src/meteora.ts`, a second API whose new launches go to Meteora, on the suite's chain, with a database and an operations wallet of its own, for a file that launches there (`tests/backend/src/meteora-tracer.test.ts`).

Dates and titles are from `git log` on `tools/localnet`, `tools/stack` and the workflow; a commit with no pull request is named by its hash.

- 2026-09-27, commit 813f007f: the local chain with Raydium's devnet programs from fixtures, the API Worker and the black-box backend tests.
- 2026-09-27, commit 56c4ff6b: the shared test stack (`tools/stack`) with the web app.
- 2026-09-27, commit 07ff951f: browser E2E tests with a Wallet Standard test wallet.
- 2026-09-27, commit 65620383: each local chain takes its own free ports and checks the chain answering is its own.
- 2026-09-27, commit f2f10131: non-SOL Quote Assets on the local chain (the quote fixtures, the planted GlobalConfigs).
- 2026-09-27, commit 26e2b817: `migrateCurve` and the crank.
- 2026-09-27, commit 41bb35fa: the alert sink and `STACK_LOG_DIR`.
- 2026-09-28, commits 11ba7446 and 86d2e03f: the SOL route pools and their accounts in the Platform Lookup Table.
- 2026-09-28, commit af3d90c3: the Surfpool runtime and `LOCALNET_RUNTIME`, `STACK_DATABASE_URL`, `TAXQ`, and CI's `backend` job on Surfpool.
- 2026-10-01, stoker#36: the Helius stand-in and the local stand-in for Jupiter's list (`LOCAL_QUOTE_TOKEN_LIST`, stoker#11).
- 2026-10-03, stoker#58 (stoker#44, ADR 0008): the Turbo and gateway stand-in.
- 2026-10-08, stoker#87: a start removes the containers and databases of dead runs.
- 2026-10-10, stoker#92 (stoker#37): mainnet's whole quote set on the development chain, `tools/localnet/src/snapshot.ts`, the market stand-in and `pnpm stand-ins`.
- 2026-10-14, stoker#100 (stoker#23): the market stand-in keeps Jupiter's window and refuses its first price request.
- 2026-10-25, stoker#117: the local PlatformConfig names mainnet's CPMM config index 11 (owner, 2026-10-25).
- 2026-11-02, stoker#164: a start with the web removes dead runs' build folders.
- 2026-11-09, stoker#180 (stoker#160, ADR 0018): the twitterapi.io stand-in.
- 2026-11-13, stoker#204 (stoker#201): the stack's database belongs to the plain role `launchpad_stack`.
- 2026-11-25, stoker#272 (stoker#252): the EVM side, a fork of Robinhood Chain with our contracts deployed, and the dev fork.
- 2026-11-27, stoker#281 (stoker#279): the RPC stand-in, and the fork without past blocks' states on disk.
- 2026-11-27, stoker#284 (stoker#282): the unlucky Quote Asset.
- 2026-11-28, stoker#304 (stoker#302): `evmDeployment` on `startStack`.
- 2026-12-08, stoker#326 (stoker#320): the RPC stand-in's `headLagBlocks` and a result of its own.
- 2026-12-10, #25: this record written, describing the code as copied from stoker at 2a3ec870; nothing changed.
- 2026-12-10, issue #35: CI runs the backend suite in five shares, each on a stack of its own; the stack itself is unchanged (`docs/features/ci.md`).
- 2026-12-10, #34: Surfpool takes a chosen port, so `pnpm localnet` runs on it; the local PlatformConfig names the dev web's port 3100, not another project's 3000; the SOL route pools' reserves are worked out from `LOCAL_QUOTE_PRICES_USD`; `tests/backend/src/local-chain.test.ts`.
- 2026-12-10, #52: the Solana RPC stand-in, for the Reward Engine's tests of a failed payout, a failed sale, a paused pool and two payouts on one blockhash.
- 2026-12-10, issue #13: `startMeteoraApi` takes settings of its own for its API, and `tests/backend/src/meteora-lock.test.ts` uses them to shorten a Creator Lock's day.
- 2026-12-10, #61: Surfpool's start is made again when it loses one of its two ports ("Address already in use", seen once in CI); the start that never returns when the port is lost earlier is #68, open.
- 2026-12-10, #39: the stack gives its API a limiter's salt; `tests/backend/src/database.ts` (`ownDatabase`) makes a test a database of its own on the stack's server, for what must not reach the suite's (a Ledger entry nothing can take back, a migration as another role).
- 2026-12-17, #82: a chain on the default validator that does not run one of Meteora's programs starts on Surfpool instead; `Localnet` says which runtime it is on.
- 2026-12-10, #11: the local chain plants Meteora's token badges and seeds DAMM v2 pools of SOL against USDC and JTO; the Jupiter stand-in answers `/tokens/v2/tag?query=verified`; a stack sets `QUOTE_PRICE_MAX_AGE_SECONDS` to a day; `tests/backend/src/priceStandIn.ts`.
- 2026-12-17, issue #18: `startStack` takes `launchVenue`, and the UI suite's stack launches on Meteora; `graduate` in the UI fixtures runs the graduation watch; `swapThroughMeteoraSolRoute` in `tools/localnet/src/routes.ts` moves a DAMM v2 SOL route's price; the seed sells its sold-out coin after the watch's one run, so it stays graduating for the shots. `startLocalnet` falls back to Surfpool where the validator cannot run a program (#82).
- 2026-12-17, #89: `TEST_CHAIN_LAG_SECONDS` runs the suite on a chain behind the wall clock, as Surfpool's is after an hour on the Mac; the Solana RPC stand-in's `clock`; `chainTime` and `chainTimePasses` in `tests/backend/src/client.ts`, which a test waits a window or a threshold out on, and `versionInForce`, which keeps a file that announces several versions from waiting the lag out for each; `startApi` starts again when its port was taken ("Address already in use", once in CI).
