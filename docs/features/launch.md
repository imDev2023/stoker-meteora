# A Launch

- In one line: A Creator fills in one form and signs one transaction, and the coin exists with its bonding curve.
- Venue: DBC

## What it does

A Creator fills in one form (a name, a ticker, a description, an image, up to seven links, the Quote Asset, the launch type, where the earnings go, an optional Creator Lock and an optional First Buy), signs one transaction, and the coin exists with its bonding curve.
This record covers the Solana path, on Meteora's Dynamic Bonding Curve.

What a Creator, an integrator and the operator can rely on:

1. The API builds the launch transaction and the browser only signs it (ADR 0003): `POST /v1/launches/prepare` takes the form as multipart and answers a v0 transaction already signed by the new coin's mint key, so the Creator's wallet adds one signature, as fee payer.
2. The form's fields are checked before anything is stored: a name of 1 to 32 characters, a ticker of 1 to 10 letters, digits or `$`, a description of up to 1,000 characters, links over http or https of up to 200 characters, each kind but the website on its own site's hosts, and an image that really is a PNG, JPEG, WebP or GIF of at most 2 MB.
3. Launches are open to anyone: no allow list, no gate, and a launch sent straight to the Dynamic Bonding Curve on a launch config of ours is a Stoker coin like any other.
4. Every new coin has the launch shape: 1 trillion coins at 6 decimals, 793.1 billion (79.31%) sold on a constant-product curve to within what pairing the target in the pool takes, the rest moving to a DAMM v2 pool at Graduation.
   The launch config holds the shape, so a coin on a config of ours can have no other, and the Indexer takes a launch for ours only when its config is in the registry.
5. The Graduation Target is fixed by the config the launch is made on: the Quote Asset's offered target while the one at the live price is within 5% of it, the live one otherwise (`docs/features/config-registry.md`).
   A retry keeps that target.
   A launch against an asset with no price, or one the curve cannot take, is refused in words (422) and nothing is signed.
   `GET /v1/launch-quote` says beforehand exactly what it gets, the prepare answers the same figures, and the wallet receives exactly that.
   If the buy fails, no coin is created.
   A First Buy that would get no coins, or take every coin on the curve, is refused, and so is one in an asset the Creator's wallet holds too little of.
7. A retry can never create a second coin: `POST /v1/launches/:mint/prepare` rebuilds the same launch for the same coin address from the stored draft, and answers 409 "This coin has already launched." (indexing the coin on the way) when an earlier attempt landed unseen.
   A retry is refused with "Start a new launch." once the price has moved the asset's offered target, or a fee or the launch shape has changed, since the draft was prepared.
   A retry is also held to Copy Protection, as the first prepare was (#40): a draft holds no name, so when another wallet has launched its name, ticker or picture since, the retry answers 409 with that coin until its window has ended (`docs/features/copy-protection.md`).
8. A coin's address is derived, never stored: its mint key comes from `MINT_KEY_SECRET` and a nonce kept with the draft.
   The one exception is the chosen-mint-key path: the operator stores a keypair for one Creator wallet, that wallet's next launch takes its address (the Platform Token's vanity address), a retry keeps it, and the wallet's launch after that derives again.
   A chosen key's secret is never answered by any endpoint.
9. After the wallet confirms, the site reports the signature (`POST /v1/transactions/:signature`) so the coin is indexed at once, asks again while the API's node has not seen it yet, and opens the coin's page.
10. The launch form (`/launch`) is one page without steps: it previews the coin as the board will draw it, simulates the prepared transaction to say what the wallet pays before it asks for a signature, says plainly when the wallet declined or lacks SOL, and after a send whose outcome is unknown offers only "Try again", which finds the coin rather than launching a second.

What this record does not cover, each with its own record:

