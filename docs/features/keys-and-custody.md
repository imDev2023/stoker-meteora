# The keys and their custody

- In one line: The four keys of the platform's own on Solana and the two server secrets that make or guard keys: what each signs, what it cannot do and how it is kept.
- Venue: LaunchLab

This record holds no secret, no key material and no location of a key or secret file.
Where a key or secret file is meant, this record says "kept outside the repository"; no tracked document gives the location either, since 2026-12-10 (issue #32 of this repository).

## What it does

Stoker's Solana side runs on four keys of the platform's own, plus two server secrets that make or guard keys.
None of them signs for a Creator or a trader: they sign their own transactions in their own wallets, and the API only builds them (ADR 0003).
The Operations Wallet does hold what is owed to others until a job pays it: the Creators' share not yet forwarded, what Reward Launches' holders are owed, and the unspent budgets of the Budget Table's rows, none of which the Sweep takes (the `sweep` function of `apps/api/src/fees/collector.ts`).

| Key | Hot or cold | What it signs | What it cannot do |
| --- | --- | --- | --- |
| The admin key | Cold: the owner's, never on a server. The API knows its address alone (`PLATFORM_ADMIN`). | Creating the LaunchLab PlatformConfig, and every `update_platform_config` after it: a Platform Fee or Creator Fee change, and re-pointing the Operations Wallet's roles after a leak. | It can never be replaced: the PlatformConfig's address is derived from it and LaunchLab has no instruction to change the admin. It graduates no pool, writes no curve rule while the Operations Wallet is the curve rule manager, and holds no revenue. |
| The Operations Wallet | Hot: its secret key is the Worker secret `OPERATIONS_KEY`. | Every scheduled job's transactions (the list is below), the Arweave data items of every coin's Permanent Metadata, and the Platform Lookup Table's creation and extensions. | It cannot change a fee or any role on the PlatformConfig (the admin key alone can), cannot graduate a curve (Raydium's migrate wallet alone can), and cannot change a Reward Tax once the `reward-tax-lock` job has given the authority up. |
| The Treasury | Cold: the owner's, never on a server. The API knows its address alone (`TREASURY_WALLET`). | Nothing for the API. | No job can move anything out of it: the API holds no key for it. |
| The Platform Token's mint key | Stored once by the operator, encrypted, in the API's database. | One launch transaction: the next launch of the wallet it was stored for, which gives that coin the chosen address (stoker#75). | It is never answered back by any endpoint, and a key a launch draft has taken can no longer be removed. |

The Operations Wallet's day-to-day roles, each read from the code:

- The PlatformConfig's fee wallet, Fee Key wallet (`nft_wallet`), `platform_cp_creator` (so the platform is every graduated pool's creator), fee-extension authority, vesting wallet and curve rule manager (`createPlatformConfigIx` and `updatePlatformConfigIx` in `packages/chain/src/instructions.ts`, set by `platformConfigInstructions` in `tools/mainnet/platform-config.ts`).
- The Quote Registry refresh: it writes every curve rule as the curve rule manager (`apps/api/src/quotes/registry.ts`, ADR 0005).
- The Fee Collector: it claims every Platform Fee vault, pool creator fee and Fee Key into the wallet and signs the Sweep (`apps/api/src/fees/collector.ts`).
- The Creator Forward, the Volume Rebates, the Reward Engine's rounds, the Burn and the Flywheel: it pays and buys (`apps/api/src/fees/forward.ts`, `apps/api/src/rebates/engine.ts`, `apps/api/src/rewards/engine.ts`, `apps/api/src/burn/engine.ts`).
- A Reward Launch's withdraw-withheld authority from launch, and its fee-config authority from the migration until the `reward-tax-lock` job gives it up for good (`apps/api/src/rewardTax.ts`).
- The Metadata Upload: it signs each coin's two Arweave data items at prepare time and pays ArDrive Turbo's top-ups in SOL (`apps/api/src/metadata.ts`).
- The Platform Lookup Table's authority (`ensureLookupTable` in `tools/localnet/src/index.ts`, used by `tools/mainnet/lookup-table.ts`).

The two server secrets that are not wallets:

- `MINT_KEY_SECRET` derives every ordinary launch's mint key from a nonce kept with the launch draft, so a retry signs for the same coin address and can never mint a second coin; it also encrypts every chosen mint key at rest.
  Whoever holds it could sign for the address of a coin not launched yet (`apps/api/src/env.ts`).
