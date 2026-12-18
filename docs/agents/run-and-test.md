# Run and test

How to run the stack, the jobs, the suites and the devnet rehearsal, in full.
Moved out of `CLAUDE.md` on 2026-11-12 so it is read on demand; the index `CLAUDE.md` kept followed on 2026-12-10 (#58) and opens this file, and `CLAUDE.md` points here.
The text is the original's, one sentence a line.

## In short

What `CLAUDE.md` carried until 2026-12-10, moved here whole when that file was brought under 18,000 bytes (#58); each line is said in full further down.

- Dev: `docker compose up -d` (Postgres on 5442), `pnpm localnet` (chain on 8899, writes `tools/localnet/.ledger/state.json`), `pnpm stand-ins` (8797 and 8798), the API with `pnpm exec wrangler dev --port 8791 --test-scheduled` and its `--var`s from `state.json`, the web with `pnpm dev` (3100).
  One `curl localhost:8791/__scheduled` before anything can launch.
- The UI suite and any web build need TradingView's library, fetched with `GITHUB_TOKEN`, `GH_TOKEN` or the signed-in `gh` (ADR 0017).
- Without Docker: `STACK_DATABASE_URL=postgres://user:pass@host:port/postgres`; `STACK_LOG_DIR` keeps each process's log.
- Deploys: none yet (`CLAUDE.md`, Hard rules); "The devnet rehearsal" below and `traps/deploy-ops.md` describe stoker's rehearsal, which is never redeployed from here.

## The dev stack

- Dev: `docker compose up -d` (Postgres on 5442), `pnpm localnet` (chain on 8899, writes `tools/localnet/.ledger/state.json`; quotes mainnet's whole set of Quote Assets from the snapshot in `tools/localnet/fixtures/mainnet` (605 on 2026-10-10; `pnpm --filter @launchpad/localnet snapshot` with a mainnet `RPC_URL` and `JUPITER_API_KEY` retakes it, `LOCALNET_QUOTES=cases` gives the tests' six instead); without `solana-test-validator` on the `PATH`, or with `LOCALNET_RUNTIME=surfpool`, it runs on Surfpool, on the same port, #34), `pnpm stand-ins` (the Turbo and gateway stand-in on 8797, where the dev API's `TURBO_*_URL` and `ARWEAVE_GATEWAY_URL` point, without which every prepare still works but no upload lands; and the Jupiter stand-in on 8798, `JUPITER_API_URL`, which prices, tags and gives logos to the snapshot's assets as Jupiter did on the day, without which nothing is launchable), `apps/api`: `pnpm exec wrangler dev --port 8791 --test-scheduled --var PLATFORM_LOOKUP_TABLE:<lookupTable from state.json>` with `MINT_KEY_SECRET` and `ANON_RATE_LIMIT_SALT` (32+ random characters each; the API answers 500 everywhere without either) in `apps/api/.dev.vars`, `apps/web`: `pnpm dev` (3100).
  Migrate the dev DB with `runMigrations("<url>", { throwaway: true })` from `@launchpad/db/migrate`: its only user is the container's superuser, which the migrations refuse without that setting (#39).
- Scheduled jobs: `wrangler dev --test-scheduled` runs them on `GET /__scheduled?cron=<cron>`: `*+*+*+*+*` is the graduation watch, `*/5+*+*+*+*` the Quote Registry refresh, `15+*+*+*+*` the Fee Collector, then the Creator Forward, then the volume rebates, `*/10+*+*+*+*` the Reward Engine, `45+*+*+*+*` the Burn, and a bare `GET /__scheduled` runs all five.
  The Fee Collector sweeps only with `TREASURY_WALLET` set (required on mainnet).
  The dev API's `OPERATIONS_KEY` (in `apps/api/.dev.vars`) is the local operations key, which pays for launch configs and Graduations: the local chain gives that wallet its SOL at bootstrap.

## Meteora's programs on the local chain

- Every local chain (`pnpm localnet`, both suites' stacks, CI's) carries DBC (`dbcij3LW...`), DAMM v2 (`cpamdpZC...`) and the Locker (`LocpQguc...`) as devnet runs them, beside Metaplex's from the fixtures (ADR 0031; the record is `docs/features/local-chain-meteora-programs.md`).
  They are never in git: the chain fetches them from devnet when it starts, into the ignored `tools/localnet/.cache/meteora` (three `.so` files, 4.2 MB, and `cache.json` with each program's deployment slot and hash), and `pnpm lint` fails when git holds one (`scripts/meteora-binaries.mjs`).
  The list of what is fetched is `tools/localnet/meteora.json`: the three programs, DAMM v2's customizable migration config (`A8gMrEPJ...`, cloned), and DBC's pool authority (`FhVo3mqL...`, given 100 SOL, since it fronts a graduated pool's rent and `migration_damm_v2` fails when it holds none).
- A first start in a checkout needs devnet: about a second and three downloads on the public RPC.
  Every later start asks devnet only when each program was last deployed (one small request, under a second) and downloads a program again when devnet redeployed it, saying so in one line (`local chain: fetched from devnet ...`).
  With devnet out of reach a warm cache starts the chain and says `devnet could not be reached ...; starting on Meteora's programs as cached on <date>`; a cold cache stops it with the reason.
- `LOCALNET_DEVNET_RPC_URL` names another devnet RPC (a provider's URL carries a key: the environment only, and only its host is ever printed); an RPC of another cluster is refused by its genesis hash.
  `LOCALNET_PROGRAM_CACHE` moves the cache, for one cache shared by every worktree.
- When devnet redeploys a program nothing is to be done by hand: the next start of any chain fetches it.
  If a suite fails right after such a line, the program changed under the code, on devnet as on the local chain: read Meteora's changelog and the knowledge base, move the SDK and the code, and if DBC now stores a config differently record `tests/backend/src/fixtures/dbc-standard-config.json` again from a config made on the new program.
  The cache holds one version, so the old program cannot be brought back; CI has no cache at all, and each of its five shares fetches on every run.
- Devnet's programs can move ahead of the validator a machine has (#82, 2026-12-17: DAMM v2 redeployed as SBPF v3, which `solana-test-validator` 2.2.20 loads and will not run).
  A chain started without `LOCALNET_RUNTIME` finds that out at its start and runs on Surfpool instead, saying so in one line; with `LOCALNET_RUNTIME=solana-test-validator` it fails with the reason, and a newer Agave brings the validator back.
- The programs run the same on both runtimes: the spike's whole flow (46 transactions: configs, launches, trades, the tax, `create_locker`, `migration_damm_v2`, additions to a locked position) passed on `solana-test-validator` and on Surfpool on 2026-12-10 (#8).
  Surfpool can also take a program as bytes in memory (`deploy` with `soBytes`), so it needs no file at all; the cache is kept because it is what starts a chain offline.

## Launching and graduating on the dev stack

- A coin launches on a DBC config of its Quote Asset, launch options and Graduation Target, which the operations wallet makes the first time one is asked for (`docs/features/config-registry.md`).
  One `curl 'localhost:<port>/__scheduled?cron=*/5+*+*+*+*'` fills the Quote Registry before anything can launch.
- A sold-out curve is graduated by the graduation watch, the every-minute Cron Trigger: `curl 'localhost:<port>/__scheduled?cron=*+*+*+*+*'` runs it now.
  The operations wallet pays, so it needs SOL; the local chain's has it from bootstrap.
- In both suites a coin graduates when a test runs the graduation watch, or when the test plays somebody else's keeper (`migrateCurve` in `tools/localnet`).
- A backend test file that needs figures no other file moves, or settings of its own, starts an API for itself with `startMeteoraApi()` (`tests/backend/src/meteora.ts`) and runs its steps inside `api.on(...)`, which points the helpers of `tests/backend/src/client.ts` at it.
  It takes settings for that API: `startMeteoraApi({ CREATOR_LOCK_DAY_SECONDS: "6" })` makes a day of a Creator Lock's cliff last six seconds, so a seven-day lock is released 43 seconds after its curve sells out (#13).
  `startMeteoraApi({ GRADUATION_KEEPER: "off", INDEXER_POLL_SECONDS: "1" })` stops that API's keeper and brings its Indexer's poll round every second (#16).
  It adds about twenty seconds and one more `wrangler dev` to the file; the chain and the stand-ins are the suite's, the database, the operations wallet and the treasury its own.

## The suites

- Unit tests: `pnpm test:chain` (#9) runs `packages/chain`'s own tests, the Meteora venue against the spike's saved devnet transactions: about two seconds, no chain, no database, no network, and CI's `check` job runs it after the lint and the typecheck.
  Its fixtures were fetched once and are committed (`packages/chain/test/fixtures/`).
  `pnpm --filter @launchpad/chain fixtures` fetches a transaction newly added to `transactions.ts`; `RECORD_FIXTURES=1 pnpm test:chain` re-makes the recorded RPC answers under `rpc/` (after an SDK upgrade, or when a test asks devnet something new); `pnpm --filter @launchpad/chain exec tsx test/fixtures/simulate-configs.ts` asks devnet's deployed DBC about every launch option again.
  All three read the public devnet RPC, send nothing and use no key; none is run by a test or by CI.
- Tests: `pnpm test:backend` and `pnpm test:ui`, each on its own throwaway stack; the chain takes a free block of ports, so checkouts and agents can run suites side by side (`TEST_RPC_PORT` pins it).
  `pnpm lint`, `pnpm typecheck`; CI runs both plus the backend suite, in five shares ("CI", below).
  The lint is `scripts/lint.mjs` (#58; the record is `docs/features/lint.md`): eslint, then every check of the repository, each a file; all of them run, and every failure is named at the end.
  No file lists the checks, this one included: `pnpm lint --list` prints each with what it holds, and `pnpm lint <name>` runs one alone (`pnpm lint claude-md-size`).
  A new check is a new file in `scripts/checks/`; the `lint` line of the root `package.json` is never edited again, and a check holds it to that.
  `CLAUDE.md`'s size is checked as the file would stand on `main` after a merge, so that check fetches `origin/main`: run `pnpm lint claude-md-size` just before a squash to know that what landed a moment ago leaves room.
  Without docker, `STACK_DATABASE_URL=postgres://user:pass@host:port/postgres` makes the stack create a throwaway database on that server instead (the user a superuser, since the stack gives each database to a plain owner role, `launchpad_stack`, that the migrations and the API use, #201; the Hyperdrive binding refuses a URL without a password); `STACK_LOG_DIR` keeps each process's log.
  The backend suite takes about eight minutes on Surfpool.
  `TEST_CHAIN_LAG_SECONDS=60 pnpm test:backend` runs the suite on a chain whose clock is that far behind the wall clock, as Surfpool's is late in a long run on the Mac (#89); it needs the chain on Surfpool, and takes files like any run.
  `UNITS_REPORT=<file> pnpm test:backend` also writes, as the suite ends, what every kind of transaction used of its compute-unit limit (`tests/backend/src/units.ts`, #282): run it after Meteora upgrades a program or a builder gains an instruction, and read `docs/agents/traps/chain.md` before sizing a limit from it.
  The UI suite needs TradingView's library (ADR 0017): its stack fetches it with `GITHUB_TOKEN`, `GH_TOKEN` or the signed-in `gh`, so a session without access to the private `tradingview/charting_library` can run lint, typecheck and the backend suite but not the UI suite or a web build.
- Never edit `apps/api`, `packages/*` or `tools/*` sources while a backend run is in progress: `wrangler dev` hot-reloads the API mid-run and the results are meaningless.
  Tests, web and docs are safe to edit meanwhile.
  During a UI run `apps/web` is not safe either: `next dev` hot-reloads it, and one web edit that named a contract field not yet in `packages/contract` broke every page for the rest of the run (2026-10-07).
  Finish the whole change, typecheck, then run.
- UI baselines live in `tests/ui/screenshots/<platform>/`, and only `darwin` exists, so cloud (Linux) sessions can't run the visual projects and a Mac session re-baselines their PRs; after an intended UI change, run `pnpm test:ui --update-snapshots=changed` (`all` rewrites matching baselines with byte-different PNGs) and look at every changed image before committing.
  To review a hundred of them, diff each against `git show HEAD:<path>` with the rows below the header band and above the footer band aligned separately, and eyeball only the rows between: a plain top-aligned diff marks every row below a height change (156 images reviewed that way for #85).
- Port 8787 and 3000 belong to other projects on this machine; ours are 3100, 8791, 8796 (the dev fork of Robinhood Chain, below), 8797, 8798, 8899, 5442.

## A page with data

- To see a page with data on a running dev or worktree stack (the owner's database is empty), a short `.mts` script inside `tests/ui` that copies the fixtures' thin helpers (airdrop, `POST /v1/launches/prepare` with `tests/ui/fixtures/coin.png`, `POST /v1/trades/prepare`, sign, send, `POST /v1/transactions/:signature`) against that stack's URLs, run with `pnpm exec tsx` from `tests/ui` and deleted after: a file in the scratchpad cannot resolve the packages, `.ts` is transformed as CJS and refuses top-level await, and a sell must stay under what the trader holds (2026-10-10).

## The EVM side of the stack (#252)

- With `ROBINHOOD_RPC_URL` in the environment (an archive endpoint, Alchemy's free tier in the owner's global env), every stack also forks Robinhood Chain under anvil at L2 block 120,800,000 on a free port, with our contracts deployed, and the API indexes it; without it, or with `STACK_EVM=off`, the stack is Solana's alone and the EVM tests skip by name.
  From a worktree: `direnv exec "/Volumes/Farhan/Work Folder/Dev/AI/stoker-meteora" sh -c 'cd tests/backend && caffeinate -i pnpm exec vitest run'` (or `pnpm test:backend` inside the same `sh -c`).
  The URL carries a key: the stack takes it out of every log it keeps, and the API and the tests are given only the fork's local URL.
  The block is pinned, so Foundry caches what the fork reads under `~/.foundry/cache/rpc/`; a later start reads the remote only for state it has not seen, which keeps the free tier, shared with the contract lanes, nearly untouched.
- `tests/backend/src/evm-rewards.test.ts` starts a stack of its own, since it moves its fork's clock past the Round Delay; run it alone with `vitest run src/evm-rewards.test.ts` inside the same `direnv exec ... sh -c`.
- A dev fork: `direnv exec "/Volumes/Farhan/Work Folder/Dev/AI/stoker-meteora" pnpm --filter @launchpad/stack evm-fork` starts it on port 8796 with our contracts deployed and prints `EVM_DEPLOYMENTS` and `ROBINHOOD_RPC_URL` to pass the dev API as `--var`s; its Indexer runs on the every-minute cron (`GET /__scheduled`) or `POST /v1/operator/jobs/indexer`.
- The EVM jobs (#254) run only where `EVM_DEPLOYMENTS` is set, each after Solana's on its cron and by hand at `POST /v1/operator/jobs/<job>`: `evm-quotes` on the Quote Registry's (each chain's native asset priced in SOL through its twin on Solana), `keeper` on the ten-minute one (the Destinations' `applyEarnings`, the Payout Calls, the Tax Vault's `addSupport` and `burn`), and `evm-ladder` and `evm-rebates` on the Fee Collector's.
  `evm-rewards` (#255) follows `keeper` on the ten-minute cron: the Holding Checks from the indexed balances, then each round's Round Root posted by the round key; the Keeper pays it after the Distributor's Round Delay (read from the chain), and the Indexer checks every posted root.
  The stack's fork appoints anvil's accounts 1 to 3 as the round key, the ladder key and the Keeper, deploys the three Creator Earnings Destinations, and gives the API `ROBINHOOD_KEEPER_KEY`, `ROBINHOOD_LADDER_KEY` and, since #255, `ROBINHOOD_ROUND_KEY`; a deployment without them runs its jobs as far as they go without a key and says so in each run's summary.
  On the stack ETH's twin is priced at $3,000 against SOL's $150, so an ETH is worth 20 SOL; Stock Tokens have no twin and no price yet.
- The site on an EVM chain in dev (#253): give the dev API the fork's two variables, then start the web with `NEXT_PUBLIC_PREVIEW_CHAINS=robinhood` and open any page once with `?chains=preview` (a cookie; `?chains=live` clears it), or with `NEXT_PUBLIC_CHAINS=solana,robinhood` to show the chain to every browser.
  Unset, the site is Solana's alone, which is how every deployment runs until #257.
  The test stacks start the web with the fork's chain as a preview chain, so every existing flow and baseline sees Solana alone and only `evmChain.spec.ts` sets the cookie.
  The fork makes a block only when a transaction is sent, so in dev mine past the finality depth after a launch or a trade (25 blocks on Robinhood Chain: `cast rpc anvil_mine 0x19 --rpc-url http://127.0.0.1:8796`) or the report of the transaction stays `pending`.
- The EVM Indexer (#279) reads to the chain's finality depth (25 blocks on Robinhood Chain, about two and a half seconds) and reads the last 25 blocks of its previous run again, since a node behind the head answers a short range without an error.
  It asks `eth_getLogs` for the deployment's `logBlockRange` (the profile's 10 when unset, Alchemy's free-tier limit), which is a ceiling: a refused range halves it, twenty ranges read cleanly double it again up to the setting, and a changed setting forgets what `chain_cursors` remembered.
  A rate limit (HTTP 429 after the client's two retries) ends the run where it is and never narrows the range.
  A run's budget is `maxRunSeconds` (40) and `maxRequestsPerRun` (2,000 RPC requests, a fifth of the 10,000 subrequests one invocation of the Worker may make), checked between ranges and between blocks, so the cursor is saved inside a range and the next minute's run goes on from that block.
  The stack's deployment sets 2,000 for anvil; a test that wants a block read mines the finality depth first (`runIndexer` in `tests/backend/src/evm.ts`).
- A transaction the Indexer cannot write stops the run, which fails and reads it again on its next runs; it is set aside after `retryRuns` (3) when it can never be written (the node says revert with code 3 or revert data, the decoder refuses it, Postgres refuses the data) and after `retryRunsUnclear` (60) when the failure may be the provider's (`-32603`, a timeout), never on the first.
  The rows are `indexer_failures`; the chain has one `indexer_skipped` alert with the count; `GET /v1/operator/indexer/failures?chain=` lists them, and `POST /v1/operator/indexer/replay` with `{"chain", "transaction"}` or `{"chain", "fromBlock", "toBlock"}` writes them again and resolves the alert when none is left.
  A transaction that failed while its block was read again is behind the cursor, so the next runs read it by its hash before they scan.
  A replay holds the Indexer's lease and answers 409 while a run has it: ask again when the run has ended.
- The stand-in RPC (`startRpcStandIn` in `tools/stack/src/rpc.ts`) sits in front of a fork and answers as a provider on a bad day: `behaviour.maxLogRange` refuses wider `eth_getLogs` as Alchemy's free tier does (HTTP 400, `-32600`, its wording), `behaviour.lagBlocks` answers logs as a node that many blocks behind, `behaviour.delayMs` adds latency, and `fail({ method, data, to, times, fault })` answers a JSON-RPC error (`-32603`) or an HTTP status (429, 503) to the calls it matches; `logRanges` and `calls` record what was asked.
  A test starts it in its own process with a second API on the suite's database (`evm-provider.test.ts`); over HTTP it takes `POST /stand-in/behaviour` and `/stand-in/reset` and answers `GET /stand-in/state`.
- After each run the Indexer also looks for other pools holding our coins (#256, `apps/api/src/evm/outside.ts`): one more `eth_getLogs` a range for every pool created on the chain's Uniswap v2, v3 and v4 venues, and one or two for their swaps once any is found, behind the Indexer's own cursor.
  On the free tier that is about twice the Indexer's `eth_getLogs` while it catches up; the owner's choice of an RPC tier (#279) should count it.
- `evm-site.test.ts` (#256) moves the fork's clock forward (an hour for a Graduation Hold, then a Creator Lock's cliff and half its release, about two and a half weeks): files run one after another, and no later file reads a time from before it; a test that needs a coin's clock fresh launches its own coin.
- The ABIs and the bytecode in `packages/evm/src/generated/` come from the contracts' build: after a contract change, `forge build` in `contracts/` (a clean build of everything takes about five minutes), then `node packages/evm/scripts/artifacts.mjs`, and commit the result; CI's `foundry` job, whose verdict is `contracts`, runs it with `--check`.
  A contract slice that changes an event changes what the Indexer reads: rerun the backend suite with the fork after regenerating.

## The EVM contracts

- `contracts/` is a Foundry workspace of its own (#241): `./script/deps.sh`, then `forge test --no-match-path 'test/fork/**'` with no RPC, and `forge test --match-path 'test/fork/**'` with `ROBINHOOD_RPC_URL`, an archive endpoint (from a worktree, through `direnv exec "/Volumes/Farhan/Work Folder/Dev/AI/stoker-meteora" sh -c '...'`).
  It touches no stack, no port and no suite of the site, so it runs beside anything; its gotchas are at the end of `contracts/README.md`.
  CI's `foundry` job runs the fork tests only where the repository has the `ROBINHOOD_RPC_URL` secret, which only the owner can set.

## The devnet rehearsal

This project's own rehearsal (#20, from 2026-12-18): the Workers `stoker-meteora-api-devnet` and `stoker-meteora-web-devnet` on workers.dev, the bucket `stoker-meteora-metadata-devnet`, and the database of `docs/features/devnet-database.md`.

- The order is the database, the API, the web: `ops/devnet-db/devnet-db migrate`, then `pnpm exec wrangler deploy --env devnet` in `apps/api`, then the web's build and deploy with `NEXT_PUBLIC_API_URL` set to the API's workers.dev address.
- The secrets are the owner's to set, once and after any change: `direnv exec . ops/devnet-secrets` (`--check` sets nothing).
- Its keys are in the main checkout's ignored `.keys/devnet/`, made here; a worktree has none.
- `ops/devnet-db/devnet-db status` first when the site answers 500: the database is on the owner's Mac.

What follows describes stoker's rehearsal as copied on 2026-12-09, for reference only.
Nothing is deployed from this repository to those Workers or domains (`CLAUDE.md`, "Hard rules"), and its wrangler files no longer name them.

- Devnet rehearsal (`env.devnet` in both `wrangler.jsonc` files): `pnpm exec wrangler deploy --env devnet` in `apps/api`; in `apps/web`, `NEXT_PUBLIC_API_URL=https://api-devnet.stoker.markets pnpm exec opennextjs-cloudflare build` (its `pnpm run build` fetches TradingView's library first with the `gh` token, ADR 0017; an API from before #126 ignores the candles' `before` and `limit`, and the datafeed then shows its latest 500 candles alone), then `... deploy --env devnet` (plus `NEXT_PUBLIC_JUPITER_REFERRAL=<the owner's referral account>` once it exists, runbook section 13, so the landing's swap widget takes its fee; it swaps on mainnet whatever cluster the API is on).
  Since 2026-10-14 the rehearsal answers on `devnet.stoker.markets` and `api-devnet.stoker.markets` (the Helius devnet webhook points at the latter) and mainnet's `stoker-api` holds `api.stoker.markets`; since 2026-10-15 the devnet web Worker also holds `stoker.markets` (#104, with the `ClusterNotice` banner), so item 10 starts by removing the apex from `env.devnet` and redeploying devnet, or wrangler asks to move the domain.
  A resolver asked for a hostname before its custom domain existed caches the miss for a while: check with `dig @1.1.1.1` or `curl --resolve`.
  The web is a pure client, so the API goes first, and the devnet database before it when a migration is pending (Supabase `stoker-devnet`, London, the owner's password: hand them one `!` command through the session pooler); `main`'s contract rejected the 2026-10-04 API on every page, which is why a web-only upload, on Cloudflare or anywhere else, cannot work (Vercel and Netlify were asked about and declined for that reason).
  `CI=1` keeps wrangler from prompting about the custom domain; the Cloudflare token lists deployments and secrets but cannot `hyperdrive get`, so find a database with `supabase projects list`.
  Mainnet is `env.production` in both files.
  `--var NAME:value` on the API deploy overrides one setting for a temporary deploy (a 0.5 SOL `GRADUATION_TARGET_LAMPORTS` to rehearse a Graduation; run the Quote Registry job after any change to it, since the registry offers each asset's target).
  The rehearsal's keypairs, its database password and its operator token are files in stoker's own key folder on the owner's Mac, never in a repository and never used from this one (`CLAUDE.md`, "Hard rules"); of mainnet's, only the database password, the operator token, the webhook id and secret, `mint-key-secret` remain there (the three wallet keypairs were deleted after the Worker secrets were set and live on paper and in a Phantom wallet; `platform-token.json` was stored on the mainnet API and deleted on 2026-10-24, so the production database holds the STOKER mint key's only copy; `OPERATIONS_KEY` can never be re-put from a file, so never delete the `stoker-api` Worker).
  The owner's shared API keys are in `~/.config/env/global.env`, loaded by direnv through the project's `.envrc`; an agent's shell has not run direnv, so read one in a subshell (`set -a; source ~/.config/env/global.env; set +a`) and never print a value.
  That token reads the zone's settings (`always_use_https` was off on 2026-10-08, a #23 item) but not its DNS.

## CI

The record is `docs/features/ci.md`; this is what a session needs day to day.

- Wait for three names on a pull request's head, as before: `check`, `backend` and `contracts`.
  `gh pr checks` lists more lines than those: `scope` (what the push must run), `share (1)` to `share (5)` (the backend suite, each share on a runner and a stack of its own) and `foundry` (the contracts).
  `backend` and `contracts` are the verdicts on the shares and on `foundry`: green when all passed or when none was due, red when one failed, was cancelled or never ran.
  GitHub lists a job only once the jobs it waits for have ended, so both names are absent from the list for most of a run: absent is pending.
- What runs: Markdown alone runs `check` alone, and the other two names turn green within a minute or two.
  Anything else runs every share.
  `foundry` runs only when the push changes `contracts/`, `packages/evm/`, the workflow or `scripts/ci-scope.mjs`, and on every push to `main`; a `share` or `foundry` line that reads `skipping` is not a fault.
- A newer push to a pull request cancels the run of the push before it.
- A share's log holds its files' results, and its summary on the run's page lists what each file took; `backend`'s summary has each share's time and the whole wait.
- One share by hand: `BACKEND_SHARE=2/5 pnpm test:backend`; `node scripts/backend-shares.mjs show` prints what each share holds.
  A failure in CI that the whole suite does not show on the Mac is first to be tried as its share.
- A new test file is in a share from its first push, dealt as a file of median time.
  The times the shares are dealt by are in `tests/backend/shares.json`; record them again when the shares have grown uneven: `gh run download <run id> --pattern 'backend-share-*' --dir <a folder>`, then `node scripts/backend-shares.mjs record <that folder>`.
- A share that stops at once with "the local chain cannot start ... devnet could not be reached" met devnet down or limiting its runner: run the failed job again (`gh run rerun <run id> --failed`).

## CI's one secret in this repository

CI runs with no secret here: without `ROBINHOOD_RPC_URL` the EVM fork tests skip by name, as on a fork's pull request (328 backend tests passed and 112 skipped on 2026-12-09).
The owner sets it only if the EVM side is ever changed here: `! gh secret set ROBINHOOD_RPC_URL -R imDev2023/stoker-meteora --body "<the archive URL stoker's CI holds>"`.