- The Quote Asset's price and the Graduation Target's size: `docs/features/quote-assets.md`.
- The launch config, which the first launch of a kind makes at prepare time, paid by the operations wallet: `docs/features/config-registry.md`.
- Copy Protection, which prepare refuses with (409) and `POST /v1/launches/check` answers ahead of it: `docs/features/copy-protection.md`.
- The image and the metadata document signed at prepare time and posted to Arweave: `docs/features/permanent-metadata.md`.
- What the Indexer writes when the launch lands: `docs/features/indexer.md`.
- The Creator Lock has its own record: `docs/features/creator-lock.md`.
- The Reward Launch and the Stoke Launch (the `rewardTax` and `liquidityTax` fields and their shares) have their own records.
- Creator Earnings Destinations (the `earningsDestination` field) have their own record.
- Referrals have their own record; nobody refers a Creator's own First Buy.
- Airdrop Mode (the `airdrop` field, its permissions and its payment routes, which share this feature's files) has its own record.
- The anonymous rate limit on prepare requests, the disclaimer and the region gate belong to the platform's records.
- An EVM chain's launch enters through the same `POST /v1/launches/prepare` (a `chain` field hands it to `apps/api/src/evm/launch.ts`) and is part of the EVM chain family's record.

## The rule it follows

- ADR 0003 (`docs/adr/0003-server-built-transactions.md`): the server builds every transaction and the browser only signs; `apps/web` never imports `@launchpad/chain` or a DEX's SDK, which the lint enforces.
- ADR 0031 (`docs/adr/0031-solana-on-meteora-dbc-and-damm-v2.md`, owner, 2026-12-09): the venue, the unchanged launch shape, and a config that pins the shape and the Graduation Target for good.
- ADR 0005 (`docs/adr/0005-price-banded-curve-rules.md`), accepted by the owner on 2026-10-04 and amended on 2026-11-07 for stoker#166: the launch shape, and a Graduation Target set from the live price.
- The launch shape is the owner's decision of 2026-11-02 (stoker#166): 1 trillion coins with the 1 billion shape's 79.31% sold, so targets and market caps keep their figures; the full verdict is in `docs/agents/settled.md`.
- Launches are open to anyone from the first deploy: the owner, 2026-10-14 (stoker#97 closed), in `docs/agents/settled.md` under the platform's keys.
- The chosen-mint-key path is the owner's decision of 2026-10-06 that the Platform Token's address starts with `Stoke` (stoker#75); every other coin keeps a derived address.
- The First Buy, the same-coin retry and the draft are the launch backend's first design (2026-09-27); `CONTEXT.md` defines the First Buy, and the rule that a retry never mints a second coin is written in `docs/agents/traps/chain.md`.
- The owner's rule of 2026-10-26 stands on Solana (First Buy, vesting and labels, never a tax): nothing extra is charged on a coin's first trades, and the First Buy pays the Platform Fee like any other curve trade.
- The link hosts are stoker#223 (2026-11-18), "the owner's to change" by the contract's own comment; the form's look and its one action are the owner's answer of 2026-11-06 on stoker#172.
- Agent's calls, not the owner's: the field limits (32, 10, 1,000, 200 characters, 2 MB), the two compute-unit limits, the derivation of a mint key from a secret and a nonce, and how long the site keeps reporting a launch.

## Settings

The launch shape and what holds it:

| Setting | Home | Value today | Who may change it |
|---|---|---|---|
| The coin's decimals, supply and sale | `LAUNCH_SHAPE` in `packages/chain/src/shape.ts` | 6 decimals; supply `1000000000000000000` raw (1 trillion coins); sale `793100000000000000` raw (793.1 billion, 79.31%) | The owner's decision; then code, which reaches each pairing at its next launch |
| The shape as the chain holds it | The launch config, made by `buildConfig` in `packages/chain/src/meteora/config.ts` | The same figures, read back by `readLaunchConfig` | Nobody, for a config already made |
| The Graduation Target in SOL | `GRADUATION_TARGET_LAMPORTS` in `apps/api/wrangler.jsonc` | 85 SOL (`85000000000`); see `docs/features/quote-assets.md` | The owner |

The request:

| Setting | Home | Value today | Who may change it |
|---|---|---|---|
| Name, ticker and description limits | `PrepareLaunchFields` in `packages/contract/src/index.ts` | 1 to 32 characters; 1 to 10 of `A-Za-z0-9$`; up to 1,000 characters | Code |
| The link kinds and their order | `LINK_KINDS` in `packages/contract/src/index.ts` | telegram, x, website, discord, tiktok, instagram, youtube | The owner (order set 2026-11-02) |
| The hosts each link kind takes | `LINK_HOSTS` and `LINK_HOST_PREFIXES` in `packages/contract/src/index.ts` | `t.me`, `telegram.me`; `x.com`, `twitter.com`; `discord.gg`, `discord.com`; `tiktok.com`; `instagram.com`; `youtube.com`, `youtu.be`; each also under `www.`, `m.` and `mobile.`; a website may be anywhere | The owner |
| The longest link | `LINK_MAX_LENGTH` in `packages/contract/src/index.ts` | 200 characters | Code |
| The image's size and types | `LAUNCH_IMAGE_MAX_BYTES` and `LAUNCH_IMAGE_TYPES` in `packages/contract/src/index.ts` | 2 MiB; PNG, JPEG, WebP, GIF, read from the file's own bytes | Code |
| The First Buy's and the lock's form fields | `LaunchModeFields` and `FirstBuyQuoteQuery` in `packages/contract/src/launchModes.ts` | `firstBuy` a whole number of raw units above zero | Code |

The transaction and the keys:

| Setting | Home | Value today | Who may change it |
|---|---|---|---|
| The program a launch is sent to | `METEORA` in `packages/chain/src/meteora/programs.ts`, from the SDK's own constants | Meteora's Dynamic Bonding Curve, the same on every cluster | Meteora |
| The Platform Lookup Table, which keeps a launch with a First Buy inside one transaction | `PLATFORM_LOOKUP_TABLE` in `apps/api/wrangler.jsonc` | Empty in both environments: a local stack passes its own, and this project has no devnet accounts yet | The operations wallet extends it (`tools/mainnet/lookup-table.ts`) |
| The secret every derived mint key comes from | The Worker secret `MINT_KEY_SECRET`, declared in `apps/api/src/env.ts` | A secret; at least 32 characters (`MINT_KEY_SECRET_MIN_LENGTH`), a random 32 bytes on every test stack | The owner alone; see "How to change it" before touching it |
| How a mint key and the chosen keys' encryption key are derived | `mintKeypair` and `encryptionKey` in `apps/api/src/mintKeys.ts` | HMAC-SHA256 of the secret over `launchpad mint key v1:<nonce>`; AES-GCM under HMAC-SHA256 over `launchpad chosen mint key v1` | Never, for a draft or a stored key that exists |
| A draft's nonce | `newMintKeyNonce` in `apps/api/src/launch.ts`, stored as `launch_drafts.mint_key_nonce` | 16 random bytes, hex | Code |
| The chosen mint keys | Rows of `chosen_mint_keys` (`packages/db/src/schema.ts`), written by `POST /v1/operator/mint-keys` | None unless the operator stores one | The operator, with the operator's bearer credential |
| The compute-unit limits | `LAUNCH_COMPUTE_UNITS` and `FIRST_BUY_COMPUTE_UNITS` in `apps/api/src/venues/meteora/launch.ts` | 400,000 for a launch, 200,000 more with a First Buy | Code, from a measurement (`docs/agents/traps/chain.md`) |

The site:

| Setting | Home | Value today | Who may change it |
|---|---|---|---|
| The form's supply and decimals, for the Supply row and the First Buy's share | `COIN_SUPPLY` and `COIN_DECIMALS` in `apps/web/src/lib/format.ts` | 1,000,000,000,000 and 6: a second copy of `LAUNCH_SHAPE`, see the hazards | Code, with the shape |
| How long the site reports a landed launch | `reportLaunch` in `apps/web/src/lib/api.ts` | 14 attempts, 1.5 seconds apart (about twenty seconds) | Code |
| The wait before the form asks for a launch quote | `QUOTE_DEBOUNCE_MS` in `apps/web/src/components/LaunchOptions.tsx` | 250 ms | Code |

A First Buy has no slippage setting: it is quoted exactly and built with `minAmountOut` equal to the quote, so it lands as quoted or fails whole.

## Where the code lives

The interface is the HTTP contract in `packages/contract` (`PrepareLaunchFields`, `LaunchModeFields`, `PreparedLaunch`, `LaunchModesSummary` in `packages/contract/src/index.ts` and `packages/contract/src/launchModes.ts`); every client, the site included, goes through it.

Behind it, the module that owns a Launch on the API is `apps/api/src/launch.ts`:

- What is the venue's own is behind the venue seam (`docs/features/venue-seam.md`): `launchTerms`, `creatorLockProblem`, `quoteFirstBuy`, `launchConfig`, `offeredConfigs`, `launchAddress` and `prepareLaunch` of `Venue`, in `apps/api/src/venues/meteora/launch.ts` and the files beside it. A draft keeps the venue and the config it was prepared on.
- `launchQuoteAsset` and `resolveLaunchModes` check a request and describe it; `saveDraft`, `loadDraft` and `resolveDraftModes` keep and re-check a draft; `buildLaunch` builds the transaction; `LaunchModeError` and `refuseWith` turn a refusal into a 400 or a 409 with its reason.

The endpoints:

- `POST /v1/launches/prepare` in `apps/api/src/index.ts`: the field and image checks, Copy Protection, the Quote Asset priced, the launch modes, the launch config made or found, the mint key (chosen or derived), the image stored in R2, the `launch_metadata` row, the Arweave items signed, the draft saved, the transaction built.
- `GET /v1/launch-quote` and `POST /v1/launches/:mint/prepare` (the retry) in `apps/api/src/routes/launchModes.ts`, which also holds the airdrop's routes and `GET /v1/creators/:wallet/launch-permissions`.
- `POST /v1/transactions/:signature` in `apps/api/src/index.ts`: the fast path that indexes a reported signature.
- `GET`, `POST` and `DELETE /v1/operator/mint-keys` in `apps/api/src/routes/mintKeys.ts`, over `apps/api/src/mintKeys.ts` (`mintKeypair`, `nextChosenMint`, `draftMintKeypair`, `storeChosenMintKey`, `deleteChosenMintKey`).

The chain side, in `packages/chain` (server-only):

- `packages/chain/src/shape.ts`: `LAUNCH_SHAPE` and `supplyShare`.
- `packages/chain/src/meteora/config.ts` and `packages/chain/src/meteora/shape.ts`: the config that carries the shape, and its curve.
- `packages/chain/src/meteora/instructions.ts` (`launchInstructions`), `packages/chain/src/meteora/quotes.ts` (`quoteFirstBuy`), `packages/chain/src/meteora/pda.ts` (the curve's address) and `packages/chain/src/lookup.ts` (the Platform Lookup Table).

What it calls and does not own:

- `priceLaunch` and `launchQuoteAsBuilt` in `apps/api/src/quotes/assets.ts` (the price and the target), `checkCopies` in `apps/api/src/copies/check.ts`, `signMetadataItems` in `apps/api/src/metadata.ts`, `sniffImageType` in `apps/api/src/images.ts`.

The tables (`packages/db/src/schema.ts`): `launch_drafts` (one row per prepared coin, never deleted, with the `venue` and `config` it was prepared on), `launch_metadata`, `chosen_mint_keys`, `airdrop_recipients`; the Indexer copies a draft's choices onto `launches` when the coin lands.

The site, a pure client:

- `apps/web/src/app/(terminal)/launch/page.tsx` reads the platform and the Quote Assets and mounts the form.
- `apps/web/src/components/LaunchForm.tsx` is the form, its summary and the one action (prepare, simulate, sign, send, confirm, report, open the coin); `apps/web/src/components/LaunchFields.tsx` holds the coin's own fields and links, `apps/web/src/components/LaunchOptions.tsx` the launch type, the earnings, the lock and the First Buy, `apps/web/src/components/QuoteChooser.tsx` the pair.
- `apps/web/src/lib/api.ts` (`prepareLaunch`, `retryLaunch`, `getLaunchQuote`, `reportLaunch`) and `apps/web/src/lib/links.ts` (the links' words and checks, from the contract).
- `apps/web/src/components/HeroPicker.tsx` on the landing hands the form a name and a ticker.

The operator's steps for the Platform Token's launch are section 10 of `docs/runbooks/mainnet.md`.

## What guards it

Backend, black box over HTTP and the local chain:

- `tests/backend/src/launch.test.ts`
  - "goes from the API to the chain to the board, with its metadata resolvable": the curve is on a config whose fees are the operations wallet's, priced in SOL at the platform's Graduation Target, the on-chain metadata names the prepared URI, and the coin reaches the board only once indexed (promises 1, 4, 5).
  - "needs only the Creator's signature: the mint has already signed" (promise 1).
  - "indexes a confirmed signature reported by the client without waiting for the webhook" (promise 9).
  - "launch form validation": an empty name, a ticker with spaces or over 10 characters, a non-http website, a creator that is no address, every link kind on another site and eight ways to fake a host, the hosts that are taken, a missing image, a file that is no image, an image over 2 MB (promise 2).
- `tests/backend/src/launchModes.test.ts`
  - "lands in the launch transaction itself and gets exactly the coins quoted beforehand" and "can't be separated from its launch: if the buy fails, no coin is created" (promise 6).
  - "works in a Quote Asset other than SOL, in its own raw units, paid from the Creator's account of it": the refusal when the wallet holds too little, and the transaction inside Solana's packet size (promise 6).
  - "is refused when it would take every coin on the curve, or get none" (promise 6).
  - "prepares the same coin again, so only one of the two transactions can ever land", "answers that the coin already launched, and indexes it, when an earlier attempt landed unseen", "needs a launch that was prepared" (promise 7).
- `tests/backend/src/mint-keys.test.ts`: "takes the stored key for the Creator's next launch, keeps it on retry, lands with it, then derives again", "lands when the chosen address already holds SOL (mainnet's Platform Token address holds 0.1 SOL)", "refuses a key that is not a keypair, one already used here, and removes an untaken one", with the list never carrying the secret and the routes refusing a caller without the operator's credential (promise 8).
- `tests/backend/src/meteora-tracer.test.ts`
  - "launches with a First Buy on a config made on first use: the launch shape, and every amount the quote's": with the longest name and ticker, inside the 1,232 bytes a transaction may take (promises 4 and 6, and the size limit).
  - "is not the suite's own API's coin: a venue takes a launch for the platform's only on a config of its registry" (promise 3's other side).
- `tests/backend/src/meteora-indexer.test.ts`, "finds a coin a stranger launched on a config of ours by a call straight to DBC, with a First Buy, and lists it on the launch shape" (promise 3).
- `tests/backend/src/meteora-quotes.test.ts`, "prepares a launch again at the Graduation Target it was prepared at, and refuses once the price has moved the offered target" (promises 5 and 7).
- `tests/backend/src/meteora-config-change.test.ts`, "refuses to prepare a launch again on a config that is no longer offered, in words for the Creator, and makes nothing" (promise 7).
- `tests/backend/src/quotes.test.ts`
  - "fixes the Graduation Target at the SOL-equivalent in $symbol's raw units ($decimals decimals)": the target and the launch shape, read from the launch's own config, for a Quote Asset of each kind (promises 4 and 5).
  - "shows a Quote Asset without a reliable price, but refuses to launch against it" (promise 5).
- `tests/backend/src/meteora-lock.test.ts`, "rebuilds the same coin with the same lock on the same config, which then launches with it" (promise 7).
- `tests/backend/src/meteora-reward.test.ts` and `tests/backend/src/reward-launch.test.ts` hold a First Buy to its quote when the coin carries a tax.
- `tests/backend/src/rate-limits.test.ts`: prepare requests are limited sooner than reads for a caller without a key.

The site, Playwright on the full stack (`tests/ui`, run on a Mac only):

- `tests/ui/src/flows.spec.ts`: "a Creator launches a SOL-paired coin and finds it on the board and its coin page" (one signature request, the signing panel's cost), "declining in the wallet launches nothing and says so", "a wallet without enough SOL is told so before signing", "no DEX's SDK, no Anchor and no chain package ships to the browser" (promises 1 and 10).
- `tests/ui/src/launchModes.spec.ts`: "a First Buy in USDC is quoted, reviewed and paid in USDC", "launch options explain what is wrong before anything is prepared", "a launch the network refuses says why, and trying again launches that same coin once", "when a launch can't be confirmed, trying again finds the coin instead of launching a second" (promises 6, 7 and 10).
- `tests/ui/src/launchChecks.spec.ts`: the form's refusals (a file that is no image, a link on another site, a refusal leaving once its cause is fixed) and "a launch the API's node has not seen yet still opens on its coin" (promises 2 and 9).
- `tests/ui/src/pairing.spec.ts`: "a Creator launches a coin paired with a tokenized stock at the exact Graduation Target the transaction fixes" and "a Quote Asset that lost its price by launch time is refused with the reason, and nothing is signed" (promise 5).
- `tests/ui/src/visual.spec.ts` holds the launch page's pixel baselines.

Not tested:

- The API refusing to start with a `MINT_KEY_SECRET` shorter than 32 characters: not tested.
- That a chosen key is encrypted at rest in `chosen_mint_keys`: not tested (the suite reads the API alone, never the table).
- A name over 32 characters and a description over 1,000: not tested (the ticker's limit is).
- A link over 200 characters refused by the API: not tested.
- The 503 "Prices are unavailable right now" when the price source fails during a prepare: not tested.
- A draft that is never launched staying in `launch_drafts` for good: nothing removes one, and nothing tests that.

## How to change it

A field's limit (name, ticker, description, link length, image size or types):

1. Change it in `packages/contract/src/index.ts`; the API and the form's own checks read the contract.
2. Then change the copies listed under the hazards below, and the API reference page (`apps/web/src/app/(terminal)/api/reference.tsx`) where it names the limit.
3. Run `tests/backend/src/launch.test.ts` and `tests/ui/src/launchChecks.spec.ts`; a longer name or more links also changes the transaction's or the metadata's size, so run `tests/backend/src/meteora-tracer.test.ts`, whose first launch is the largest.

A link kind's hosts: edit `LINK_HOSTS` alone; the refusal's sentence, the form's words and the API reference are built from it.

The launch shape (supply, sale, decimals):

1. It is the owner's decision; change `LAUNCH_SHAPE`. A coin already launched keeps its own config's shape, and the Indexer reads it from there.
2. After the deploy the next launch of each pairing makes a config at the new shape (`docs/features/config-registry.md`, which says how to record devnet's answers to the new configs first).
3. Change `COIN_SUPPLY` and `COIN_DECIMALS` in the web, the tests' own figures below, and the UI baselines.

A compute-unit limit: measure first (`UNITS_REPORT=<file> pnpm test:backend`, `docs/agents/traps/chain.md`), then change the constant in `apps/api/src/venues/meteora/launch.ts`.

Storing the Platform Token's address: the operator posts the keypair to `POST /v1/operator/mint-keys` for the launching wallet and launches from that wallet next, and nothing else from it before (`docs/runbooks/mainnet.md`, section 10).

Switching things off:

- There is no switch for launches as a whole; one country loses a feature only by an operator's row in the region gate (ADR 0014).
- A Quote Asset stops taking launches when it has no reliable price or the curve cannot take its mint (`docs/features/quote-assets.md`).
- The First Buy has no switch: refusing the `firstBuy` field in `resolveLaunchModes` would remove it, and the airdrop depends on it.

Hazards, the figures that live in more than one place:

- The launch shape's supply and decimals are repeated in `apps/web/src/lib/format.ts` (`COIN_SUPPLY`, `COIN_DECIMALS`), a copy `docs/agents/settled.md` allows for the launch form alone, since the web may not import `@launchpad/chain`.
- The same figures stand as literals in the tests: `COIN_SUPPLY_WHOLE` in `tests/backend/src/board.test.ts`, `1_000_000_000_000` and the 6 decimals of `COINS` in `tests/backend/src/launchModes.test.ts`, the two raw strings in `tests/backend/src/quotes.test.ts`, and `COIN_DECIMALS` in `tests/ui/src/liquidityLaunch.spec.ts` and `tests/ui/src/taxedCoins.spec.ts`.
- The name's 32 and the ticker's 10 are written three times inside `packages/contract/src/index.ts` (Solana's fields, the EVM fields, the copy check's fields) and again in `apps/web/src/components/LaunchFields.tsx` (`maxLength`), `apps/web/src/components/HeroPicker.tsx` (`NAME_MAX`, `SYMBOL_MAX`) and `apps/web/src/app/(terminal)/launch/page.tsx` (`textFrom`).
- The description's 1,000 is in the contract three times and in `DESCRIPTION_MAX` of `apps/web/src/components/LaunchFields.tsx`.
- "2 MB" is spelled out in the error sentences of `apps/api/src/index.ts`, `apps/api/src/evm/launch.ts`, `apps/api/src/routes/copies.ts`, `apps/web/src/components/LaunchForm.tsx` and `apps/web/src/components/EvmLaunchForm.tsx`, beside `LAUNCH_IMAGE_MAX_BYTES`, and as `2 * 1024 * 1024` in `tests/backend/src/launch.test.ts`.
- The launch's 400,000 compute units are a literal in the direct launches of `tests/backend/src/copies.test.ts` and `tests/backend/src/meteora-tracer.test.ts` (those launches are built outside our code on purpose).
- The Graduation Target's 85 SOL is in `apps/api/wrangler.jsonc` twice (once per environment) and as the default of `tools/localnet/src/cli.ts`.

What depends on a Launch: the Indexer and every page of a coin, Copy Protection (the keys a launch is protected under), the metadata upload (run right after a launch is indexed), the Creator's earnings and the trust figures' First Buy.

What cannot change:

- A launched coin's shape, Graduation Target, Quote Asset, name, ticker and metadata address are fixed on chain; a draft's target and choices are fixed at its first prepare.
- `MINT_KEY_SECRET` and the two derivation labels: changing either makes every open draft derive another address (the retry then fails its own check, "derived a different mint key") and every stored chosen key unreadable.
- A chosen key a draft has taken cannot be removed.
- The config a coin launched on, and with it the coin's fees, target, tax and Creator Lock.

## History

- The feature ran on another venue before #19.
- 2026-09-27: the launch backend, then the launch modes (the First Buy, the airdrop and same-coin retries through drafts and derived mint keys), in stoker's first commits.
- 2026-10-02, stoker#46 (PR stoker#52): the form offers an airdrop only to wallets the operator allowed, and gains its disclaimer.
- 2026-10-03, stoker#44 (PR stoker#58): the metadata is signed at prepare time, so the launch transaction names its Arweave address.
- 2026-10-04: ADR 0005 accepted: the launch shape and the Graduation Target's band are pinned on chain.
- 2026-10-07, stoker#75 (PR stoker#76): the chosen-mint-key path, for the Platform Token's address.
- 2026-10-14: launches open to anyone, no gate (owner; stoker#97 closed).
- 2026-11-02, stoker#136 (PR stoker#165): the launch flow reworked, the coin first and the summary holding the action.
- 2026-11-08, stoker#166 (PR stoker#178): every new coin's supply is 1 trillion.
- 2026-11-08, stoker#172 (PR stoker#173): the launch page as one page without steps, with the coin-card preview.
- 2026-11-10, stoker#113 (PR stoker#193): the `earningsDestination` field and the form's Creator earnings section.
- 2026-11-14 and 2026-11-15, stoker#186 (PRs stoker#210 and stoker#213): the `lockBps`, `lockCliffSeconds` and `lockUnlockSeconds` fields and the form's Creator Lock section.
- 2026-11-14 to 2026-11-16, stoker#183, stoker#214 and stoker#215 (PRs stoker#207, stoker#217 and stoker#219): the `rewardBurn`, `rewardLiquidity` and `liquidityTax` fields.
- 2026-11-17, stoker#222 (PR stoker#226): the launch page tried on the devnet rehearsal, eight defects fixed, `reportLaunch` among them.
- 2026-11-18, stoker#223 (PR stoker#228): each link kind takes its own site's hosts alone.
- 2026-11-28, stoker#253 (PR stoker#288): `POST /v1/launches/prepare` hands a request with an EVM `chain` to that chain family's own path.
- 2026-12-10, #22: this record written.
- 2026-12-10, #21: the launch flow reaches the chain through the venue seam, and a draft and a Launch record their venue and config (migration `0040`); no field, refusal or transaction changed.
- 2026-12-10, #10 and #11: a launch is made on a DBC config, made on first use at the asset's offered target; the prepare endpoint asks the venue for the config before it stores the picture and the metadata.
- 2026-12-10, #40: the retry prepare runs Copy Protection's check on the draft's name, ticker and stored picture.
- 2026-12-18, #90: a retry of a draft whose config new launches are no longer made on is refused, in words.
