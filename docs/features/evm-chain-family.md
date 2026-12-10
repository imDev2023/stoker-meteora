# The EVM chain family

- In one line: A map record: one page for the whole of Stoker on EVM chains, pointing at the long forms.
- Venue: Uniswap v4 on EVM chains; not touched by the Meteora rebuild

The long forms are `contracts/README.md` (the contracts, rule by rule), `contracts/GATE.md` (what stands in an audit's place), `docs/runbooks/evm-mainnet.md` (the owner's deployment runbook), `docs/adr/` (ADR 0024 to 0030) and `docs/evm/research`.

## What it does

This repository's work leaves the EVM side untouched unless a slice says so.
`CLAUDE.md` says it in these words: "The EVM side (Uniswap v4 on Robinhood Chain, `contracts/`, `packages/evm`) is untouched unless a slice says so."
The relay that builds the Meteora slices is told the same, that `contracts/`, `packages/evm` and the `evm-` tests are not touched; that rule is the relay's own and is not written in this repository.
CI's EVM fork tests skip by name without the `ROBINHOOD_RPC_URL` secret, which this repository does not hold (`CLAUDE.md`, "The frontier"), so every push here runs the EVM code's lint, typecheck, local Foundry tests and security gate, and none of its fork tests.

What the family is, in `CONTEXT.md`'s words ("On EVM chains"):

- **Chains.** An EVM chain has its own contracts, Quote Registry and Admin; Robinhood Chain (4663) is the first and the only one in code, and its testnet (46630) is the one place the set is deployed.
  Nothing is deployed to a mainnet.
- **The Direct Seed.** One transaction creates a plain coin (1 trillion at 18 decimals, no owner), opens its Uniswap v4 pool against the Quote Asset at the Listing's start price and places the whole sold supply in the Seed Position, which nothing can remove.
  There is no curve and no migration; a native-asset First Buy is one signature, an ERC-20 First Buy a permit (or an approval) and the transaction.
- **Graduation.** The Graduation Target is a price, the Listing's start price times its Graduation multiple, and Graduation is that price held for the Graduation Hold, one hour without a break, recorded once by a swap or by a call anyone can make.
  It starts the Creator Lock's clock and the count of Active Days; nothing moves and no fee is taken.
- **The hook keeps the books.** A swap takes the fees on the Quote Asset's side and records Credits (the Creator's share, a Referrer Fee, the platform's share); it pays nobody.
  A Payout Call anyone can make pays Credits to their owners, the Keeper makes it on a schedule, and a Credit an asset refuses to deliver stays owed to that address.
  The Tax Vault receives the Reward Tax, the Stoke Tax and the Opening Fee and turns them into the Reward Burn, Support Liquidity and the holders' part, by public calls in capped pieces, never at a price above the coin's Reference Price.
- **The Opening Fee.** Buys in a Launch's first seconds pay an extra fee that falls in a straight line to nothing, all of it Support Liquidity; the Creator's First Buy never pays it and sells never pay it.
  The Snipe Window on an EVM chain is the time it runs.
- **Fees.** The Platform Fee is 1.00% of the Quote Asset's side of every swap in the coin's own pool for the coin's life, with no Graduation Fee, no Fee Key and no Creator Forward.
  A Referrer Fee comes on top, capped by the Listing; Uniswap's protocol fee is Uniswap's and is read from the chain for every quote and for `/fees`.
- **Quote Assets.** A Launch is paired only with an asset the chain's on-chain Quote Registry lists: the native asset, a stablecoin or a Stock Token.
  A Listing carries the start price, the Graduation multiple and the Referrer Fee's cap; an issuer's blocklist, pause, burn or upgrade power is a Quote Risk Label, never a bar.
  Robinhood Chain is named in plain text only, its assets are called Stock Tokens, and the launch form refuses the chain's marks, HOOD and a Stock Token's ticker.
- **Holder rewards.** The Reward Engine computes each Reward Round off-chain with Holding Weight as on Solana, the round key posts its Round Root to the Distributor, the root pays nothing for the Round Delay, and the Guard can cancel it inside the delay.
  After the delay the Keeper pushes each payment and anyone may claim for a holder.