- `OPERATOR_TOKEN` is the bearer secret for every `/v1/operator` endpoint, the mint keys service and the fee-change flow among them; the API refuses every operator request without it.

How revenue leaves the hot wallet, in one line: every hour the Fee Collector, after its claims, moves the Operations Wallet's SOL above the float to the Treasury once the wallet holds more than the threshold, and every other asset's unswept revenue whole; the Fee Collector's own record covers the rest.

What a visitor sees: the Stats page shows the Operations Wallet's and the Treasury's addresses with a copy button, and the sweep's two figures, all read from `GET /v1/revenue`; a coin's holders list labels the two wallets "Platform operations" and "Platform treasury"; the rewards page says the Treasury counts as a holder.

Low balance on the Operations Wallet: since issue #16 the `keeper_low` alert is open for `solana` while the wallet holds less than `KEEPER_MIN_LAMPORTS` (0.25 SOL unless set), read by every run of the graduation watch (`watchKeeperBalance` in `apps/api/src/graduation.ts`; the record is `docs/features/graduation.md`, and what the figure pays for is in `docs/features/operator-view-jobs-and-alerts.md`).
The alert kinds are `graduation_stuck`, `reward_tax_unlocked`, `job_failed`, `reward_round_stalled`, `indexer_skipped`, `indexer_behind`, `keeper_low` and `round_root_mismatch` (`packages/contract/src/index.ts`); `keeper_low` is an EVM chain's Keeper's and, for `solana`, the Operations Wallet's.
A job that finds the wallet too poor says so as a problem of its run, which fails the run and raises `job_failed`, posted to `ALERT_WEBHOOK_URL` when that is set: the Volume Rebates keep 0.01 SOL back for network fees and stop paying when the rest is too little, the Metadata Upload refuses a top-up the wallet cannot cover, and the Creator Forward and a coin's Earnings Rule report when the wallet holds less of an asset than the Ledger says it should.

The local chain's keys are test only: `localnetKeys` in `tools/localnet/src/index.ts` makes four keypairs on first use (admin, operations, migrate and liquidity) and keeps them in a git-ignored folder of its own, so addresses stay stable between runs.
`migrate` stands in for Raydium's migrate wallet, the only key that may graduate a curve, and is kept apart from the local admin so nothing local leans on a power the platform does not have on a real cluster.
`liquidity` stands in for the market and seeds the pools a buy paid with SOL routes through.
The local admin also holds the mint authority of the cloned Quote Assets, which is how tests fund wallets (`mintLocalQuote`), and the local taxed Quote Asset's mint key is derived in the code from a fixed public string.
On a test stack the Treasury is a fresh address whose key is thrown away (`tools/stack/src/index.ts`).

EVM chains: there is no Operations Wallet and no Treasury there.
One hardware-wallet address of the owner's per chain is the Admin, and three bounded keys sit on the server (the round key, the ladder key and the Keeper, read from the secrets `<CHAIN>_ROUND_KEY`, `<CHAIN>_LADDER_KEY` and `<CHAIN>_KEEPER_KEY`); the EVM record, `docs/features/evm-chain-family.md`, and `docs/adr/0030-evm-keys-custody-and-no-audit.md` cover them.

## The rule it follows

The owner's decisions:

- ADR 0004 (`docs/adr/0004-key-custody.md`, in the repository since 2026-09-27; it carries no status or date line of its own): "We keep that admin key offline (hardware wallet or Squads multisig) and use it only to change PlatformConfig settings", and every day-to-day role "shares one hot operations wallet, as StonkFun does, because the owner chose operational simplicity over splitting roles across a signing service".
  It rejected separate hot keys behind a signing service for v1, and one hot wallet that includes the admin.
  Its consequences: a leaked operations key exposes the revenue in the wallet until it is moved, plus the Reward Tax withdraw authority on every Reward Launch; "the fee, NFT and tax-authority roles can all be re-pointed with the admin key, so recovery is possible"; "Revenue should be swept out of the operations wallet regularly so its balance stays small".
