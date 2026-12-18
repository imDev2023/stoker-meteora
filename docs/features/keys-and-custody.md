# The keys and their custody

- In one line: The keys of the platform's own on Solana and the two server secrets that make or guard keys: what each signs, what it cannot do and how it is kept.
- Venue: DBC and DAMM v2 (ADR 0031); the EVM chains' keys are in their own record

This record holds no secret, no key material and no location of a key or secret file.
Where a key or secret file is meant, this record says "kept outside the repository".

## What it does

The platform has no account of its own at Meteora and no admin key on Solana: two wallets and one mint key are all there is, plus two server secrets that make or guard keys.
None of them signs for a Creator or a trader: they sign their own transactions in their own wallets, and the API only builds the others (ADR 0003).
The Operations Wallet does hold what is owed to others until a job pays it: the Creators' share not yet forwarded, what Reward Launches' holders are owed, and the unspent budgets of the Budget Table's rows, none of which the Sweep takes (the `sweep` function of `apps/api/src/fees/collector.ts`).

| Key | Hot or cold | What it signs | What it cannot do |
| --- | --- | --- | --- |
| The Operations Wallet | Hot: its secret key is the Worker secret `OPERATIONS_KEY`. | Every launch config and every Graduation, every scheduled job's transactions (the list is below), the Arweave data items of every coin's Permanent Metadata, and the Platform Lookup Table's creation and extensions. | It cannot change a fee, a tax or a launch shape once a config is made, take liquidity out of a locked position, or hand its roles in a config to another wallet. |
| The Treasury | Cold: the owner's, never on a server. The API knows its address alone (`TREASURY_WALLET`). | Nothing for the API. | No job can move anything out of it: the API holds no key for it. |
| The Platform Token's mint key | Stored once by the operator, encrypted, in the API's database. | One launch transaction: the next launch of the wallet it was stored for, which gives that coin the chosen address (stoker#75). | It is never answered back by any endpoint, and a key a launch draft has taken can no longer be removed. |

The Operations Wallet's roles, each read from the code:

- It pays for every launch config, and each config names it for good as the fee claimer and the leftover receiver (`apps/api/src/venues/meteora/configs.ts`); a config's own address is derived from this key (`configKeypair` in `packages/chain/src/meteora/configKey.ts`).
- The keeper: it sends a sold-out curve's Graduation and pays the pool's rent, and is given the NFT of the coin's one locked position (`apps/api/src/venues/meteora/graduate.ts`).
- The Fee Collector: it claims each curve's fees and each locked position's, and signs the Sweep (`apps/api/src/fees/collector.ts`).
- The Creator Forward, the Volume Rebates, the Reward Engine's rounds, the Burn and the Flywheel: it pays and buys (`apps/api/src/fees/forward.ts`, `apps/api/src/rebates/engine.ts`, `apps/api/src/rewards/engine.ts`, `apps/api/src/burn/engine.ts`).
- The withdrawer of every taxed coin's withheld tax; nobody can change the tax itself, which the `reward-tax-lock` job reads from each coin's mint and records (`apps/api/src/rewardTax.ts`, `taxAuthority` in `apps/api/src/venues/meteora/tax.ts`).
- The Metadata Upload: it signs each coin's two Arweave data items at prepare time and pays ArDrive Turbo's top-ups in SOL (`apps/api/src/metadata.ts`).
- The Platform Lookup Table's authority (`ensureLookupTable` in `tools/localnet/src/index.ts`, used by `tools/mainnet/lookup-table.ts`).

**The operations key cannot simply be replaced.**
A config's fee claimer is this wallet for good, and so is every coin's on it.
After a change of `OPERATIONS_KEY` the API makes new configs for new launches, but `feeClaims` in `apps/api/src/venues/meteora/fees.ts` refuses to collect from a curve whose config pays another wallet than the current one: it names the coin among the run's problems, which fails the run.
So the coins on old configs still need the old key, and no code handles that: their curve fees, their surplus and their withheld tax are the old wallet's to take, a coin there that graduates later still gives the old wallet its locked position, and the positions it already holds stay with it.
#20 carries the decision of how the key would be replaced.

The two server secrets that are not wallets:

- `MINT_KEY_SECRET` derives every ordinary launch's mint key from a nonce kept with the launch draft, so a retry signs for the same coin address and can never mint a second coin; it also encrypts every chosen mint key at rest.
  Whoever holds it could sign for the address of a coin not launched yet (`apps/api/src/env.ts`).
- `OPERATOR_TOKEN` is the bearer secret for every `/v1/operator` endpoint, the mint keys service and the fee announcements among them; the API refuses every operator request without it.

How revenue leaves the hot wallet, in one line: every hour the Fee Collector, after its claims, moves the Operations Wallet's SOL above the float to the Treasury once the wallet holds more than the threshold, and every other asset's unswept revenue whole; the Fee Collector's own record covers the rest.

What a visitor sees: the Stats page shows the Operations Wallet's and the Treasury's addresses with a copy button, and the sweep's two figures, all read from `GET /v1/revenue`; a coin's holders list labels the two wallets "Platform operations" and "Platform treasury"; the rewards page says the Treasury counts as a holder.

Low balance on the Operations Wallet: since issue #16 the `keeper_low` alert is open for `solana` while the wallet holds less than `KEEPER_MIN_LAMPORTS` (0.25 SOL unless set), read by every run of the graduation watch (`watchKeeperBalance` in `apps/api/src/graduation.ts`; the record is `docs/features/graduation.md`, and what the figure pays for is in `docs/features/operator-view-jobs-and-alerts.md`).
The alert kinds are `graduation_stuck`, `reward_tax_unlocked`, `job_failed`, `reward_round_stalled`, `indexer_skipped`, `indexer_behind`, `keeper_low` and `round_root_mismatch` (`packages/contract/src/index.ts`); `keeper_low` is an EVM chain's Keeper's and, for `solana`, the Operations Wallet's.
A job that finds the wallet too poor says so as a problem of its run, which fails the run and raises `job_failed`, posted to `ALERT_WEBHOOK_URL` when that is set: the Volume Rebates keep 0.01 SOL back for network fees and stop paying when the rest is too little, the Metadata Upload refuses a top-up the wallet cannot cover, and the Creator Forward and a coin's Earnings Rule report when the wallet holds less of an asset than the Ledger says it should.

The local chain's keys are test only: `localnetKeys` in `tools/localnet/src/index.ts` makes four keypairs on first use and keeps them in a git-ignored folder of its own, so addresses stay stable between runs.
`operations` is the platform's wallet.
`keeper` is somebody else's keeper, such as Meteora's on mainnet: any wallet may graduate a sold-out curve.
`liquidity` stands in for the market and seeds the pools a buy paid with SOL routes through.
`admin` is the local issuer: it holds the mint authority of the cloned Quote Assets, which is how tests fund wallets (`mintLocalQuote`), and no power over the platform.
On a test stack the Treasury is a fresh address whose key is thrown away (`tools/stack/src/index.ts`).

EVM chains: there is no Operations Wallet and no Treasury there.
One hardware-wallet address of the owner's per chain is the Admin, and three bounded keys sit on the server (the round key, the ladder key and the Keeper, read from the secrets `<CHAIN>_ROUND_KEY`, `<CHAIN>_LADDER_KEY` and `<CHAIN>_KEEPER_KEY`); the EVM record, `docs/features/evm-chain-family.md`, and `docs/adr/0030-evm-keys-custody-and-no-audit.md` cover them.

## The rule it follows

The owner's decisions:

- ADR 0004 (`docs/adr/0004-key-custody.md`, in the repository since 2026-09-27): every day-to-day role "shares one hot operations wallet, as StonkFun does, because the owner chose operational simplicity over splitting roles across a signing service", and "Revenue should be swept out of the operations wallet regularly so its balance stays small".
  It rejected separate hot keys behind a signing service for v1.
  Its dated note of 2026-12-18 says what ADR 0031 ended: the cold admin key, and with it the recovery from a leak by re-pointing the wallet's roles.
- ADR 0031 (owner, 2026-12-09): configs are never closed or changed, Graduation is ours to send and pay for, and the graduated liquidity is one locked position.
- The Treasury is an eligible holder in Reward Rounds (owner, 2026-10-04, `docs/agents/settled.md`).
- "The platform's keys (owner, 2026-10-06; prefix shortened 2026-10-09)" in `docs/agents/settled.md`: file keypairs whose addresses start with `Stoke`.
  The Treasury is a software key kept offline, not a hardware wallet, which is why the Reward Engine counts it as a holder.
  The prefix is branding only: nothing verifies it, and anyone can grind the same one.
- The Platform Token launches through the chosen-mint-key path (stoker#75), and the Treasury is the wallet that launches it (owner, 2026-10-24; `docs/runbooks/mainnet.md`, under "10. Launch #1: the Platform Token (owner)").

Agents' calls, the owner's to overrule:

- The Treasury earns no Volume Rebate beside the Operations Wallet (`docs/agents/settled.md`, ADR 0021, 2026-11-12).
- The sweep's figures on mainnet, 5 SOL and 1 SOL, stand "unless the owner decides otherwise" (`docs/runbooks/mainnet.md`, under "5. The API Worker: production configuration checklist").
- How a chosen mint key is kept (AES-256-GCM under a key derived from `MINT_KEY_SECRET`), the 32-character minimum of that secret, the least sweep float and the Volume Rebates' 0.01 SOL reserve are not recorded as the owner's decisions in any document read for this record.

## Settings

This project has made no keys of its own for a live cluster yet: both blocks of `apps/api/wrangler.jsonc` leave `PLATFORM_LOOKUP_TABLE` and `TREASURY_WALLET` empty, and stoker's addresses are never used here.

| Name | Home | Value today | Who may change it |
| --- | --- | --- | --- |
| `OPERATIONS_KEY` | A Worker secret, never in the config file; read by `operationsKey()` in `apps/api/src/env.ts`. | Set by the owner per deployment; a test stack passes the local chain's operations key. | The owner alone, and see above before replacing it. |
| The Operations Wallet's address | No setting: every route and job derives it from `OPERATIONS_KEY`. | Follows the secret. | Follows the secret. |
| The Operations Wallet's roles | Each launch config on chain: `fee_claimer` and `leftover_receiver`, set by `createConfigIx` in `packages/chain/src/meteora/instructions.ts`. | The Operations Wallet, which the config registry checks before it offers one. | Nobody: a config cannot be changed. |
| `TREASURY_WALLET` | A var in `apps/api/wrangler.jsonc`; `config()` refuses mainnet without it. | Empty in both blocks, so nothing is swept; a test stack sets a fresh address. | The owner, by a deploy. |
| The Platform Token's mint key | A row of the table `chosen_mint_keys`, written by `POST /v1/operator/mint-keys`. | None in this project. | The operator, until a launch draft takes it. |
| `MINT_KEY_SECRET` | A Worker secret; its least length is `MINT_KEY_SECRET_MIN_LENGTH` in `apps/api/src/env.ts`. | At least 32 characters; a test stack makes a random one per stack. | The owner alone, and see "How to change it" before rotating it. |
| `ANON_RATE_LIMIT_SALT` | A Worker secret; its least length is `ANON_RATE_LIMIT_SALT_MIN_LENGTH` in `apps/api/src/env.ts`. | At least 32 characters, or the API does not start; a test stack makes a random one per stack (`docs/features/api-keys-and-rate-limits.md`). | The owner alone. |
| `OPERATOR_TOKEN` | A Worker secret, compared by `timingSafeEqual` in `apps/api/src/index.ts`; an empty one refuses every request. | Set by the owner per deployment. | The owner alone. |
| `PLATFORM_LOOKUP_TABLE` | A var in `apps/api/wrangler.jsonc`; the table's authority on chain is the Operations Wallet. | Empty in both blocks. | Whoever holds the operations key, with `tools/mainnet/lookup-table.ts`. |
| `SWEEP_THRESHOLD_LAMPORTS` | A var in `apps/api/wrangler.jsonc`. | `5000000000` (5 SOL) in the top block, `2100000000` in the devnet block; a test stack uses 5 SOL. | The owner, by a deploy. |
| `SWEEP_FLOAT_LAMPORTS` | A var in `apps/api/wrangler.jsonc`. | `1000000000` (1 SOL) in the top block, `1900000000` in the devnet block; a test stack uses 2 SOL. | The owner, by a deploy; it must stay below the threshold, at or above the least float, and above `KEEPER_MIN_LAMPORTS`. |
| `KEEPER_MIN_LAMPORTS` | Unset; the default is `KEEPER_MIN_DEFAULT_LAMPORTS` in `apps/api/src/env.ts`. | `250000000` (0.25 SOL) everywhere. | The owner, by a deploy; `config()` refuses one that is not under the sweep's float (issue #16). |
| `SWEEP_FLOAT_MIN_LAMPORTS` | A constant in `apps/api/src/env.ts`. | 10,157,120 lamports: four accounts' rent at 2,039,280 each plus 2,000,000. | A code change. |
| `FEE_RESERVE_LAMPORTS` | A constant in `apps/api/src/rebates/engine.ts`. | 10,000,000 lamports (0.01 SOL) the Operations Wallet keeps whatever rebates it owes. | A code change. |
| The top-up margin | A literal in `topUp` in `apps/api/src/metadata.ts`. | 5,000 lamports above `ARWEAVE_TOP_UP_LAMPORTS`, or the top-up is not sent. | A code change. |
| `ALERT_WEBHOOK_URL` | A Worker secret. | Optional; without it alerts are only stored and logged. | The owner alone. |
| The vanity prefix | No setting and no check in the code. | `Stoke`. | The owner, only by grinding new keys. |
| The local chain's four keys | Made by `localnetKeys` in `tools/localnet/src/index.ts`. | Random, per checkout, test only. | Anyone, by deleting them and bootstrapping a fresh local chain. |

Funding: `tools/mainnet/platform-wallet.ts` works out what the Operations Wallet needs (about 1.3 SOL with its defaults, by the runbook), and the lookup table's rent comes on top.

## Where the code lives

The owning module is `apps/api/src/env.ts`: `Bindings` names every secret and var, `config()` insists on a Treasury on mainnet, and `operationsKey()` is the one place the hot key is read.
`GET /health` runs `config()` alone, so it does not notice a missing or wrong `OPERATIONS_KEY`; that fails the first job or route that needs it.

The hot key's users:

- `apps/api/src/index.ts` hands `operationsKey(env)` to each scheduled job that sends (`quote-registry`, `graduation-watch`, `metadata-upload`, `fee-collector`, `creator-forward`, `rebates`, `burn`, `reward-rounds`), to each job's manual run under `/v1/operator/jobs`, and to the launch prepare route, which makes the config a launch needs and signs the metadata's data items.
- `apps/api/src/evm/launch.ts` signs an EVM coin's metadata items with it too.
- Its address alone is read by `apps/api/src/routes/revenue.ts` (`GET /v1/revenue`), `apps/api/src/routes/launches.ts` (the holders list's label, and the board's wallets that are never holders), `apps/api/src/routes/trust.ts` (never a Sniper), `apps/api/src/routes/trades.ts` (the stand-in taker when a buy paid with SOL is quoted for no wallet), `apps/api/src/routes/rebates.ts`, `apps/api/src/routes/rewards.ts` and `apps/api/src/routes/evm.ts`.

The Treasury: the `sweep` function of `apps/api/src/fees/collector.ts`; `apps/api/src/rewards/snapshot.ts` and `apps/api/src/routes/rewards.ts` count its coins once whatever their age (Holding Weight); `apps/api/src/routes/launches.ts` labels it; `apps/api/src/rebates/engine.ts` leaves it out.

The mint keys:

- `apps/api/src/mintKeys.ts`: `mintKeypair(secret, nonce)` derives a draft's key, `storeChosenMintKey`, `listChosenMintKeys`, `deleteChosenMintKey` and `nextChosenMint` run the chosen keys, and `draftMintKeypair` returns the keypair that signs a draft's launch.
- `apps/api/src/routes/mintKeys.ts`: `GET /v1/operator/mint-keys`, `POST /v1/operator/mint-keys` and `DELETE /v1/operator/mint-keys/:mint`; there is no page for them, the operator calls the API.
- The table `chosen_mint_keys` and the column `mint_key_nonce` of `launch_drafts` in `packages/db/src/schema.ts`; the request and answer shapes `StoreChosenMintKey` and `ChosenMintKeys` in `packages/contract/src/launchModes.ts`.
- `apps/api/src/venues/meteora/launch.ts` signs the launch transaction with the mint key before the Creator signs it.

The go-live scripts (`tools/mainnet`), each with its usage in its head comment and all read-only on secrets (a keypair file given as an address lends only its public half, and nothing secret is printed).
`tools/mainnet/args.ts` is what they share: every script that takes `--rpc` refuses one that serves another cluster than the one it is told, and `launch-config`, `keeper` and `lookup-table` sign and send nothing without `--send`.

| Script | What it does | What signs |
| --- | --- | --- |
| `tools/mainnet/platform-wallet.ts` | Checks both wallets before the first launch: what the Operations Wallet needs for configs, Graduations and the float, and that the Treasury is another wallet | Nothing |
| `tools/mainnet/launch-config.ts` | `build` makes a launch config ahead of the first launch, at the address the API itself would use, and shows its cost first; `check` reads one back | The operations keypair |
| `tools/mainnet/keeper.ts` | Graduates a sold-out curve by hand when the API's keeper cannot, a Creator Lock's escrow first | Any wallet with a little SOL |
| `tools/mainnet/lookup-table.ts` | Creates or extends the Platform Lookup Table | The operations keypair |
| `tools/mainnet/fee-change.ts` | Announces new fees as the operator, and lists where each announcement stands ([the fee model](fee-model.md)) | Nothing: the operator token |
| `tools/mainnet/jupiter-route.ts` | Simulates the SOL route against the real Jupiter | Nothing |

The pages: `apps/web/src/components/StatsDashboard.tsx` (both addresses and the sweep's figures, from the API) and `apps/web/src/components/Holders.tsx` (the two badges).
The web holds no chain key of any kind (ADR 0003).

## What guards it

- `tests/backend/src/config.test.ts`: "is refused without a treasury, since revenue would pile up in the hot operations wallet (ADR 0004)" and "refuses a sweep float too small to pay for the token accounts a sweep opens" prove `GET /health` answers 500 on mainnet for either.
- The go-live scripts, `tests/backend/src/mainnet-tools.test.ts`: "refuses an RPC that serves another cluster than the one it is told"; "makes the config a first launch needs at the address the API uses, for the cost it said, and the API launches on it without paying again"; "builds every set of launch options the API offers, each at an address of its own, and no other"; "graduates a sold-out curve by hand, the escrow of a Creator Lock first, from a wallet that is not the platform's"; "says what the operations wallet has to pay for, and names what is wrong with either wallet"; "creates the Platform Lookup Table from a list of quote mints, SOL always included, and extends it later"; "announces new fees as the operator, no sooner than the lead time, and lists where each announcement stands".
  `tools/mainnet/jupiter-route.ts` has no test, since the local chain has no Jupiter.
- The locked position is the platform wallet's, and nobody can take liquidity out of it: `tests/backend/src/meteora-tracer.test.ts`, "is graduated by one run of the graduation watch, into one locked position the platform's wallet holds", and `tests/backend/src/meteora-liquidity.test.ts`, "gives nothing back: the platform's own wallet cannot take a unit of liquidity out of the position".
- Nobody can change a coin's tax: `tests/backend/src/meteora-reward.test.ts`, "records the tax as final from the launch, on the chain's own word" and "alerts the operator once while a coin's mint names someone who could change its tax, and ends the alert once the chain says nobody can".
- `tests/backend/src/operator.test.ts`: "raises an alert when a scheduled job fails, and resolves it when the job succeeds again" proves the `job_failed` alert a poor wallet's job would raise.
- The wallet's least balance: `tests/backend/src/meteora-indexer.test.ts`, "alerts once when the keeper's wallet falls under its least, and closes the alert when the wallet is funded again".
- `tests/backend/src/mint-keys.test.ts`: the stored key's secret never comes back in the list, the Creator's next launch takes the address and a retry keeps it, a taken key answers 409 to its removal, the launch after it derives an address again, a launch lands on an address that already holds SOL, a value that is not a keypair is refused, a key stored twice is stored once, and the list answers 401 without the operator's secret.
- `tests/backend/src/fee-collector.test.ts`: "moves the operations wallet's SOL above its float to the treasury once it holds more than the threshold", "sweeps only a token's revenue, leaving anything else the wallet holds in it" and "leaves the wallet alone below the threshold" hold the Sweep to the lamport; "adds up to the revenue totals, per asset and per day" proves `GET /v1/revenue` names both wallets and the threshold; the Graduation test proves the holders list labels the Treasury.
- `tests/backend/src/rebates.test.ts`: "split a week's budget by the fees each trader paid, under the cap, and pay what reaches the minimum" proves the Operations Wallet's own trades earn nothing.
- `tests/backend/src/holding-weight.test.ts`: "pays a Reward Launch's tax by Weighted Holding: a long holder more per coin than a new one, the treasury once, each payout from the round's own page" proves the Treasury counts once.
- `tests/backend/src/arweave.test.ts` runs the metadata's signing and top-up with the operations key ("pays for a large image with SOL from the operations wallet, each step on the Ledger").

Not tested:

- That a config naming another wallet fails the Fee Collector's run, and anything else after a change of `OPERATIONS_KEY`: not tested.
- That `config()` refuses a `MINT_KEY_SECRET` under 32 characters: not tested.
- That a missing `OPERATIONS_KEY` fails a job and not `GET /health`: not tested.
- The three low-balance paths (the Volume Rebates' reserve, the refused top-up, the Creator Forward's and an Earnings Rule's shortfall report): not tested.
- The holders list's "Platform operations" label: not tested.
- That a chosen mint key is unreadable without `MINT_KEY_SECRET`, and that no endpoint ever answers the operations key: not tested.

## How to change it

Replacing the operations key (a leak): there is no procedure yet, and a new secret alone repairs nothing (`docs/runbooks/mainnet.md`, under "1. Keys and wallets (owner)"; #20 carries the decision).
What does not follow a new key, each read from the code:

1. Every coin on a config of the old key, as "What it does" says: its fees, its withheld tax and its locked position.
2. The Platform Lookup Table belongs to the old wallet, and `ensureLookupTable` finds a table by its authority, so the new wallet gets a new table and `PLATFORM_LOOKUP_TABLE` must be set to it.
3. Unswept revenue sits in the old wallet until the old key moves it, and Turbo's credits are read by the wallet's address (`packages/arweave/src/turbo.ts`).
4. Every place that knows the wallet only through the secret (the holders label, the board's and Bundle Radar's exclusions, the Volume Rebates' exclusion) forgets the old address at once.

Until it is settled, the key is kept in two places alone, the Worker secret and the paper, and the sweep keeps the wallet's balance low.

Changing the Treasury:

1. Set `TREASURY_WALLET` in the environment's block of `apps/api/wrangler.jsonc` and deploy; the next Sweep goes to the new address, and the Stats page and the holders label follow `GET /v1/revenue` and the config.
2. The old Treasury keeps what it holds, and it stops being the wallet that counts once in Holding Weight, since `flatWallet` is the configured address alone.
3. The Sweep's Ledger entries name each destination, so the history stays true.

Changing the sweep's figures: edit `SWEEP_THRESHOLD_LAMPORTS` and `SWEEP_FLOAT_LAMPORTS` in `apps/api/wrangler.jsonc` and deploy.
The page reads them from the API, so no web change is needed; `tests/backend/src/fee-collector.test.ts` reads the stack's own values.
Copies of the figures that would then be stale:

- The comment above `TREASURY_WALLET` in the top-level `vars` of `apps/api/wrangler.jsonc` ("more than 5 SOL, down to 1 SOL") and the devnet block's comment, above `GRADUATION_TARGET_LAMPORTS` in `env.devnet.vars` ("above 2.1 SOL down to 1.9").
- `docs/runbooks/mainnet.md`, under "5. The API Worker: production configuration checklist" ("`SWEEP_THRESHOLD_LAMPORTS` (5 SOL), `SWEEP_FLOAT_LAMPORTS` (1 SOL)").
- `sweepThresholdLamports` and `sweepFloatLamports` in `startStack` in `tools/stack/src/index.ts` set the test stack's own 5 SOL and 2 SOL, apart from the config file on purpose.

Changing a fee takes no key: it is a release of the API for the coins launched after it, announced ahead ([the fee model](fee-model.md)).

Storing or removing a chosen mint key: `POST /v1/operator/mint-keys` with the Creator's wallet and the key, from the machine that holds the key, once; `DELETE /v1/operator/mint-keys/:mint` while no draft has taken it; `tests/backend/src/mint-keys.test.ts` covers both.

Rotating `MINT_KEY_SECRET`: do not, while any prepared launch could still be retried (`docs/runbooks/mainnet.md`, under "5. The API Worker: production configuration checklist"; #20 carries the decision).
From the code, a new secret derives a different address for every draft's nonce, so a retry of an old draft fails with "derived a different mint key" (`apps/api/src/launch.ts`), and every row of `chosen_mint_keys` becomes undecryptable, since its encryption key is derived from the same secret.
No re-encryption step exists.

Rotating `OPERATOR_TOKEN`: set the secret again; nothing else holds it.

What depends on this feature: every scheduled job that sends (none runs without `OPERATIONS_KEY`), every launch, since it may need a config made, every Graduation, the Fee Collector's Sweep, the Platform Token's launch, Holding Weight's flat wallet, the Volume Rebates' exclusions and the Stats page.

What cannot be changed:

- The wallet a launch config names, and so who may claim the fees of the coins on it.
- A coin's address once its draft exists, and a chosen mint key once a draft has taken it.
- A coin's tax, from its launch.

Other hazards, copies that can drift:

- The Operations Wallet's role list is written four times: ADR 0004's note, `docs/runbooks/mainnet.md` under "1. Keys and wallets (owner)", the head comment of `tools/mainnet/platform-wallet.ts`, and here.

## History

- 2026-09-27: ADR 0004 written with the v1 domain model (commit b5ead182, no pull request).
- 2026-09-28: the Fee Collector's Sweep and `TREASURY_WALLET` (commit cc01d3c5).
- 2026-10-04: the owner made the Treasury an eligible holder.
- 2026-10-06: the owner's decision that the platform's keys are file keypairs with vanity addresses; 2026-10-09: the prefix shortened from `Stoker` to `Stoke` after the grind was measured at 18 days a key.
- 2026-10-07, stoker#75 (pull request stoker#76): the chosen-mint-key path and `POST /v1/operator/mint-keys`.
- 2026-11-12, stoker#196 (pull request stoker#198): the platform's own wallets earn no Volume Rebate; stoker#199 (pull request stoker#202): the Treasury counts once in Holding Weight.
- 2026-11-23, stoker#235: ADR 0030, the EVM chains' keys, beside ADR 0004 and not in place of it.
- 2026-12-09, #4: this repository's setup removed stoker's production block and every stoker address from `apps/api/wrangler.jsonc`.
- 2026-12-10, #25: this record written; #32 took the locations of stoker's key and secret files out of every tracked document.
- 2026-12-10, #16: the Operations Wallet is the keeper of every Graduation, with the `keeper_low` alert.
- 2026-12-18, #19: Meteora is the only Solana venue; the feature ran on another venue before. The admin key left with its account, `tools/mainnet/platform-wallet.ts`, `tools/mainnet/launch-config.ts` and `tools/mainnet/keeper.ts` joined the go-live scripts, and what a change of the operations key leaves behind is on record.
