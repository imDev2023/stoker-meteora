# stoker-meteora

Stoker (ticker STOKER, domain `stoker.markets`; the packages keep their `@launchpad/` scope) is an "open + trustless" asset-paired Solana launchpad.
This repository rebuilds its Solana side on Meteora (the Dynamic Bonding Curve, graduating into DAMM v2) in place of Raydium LaunchLab.
It is a copy of `imDev2023/stoker` at 2a3ec870, with its history, made on 2026-12-09 (owner) so the rebuild carries no risk to the original, which is almost ready and stays as it is.
Until the slices replace it, the code here is stoker's own, still on LaunchLab: a LaunchLab `PlatformConfig` plus a Cloudflare backend and a Next.js app, no custom on-chain program.
The EVM side (Uniswap v4 on Robinhood Chain, `contracts/`, `packages/evm`) is untouched unless a slice says so.

Issue and PR numbers: this repository's own start at #1.
Every other `#N` in this file's Settled section, in `docs/`, in the ADRs and in the code's comments is `imDev2023/stoker`'s (`gh issue view N -R imDev2023/stoker`); write a new reference to one as `stoker#N`.

## Read first

1. Issue #1 (`gh issue view 1`) - the map: why this exists, the order of work, and `## Next`.
2. `CONTEXT.md` - the domain glossary; use its terms in code, issues and UI copy.
3. `docs/adr/` - the decisions; `docs/agents/settled.md` opens with what each one holds.
4. `spike/meteora-dbc-devnet/README.md` - what DBC and DAMM v2 really do on devnet, with tx evidence and gotchas; `spike/launchlab-devnet/README.md` is the same for what they replace.
5. The Jupiter + Meteora knowledge base (the `jupiter-meteora` skill is its map): read it before searching the web, and write back what a session learns.
6. `docs/agents/` - this file's long form, read on demand: `code-map.md`, `run-and-test.md`, `settled.md`, `history.md` and `traps/`.
   They describe stoker as copied; read the file the Traps index below names before the work it covers.
7. Issue #7, this project's PRD; stoker's own (`stoker#5`, EVM `stoker#231`) are background.

### The frontier (2026-12-10)