- ADR 0005, accepted by the owner on 2026-10-04 (the runbook's section 0): the hot Operations Wallet writes every curve rule.
- The Treasury is an eligible holder in Reward Rounds (owner, 2026-10-04, `docs/agents/settled.md`).
- "The platform's keys (owner, 2026-10-06; prefix shortened 2026-10-09)" in `docs/agents/settled.md`: admin, Treasury, Operations Wallet and the Platform Token's mint are four file keypairs whose addresses start with `Stoke`.
  The admin and the Treasury are software keys kept offline, not hardware wallets (owner, 2026-10-06, the runbook's section 1), which is why the Reward Engine counts the Treasury as a holder.
  The four keys landed on 2026-10-10 and the owner assigned them on 2026-10-13.
  The prefix is branding only: nothing verifies it, and anyone can grind the same prefix (the runbook's section 1).
- Backups (owner, 2026-10-13, the runbook's section 1): each key on paper, two sets stored apart, and all four imported into a wallet app made for Stoker alone and never connected to a dapp.
- The Platform Token launches through the chosen-mint-key path (stoker#75), and the Treasury is the wallet that launches it (owner, 2026-10-24, the runbook's section 10).
- A fee change is announced ahead (stoker#22) and applied by the cold admin key (`docs/agents/settled.md`).

Agents' calls, the owner's to overrule:

- The admin wallet earns no Volume Rebate beside the Operations Wallet and the Treasury: one of "Three calls the session made and told the owner" (`docs/agents/settled.md`, ADR 0021, 2026-11-12).
- The sweep's defaults, 5 SOL and 1 SOL, stand "unless the owner decides otherwise" in the runbook's section 5, which calls it stoker#14's open question.
- How a chosen mint key is kept (AES-256-GCM under a key derived from `MINT_KEY_SECRET`), the 32-character minimum of that secret, the least sweep float and the Volume Rebates' 0.01 SOL reserve are not recorded as the owner's decisions in any document read for this record.

## Settings

Stoker's own mainnet addresses (the four `Stoke` addresses, its PlatformConfig and its Platform Lookup Table) are written in `docs/runbooks/mainnet.md` and are not repeated here: they belong to `imDev2023/stoker`, and a copy in this record would be one more to keep in step.
This repository deploys nothing over them and has made no keys of its own yet: both blocks of `apps/api/wrangler.jsonc` leave `PLATFORM_CONFIG`, `PLATFORM_ADMIN`, `PLATFORM_LOOKUP_TABLE` and `TREASURY_WALLET` empty.

| Name | Home | Value today | Who may change it |
| --- | --- | --- | --- |
| `PLATFORM_ADMIN` | A var in `apps/api/wrangler.jsonc`; `config()` in `apps/api/src/env.ts` refuses a value `PLATFORM_CONFIG` does not derive from, through LaunchLab's `checkConfig` in `apps/api/src/venues/launchlab/platform.ts` since #21. | Empty in both blocks; a dev or test stack fills it from the local chain's state. Stoker's mainnet admin is in the runbook's section 1. | Nobody once a PlatformConfig exists; the owner picks it once per deployment. |
| `PLATFORM_CONFIG` | A var in `apps/api/wrangler.jsonc`; the address is `launchlabPdas(program).platformConfig(admin)` in `packages/chain/src/pda.ts`. | Empty in both blocks. Stoker's mainnet PlatformConfig is in the runbook's section 12, item 3. | Nobody: it follows from the admin. |
| `OPERATIONS_KEY` | A Worker secret, never in the config file; read by `operationsKey()` in `apps/api/src/env.ts`. | Set by the owner per deployment; a test stack passes the local chain's operations key. Stoker's mainnet Operations Wallet is in the runbook's section 1. | The owner alone. |
| The Operations Wallet's address | No setting: every route and job derives it from `OPERATIONS_KEY`. | Follows the secret. | Follows the secret. |
| The Operations Wallet's roles | Six fields of the PlatformConfig on chain: `fee_wallet`, `nft_wallet`, `transfer_fee_extension_auth`, `vesting_wallet`, `platform_cp_creator`, `curve_rule_manager`. | All the Operations Wallet, which `checkPlatformConfig` in `tools/mainnet/platform-config.ts` verifies field by field. | The admin key, by `update_platform_config`. |
| `TREASURY_WALLET` | A var in `apps/api/wrangler.jsonc`; `config()` refuses mainnet without it. | Empty in both blocks, so nothing is swept; a test stack sets a fresh address. Stoker's mainnet Treasury is in the runbook's section 1. | The owner, by a deploy. |
| The Platform Token's mint key | A row of the table `chosen_mint_keys`, written by `POST /v1/operator/mint-keys`. | Stoker's mainnet: a `Stoke` address, stored for the Treasury on 2026-10-24 (the runbook's sections 1 and 10). None in this project. | The operator, until a launch draft takes it. |
| `MINT_KEY_SECRET` | A Worker secret; its least length is `MINT_KEY_SECRET_MIN_LENGTH` in `apps/api/src/env.ts`. | At least 32 characters; a test stack makes a random one per stack. | The owner alone, and see "How to change it" before rotating it. |
| `ANON_RATE_LIMIT_SALT` | A Worker secret; its least length is `ANON_RATE_LIMIT_SALT_MIN_LENGTH` in `apps/api/src/env.ts`. | At least 32 characters, or the API does not start; a test stack makes a random one per stack (`docs/features/api-keys-and-rate-limits.md`). | The owner alone. |
| `OPERATOR_TOKEN` | A Worker secret, compared by `timingSafeEqual` in `apps/api/src/index.ts`; an empty one refuses every request. | Set by the owner per deployment. | The owner alone. |
| `PLATFORM_LOOKUP_TABLE` | A var in `apps/api/wrangler.jsonc`; the table's authority on chain is the Operations Wallet. | Empty in both blocks. Stoker's mainnet table is in the runbook's section 12, item 4. | Whoever holds the operations key, with `tools/mainnet/lookup-table.ts`. |
| `SWEEP_THRESHOLD_LAMPORTS` | A var in `apps/api/wrangler.jsonc`. | `5000000000` (5 SOL) in the top block, `2100000000` in the devnet block; a test stack uses 5 SOL. | The owner, by a deploy. |
| `SWEEP_FLOAT_LAMPORTS` | A var in `apps/api/wrangler.jsonc`. | `1000000000` (1 SOL) in the top block, `1900000000` in the devnet block; a test stack uses 2 SOL. | The owner, by a deploy; it must stay below the threshold, at or above the least float, and above `KEEPER_MIN_LAMPORTS`. |
| `KEEPER_MIN_LAMPORTS` | Unset; the default is `KEEPER_MIN_DEFAULT_LAMPORTS` in `apps/api/src/env.ts`. | `250000000` (0.25 SOL) everywhere. | The owner, by a deploy; `config()` refuses one that is not under the sweep's float (issue #16). |
| `SWEEP_FLOAT_MIN_LAMPORTS` | A constant in `apps/api/src/env.ts`. | 10,157,120 lamports: four accounts' rent at 2,039,280 each plus 2,000,000. | A code change. |
| `FEE_RESERVE_LAMPORTS` | A constant in `apps/api/src/rebates/engine.ts`. | 10,000,000 lamports (0.01 SOL) the Operations Wallet keeps whatever rebates it owes. | A code change. |
| The top-up margin | A literal in `topUp` in `apps/api/src/metadata.ts`. | 5,000 lamports above `ARWEAVE_TOP_UP_LAMPORTS`, or the top-up is not sent. | A code change. |
| `ALERT_WEBHOOK_URL` | A Worker secret. | Optional; without it alerts are only stored and logged. | The owner alone. |
| The vanity prefix | No setting and no check in the code. | `Stoke`, on stoker's four mainnet addresses. | The owner, only by grinding new keys. |
| The local chain's four keys | Made by `localnetKeys` in `tools/localnet/src/index.ts`. | Random, per checkout, test only. | Anyone, by deleting them and bootstrapping a fresh local chain. |

Funding, from the runbook's section 1: about 5 SOL in the Operations Wallet is comfortable before the first Quote Registry refresh, and the admin key needs about 0.01 SOL.

## Where the code lives

The owning module is `apps/api/src/env.ts`: `Bindings` names every secret and var, `config()` checks the admin against the PlatformConfig and insists on a Treasury on mainnet, and `operationsKey()` is the one place the hot key is read.
`GET /health` runs `config()` alone, so it does not notice a missing or wrong `OPERATIONS_KEY`; that fails the first job or route that needs it.

The hot key's users:

- `apps/api/src/index.ts` hands `operationsKey(env)` to each scheduled job (`quote-registry`, `reward-tax-lock`, `metadata-upload`, `fee-collector`, `creator-forward`, `rebates`, `burn`, `reward-rounds`), to each job's manual run under `/v1/operator/jobs`, and to the launch prepare route for the metadata's data items.
- `apps/api/src/evm/launch.ts` signs an EVM coin's metadata items with it too.
- Its address alone is read by `apps/api/src/routes/revenue.ts` (`GET /v1/revenue`), `apps/api/src/routes/launches.ts` (the holders list's label, and the board's wallets that are never holders), `apps/api/src/routes/trust.ts` (never a Sniper), `apps/api/src/routes/rebates.ts`, `apps/api/src/routes/rewards.ts` and `apps/api/src/routes/evm.ts`.

The cold keys' addresses:

- The admin: `apps/api/src/routes/operator.ts` has the venue of new launches build a due fee change (`Venue.prepareFeeChange`; LaunchLab's, in `apps/api/src/venues/launchlab/platform.ts`, is an unsigned `update_platform_config` transaction with the admin as fee payer) for `POST /v1/operator/fees/prepare`, after `POST /v1/operator/fees/announce`; `platformWallets` in `apps/api/src/rebates/engine.ts` leaves it out of the Volume Rebates; `apps/api/src/routes/trades.ts` uses its address as the stand-in taker when a buy paid with SOL is quoted for no wallet.
- The Treasury: the `sweep` function of `apps/api/src/fees/collector.ts`; `apps/api/src/rewards/snapshot.ts` and `apps/api/src/routes/rewards.ts` count its coins once whatever their age (Holding Weight); `apps/api/src/routes/launches.ts` labels it; `apps/api/src/rebates/engine.ts` leaves it out.

The mint keys:

- `apps/api/src/mintKeys.ts`: `mintKeypair(secret, nonce)` derives a draft's key, `storeChosenMintKey`, `listChosenMintKeys`, `deleteChosenMintKey` and `nextChosenMint` run the chosen keys, and `draftMintKeypair` returns the keypair that signs a draft's launch.
- `apps/api/src/routes/mintKeys.ts`: `GET /v1/operator/mint-keys`, `POST /v1/operator/mint-keys` and `DELETE /v1/operator/mint-keys/:mint`; there is no page for them, the operator calls the API.
- The table `chosen_mint_keys` and the column `mint_key_nonce` of `launch_drafts` in `packages/db/src/schema.ts`; the request and answer shapes `StoreChosenMintKey` and `ChosenMintKeys` in `packages/contract/src/launchModes.ts`.
- `packages/chain/src/launch.ts` signs the launch transaction with the mint key before the Creator signs it.

The tools for the cold key, all read-only on secrets (a keypair file given as an address lends only its public half, and nothing secret is printed):

- `tools/mainnet/platform-config.ts`: `build` prints the unsigned PlatformConfig creation, four instructions with the admin as fee payer, valid for about a minute; `check` decodes a PlatformConfig and names every field that differs from what was decided; `--sign` signs and sends only where the admin is a file keypair.
- `tools/mainnet/fee-change.ts`: `announce` a fee change as the operator, and `apply` it with a file admin keypair on a rehearsal or the local chain; on mainnet the cold device signs what `POST /v1/operator/fees/prepare` hands it.
- `tools/mainnet/lookup-table.ts`: creates or extends the Platform Lookup Table, signed by the operations keypair.
- `tools/mainnet/jupiter-route.ts` signs nothing and takes no key.

The pages: `apps/web/src/components/StatsDashboard.tsx` (both addresses and the sweep's figures, from the API), `apps/web/src/components/Holders.tsx` (the two badges), `apps/web/src/components/OperatorView.tsx` (the admin's unsigned transaction for a due fee change, with the line that the site never holds the admin key).
The web holds no chain key of any kind (ADR 0003).

## What guards it

- `tests/backend/src/config.test.ts`: "is refused without a treasury, since revenue would pile up in the hot operations wallet (ADR 0004)" and "refuses a sweep float too small to pay for the token accounts a sweep opens" prove `GET /health` answers 500 on mainnet for either.
- `tests/backend/src/mainnet-tools.test.ts`: "builds the creation transaction unsigned for the admin, which lands and decodes as expected" proves the built transaction carries no signature, has the admin as fee payer and four LaunchLab instructions, and that after the admin signs it every role field is the Operations Wallet; "decodes the platform's own PlatformConfig as bootstrapPlatform created it" holds the local bootstrap to the same check; the lookup-table tests prove the table's authority is the operations keypair and that a longer list extends the same table; "announces a fee change as the operator and, once it is due, applies it with the admin keypair" proves the tool refuses a keypair that is not the admin's.
- `tests/backend/src/operator.test.ts`: "can't be prepared before the announced time, and after it builds the admin's transaction which changes the fees" proves the API's prepared transaction names the admin and, signed by the admin key, changes the PlatformConfig; "raises an alert when a scheduled job fails, and resolves it when the job succeeds again" proves the `job_failed` alert a poor wallet's job would raise.
- `tests/backend/src/mint-keys.test.ts`: the stored key's secret never comes back in the list, the Creator's next launch takes the address and a retry keeps it, a taken key answers 409 to its removal, the launch after it derives an address again, a launch lands on an address that already holds SOL, a value that is not a keypair is refused, a key stored twice is stored once, and the list answers 401 without the operator's secret.
- `tests/backend/src/fee-collector.test.ts`: "moves the operations wallet's SOL above its float to the treasury once it holds more than the threshold", "sweeps only a token's revenue, leaving anything else the wallet holds in it" and "leaves the wallet alone below the threshold" hold the Sweep to the lamport; "adds up to the revenue totals, per asset and per day" proves `GET /v1/revenue` names both wallets and the threshold; the pool test proves the holders list labels the Treasury.
- `tests/backend/src/reward-launch.test.ts`: the launch test proves the withdraw-withheld authority is the Operations Wallet from launch and the fee-config authority is LaunchLab's own until Graduation; "has its tax authority given up for good once it graduates, recorded on the coin" proves the migration hands it to the Operations Wallet and one run of the job leaves it with nobody.
- `tests/backend/src/rebates.test.ts`: "split a week's budget by the fees each trader paid, under the cap, and pay what reaches the minimum" proves the Operations Wallet's own trades earn nothing.
- `tests/backend/src/holding-weight.test.ts`: "pays a Reward Launch's tax by Weighted Holding: a long holder more per coin than a new one, the treasury once, each payout from the round's own page" proves the Treasury counts once.
- `tests/backend/src/quotes.test.ts` and `tests/backend/src/arweave.test.ts` run the curve rule writes and the metadata's signing and top-up with the operations key ("pays for a large image with SOL from the operations wallet, each step on the Ledger").
- `tests/backend/src/graduation.test.ts` and every file that graduates a coin use `migrateCurve`, signed by the local migrate stand-in.

Not tested:

- That `config()` refuses a `PLATFORM_ADMIN` that `PLATFORM_CONFIG` does not derive from: not tested.
- That `config()` refuses a `MINT_KEY_SECRET` under 32 characters: not tested.
- That a missing `OPERATIONS_KEY` fails a job and not `GET /health`: not tested.
- That `update_platform_config` signed by any key but the admin fails on chain: not tested (the tests only ever sign with the admin).
- Re-pointing the Operations Wallet's roles to a new wallet: not tested, and no tool or endpoint builds that transaction.
- The three low-balance paths (the Volume Rebates' reserve, the refused top-up, the Creator Forward's and an Earnings Rule's shortfall report): not tested.
- That the admin and the Treasury earn no Volume Rebate: not tested (only the Operations Wallet's case is).
- The holders list's "Platform operations" label: not tested.
- That a chosen mint key is unreadable without `MINT_KEY_SECRET`, and that no endpoint ever answers the operations key: not tested.

## How to change it

Rotating the operations key (a leak, or a new deployment):

1. Make the new keypair outside the repository and fund it; this project's keys are never copied from stoker's (the hard rules of `CLAUDE.md`).
2. Have the admin key sign `update_platform_config` so the six role fields name the new wallet: `AllInfo` carries the fee wallet, the Fee Key wallet, the fee-extension authority and the vesting wallet, and `PlatformCPCreator` and `CurveRuleManager` carry the other two (`packages/chain/src/instructions.ts`).
   No script builds this today: `platform-config build` refuses when a PlatformConfig exists, and `POST /v1/operator/fees/prepare` copies the wallets unchanged, so the transaction has to be written, and proven on the local chain as `tests/backend/src/mainnet-tools.test.ts` proves the creation.
3. Set the new `OPERATIONS_KEY` secret (the owner's step; an agent cannot write a Worker secret, `docs/agents/traps/deploy-ops.md`), then check with `platform-config check`.
4. What does not follow the new key on its own, each read from the code: the Platform Lookup Table belongs to the old wallet, and `ensureLookupTable` finds a table by its authority, so the new wallet gets a new table and `PLATFORM_LOOKUP_TABLE` must be set to it; the Fee Keys and any unswept revenue sit in the old wallet until the old key moves them; Turbo's credits are read by the wallet's address (`packages/arweave/src/turbo.ts`); and every place that knows the wallet only through the secret (the holders label, the board's and Bundle Radar's exclusions, the Volume Rebates' exclusion) forgets the old address at once.
5. Not established from the code: whether the withdraw-withheld authority of Reward Launch coins already launched can be re-pointed, and by which key.
   ADR 0004 says the tax-authority role can be re-pointed with the admin key; the code sets that role for new launches through the PlatformConfig and has no instruction that changes it on an existing coin.
6. Rerun `pnpm test:backend`; nothing in `tests/ui` shows a wallet's address as a baseline figure that this changes, since every test stack makes its own.

Changing the Treasury:

1. Set `TREASURY_WALLET` in the environment's block of `apps/api/wrangler.jsonc` and deploy; the next Sweep goes to the new address, and the Stats page and the holders label follow `GET /v1/revenue` and the config.
2. The old Treasury keeps what it holds, and it stops being the wallet that counts once in Holding Weight, since `flatWallet` is the configured address alone.
3. The Sweep's Ledger entries name each destination, so the history stays true.

Changing the sweep's figures: edit `SWEEP_THRESHOLD_LAMPORTS` and `SWEEP_FLOAT_LAMPORTS` in `apps/api/wrangler.jsonc` and deploy.
The page reads them from the API, so no web change is needed; `tests/backend/src/fee-collector.test.ts` reads the stack's own values.
Copies of the figures that would then be stale:

- The comment above `TREASURY_WALLET` in the top-level `vars` of `apps/api/wrangler.jsonc` ("more than 5 SOL, down to 1 SOL") and the devnet block's comment, above `GRADUATION_TARGET_LAMPORTS` in `env.devnet.vars` ("above 2.1 SOL down to 1.9").
- `docs/runbooks/mainnet.md`, under "1. Keys and wallets (owner)", the row that starts "Fee vault and token account rents" ("1 SOL as `apps/api/wrangler.jsonc` sets it"), under "5. The API Worker: production configuration checklist", the row `SWEEP_THRESHOLD_LAMPORTS` (`5000000000`, `1000000000`), and under "8. Permanent metadata on Arweave, and the domain", the bullet that starts "Turbo is paid in SOL" ("The float the Fee Collector leaves (1 SOL)").
- `sweepThresholdLamports` and `sweepFloatLamports` in `startStack` in `tools/stack/src/index.ts` set the test stack's own 5 SOL and 2 SOL, apart from the config file on purpose.

Changing a fee with the cold key: the fee-change flow (`POST /v1/operator/fees/announce`, then `/fees/prepare` once due, signed by the admin key), which the fees' own record covers.

Storing or removing a chosen mint key: `POST /v1/operator/mint-keys` with the Creator's wallet and the key, from the machine that holds the key, once; `DELETE /v1/operator/mint-keys/:mint` while no draft has taken it; `tests/backend/src/mint-keys.test.ts` covers both.

Rotating `MINT_KEY_SECRET`: do not, while any prepared launch could still be retried (the runbook's section 5).
From the code, a new secret derives a different address for every draft's nonce, so a retry of an old draft fails with "derived a different mint key" (`apps/api/src/launch.ts`), and every row of `chosen_mint_keys` becomes undecryptable, since its encryption key is derived from the same secret.
No re-encryption step exists.

Rotating `OPERATOR_TOKEN`: set the secret again; nothing else holds it.

Adding a balance alert for the Operations Wallet: a new kind in the alert enum of `packages/contract/src/index.ts`, raised as `syncKeeperLow` in `apps/api/src/chains/evm/keeper.ts` raises the Keeper's, with a threshold that then needs a home of its own.

What depends on this feature: every scheduled job (none runs without `OPERATIONS_KEY`), the Fee Collector's Sweep, the fee-change flow, the Platform Token's launch, Holding Weight's flat wallet, the Volume Rebates' exclusions and the Stats page.

What cannot be changed:

- The admin of a PlatformConfig, and with it the PlatformConfig's address: a new admin means a new PlatformConfig that orphans every existing Launch (ADR 0004).
- A coin's address once its draft exists, and a chosen mint key once a draft has taken it.
- A Reward Tax's fee-config authority once given up.
- The four vanity addresses, short of grinding new keys.

Other hazards, copies that can drift:

- The four addresses are written in full in `docs/runbooks/mainnet.md` (under "1. Keys and wallets (owner)", the rows "admin (`PLATFORM_ADMIN`)" to "platform-token mint"; the Treasury's and the mint's again under "10. Launch #1: the Platform Token (owner)", and the mint's, cut short, in item 12 of "12. Go-live checklist") and cut short in `docs/agents/settled.md` (under "Platform, keys and policy", the bullet that starts "The platform's keys").
  No code or config file in this repository holds any of them.
- The Operations Wallet's role list is written five times: ADR 0004, the runbook's section 1 table, `createPlatformConfigIx` in `packages/chain/src/instructions.ts`, `platformConfigInstructions` with `checkPlatformConfig` in `tools/mainnet/platform-config.ts`, and `bootstrapPlatform` in `tools/localnet/src/index.ts`, which sends the same four instructions by its own code.
  `tests/backend/src/mainnet-tools.test.ts` holds the last two together.
- Tracked documents gave filesystem locations for stoker's key and secret files until 2026-12-10 (`docs/runbooks/mainnet.md`, `docs/runbooks/evm-mainnet.md`, `docs/agents/settled.md`, `docs/agents/run-and-test.md`, `docs/agents/traps/chain.md`, `docs/agents/traps/deploy-ops.md`); issue #32 of this repository took them out, and each now says only that the files are stoker's, on the owner's machine.
  Two tracked files still name the folder: `CLAUDE.md`, in the hard rule that forbids copying a key from it, and `contracts/script/rehearse.sh`, as a default path.

What the Meteora rebuild will move, as far as the code shows: the admin key's whole power is LaunchLab's (`createPlatformConfigIx`, `updatePlatformConfigIx`, the PlatformConfig derivation that `config()` checks, `tools/mainnet/platform-config.ts`, `tools/mainnet/fee-change.ts`), the Operations Wallet's six roles are PlatformConfig fields, and the local migrate key stands in for Raydium's migrate wallet.
What takes their place is the owner's verdicts of #3, written as ADR 0031 (`docs/adr/0031-solana-on-meteora-dbc-and-damm-v2.md`), and the slices that build them.

## History

- 2026-09-27: ADR 0004 written with the v1 domain model (commit b5ead182, no pull request).
- 2026-09-28: the Fee Collector's Sweep and `TREASURY_WALLET` (commit cc01d3c5), then `PLATFORM_ADMIN` with its derivation check and the fee-change prepare route (commit af3d90c3).
- 2026-10-01, stoker#36: the mainnet scripts `platform-config.ts` and `lookup-table.ts`.
- 2026-10-04: the owner accepted ADR 0005 (the Operations Wallet writes every curve rule) and made the Treasury an eligible holder.
- 2026-10-06: the owner's decision that the platform's keys are four file keypairs with vanity addresses; 2026-10-09: the prefix shortened from `Stoker` to `Stoke` after the grind was measured at 18 days a key.
- 2026-10-07, stoker#75 (pull request stoker#76): the chosen-mint-key path and `POST /v1/operator/mint-keys`.
- 2026-10-08, stoker#85 (pull request stoker#87): `tools/mainnet/fee-change.ts`, with the move to a 1.00% Platform Fee and no Creator Fee.
- 2026-10-10: the four keys landed; 2026-10-13: the owner assigned them, made the paper backups, and stoker's mainnet PlatformConfig and Platform Lookup Table were created (stoker#23); 2026-10-14, pull request stoker#96: their addresses went into stoker's production config.
- 2026-10-15, stoker#23 (pull request stoker#105): the tools exit when done.
- 2026-10-24: the Platform Token's mint key stored on stoker's mainnet API for the Treasury, the owner's choice of launching wallet.
- 2026-11-12, stoker#196 (pull request stoker#198): the platform's own wallets earn no Volume Rebate; stoker#199 (pull request stoker#202): the Treasury counts once in Holding Weight.
- 2026-11-23, stoker#235: ADR 0030, the EVM chains' keys, beside ADR 0004 and not in place of it.
- 2026-12-09, #4: this repository's setup removed stoker's production block and every stoker address from `apps/api/wrangler.jsonc`; this project has no keys of its own yet.
- 2026-12-10, #25: this record written, describing the code as copied from stoker at 2a3ec870; nothing changed.
- 2026-12-10, #21: the admin's derivation check and the fee change's transaction moved behind the venue seam (`docs/features/venue-seam.md`); no key and no setting changed.