- **Keys.** One hardware wallet is the Admin (the Quote Registry, the Guard, replacing a server key, receiving the platform's share); three bounded keys sit on a server (the round key, the ladder key, the Keeper, which has no power).
  The contracts are not audited, and the site shows the Unaudited statement wherever money moves.
  STOKER is never issued on an EVM chain; the owner carries a chain's Burn budget to Solana by hand, with a Ledger entry on each side.
- **The Creator Lock, the Creator Ladder and the Destinations.** A Creator Lock holds up to a fifth of the supply out of the Seed Position, with its clock starting at Graduation.
  The Creator Ladder's three shares (50%, 60%, 70%) are written into every Launch; the ladder key raises a graduated coin's tier by its Active Days and can never lower one.
  A Launch's Creator Earnings Destination is fixed at launch: the launch form offers the Creator's wallet or one of the deployment's three contracts (holders, burn, liquidity), and on the chain the factory takes any address but the hook, itself, the PoolManager, the Tax Vault and the Distributor.

## The rule it follows

The owner's decisions, all accepted on 2026-11-23 (stoker#235, the grilling of the EVM PRD stoker#231 after the research stoker#232, stoker#233 and the spike stoker#234):

- `docs/adr/0024-evm-direct-seed-and-graduation-held.md`: a Launch is a Direct Seed, and Graduation is the target held for one hour (amended 2026-11-24, stoker#244: the hold judges the price a transaction leaves).
- `docs/adr/0025-evm-hook-keeps-the-books.md`: a swap records Credits, and calls anyone can make pay, burn and add liquidity (note of 2026-11-24, stoker#271: the Reference Price).
- `docs/adr/0026-evm-opening-fee.md`: buys in a Launch's first seconds pay a falling fee into the coin's own liquidity, for the EVM chain family alone.
- `docs/adr/0027-evm-fees.md`: the Platform Fee is 1.00% for life, a Referrer Fee comes on top, there is no Graduation Fee (note of 2026-11-23, stoker#249).
- `docs/adr/0028-evm-quote-assets-and-the-registry.md`: a Quote Asset is listed with its issuer's powers stated, and the Quote Registry is written by a cold key (note of 2026-11-23, stoker#249).
- `docs/adr/0029-evm-holder-rewards-by-round-root.md`: a Round Root waits the Round Delay and a cold Guard can cancel it (note of 2026-11-28, stoker#251: the delay is a deployment's setting, 24 hours on every live chain).
- `docs/adr/0030-evm-keys-custody-and-no-audit.md`: one hardware wallet as the Admin, three bounded server keys, no audit and the Unaudited statement, STOKER on Solana only.

The settled verdicts are the section "EVM chains (owner, 2026-11-23, #235)" of `docs/agents/settled.md` (that number is stoker's).
The owner's own words and picks recorded there:

- The launch shape, a direct seed with no bonding curve and no migration (owner, 2026-11-22).
- The Graduation Hold of one hour, "the owner's pick over the agent's 24 hours".
- The Opening Value and the Graduation multiple as settings of a Listing: "keep it flexible because I will change it later for both Solana and EVMS".
- No independent audit (owner, 2026-11-22), "not reopened".
- A testnet's shorter Round Delay (owner, 2026-11-28): "can we not wait 24hrs for testing. make it few minutes and then set it 24hrs when we will be actual close to launch".
- The build's order (owner, 2026-11-23): the contract slices first, the API, database and site slices cut to wait for Solana's go-live; the owner later lifted that wait ("start the stack", `docs/agents/history.md`, 2026-11-24).

What `docs/agents/settled.md` and the ADRs mark as an agent's call:

- A Tax Vault buy of at most 0.5% of the Quote Asset in the pool (`pieceBps`).
- The Opening Fee's start figure and duration as terms written at launch from platform settings.
- An Active Day as 1% of the Quote Asset it took to reach the Graduation Target from the start price.
- Delisting in the Quote Registry and the immediate revoke of a server key (`contracts/README.md`, "The Quote Registry" and "The Admin and the server keys").
- Base before BSC after Robinhood Chain, "the lanes' calls, the owner's to overrule".

Each ADR's status line says "not built", which was true on 2026-11-23; a dated note under each (2026-12-10) names the files that now hold its decision, and `CONTEXT.md` and `docs/agents/settled.md` say built since and rehearsed on the testnet (see History), on no live chain.

## Settings

A figure of the contracts is fixed at deployment: changing its file changes only a later deployment.

### Figures the ADRs fix

Home: `contracts/script/config/decided.json`.
The deployment check (`contracts/script/deployment/DeploymentChecks.sol`) refuses a set that carries another, whatever the chain's file says.
Only the owner changes one, by amending the ADR.

| Name | Field | Value today |
| --- | --- | --- |
| Platform Fee | `platformFeeBps` | 100 (1.00%) |
| Creator Ladder, first, second and top tier | `creatorShareBps`, `secondTierShareBps`, `topTierShareBps` | 5000, 6000, 7000 |
| A Tax Vault piece | `pieceBps` | 50 (0.5% of the pool's Quote Asset) |
| Round Delay on a live chain | `roundDelay` | 86400 seconds (24 hours) |
| Graduation Hold | `graduationHold` | 3600 seconds, checked against the hook's constant `GRADUATION_HOLD = 1 hours` in `contracts/src/StokerHook.sol` |

### A chain's deployment config

Home: one file a chain under `contracts/script/config/`, today `contracts/script/config/robinhood.json` (4663, `"live": true`) and `contracts/script/config/robinhood-testnet.json` (46630, not live).
Whoever deploys writes it; on mainnet that is the owner (`docs/runbooks/evm-mainnet.md`, section 2).

| Name | Field | Value today |
| --- | --- | --- |
| The Admin | `admin` | Mainnet: the zero address, so the deployment refuses to run until the owner writes the hardware wallet's address. Testnet: `0x93f7C249EDD7870ED7C8ca0a1A48dFb98e9EfaAA`, a test Admin. |
| Opening Fee, start | `openingFeeStartBps` | 9900 (a buy's fees take 99% together at the launch's own second); the factory refuses more than 9900 |
| Opening Fee, duration | `openingFeeDuration` | 20 seconds; the factory refuses more than 10 minutes |
| Round Delay | `roundDelay` | Mainnet 86400; testnet 300; the Distributor refuses under 1 minute or over 30 days |
| Tick spacing | `tickSpacing` | 200 |
| Time between a pool's Tax Vault pieces | `pieceInterval` | 60 seconds |
| Support Liquidity's width | `supportWidthSpacings` | 10 spacings |
| Reference Price, rise and fall | `referenceRiseTicksPerMinute`, `referenceFallTicksPerMinute` | 2 and 60000 |
| Buy band above the Reference Price | `buyBandTicks` | 0 |
| Uniswap's PoolManager | `poolManager` | `0x8366a39CC670B4001A1121B8F6A443A643e40951` on both |
| The chain's facts | `chainId`, `rpcEnv`, `rpc`, `explorer` | 4663 with `ROBINHOOD_RPC_URL`; 46630 with `ROBINHOOD_TESTNET_RPC_URL` |
| The rehearsal's own figures | `rehearsal` (testnet file only) | The Listings, taxes and lock the rehearsal script uses; no Launch of Stoker's reads them |

### Constants of a contract

No file sets these; a change is a new build and a new deployment.

| Name | Home | Value today |
| --- | --- | --- |
| A coin's supply | `SUPPLY` in `contracts/src/StokerCoin.sol` | 1 trillion at 18 decimals |
| Creator Lock limits | `MAX_CREATOR_LOCK_BPS`, `MIN_CREATOR_LOCK_TIME`, `MAX_CREATOR_LOCK_PART` in `contracts/src/StokerFactory.sol` | A fifth of the supply; 7 days at least, cliff and unlock together; 4 years at most for each part |
| Tax rates and share steps | `_writeTaxTerms` and `_onStep` in `contracts/src/StokerFactory.sol` | 1% to 5% in whole percents; shares of none, a tenth, a quarter or half, at most half together; a Stoke Launch's tax whole to liquidity |
| Quote Registry bounds | `contracts/src/QuoteRegistry.sol` | One write a day; a routine write within 25% (2231 ticks up, 2876 down); a deliberate change 48 hours ahead; a Graduation multiple of 2 to 1000; a Referrer Fee cap of at most 500 bps |
| Gas given to a native payment | `NATIVE_PAYOUT_GAS` in `contracts/src/StokerHook.sol`, `NATIVE_CLAIM_GAS` in `contracts/src/Distributor.sol` | 50000 each |

### A Listing

Home: the chain's Quote Registry, on chain, one Listing a Quote Asset: the start price (from an Opening Value), the Graduation multiple and the Referrer Fee's cap.
Only the Admin writes it, with calldata prepared by `contracts/script/ListingWrite.s.sol`.
Value today: no Listing exists on mainnet, since nothing is deployed there; the runbook's example lists with a multiple of 20 and a cap of 100 bps, and ADR 0024 names an Opening Value of about $5,000.

### The server's settings

| Name | Home | Value today | Who may change it |
| --- | --- | --- | --- |
| Chain profile: chain id, finality depth, blocks read again, widest log range, explorer, wallet RPC, Multicall3, the native asset and its price twin, Uniswap's addresses | `ROBINHOOD_CHAIN` and `ROBINHOOD_TESTNET` in `packages/evm/src/chains.ts` | 4663 and 46630; `finalityDepth` 25; `rereadBlocks` 25; `logBlockRange` 10 | A slice, in code |
| The chains and the networks a deployment may name | `EVM_CHAINS` and `EVM_NETWORKS` in `packages/evm/src/chains.ts`; `CHAINS` in `packages/contract/src/chains.ts` | `robinhood`; `robinhood` and `robinhood-testnet`; `solana`, `robinhood` | A slice, in code |
| A First Buy's gas allowance | `FIRST_BUY_GAS` in `packages/evm/src/chains.ts` | 330000 native, 440000 ERC-20 | A slice, after measuring again |
| The deployments an API reads | The API's variable `EVM_DEPLOYMENTS`, parsed by `apps/api/src/chains/evm/config.ts` | Unset in every block of `apps/api/wrangler.jsonc` since #34: the `devnet` environment arrived carrying testnet 46630's block, which is stoker's rehearsal, and it was taken out | The operator; the lint holds a block to its published record (`scripts/evm-deployments.mjs`) and refuses stoker's nine addresses in any wrangler file (`scripts/deploy-targets.mjs`) |
| A chain's RPC | Secret `<CHAIN>_RPC_URL` (today `ROBINHOOD_RPC_URL`); a deployment without one is refused | The owner's secret; not set for this project | The owner |
| A chain's endpoint for `eth_getLogs` alone | `<CHAIN>_LOGS_RPC_URL` (today `ROBINHOOD_LOGS_RPC_URL`) | Unset in `apps/api/wrangler.jsonc` since #34 (it went with the block it served); stoker's rehearsal sets the testnet's public RPC | The operator |
| The server keys | Secrets `<CHAIN>_KEEPER_KEY`, `<CHAIN>_LADDER_KEY`, `<CHAIN>_ROUND_KEY` | The owner's to write; a job without its key does nothing on that chain and says so | The owner |
| The Keeper's gas ceiling | `gasCeiling` of a deployment in `EVM_DEPLOYMENTS`; default `GAS_CEILING_DEFAULT` in `apps/api/src/chains/evm/sender.ts` | 2 gwei unless set | The operator |
| The least worth of a Keeper payment | `keeperMinLamports` of a deployment; default the API's `CREATOR_FORWARD_MIN_LAMPORTS` | 10,000,000 lamports unless either is set | The operator |
| The Keeper's least native balance | `keeperMinBalance` of a deployment; default in `apps/api/src/chains/evm/keeper.ts` | 0.01 of the native asset | The operator |
| How far behind the Indexer may end a run | `behindAlertSeconds` of a deployment; default in `apps/api/src/chains/evm/indexer.ts` | 600 seconds | The operator |
| The Indexer's budget and retries | `maxRunSeconds`, `maxRequestsPerRun`, `maxRangesPerRun`, `retryRuns`, `retryRunsUnclear`, `logBlockRange` of a deployment | 40 seconds, 2000 requests, no range limit, 3 runs, 60 runs, the profile's 10 | The operator |
| The Keeper's Tax Vault list | `maxVaultCoins` of a deployment | 200 | The operator |
| The API's own Referrer Fee rate | `REFERRAL_SHARE_BPS` in `apps/api/src/env.ts`, held under each Listing's cap by `apps/api/src/evm/trade.ts` | 50 bps unless set | The operator |
| Active Day and tier thresholds | The Creator Ladder's version in force (`apps/api/src/fees/ladder.ts`), shared with Solana | See the Creator Ladder's own record | The owner, by a new version |

### The site and the published record

| Name | Home | Value today | Who may change it |
| --- | --- | --- | --- |
| Chains every visitor sees | `NEXT_PUBLIC_CHAINS`, read by `apps/web/src/lib/chains.ts` | Unset: Solana alone | The operator, at build time |
| Chains shown only with the preview cookie | `NEXT_PUBLIC_PREVIEW_CHAINS`, same file; the cookie is `stoker.chains=preview`, set by `?chains=preview` and cleared by `?chains=live` | Unset; the test stack sets `robinhood` (`tools/stack/src/index.ts`) | The operator, at build time |
| A chain's name and its word for a stock | `CHAIN_NAMES` and `STOCK_KIND` in `apps/web/src/lib/chains.ts` | "Robinhood Chain", "Stock Token" | A slice, in code |
| A published deployment | One file a chain id under `packages/evm/deployments`, today `packages/evm/deployments/46630.json` | The second testnet set, deployed 2026-11-28 with a Round Delay of 300 seconds | `contracts/script/deploy.sh` alone; never by hand |
| The check on published records | `scripts/evm-deployments.mjs`, part of `pnpm lint` | Fails when a record is not whole, when its `evmDeployment` block does not repeat its own addresses, when `packages/evm/src/deployments.ts` does not name it, or when `EVM_DEPLOYMENTS` in `apps/api/wrangler.jsonc` differs from the record | A slice |
| The fork block of every fork test and test stack | `FORK_BLOCK` in `contracts/test/fork/ForkBase.sol` | L2 block 120,800,000 (2026-11-22) | A slice; see the copies under "How to change it" |

## Where the code lives

### The contracts: `contracts/`

A Foundry workspace of its own; dependencies are fetched by `contracts/script/deps.sh` and are not committed.

- `contracts/src/StokerCoin.sol`: the plain coin, minted once to the factory.
- `contracts/src/StokerFactory.sol`: `launch` and `launchWithPermit`, the Direct Seed, the Seed Position it holds, the First Buy, the Creator Lock's deployment.
- `contracts/src/StokerHook.sol`: the fees, the Credits, the Payout Call, the taxes and the Opening Fee booked to the Tax Vault, the Reference Price, the Graduation Hold, the Creator Tier, the pool's guards.
- `contracts/src/StokerCreatorLock.sol`: one Launch's Creator Lock, claimed by the Creator alone.
- `contracts/src/QuoteRegistry.sol`: the Quote Registry, behind `contracts/src/interfaces/IQuoteListings.sol`.
- `contracts/src/StokerKeys.sol`: the Admin and the three server keys, each handed over in two steps.
- `contracts/src/TaxVault.sol`: Support Liquidity, the Reward Burn and the holders' part, in capped pieces; its Reference Price rates are read through `contracts/src/interfaces/IReferenceSettings.sol`.
- `contracts/src/Distributor.sol`: the pots, Round Roots, the Round Delay, the Guard's cancel, the claims; the Tax Vault reaches it through `contracts/src/interfaces/IHoldersPart.sol`.
- `contracts/src/destinations/EarningsDestination.sol` and its three kinds, `contracts/src/destinations/BurnDestination.sol`, `contracts/src/destinations/LiquidityDestination.sol`, `contracts/src/destinations/HoldersDestination.sol`.
- `contracts/script/deployment/StokerDeployer.sol` (the one order) and `contracts/script/deployment/DeploymentChecks.sol` (the checks on the chain), run by `contracts/script/deploy.sh` with `fork`, `live`, `check` or `record`.
- `contracts/script/ListingWrite.s.sol`, `contracts/script/AcceptKey.s.sol`, `contracts/script/verify.sh`, the rehearsal (`contracts/script/Rehearsal.s.sol`, `contracts/script/rehearse.sh`) and the gate (`contracts/script/gate.sh`, `contracts/slither.db.json`).

### The server package: `packages/evm`

Server-only: `apps/web` never imports it (ADR 0003; the rule is in the repository's ESLint config and fails `pnpm lint`).

- `packages/evm/src/chains.ts`: the chain profiles, `EvmDeployment`, `FIRST_BUY_GAS`, `NATIVE`, `checksum`.
- `packages/evm/src/math.ts`: fee rounding, prices from a sqrt price and from a start tick, Uniswap's protocol fee on an input, `graduationQuote`.
- `packages/evm/src/fees.ts`: the hook's fee arithmetic mirrored to the wei (`openingBpsAt`, `referrerBpsUnderTheStart`, `feesOnGross`, `feesOnNet`, `grossLeaving`).
- `packages/evm/src/seed.ts`: the Seed Position and the First Buy in integers, ported from Uniswap's own math; `COIN_SUPPLY`, `COIN_DECIMALS`, `openingValue`.
- `packages/evm/src/decode.ts`: a receipt's Launches, trades, Credits, vault work, tier raises, burns and Graduations from our contracts' events.
- `packages/evm/src/deployments.ts`: holds every published record's block to `EvmDeployment` at typecheck; nothing imports it.
- `packages/evm/src/index.ts`: the package's exports.
- `packages/evm/src/generated/abis.ts` and `packages/evm/src/generated/bytecode.ts`: written by `packages/evm/scripts/artifacts.mjs` from the contracts' own build, committed, never typed by hand.

### The API

The Indexer and the jobs, `apps/api/src/chains`:

- Indexer: `apps/api/src/chains/indexers.ts` (one interface a chain), `apps/api/src/chains/evm/indexer.ts`, `apps/api/src/chains/evm/config.ts`, `apps/api/src/chains/evm/quotes.ts`, `apps/api/src/chains/address.ts`, `apps/api/src/chains/filter.ts`.
- Books: `apps/api/src/chains/evm/books.ts` (the Ledger from our contracts' events), `apps/api/src/chains/evm/prices.ts` (job `evm-quotes`).
- Keeper and sender: `apps/api/src/chains/evm/keeper.ts` (job `keeper`), `apps/api/src/chains/evm/sender.ts`, `apps/api/src/chains/evm/refusals.ts`.
- Ladder and rebates: `apps/api/src/chains/evm/ladder.ts` (job `evm-ladder`), `apps/api/src/chains/evm/rebates.ts` (job `evm-rebates`).
- Rounds: `apps/api/src/chains/evm/rounds.ts` (job `evm-rewards`), `apps/api/src/chains/evm/roots.ts`, `apps/api/src/chains/evm/holdings.ts`, `apps/api/src/chains/evm/merkle.ts`.

The jobs run from the Cron Trigger in `apps/api/src/index.ts` only where `EVM_DEPLOYMENTS` is set: `indexer` every minute, `evm-quotes` every five, `evm-ladder` and `evm-rebates` after the Fee Collector, `keeper` then `evm-rewards` every ten.

The request side, `apps/api/src/evm`:

- Launch: `apps/api/src/evm/launch.ts`, `apps/api/src/evm/launchRoutes.ts`, `apps/api/src/evm/options.ts`, `apps/api/src/evm/names.ts`, `apps/api/src/evm/prepared.ts`, `apps/api/src/evm/report.ts`.
- Trade: `apps/api/src/evm/trade.ts`, `apps/api/src/evm/tradeReads.ts`, `apps/api/src/evm/tradeRefusals.ts`, `apps/api/src/evm/tradeRoutes.ts`.
- Site reads: `apps/api/src/evm/coinReads.ts`, `apps/api/src/evm/outside.ts`, `apps/api/src/evm/site.ts`, `apps/api/src/evm/context.ts`.

The routes:

- `GET /v1/chains`, and `?chain=` or `?chains=` on every list endpoint.
- `GET /v1/chains/:chain/launch-options`, `GET /v1/chains/:chain/launch-quote`, `POST /v1/launches/prepare` with an EVM `chain`, `POST /v1/launches/check`, and `POST /v1/transactions/:signature` with `?chain=` naming an EVM chain (the report of a sent transaction, `apps/api/src/evm/report.ts`).
- `GET /v1/launches/:coin/quote`, `POST /v1/trades/prepare`, `GET /v1/chains/:chain/wallets/:address`.
- `GET /v1/launches/:coin/graduation`, `GET /v1/launches/:coin/lock`, `POST /v1/launches/:coin/lock/claim`, `GET /v1/launches/:coin/outside`, and the coin's trades, candles, ledger, trust figures and marks.
- `GET /v1/contracts`, `GET /v1/chains/:chain/contracts/:name/abi`, `GET /v1/chains/:chain/quotes`, `GET /v1/chains/:chain/quotes/:address`, `GET /v1/chains/:chain/creators/:wallet/earnings`, and each EVM chain's fees on `GET /v1/platform`.
- `GET /v1/chains/:chain/rewards/rounds`, `GET /v1/chains/:chain/rewards/rounds/:round`, `GET /v1/chains/:chain/rewards/claims/:wallet` (`apps/api/src/routes/evmRewards.ts`).
- Operator: `GET /v1/operator/evm-keys`, `POST /v1/operator/burn-carries` (`apps/api/src/routes/evm.ts`), `POST /v1/operator/jobs/indexer`, `keeper`, `evm-ladder`, `evm-rebates`, `evm-rewards` and `evm-quotes` under the same path, `GET /v1/operator/indexer/failures`, `POST /v1/operator/indexer/replay`.

The shapes are in `packages/contract/src/chains.ts`, `packages/contract/src/evm.ts`, `packages/contract/src/evmSite.ts` and `packages/contract/src/evmRewards.ts`.

### The tables: `packages/db/src/schema.ts`

Every shared table carries a `chain` column defaulting to `solana` (`packages/db/migrations/0035_chains.sql`).
The EVM tables: `chain_cursors`, `evm_quote_assets`, `indexer_failures` (`packages/db/migrations/0036_indexer_failures.sql`), `evm_job_transactions`, `evm_payment_refusals`, `evm_rebate_weeks`, `evm_rebates` (`packages/db/migrations/0037_evm_jobs.sql`), `evm_transfers`, `evm_rounds`, `evm_round_claims`, `evm_posted_roots` (`packages/db/migrations/0038_evm_rewards.sql`), `evm_outside_pools`, `evm_outside_trades`, `evm_outside_cursors` (`packages/db/migrations/0039_evm_outside_trading.sql`).

### The site: `apps/web`

A pure client of the API: no viem and no ABI, every transaction and typed-data signature is prepared by the API.

- The chains shown: `apps/web/src/lib/chains.ts`, `apps/web/src/components/ChainsProvider.tsx`.
- The wallet: `apps/web/src/lib/evmWallet.ts`, `apps/web/src/components/EvmWalletProvider.tsx`, `apps/web/src/components/NetworkSwitch.tsx`.
- Launching: `apps/web/src/components/LaunchChains.tsx`, `apps/web/src/components/EvmLaunchForm.tsx`, `apps/web/src/components/EvmLaunchOptions.tsx`.
- A coin's page: `apps/web/src/components/EvmCoinMarket.tsx`, `apps/web/src/components/EvmCoinFacts.tsx`, `apps/web/src/components/EvmTradePanel.tsx`, `apps/web/src/components/EvmGraduation.tsx`, `apps/web/src/components/EvmCreatorLockCard.tsx`, `apps/web/src/components/EvmTrust.tsx`, `apps/web/src/components/EvmCoinCards.tsx`.
- Elsewhere: `apps/web/src/components/UnauditedStatement.tsx`, `apps/web/src/components/EvmCreatorEarnings.tsx`, `apps/web/src/components/EvmRewardClaim.tsx`, `apps/web/src/components/EvmAssetList.tsx`, the contracts page `apps/web/src/app/(terminal)/contracts/page.tsx`, the chain's section of `apps/web/src/app/(terminal)/fees/page.tsx`, and the disclaimer's Switzerland in `apps/web/src/lib/legal.ts`.

### The test stack: `tools/stack`

- `tools/stack/src/evm.ts`: anvil's fork of Robinhood Chain at the pinned block with our contracts deployed from the package's bytecode (`deployStoker`), started only with `ROBINHOOD_RPC_URL` and without `STACK_EVM=off`.
- `tools/stack/src/evm-fork.ts`: the same fork on port 8796 for a dev API (`pnpm --filter @launchpad/stack evm-fork`).
- `tools/stack/src/rpc.ts`: a stand-in RPC provider in front of a fork, which a test tells to refuse, throttle, lag or answer for another chain.

## What guards it

### The contracts

CI's `foundry` job (`.github/workflows/ci.yml` at the repository root), whose verdict is the `contracts` check, runs when a push changes `contracts/`, `packages/evm/` or CI itself, and on every push to `main` (`docs/features/ci.md`): the format check, the build, `node packages/evm/scripts/artifacts.mjs --check`, the lint of `src`, every test that needs no RPC, then `contracts/script/gate.sh` (solhint, Slither against the triaged set, the security standards' pre-deployment gate).
The fork tests run only where `ROBINHOOD_RPC_URL` exists, so not in this repository's CI.
`contracts/README.md`, "The tests", says what each file proves; `contracts/GATE.md` says what the gate and the campaigns hold and what none of it covers.

- `contracts/test/unit`: each rule from outside, among them `contracts/test/unit/Fees.t.sol` (the fee on all four swap types), `contracts/test/unit/Payout.t.sol`, `contracts/test/unit/Lock.t.sol` (nothing removes liquidity), `contracts/test/unit/Graduation.t.sol` and `contracts/test/unit/HoldReview.t.sol` (the hour, and no forced or reset hold), `contracts/test/unit/OpeningFee.t.sol`, `contracts/test/unit/Registry.t.sol` and `contracts/test/unit/RegistryModel.t.sol` (the registry against ADR 0028 kept as a second copy), `contracts/test/unit/Keys.t.sol`, `contracts/test/unit/Distributor.t.sol`, `contracts/test/unit/TaxVault.t.sol`, `contracts/test/unit/Ladder.t.sol`, `contracts/test/unit/Destinations.t.sol`, `contracts/test/unit/CreatorLock.t.sol`.
- `contracts/test/unit/DeploymentGate.t.sol`: the two chain files carry the same figures and the decided ones (`test_gate_theChainFilesCarryTheSameFigures_andTheDecidedOnes`), a live chain with any other Round Delay is refused, and every chain file is a live chain's unless the test names it a testnet.
- `contracts/test/unit/Clock.t.sol`: no contract reads `block.number`, which on Robinhood Chain is an estimate of the parent chain's block.
- `contracts/test/invariant`: the campaigns, with `contracts/test/invariant/WholeSet.invariant.t.sol` over the whole deployed set (liquidity never leaves, a Creator Tier never falls, a round never pays more than its coin's pot, the Credits of a fee sum to the fee, no key of ours moves a Credit, a lock or a seed).
- `contracts/test/fork`: the same paths against Robinhood Chain's real PoolManager, Universal Router and Stock Tokens at the pinned block (`contracts/test/fork/ForkBase.sol`), with `contracts/test/fork/ForkDeploymentGate.t.sol` running the deployment and its checks there.

### The backend suite

Each file is black box over HTTP and the fork.
A block that needs the fork is `describe.skipIf(!hasEvm)`, so without `ROBINHOOD_RPC_URL` it is reported as skipped by name; `evm-fees.test.ts` needs no chain and always runs.

- `tests/backend/src/evm-indexer.test.ts`: a coin launched and traded on the fork is read back with its trades, candles, tax, Referrer Fee, Opening Fee and Creator Lock; every list takes a chain filter and refuses an unknown chain; Solana's coins name their chain.
- `tests/backend/src/evm-robustness.test.ts`: the Indexer stays up (a transaction tried three runs, set aside and replayed, hidden characters, any-case addresses, two trades in one block, a failed multiplier read, a deployment the API cannot read), every Solana job succeeds beside EVM coins, a coin holding its target for the Graduation Hold graduates, and the Keeper graduates one left above its target with no trade.
- `tests/backend/src/evm-provider.test.ts`: the Indexer against a provider on a bad day: `-32603`, a lasting failure, a rate limit, a refused range, a changed range setting, a backlog, a spent budget, a node behind, a replay beside a run.
- `tests/backend/src/evm-logs-rpc.test.ts`: with a logs endpoint set every `eth_getLogs` goes there and nothing else does, a lagging or stalled logs endpoint never lets a block pass unread and raises the alert, one on another chain is refused, and its URL never reaches a job's record.
- `tests/backend/src/evm-testnet.test.ts`: a testnet deployment's coins are the chain's, a wallet is given the testnet's chain id, RPC and explorer, and an RPC answering for another chain is refused.
- `tests/backend/src/evm-launch.test.ts`: launching through the API as a wallet would: the First Buy to the wei in the native asset, by permit and by approval, the three Launch types and a Creator Lock against the chain's terms, the cost said before a permit never under (`FIRST_BUY_GAS`), every refusal, the report of a transaction, the naming rules.
- `tests/backend/src/evm-copies.test.ts`: Copy Protection across chains, and a coin sent straight to the factory protecting nothing and labelled when it copies.
- `tests/backend/src/evm-trade.test.ts`: a quote's `amountOut` is what the wallet received to the wei, the fee lines equal the hook's own events, the Opening Fee and a Referrer Fee inside the window, the router's slippage revert, Permit2's three steps, Uniswap's protocol fee switched on, a paused asset, a blocked wallet, an unreachable chain.
- `tests/backend/src/evm-fees.test.ts`: the figures of `packages/evm/src/fees.ts` against the rules `contracts/README.md` states; with `evm-trade.test.ts` it is what holds the mirror of the hook's arithmetic.
- `tests/backend/src/evm-jobs.test.ts`: the Keeper's Payout Calls with their Ledger entries, a refusing Creator left owed, Support Liquidity and the Reward Burn, the Destinations' work, revenue and the Platform Net by chain, `GET /v1/operator/evm-keys`, the `indexer_behind` alert.
- `tests/backend/src/evm-keeper-safety.test.ts`: a landed transaction is never recorded as dropped, a refused owner rests, nothing is sent above the gas ceiling or under the least worth, a Payout Call read again writes nothing.
- `tests/backend/src/evm-ladder-rebates.test.ts`: on a stack of its own, a Rebate Week pays traders on both chain families, and a coin reaching 15 Active Days is raised to the second tier once.
- `tests/backend/src/evm-rewards.test.ts`: on a stack of its own, a round's shares are Solana's rules on the same balances, nothing is paid inside the Round Delay, a false root raises the alarm and a cancelled one is never paid, gas above the ceiling stops the Keeper while a holder's own claim succeeds.
- `tests/backend/src/evm-site.test.ts`: the Graduation Hold through the fork's clock, the Creator's claim of a Creator Lock, trading outside the Stoker pool, the trust figures and marks in the Opening Fee's seconds, the contracts and ABIs, each chain's fees on `GET /v1/platform`, the Quote Risk Labels, a Creator's earnings.

The shared helpers are `tests/backend/src/evm.ts`, `tests/backend/src/evm-launch-helpers.ts` and `tests/backend/src/evm-trade-helpers.ts`; `docs/agents/traps/backend-tests.md` ("The EVM side") holds what went wrong before.

### The UI suite

Each spec opens with `test.skip(() => !hasEvm(), ...)`, so every flow is skipped on a stack without a fork; the suite never runs in CI, since its baselines exist for `darwin` only.

- `tests/ui/src/evmChain.spec.ts`: a launch through the form by permit, a buy and a sell where the panel's quote is the wallet's balance change, the Opening Fee in the panel, the network switch before anything can be signed, the Unaudited statement word for word, the chain named in plain text alone, the naming refusals, and Solana alone without the preview cookie.
- `tests/ui/src/evmSite.spec.ts`: the board by chain, a coin's page with its Graduation Target and contract card, trading elsewhere, `/fees` as the only page with a fee figure, the contracts page, a Stock Token's page, Switzerland in the disclaimer, the Creator's claim of a released Creator Lock.
- `tests/ui/src/evmRewards.spec.ts`: an EVM holder's rewards page shows a round in its Round Delay and the holder's own claim.

Their helpers are `tests/ui/src/evm.ts` and `tests/ui/src/evmWallet.ts`, and their baselines are the `evm-` images under `tests/ui/screenshots/darwin/flows`; `docs/agents/traps/ui-tests.md` has "The EVM chain's flows".

### Not tested

- `POST /v1/operator/burn-carries`, the owner's record of a Burn budget carried to Solana: not tested (no test file names the route).
- That the chain ids and Uniswap addresses in `packages/evm/src/chains.ts` equal those in `contracts/script/config/`: not tested.
- That the site's "one hour" sentences equal the hook's `GRADUATION_HOLD`: not tested, as far as the specs' own names show.
- Anything on a live chain: nothing is deployed to one, and `contracts/GATE.md` ("What none of this covers") lists what no test reaches, an issuer's burn and upgrade powers among them.

## How to change it

A change here needs a slice that says so: the Meteora rebuild does not touch `contracts/`, `packages/evm` or the EVM tests.
The owner sets `ROBINHOOD_RPC_URL` as a CI secret only if the EVM side is ever changed here (`CLAUDE.md`), and without it the fork tests and the EVM halves of the backend suite must be run locally with an archive endpoint.
Read `docs/agents/traps/backend-tests.md`, `docs/agents/traps/api-jobs.md` and `docs/agents/traps/deploy-ops.md` first.
Nothing in this feature is LaunchLab code; what the Meteora rebuild will move is not visible from here, except that the shared tables, the `chain` filter and Solana's jobs run beside it (`tests/backend/src/evm-robustness.test.ts` proves Solana's jobs whole with EVM coins on the board).

### A figure of a deployment

1. Change the field in every chain's file under `contracts/script/config/`; `contracts/test/unit/DeploymentGate.t.sol` fails unless the two files carry the same figure, and it pins each figure as reviewed, so update it in the same change.
2. If the figure is one the ADRs fix, the owner amends the ADR first, then `contracts/script/config/decided.json` changes with the chain files.
3. Change the test stack's own copy in `tools/stack/src/evm.ts`, or the backend and UI suites keep running the old figure.
4. Rerun the local Foundry tests, the fork tests, the gate, and the `evm-` backend files; a change a page shows also needs `pnpm test:ui --update-snapshots=changed` and a second plain run.
5. The figure reaches a chain only by a new deployment (`contracts/script/deploy.sh`), which writes a new record under `packages/evm/deployments`; then `EVM_DEPLOYMENTS` takes the record's block and the lint holds it there.
   Coins on the old set keep the old figure for life.

### The Graduation Hold or a contract constant

Change the constant in the contract, `graduationHold` in `contracts/script/config/decided.json` where it has a twin, then follow "A contract's event or ABI" below and a new deployment.
The site's three "one hour" sentences are copies (listed below); the hold's bar and minutes come from the chain through `GET /v1/launches/:coin/graduation`.

### Listing a Quote Asset, or changing a Listing

No code changes: the Admin sends calldata prepared by `contracts/script/ListingWrite.s.sol` (`docs/runbooks/evm-mainnet.md`, section 6).
The registry's own bounds apply: one write a day, a routine write within 25%, a deliberate change 48 hours ahead, and no write reaches a coin already launched.
For the launch form to offer an asset no coin is paired with yet, add its address to the deployment's `quotes` in `EVM_DEPLOYMENTS`; naming one there lists nothing.

### Adding a chain

1. The profile: a new entry in `EVM_CHAINS` and `EVM_NETWORKS` in `packages/evm/src/chains.ts`, and the chain's name in `CHAINS` of `packages/contract/src/chains.ts`.
2. The API's names: the chain's `<CHAIN>_RPC_URL` and key secrets are read by name in `apps/api/src/chains/evm/config.ts`; `apps/api/src/env.ts` types only Robinhood Chain's, and `apps/api/src/evm/names.ts` holds each chain's naming rules.
3. The config: a new file under `contracts/script/config/`; `contracts/test/unit/DeploymentGate.t.sol` counts exactly two chain files and must be told whether the new one is a live chain or a testnet.
4. The deployment: `contracts/script/deploy.sh` for the chain, which publishes its record; add the record to `packages/evm/src/deployments.ts`, or the lint fails.
5. `EVM_DEPLOYMENTS` for the API that reads it, with its secrets.
6. The site: `CHAIN_NAMES` and, where the chain has its own word for a stock, `STOCK_KIND` in `apps/web/src/lib/chains.ts`, then `NEXT_PUBLIC_PREVIEW_CHAINS` before `NEXT_PUBLIC_CHAINS`.
7. ADR 0028 has each later chain's issuers judged at that chain's turn, and `docs/evm/research/chains.md` holds the research.

### A contract's event or ABI

After any change under `contracts/src`, run `forge build` in `contracts/`, then `node packages/evm/scripts/artifacts.mjs`, and commit the regenerated files; CI's `--check` fails until then.
A changed event also means `packages/evm/src/decode.ts`, the Indexer and the `evm-` backend files, since the test stack deploys the regenerated bytecode.
A change to the fee arithmetic must be made twice, in `contracts/src/StokerHook.sol` and in `packages/evm/src/fees.ts`; `tests/backend/src/evm-trade.test.ts` (fee lines equal the hook's events) and `tests/backend/src/evm-fees.test.ts` hold the two together, and `contracts/test/utils/OpeningFeeHelpers.sol` is the contracts' own second copy of the Opening Fee's rule.
A change to the Direct Seed must be made in `contracts/src/StokerFactory.sol` and in `packages/evm/src/seed.ts`; `tests/backend/src/evm-launch.test.ts` (the First Buy to the wei) holds them together.

### Showing or hiding a chain, and the Keeper's settings

A chain is shown by `NEXT_PUBLIC_PREVIEW_CHAINS` (cookie only) or `NEXT_PUBLIC_CHAINS` (everyone) at build time; unset, the site is Solana's alone.
An API reads no EVM chain while `EVM_DEPLOYMENTS` is unset, and then none of the EVM jobs run.
The Keeper's `gasCeiling`, `keeperMinLamports`, `keeperMinBalance`, the Indexer's `behindAlertSeconds` and budgets are fields of a deployment in `EVM_DEPLOYMENTS`; `tests/backend/src/evm-keeper-safety.test.ts` and `tests/backend/src/evm-jobs.test.ts` cover them.

### Copies of a figure, each a hazard

- The decided figures (`contracts/script/config/decided.json`) are repeated in `contracts/script/config/robinhood.json` and `contracts/script/config/robinhood-testnet.json` (held by `DeploymentChecks.sol` and `DeploymentGate.t.sol`), pinned again as literals in `contracts/test/unit/DeploymentGate.t.sol`, and written a third time as constants in `tools/stack/src/evm.ts` (`PLATFORM_FEE_BPS`, the three shares, `OPENING_FEE_START_BPS`, `OPENING_FEE_DURATION`, `PIECE_BPS`, `PIECE_INTERVAL`, `SUPPORT_WIDTH_SPACINGS`, `REFERENCE_RISE`, `REFERENCE_FALL`, `ROUND_DELAY`, `TICK_SPACING`), which nothing holds to the config files.
  The stack's `BUY_BAND` is 100 where the config files say 0, on purpose (its comment says why).
- The Graduation Hold: `GRADUATION_HOLD` in `contracts/src/StokerHook.sol` and `graduationHold` in `contracts/script/config/decided.json` (held by the deployment check), and as the words "one hour" in `apps/web/src/components/EvmLaunchForm.tsx`, `apps/web/src/components/EvmCoinFacts.tsx` and `apps/web/src/components/EvmLaunchOptions.tsx`.
- The fork block 120,800,000: `contracts/test/fork/ForkBase.sol`, `contracts/test/fork/ForkDeploymentGate.t.sol`, `tools/stack/src/evm.ts` (`FORK_BLOCK`), and the fork cache keys of the `backend` and `contracts` jobs in the CI workflow.
- Chain ids, the PoolManager and Uniswap's periphery: `packages/evm/src/chains.ts`, the chain files under `contracts/script/config/`, `contracts/test/fork/ForkBase.sol`, and the chain ids as literals in `contracts/test/unit/DeploymentGate.t.sol`.
- The chain's name: `name` in `packages/evm/src/chains.ts`, `name` in each chain file, `CHAIN_NAMES` in `apps/web/src/lib/chains.ts`.
- The coin's supply and decimals: `contracts/src/StokerCoin.sol`, `contracts/src/StokerFactory.sol`, `contracts/script/ListingWrite.s.sol` and `packages/evm/src/seed.ts`.
- The tax rates and share steps: the factory's `_writeTaxTerms`, and `REWARD_TAX_RATES`, `REWARD_BURN_SHARES` and `REWARD_SHARES_MAX_BPS` in `packages/contract/src/launchModes.ts`, which `apps/api/src/evm/options.ts` answers because the factory has no view of them.
- The gas of a native payment: `NATIVE_PAYOUT_GAS` and the call's overhead in `contracts/src/StokerHook.sol`, and `OWNER_GAS` in `apps/api/src/chains/evm/keeper.ts`.
- The top Creator Tier: `TOP_TIER` in `contracts/src/StokerHook.sol` and in `apps/api/src/chains/evm/ladder.ts`.
- The testnet deployment's addresses: `packages/evm/deployments/46630.json`, and `STOKER_EVM_CONTRACTS` in `scripts/deploy-targets.mjs`, which lists the same nine as stoker's so no wrangler file here names them (since #34 `EVM_DEPLOYMENTS` in `apps/api/wrangler.jsonc` is unset; a block put there is held to its record by `scripts/evm-deployments.mjs`).
- The Unaudited statement's sentence: `CONTEXT.md`, ADR 0030 and `apps/web/src/components/UnauditedStatement.tsx`.

### What cannot change

- A deployed contract: there is no proxy, no upgrade and no pause, and the factory, the hook's settings, the Tax Vault, the Distributor, a Creator Lock and the Destinations have no owner and no setter.
  A new figure is a new deployment with new addresses, beside the old one.
- A Launch's terms once launched: its fee, tax, shares, Opening Fee, Graduation Target, Referrer Fee cap, Creator Lock and Destination; no write to the Quote Registry reaches it.
- A Seed Position: the factory holds it and has no code that removes liquidity.
- A Graduation once recorded, and a Creator Tier, which only rises.
- A Credit: it is its owner's from the trade's block, and an Admin handover moves only later shares.
- The Round Delay of a deployed Distributor.
- A Destination serves one hook: earnings sent to another deployment's, and a Referrer Fee a trade names to one, are stranded for good (the README under `packages/evm/deployments`).
- A published record is never edited by hand.

## History

- 2026-11-22, stoker#231 to stoker#235: the owner asked for Stoker on EVM chains, Robinhood Chain first, a direct seed, no audit; the PRD and its tickets filed; the spike stoker#234 built under `spike/evm-robinhood-fork`.
- 2026-11-23, stoker#232 (PR stoker#240), stoker#233 (PR stoker#238), stoker#249 (PR stoker#261): the research under `docs/evm/research`.
- 2026-11-23, stoker#235 (PR stoker#258): the grilling's eighteen answers as ADR 0024 to 0030, the glossary's EVM terms and the settled section.
- 2026-11-23, stoker#241 (PR stoker#260): the Foundry workspace and the first path, a Direct Seed with the hook keeping the books.
- 2026-11-24, stoker#242 (PR stoker#264): the native asset as a Quote Asset.
- 2026-11-24, stoker#243 (PR stoker#266): the Quote Registry, the Admin and the server keys, the Referrer Fee.
- 2026-11-24, stoker#245 (PR stoker#268): the Reward Tax and the Stoke Tax through the Tax Vault, Support Liquidity from the first trade.
- 2026-11-24, stoker#247 (PR stoker#270): the Distributor, Round Roots, the Round Delay and the Guard.
- 2026-11-24, stoker#271 (PR stoker#275): the Reference Price.
- 2026-11-24, stoker#244 (PR stoker#269): Graduation by the Graduation Hold, judged by the price a transaction leaves, and the Creator Lock.
- 2026-11-24, stoker#246 (PR stoker#274): the Opening Fee.
- 2026-11-25, stoker#252 (PR stoker#272): `packages/evm`, the `chain` on the contract and the database, the Indexer for one EVM chain, the stack's fork.
- 2026-11-27, stoker#248 (PR stoker#278): the Creator Ladder's key and the Creator Earnings Destinations.
- 2026-11-27, stoker#279 (PR stoker#281): the Indexer hardened against a real provider.
- 2026-11-28, stoker#253 (PR stoker#288): launching and trading from the site with an EVM wallet.
- 2026-11-28, stoker#254 (PR stoker#293): the jobs per chain and the Keeper's Payout Calls; stoker#302 (PR stoker#304): the Keeper's Tax Vault list limit as a setting.
- 2026-11-28: the owner's word that a testnet's Round Delay may be a few minutes; the second set deployed on testnet 46630 with 300 seconds.
- 2026-11-29, stoker#251 (PR stoker#285): the security gate, the whole-set invariant campaign, the deployment and its checks, the rehearsal on testnet 46630.
- 2026-11-29, stoker#255 (PR stoker#301): the Reward Engine with Round Roots, the alarm and the Keeper's claims.
- 2026-11-29, stoker#256 (PR stoker#307): the rest of the site for an EVM coin, `/fees`, the contracts page, Quote Risk Labels.
- 2026-12-02, stoker#257 (PR stoker#314): the testnet as a network of Robinhood Chain, the rehearsal through the site, the go-live checklist.
- 2026-12-04, stoker#315 (PR stoker#319): a Destination's payment split by each coin's own trades; stoker#313 (PR stoker#318): the Keeper graduates a coin whose hold ran with no swap.
- 2026-12-08, stoker#312 (PR stoker#322): a mismatched Round Root past its Round Delay alarmed as past cancelling.
- 2026-12-08, stoker#311 (PR stoker#323): the First Buy's gas allowance measured in the coldest state.
- 2026-12-08, stoker#320 (PR stoker#326): a logs-only RPC endpoint a chain.
- 2026-12-09, PR #4 (the map is #1): this repository set up as a copy of stoker at 2a3ec870; the EVM side is untouched, and CI here runs without `ROBINHOOD_RPC_URL`.
- 2026-12-10, #25: this record written, describing the code as copied from stoker at 2a3ec870; nothing changed.
- 2026-12-10, #34: testnet 46630's `EVM_DEPLOYMENTS` block and `ROBINHOOD_LOGS_RPC_URL` are out of this project's `env.devnet`, since the contracts are stoker's rehearsal; `pnpm lint` fails when a wrangler file names one of the nine (`scripts/deploy-targets.mjs`, `tests/backend/src/deploy-targets.test.ts`). The record `packages/evm/deployments/46630.json`, the contracts and the EVM tests are untouched.