- **Done:** setup (PR #4), the devnet spike (#2, PR #5, `spike/meteora-dbc-devnet/README.md`) and the owner's verdicts (#3, ADR 0031).
- **Running:** the PRD (#7), built by the relay (project `stoker-meteora`) in parallel lanes: its slices #8 to #19 and #21, the feature records of the product as it stands, #22 to #25, and the records' findings, #32 to #35.
  The map's `## Next` orders them and says which run now; `relay.py status stoker-meteora` shows the lanes.
- **Deployed:** nothing, and there is nothing to redeploy after a merge.
- **CI:** `check`, `backend` and `contracts` run on every push with no secret; the EVM fork tests skip without `ROBINHOOD_RPC_URL` (`docs/agents/run-and-test.md`).
- **The owner owes:** what the map lists under "Open questions for the operator", and #20.
- Check `gh pr list` and the relay's status before starting work, and push every working branch.

## Hard rules

- Nothing in `imDev2023/stoker` is changed by this work, and nothing here is deployed over its Workers (`stoker-api`, `stoker-api-devnet`, `stoker-web`, `stoker-web-devnet`), its domains (`stoker.markets` and every subdomain), its databases (both Hyperdrives, Supabase `stoker-mainnet`), its buckets or its on-chain accounts.
  `pnpm lint` fails when a wrangler file names one of them (`scripts/deploy-targets.mjs`).
- What this project may deploy to (2026-12-09, the owner's to overrule): devnet only, as the Workers `stoker-meteora-api-devnet` and `stoker-meteora-web-devnet` on workers.dev, the bucket `stoker-meteora-metadata-devnet`, and a Postgres of its own behind its own Hyperdrive, which does not exist yet.
  No custom domain and no mainnet target exist until the owner names them (#3); a mainnet transaction, a production deploy and a secret are always the owner's.
- No key is copied from stoker's folder, `~/.config/stoker/` or stoker's Workers: this project's keys are made here, in ignored folders.
- This repository is public.
  Nothing from stonkfun.xyz or from the private `imDev2023/Stoker-Markets-research` ever comes in, stonkfun.xyz is never fetched, and its copy is never pasted (`docs/agents/traps/research-legal.md`).
- Meteora: its SDKs (MIT) and the IDLs they ship are what the code is built from; its program source is under a non-commercial licence and is never copied in, and no binary of it is ever committed (`pnpm lint` fails on one).
- Never edit `apps/api`, `packages/*` or `tools/*` while a backend run is in progress, a comment included, nor `apps/web` during a UI run: the stack hot-reloads and the results are meaningless.
  Finish the whole change, typecheck, then run.
- Ports 8787, 3000 and 8792 belong to other projects or sessions; this code's are 3100, 8791, 8796, 8797, 8798, 8899 and 5442, and a worktree's own stack takes 8793 and 3101.
  They are also stoker's own: never stop, reload or migrate under a stack another folder started, and check a port is free before starting one (`docs/agents/traps/dev-stacks.md`).
- `TWITTERAPI_API_KEY` is never set from a session, and the mentions code is never removed (ADR 0018).
- `apps/web` never imports `@launchpad/chain`, a DEX's SDK or Anchor (ADR 0003); it is a pure client of the API.
- UI baselines exist for `darwin` only, so the UI suite never runs in CI or a cloud session.
  After an intended UI change run `pnpm test:ui --update-snapshots=changed`, look at every changed image, and prove it with a second, plain run.
- Force pushes are blocked for agents: merge `main` in, never rebase a pushed branch.
  Deleting a branch goes to the owner as one `!` line; `gh issue` and `gh pr` writes and `git worktree remove` are allowed.
- Devnet SOL is never asked of the owner: `devnet-airdrop <address> --target <SOL>` in the background.
- Every feature has a record under `docs/features/` (owner, 2026-12-10): a change that adds or changes one updates its record in the same PR, keeps its settings in one place and its code behind one module; the lint checks the records.
- The owner is asked before every paid call, each time.
- Say "coin", never "token", and use `CONTEXT.md`'s terms in code, issues and copy.

## Code map

The full map, with every file and endpoint, is `docs/agents/code-map.md`.

- `packages/chain` - LaunchLab and CPMM PDAs, instruction builders, trades, migration, the decoder; server-only; what the rebuild replaces first.
  The Meteora venue is its subpath `@launchpad/chain/meteora` (#9).
- `packages/db` - Drizzle schema and migrations (`pnpm --filter @launchpad/db generate`).
- `packages/contract` - the zod API contract shared by the API and every client.
- `packages/arweave` - ANS-104 data items and ArDrive Turbo's HTTP endpoints.
- `apps/api` - the Hono Worker: prepare endpoints, the Indexer, the read API, the operator view, and the Cron Trigger's five crons, which run sixteen jobs (`docs/agents/code-map.md`).
- `apps/api/src/venues` - the venue seam (`docs/features/venue-seam.md`): the API's one way to a coin's chain; lint-held.
- `apps/web` - Next.js 16 on OpenNext, a pure client of the API; read `apps/web/AGENTS.md` first.
- `tools/localnet` - the local chain with Raydium's devnet programs and Meteora's, fetched from devnet at start into an ignored cache (#8); `tools/stack` - the throwaway stack and its stand-ins; `tools/mainnet` - the go-live scripts.
- `tests/backend` - black-box tests over HTTP and the chain; `tests/ui` - Playwright E2E with a test wallet, plus pixel baselines at 1440 and 390, light and dark.

## Run and test

The long form is `docs/agents/run-and-test.md`.

- Dev: `docker compose up -d` (Postgres on 5442), `pnpm localnet` (chain on 8899, writes `tools/localnet/.ledger/state.json`), `pnpm stand-ins` (8797 and 8798), the API with `pnpm exec wrangler dev --port 8791 --test-scheduled` and its `--var`s from `state.json`, the web with `pnpm dev` (3100).
  One `curl localhost:8791/__scheduled` before anything can launch.
- Tests: `pnpm test:backend` (about eight minutes) and `pnpm test:ui`, each on its own throwaway stack; `pnpm test:chain` (unit, seconds); `pnpm lint` and `pnpm typecheck`.
  CI runs lint, typecheck and the backend suite on every push; run the suite a change touches locally and say so in the PR.
- The UI suite and any web build need TradingView's library, fetched with `GITHUB_TOKEN`, `GH_TOKEN` or the signed-in `gh` (ADR 0017).
- Without Docker: `STACK_DATABASE_URL=postgres://user:pass@host:port/postgres`; `STACK_LOG_DIR` keeps each process's log.
- Deploys: none yet (Hard rules); `docs/agents/run-and-test.md` and `traps/deploy-ops.md` describe stoker's rehearsal, which is never redeployed from here.
- `grep` is aliased to ugrep in this shell: use `/usr/bin/grep` in scripts.

## Settled (do not re-litigate)

One line each; read the full bullet in `docs/agents/settled.md` before building on a verdict.
These are stoker's verdicts as copied, and every `#N` here is stoker's.
The product's verdicts stand; a verdict about LaunchLab's own mechanics (GlobalConfigs, the migrate wallet, `initialize_with_token_2022`, the Creator Lock's vesting) describes the code being replaced.

Solana on Meteora (owner, 2026-12-09, ADR 0031; this repository's own, and they win over a LaunchLab verdict):

- The venue is DBC, graduating into DAMM v2, from Meteora's MIT SDKs; the launch shape is unchanged.
- Traders pay 1.00% and 1.25% as before; Meteora keeps 20%, so the platform collects 0.80% and 1.00%; no opening fee.
- The Creator Lock: standard coins only, in steps (5%, 10%, 20%; 7 or 30 days), a config each; none on taxed coins.
- Graduation is ours to send and pay for; the graduated liquidity is one locked position that every addition joins.
- Configs are lazy, never closed or changed; a stale target is a new config; anyone may launch on ours.
- The local chain fetches Meteora's programs from devnet at start, in CI too; none is ever committed.
- This project is `stoker.markets` and will replace the current site (owner, 2026-12-10).

Chain and launches:

- Slippage: LaunchLab checks `minimum_amount_out` against what reaches the wallet after the transfer fee, so quote from the wallet-side figure (6004 otherwise).
- A Reward Launch (#16) is `initialize_with_token_2022` with a transfer fee of 1% to 5%, locked after Graduation; rule group 0 is standard coins, group 1 Reward Launches.
- The launch shape (#166, ADR 0005): every new coin is 1 trillion at 6 decimals with 79.31% sold; 1B coins keep their own shape.
- The Creator Lock (ADR 0023, #186): LaunchLab holds up to a fifth of the supply for the Creator, out of the curve's sale, for at least seven days after Graduation; the rule carries ranges and the Indexer holds the shape.
- Copy Protection (ADR 0012): for seven days nobody else may launch a coin's name, ticker or image; afterwards a label names the original.
- Referral share fee (#21): capped by the GlobalConfig; every fee shown comes from the chain (`GET /v1/platform`), never a constant.
- Only Raydium's migrate wallet graduates a pool, and its crank does so within seconds.
- A new Quote Asset needs Raydium to create its GlobalConfig; only the Platform Token's is planned.
- Permanent metadata (ADR 0008, #44): Arweave data items signed at prepare time, posted through ArDrive Turbo; never Irys; R2 is the cache alone.

Fees and Creator Earnings:

- Creator Earnings (ADR 0009, #85): 1.00% Platform Fee and 0% Creator Fee on-chain, the Creator's share forwarded off-chain; nothing to claim; `/creator` is the wallet's own page.
- The Creator Ladder (ADR 0020, #188): 50%, 60% after 15 Active Days, 70% after 30; a tier is the coin's, recorded once, and never falls.
- Creator Earnings Destinations (ADR 0011, #113): wallet, holders, burn or liquidity, fixed at launch; a coin with a rule has a pot of its own.
- The Graduation Fee (ADR 0015, #157): withheld from the Creator's share of that coin, never from a wallet or the holders' Reward Tax.
- Fee figures (owner, 2026-10-30): `/fees` is the only page with a percentage or a rate; every other page says what a fee is for and links there.
- After Graduation a trader pays 1.25% and the platform collects about 1.16%; the Creator's exact pool share starts at 0.475%, said as about 0.5%.

Rewards and budgets:

- Rewards (owner, 2026-11-09, #187): nothing is paid in STOKER to Creators; every new program is a row of the Budget Table; Airdrop Mode (#49) is parked.
- The Budget Table (ADR 0019, #187): six rows of the Platform Net, version 1 at 60 / 5 / 0 / 0 / 0 / 35; versions are announced ahead and never edited; trader programs take 2000 bps together at most.
- Volume rebates (ADR 0021, #196): every trade earns by the Platform Fee it paid, in UTC weeks, paid in SOL from 0.01 SOL.
- Holding Weight (ADR 0022, #199), shown as Diamond Hands: in every Reward Round a coin kept longer counts for more, coin by coin, by announced steps; a sell takes the newest coins first; the treasury counts once.
- Reward Rounds and the Burn's budgets: ADR 0006; a budget is a share of the net revenue less what earlier burns spent.
- Budget destinations (#184): the Burn's and the Flywheel's buys go to `burn` or `liquidity` by an operator setting; liquidity only into pools paired with SOL.
- The Payout Asset (#43): a Reward Launch pays in the coin or in its Quote Asset, fixed at launch; a run sells 0.5% of the reserve at most.
- The Reward Burn (#183, ADR 0006): a Reward Launch burns none, a tenth, a quarter or half of every harvested tax, fixed at launch, in the withdrawal's own transaction; a `reward_burn` entry, never revenue.
- The Reward Liquidity (#214, ADR 0006): the same steps added to the coin's pool after Graduation, the two shares at most half together; kept tax-free in its own account; `reward_liquidity` entries, never revenue.
- The Stoke Launch (#215, ADR 0006; a Liquidity Launch, `liquidity`, in code): a third type whose whole tax goes to the coin's own pool as locked liquidity; no holder rewards, no Reward Round, no burn share, any Quote Asset; the display name lives in one file.
- The treasury is an eligible holder in Reward Rounds (owner, 2026-10-04).

Platform, keys and policy:

- The keys (owner, 2026-10-06): four file keypairs whose addresses start with `Stoke`; launches are open to anyone; the Platform Token uses the chosen-mint-key path (#75).
- The region gate (ADR 0014): nothing is withheld upfront; a feature leaves one country only by an operator's row, on request.
- The disclaimer: US, UK, Canada, Switzerland and sanctioned countries (`EXCLUDED_REGIONS`, one list for every visitor); the welcome blocks nothing.
- Chart marks (ADR 0018, #160): the trade marks are live; the mentions stay built but off.
- Row-Level Security (#201): on every table with no policy, never forced; the API is the tables' owner; a new table takes `.enableRLS()`.

Positioning:

- StonkFun is a LaunchLab `PlatformConfig` pair plus an off-chain backend; its creator share is an off-chain forward.
- Asset pairing is not StonkFun-only; our wedge is open (any Raydium GlobalConfig quote) plus accountable (every forward on a public Ledger).

EVM chains (owner, 2026-11-23, #235; Solana's verdicts stand):

- The launch (ADR 0024): a Direct Seed on Uniswap v4; Graduation is the target held for one hour; the Opening Value and the multiple are settings.
- The hook keeps the books (ADR 0025): Credits in the swap, paid by a call anyone can make; the tax goes to the Tax Vault and under the price as Support Liquidity from the first trade.
- The Opening Fee (ADR 0026): buys in the first 20 seconds pay a falling fee into the coin's liquidity; EVM alone.
- Fees (ADR 0027): 1.00% for life, a Referrer Fee on top, no Graduation Fee, Uniswap's protocol fee read from the chain.
- Quote Assets (ADR 0028): an issuer's powers are labels, never a bar; the registry key is cold; "Stock Tokens", text only, on Robinhood Chain.
- Holder rewards (ADR 0029): a Round Root waits the Round Delay (a setting, 24 hours on live chains) and a cold Guard can cancel it; one claim model everywhere.
- Keys (ADR 0030): one hardware wallet as the Admin, three server keys, no audit and the unaudited statement; STOKER on Solana only.

Design and brand:

- The design phase (#37): dark by default with a toggle (`data-scheme`); the spacious landing, the terminal everywhere else; the character is called Stoker.
- Colour: Teal is the default, picked on the real site; Cobalt and Violet are `?theme=` alternates; the amber-to-ember heat ramp stays for the brand's moments.
- The Teal hue fix (owner, 2026-10-29): the up colour is a yellow-green, the accent untouched; `contrast.mjs` and `type.mjs` fail the lint.
- The slogan: "No one picks your pair. You do."; "paired with" and "priced in" are the site's words.
- The mark: E2, the heating ring on a dark tile, and the O of STOKER.
- The character: the salamander and the Furnace Cat; every brand image is made in the marketing folder, never here.

## Traps

Each file under `docs/agents/traps/` holds what went wrong before; read the one that matches the work before starting it.

- `chain.md` - before `packages/chain`, `tools/localnet`, `tools/mainnet`, a transaction's accounts or size, a lookup table, or a key.
- `api-jobs.md` - before `apps/api`: a job, the Indexer, the Ledger, the Burn, a Quote Asset's data, Jupiter, Helius or Turbo.
- `backend-tests.md` - before writing or debugging a `tests/backend` file; the files share one stack, in any order.
- `ui-tests.md` - before changing anything a baseline shows, adding a spec, or debugging a shot or a flow.
- `web.md` - before `apps/web`: server and client components, the header, CSS containers, TradingView, share images.
- `dev-stacks.md` - before starting a dev stack or a suite from a worktree, or reading a run that failed with timeouts or HTTP 500.
- `deploy-ops.md` - before a deploy, a secret, a cron, a database or a new table, the rehearsal, an RPC endpoint or the domain's email.
- `shell-tools.md` - before a shell or perl one-liner, `agent-browser`, an artifact page, or merging a stacked branch.
- `research-legal.md` - before any research on StonkFun or a competitor.

## Keeping this file small

This file is loaded whole into every session, so it holds the frontier, the hard rules and the indexes, and nothing else.
`pnpm lint` fails when it passes 20,000 bytes (`scripts/claude-md-size.mjs`).
A new trap goes to its file under `docs/agents/traps/`, a verdict's full text to `docs/agents/settled.md` with one line here, a new file or endpoint to `docs/agents/code-map.md`.
A merge or a dated record goes to the log in `docs/agents/history.md`; update the frontier above in place instead of adding to it.
A SessionStart hook (`.claude/hooks/ff-main.sh`) fast-forwards the main checkout when it is clean and nothing runs from it, and says so when it could not.

## Multica dashboard

This project is mirrored on the owner's Multica dashboard (workspace Pandora) as project `9196c2d9-3b54-4e13-9109-fdc1b61ea79b`, never stoker's (`c5707009`).
GitHub issues on `imDev2023/stoker-meteora` are the source of truth; Multica only mirrors them (see `docs/agents/issue-tracker.md`).
At the end of every session, after the tracker is updated, run the `multica-sync` skill for this project: mirror ticket statuses, add any new tickets, and refresh the project's "Current step" section.
Every Multica write passes `--no-start` and no ticket is ever assigned to an agent, so the sync never starts an agent run.
If the `multica` CLI is not signed in, say so in the session summary and stop anyway; the sync never blocks the work.

## Agent skills

### Issue tracker

Issues live in GitHub Issues on `imDev2023/stoker-meteora` and are mirrored to Multica; external PRs are not a triage surface. See `docs/agents/issue-tracker.md`.

### Triage labels

Default vocabulary: `needs-triage`, `needs-info`, `ready-for-agent`, `ready-for-human`, `wontfix`. See `docs/agents/triage-labels.md`.

### Domain docs

Single-context: `CONTEXT.md` and `docs/adr/` at the repo root. See `docs/agents/domain.md`.
