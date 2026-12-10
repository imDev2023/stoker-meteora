# Permanent Metadata

- In one line: Every coin's image and metadata JSON are on Arweave, posted through ArDrive Turbo, and the coin's on-chain metadata URI points there, where nobody can change either.
- Venue: Any: the launch transaction carries the address

## What it does

Every coin launched through the API has its image and its metadata JSON on Arweave, posted through ArDrive Turbo, and the coin's on-chain metadata URI points there, where nobody can change either.

- The address is known before the launch.
  `POST /v1/launches/prepare` signs two ANS-104 data items with the operations key, the image and the metadata JSON, and answers `metadataUri`, which is `<gateway>/<id of the metadata item>`.
  An item's id is the hash of its signature, so the launch transaction can carry the address of a document that is not uploaded yet.
- The metadata JSON's `image` is `<gateway>/<id of the image item>`, so the picture is as permanent as the document that names it.
- A retry of a prepared launch (`POST /v1/launches/:mint/prepare`) answers the same `metadataUri`: the items are signed once, when the draft is first prepared, and read back afterwards.
- Nothing is uploaded until the Indexer has seen the launch land.
  The Metadata Upload job only takes items whose coin has a row in `launches`, so a launch that is prepared and never sent is never uploaded and costs nothing.
- The upload runs right after a launch is indexed (the Helius webhook and the fast path `POST /v1/transactions/:signature`), and again every minute on the cron for anything that attempt missed.
- Posting an item twice costs nothing: Turbo holds every item by its id, and the job marks an item `uploaded` only after Turbo's receipt names the id it was signed under.
- Turbo is paid in SOL from the Operations Wallet.
  When an upload is refused for want of credits (HTTP 402), the job sends one top-up to Turbo's deposit address, read live from Turbo, and has Turbo credit it; a transfer Turbo has not credited yet makes the run wait instead of sending a second one.
- Every top-up is on the Ledger as `arweave_top_up`, and every item Turbo charged for as `metadata_upload` against the coin's launch transaction, in lamports at the SOL price Turbo quoted at upload.
  A free item writes no Ledger entry.
- The API serves the same document and picture under its own domain, as a cache: `GET /metadata/<mint>.json` from Postgres and `GET /metadata/<mint>/image` from R2.
  The site reads these and never waits for Arweave; every coin's `image` on the read API is the R2 address.
- A coin's image is a PNG, JPEG, WebP or GIF of at most 2 MB, told by its first bytes and never by the type the upload declares.
  The bytes are stored and signed as they were sent: nothing resizes or re-encodes them.
- The metadata JSON is the Metaplex off-chain shape: `name`, `symbol`, `description`, `image`, `external_url` (the website) and `extensions` with `website`, `twitter`, `telegram`, `discord`, `tiktok`, `instagram` and `youtube`; a link the Creator did not give is left out.
- Every link but the website must be on its own site's hosts, so a Telegram link leads to Telegram.
- The operator sees how many launched coins are on Arweave and how many wait (`metadataUploads` on `GET /v1/operator/overview`), every run of the job (`GET /v1/operator/jobs?job=metadata-upload`), and can run it by hand (`POST /v1/operator/jobs/metadata-upload`).
  A run that ends with a problem fails with every problem in words, which raises the operator's `job_failed` alert until a later run succeeds.
- A coin on an EVM chain that was prepared through the API gets the same two items, uploaded and paid the same way in SOL, with one more tag naming its chain by its chain id.

## The rule it follows

- ADR 0008 (`docs/adr/0008-permanent-metadata-on-arweave.md`), accepted by the owner on 2026-10-03 for stoker#44: Arweave through ArDrive Turbo, signed at prepare time, uploaded once the launch lands, paid in SOL from the operations wallet, R2 and Postgres as the cache and never the on-chain address.
- The owner's decision: permanent metadata on Arweave before the first mainnet launch (stoker#41), since a launched coin keeps its URI for good.
- Never Irys: ADR 0008 records that its Arweave endpoints retire on 2026-11-01.
- Turbo's SDK is not used: it runs in a Worker (`spike/turbo-workers`) but weighs 1.2 MB gzipped for four calls, so `packages/arweave` talks to Turbo's HTTP API itself.
- The settled line in `docs/agents/settled.md` ("Permanent metadata") holds the same verdict, and `CONTEXT.md` defines Permanent Metadata and Metadata Upload.
- The links' hosts (`LINK_HOSTS`) are stoker#223's rule, the owner's to change: a link that leads to another site is how a visitor gets sent to a page that asks for their wallet.
- The order of the links (Telegram first) is the owner's of 2026-11-02.
- Top-ups are an operating cost paid from the Fee Collector's float, never revenue, and no budget counts them (ADR 0008).
- An EVM coin's items name the chain by its id and never by a name (ADR 0028, stoker#253).
- Agent's calls inside the ADR's frame, as the code has them: the tags, the anchor that makes a signature reproducible, the Ledger event indexes, and how long one run waits for Turbo to credit a transfer.

## Settings

Every home below is the only place the figure may be changed; "How to change it" lists the second copies that exist today.

| Setting | Home | Value today | Who may change it |
|---|---|---|---|
| `TURBO_UPLOAD_URL` | default constant in `apps/api/src/env.ts`; a var in `apps/api/wrangler.jsonc` | default `https://upload.ardrive.io`; local dev `http://127.0.0.1:8797` (the stand-in); devnet the default's address | the owner, at deploy |
| `TURBO_PAYMENT_URL` | the same two places | default `https://payment.ardrive.io`; local dev `http://127.0.0.1:8797`; devnet the default's address | the owner, at deploy |
| `ARWEAVE_GATEWAY_URL` | the same two places | default `https://arweave.net`; local dev `http://127.0.0.1:8797`; devnet the default's address | the owner, at deploy; it is in every launched coin's URI for good |
| `ARWEAVE_TOP_UP_LAMPORTS` | `ARWEAVE_TOP_UP_DEFAULT_LAMPORTS` in `apps/api/src/env.ts`; a var in `apps/api/wrangler.jsonc` | default 50,000,000 (0.05 SOL); local dev 50,000,000; devnet 5,000 | the owner, at deploy |
| `METADATA_BUCKET` | the R2 binding in `apps/api/wrangler.jsonc` | `launchpad-metadata` locally; `stoker-meteora-metadata-devnet` on devnet; no mainnet bucket is named | the owner |
| `OPERATIONS_KEY` | a secret of the Worker, read by `operationsKey` in `apps/api/src/env.ts` | never written down here | the owner alone |
| `PUBLIC_API_URL` | a var in `apps/api/wrangler.jsonc`, checked by `publicApiUrl` in `apps/api/src/env.ts` | `http://localhost:8791` in local dev; empty on devnet until the first deploy | the owner, at deploy |
| Mainnet's refusal | `arweaveConfig` in `apps/api/src/env.ts` | on `CLUSTER=mainnet` the three addresses must be https on a public host, never localhost or a bare IP | a pull request |
| Image size limit | `LAUNCH_IMAGE_MAX_BYTES` in `packages/contract/src/index.ts` | 2,097,152 bytes (2 MB) | a pull request |
| Image types | `LAUNCH_IMAGE_TYPES` in `packages/contract/src/index.ts`, told by `sniffImageType` in `apps/api/src/images.ts` | PNG, JPEG, WebP, GIF | a pull request |
| Link kinds and their order | `LINK_KINDS` in `packages/contract/src/index.ts` | telegram, x, website, discord, tiktok, instagram, youtube | the owner's order; a pull request |
| Link hosts | `LINK_HOSTS` and `LINK_HOST_PREFIXES` in `packages/contract/src/index.ts` | t.me, telegram.me; x.com, twitter.com; discord.gg, discord.com; tiktok.com; instagram.com; youtube.com, youtu.be; each also under `www.`, `m.` and `mobile.` | the owner; a pull request |
| Link length | `LINK_MAX_LENGTH` in `packages/contract/src/index.ts` | 200 characters | a pull request |
| Description length | `PrepareLaunchFields` in `packages/contract/src/index.ts` | 1,000 characters | a pull request |
| The items' tags | `signMetadataItems` in `apps/api/src/metadata.ts` | `Content-Type`, `App-Name` (`APP_NAME`, "Stoker"), `Launch-Mint`, and `Chain-Id` on an EVM coin | a pull request; never for an item already signed |
| The items' anchor | `anchor` in `apps/api/src/metadata.ts` | SHA-256 of `APP_NAME`, the item's kind and the coin's address | a pull request; never for an item already signed |
| Signature type | `ED25519_SIGNATURE_TYPE` in `packages/arweave/src/dataItem.ts` | 2 (ANS-104's ed25519) | fixed by ANS-104 |
| R2 key of a coin's image | the literal `images/<mint>` in `apps/api/src/index.ts` | as written | a pull request |
| R2 key of a signed item | `storageKey` in `apps/api/src/metadata.ts` | `arweave/<mint>/image` and `arweave/<mint>/metadata` | a pull request |
| Ledger event indexes | `LEDGER_INDEX` in `apps/api/src/metadata.ts` | 900 for the image, 901 for the metadata JSON | a pull request; never for an entry already written |
| Wait for Turbo's credit in one run | `CREDIT_WAIT_MS` and `POLL_MS` in `apps/api/src/metadata.ts` | 45,000 ms, asked every 500 ms | a pull request |
| Room left for the top-up's own fee | a literal in `topUp` in `apps/api/src/metadata.ts` | 5,000 lamports above the top-up | a pull request |
| The job's schedule | `triggers.crons` in `apps/api/wrangler.jsonc`, matched by `CRONS.graduationWatch` in `apps/api/src/index.ts` | every minute (`* * * * *`) | a pull request and a deploy |
| Cache header of the two routes | literals in `apps/api/src/index.ts` | `public, max-age=31536000, immutable`; the image also `x-content-type-options: nosniff` | a pull request |
| Turbo's endpoints | `packages/arweave/src/turbo.ts` | `POST /v1/tx/solana`, `GET` and `POST /v1/account/balance/solana`, `GET /v1/price/bytes/<n>`, `GET /v1/price/solana/<lamports>`, `GET /v1/info` | Turbo's to change; ours to follow |
| The stand-in's prices and free limit | `TURBO_WINC_PER_BYTE`, `TURBO_WINC_PER_SOL` and `TURBO_FREE_UPLOAD_LIMIT_BYTES` in `tools/stack/src/turbo.ts` | 12,500 winc a byte; 17,900,000,000,000 winc a SOL; 107,520 bytes free | a pull request; tests alone read them |
| The stand-in's port in local dev | `TURBO_PORT` in `tools/stack/src/stand-ins.ts` | 8797; a throwaway stack takes a free port | a pull request |
| A throwaway stack's top-up | `arweaveTopUpLamports` in `tools/stack/src/index.ts` | 20,000,000 lamports (0.02 SOL) | a pull request |

There is no switch that turns the upload off: the job is part of the every-minute cron and of both indexing paths.
The wrangler file's comment on devnet says Turbo cannot be paid in devnet SOL, so there the top-up is set too small to leave the wallet and only items inside Turbo's free tier land on Arweave.

## Where the code lives

The module that owns the feature is `apps/api/src/metadata.ts`, and other code calls only what it exports.

- `signMetadataItems(db, bucket, cfg, operations, metadata, image, chainId?)` signs the two items, keeps their bytes in R2, writes the two `metadata_uploads` rows and answers `metadataUri` and `imageUri`.
- `signedItems(db, mint)` reads a coin's two rows back, or null for a coin from before permanent metadata.
- `arweaveUrl(cfg, id)` is the one place an Arweave address is built: `<gateway>/<id>`.
- `metadataDocument(metadata, imageUrl)` is the one place the metadata JSON's shape is written.
- `uploadMetadata(deps)` is the Metadata Upload job, and `uploadCounts(db)` the operator's two counts.
- `storageKey(mint, item)` is a signed item's key in R2.

Behind it, `packages/arweave` holds what is Arweave's and Turbo's own.

- `packages/arweave/src/dataItem.ts`: `signDataItem` (the deep hash, the tag encoding, the item's bytes and its id), and `parseDataItem`, which reads an item back and checks its signature.
- `packages/arweave/src/turbo.ts`: `uploadDataItem` (which throws `PaymentRequired` on 402), `creditBalance`, `priceForBytes`, `wincForLamports`, `depositAddress` and `creditTransfer`.

What uses it:

- `apps/api/src/index.ts`: `POST /v1/launches/prepare` checks the image (`sniffImageType` in `apps/api/src/images.ts`), stores it in R2, writes the `launch_metadata` row and calls `signMetadataItems`; `GET /metadata/:file` and `GET /metadata/:mint/image` are the cache; `uploadAfterLaunch` runs the job after the webhook or the fast path indexed a launch; the cron runs it every minute; `POST /v1/operator/jobs/metadata-upload` runs it by hand.
- `apps/api/src/launch.ts`: `loadDraft` reads the signed items back and `buildLaunch` puts the metadata item's address into the launch transaction as the coin's URI.
- `packages/chain/src/instructions.ts` writes that URI into LaunchLab's `base_mint_param`, and the Indexer (`apps/api/src/indexer.ts`) stores the URI the chain's event carries as `launches.metadata_uri`.
- `apps/api/src/routes/launches.ts`, `apps/api/src/routes/creatorEarnings.ts`, `apps/api/src/fees/ledger.ts` and `apps/api/src/evm/site.ts` answer a coin's `image` as `<PUBLIC_API_URL>/metadata/<mint>/image`.
- `apps/api/src/routes/copies.ts` applies the same image checks to `POST /v1/launches/check` (see `docs/features/copy-protection.md`).
- `apps/api/src/routes/operator.ts` puts `uploadCounts` on the operator's overview.
- `apps/api/src/evm/launch.ts` is an EVM coin's prepare: the same checks, the same R2 key, the same `launch_metadata` row with its `chain`, and `signMetadataItems` with the deployment's chain id, which becomes the `Chain-Id` tag.
- `apps/api/src/env.ts`: `arweaveConfig` reads the four settings and refuses a temporary address on mainnet.
- `packages/contract/src/index.ts`: the image and link rules the API and the site share; `packages/contract/src/revenue.ts` names the two Ledger kinds and the job; `packages/contract/src/operator.ts` the overview's counts.

Tables (`packages/db/src/schema.ts`):

- `launch_metadata`: one row per prepared coin, keyed by `id` (the coin's address), with `chain`, `creator`, `name`, `symbol`, `description`, `image_key`, `image_content_type`, the seven link columns, `image_hash` (Copy Protection's) and `created_at`.
  `image_key` and `image_content_type` are the prepare's own note of where it put the picture in the bucket and the type it sniffed from the bytes: a record for whoever reads the table, since no code reads either (#40).
  The image route finds the object by the coin's address and takes the type the bucket stored with it, so the two columns can never disagree with what is served, and neither can be dropped or left unwritten without a migration (both are `not null`).
- `metadata_uploads`: one row per item, keyed by `mint` and `item` (`image` or `metadata`), with `arweave_id`, `storage_key`, `bytes`, `status` (`signed` or `uploaded`), `winc`, `lamports`, Turbo's `receipt`, `signed_at` and `uploaded_at` (migration `packages/db/migrations/0014_metadata_uploads.sql`).
- `arweave_top_ups`: one row per transfer, written before it is sent, with `status` (`sent`, `credited` or `failed`), `winc`, `last_valid_block_height` and `error`.
- `ledger_entries`: the `arweave_top_up` and `metadata_upload` entries.

On the site (`apps/web`), `apps/web/src/components/CoinImage.tsx` draws a coin's image with a lettered tile until it loads or if it fails, `apps/web/src/components/LaunchForm.tsx` and `apps/web/src/components/LaunchFields.tsx` check a picked file before anything is sent, and `apps/web/src/lib/links.ts` holds the links' words over the contract's rules.

The stand-in is `tools/stack/src/turbo.ts`: Turbo's upload service, its payment service and an Arweave gateway on one port, which checks every item's signature with `parseDataItem`, charges above its free limit, answers 402 without credits, credits SOL sent to its deposit address on the local chain, serves an item at `/<id>`, and lists what it holds at `GET /stand-in/items`.
`pnpm stand-ins` (`tools/stack/src/stand-ins.ts`) starts it for local dev, and every throwaway stack starts its own (`tools/stack/src/index.ts`).

## What guards it

- `tests/backend/src/arweave.test.ts`, "puts a launched coin's image and metadata on Arweave, where the on-chain URI resolves, once the launch has landed": prepare answers an address on the gateway that is 404 and not held before the launch is sent; a retry answers the same `metadataUri`; after the launch is indexed the document and its image resolve on the gateway, the image byte for byte; `GET /metadata/<mint>.json` equals the document on Arweave; small items cost nothing; a second run of the job uploads nothing and the stand-in counts one post; the operator's counts move.
- `tests/backend/src/arweave.test.ts`, "pays for a large image with SOL from the operations wallet, each step on the Ledger": an image above the free limit is charged and the metadata JSON is free; exactly one `arweave_top_up` entry of the configured amount to Turbo's deposit address; one `metadata_upload` entry for the coin, against the launch transaction, in lamports at Turbo's price rounded up; the run that paid succeeded and reports the credits left.
- `tests/backend/src/launch.test.ts`, "goes from the API to the chain to the board, with its metadata resolvable": the coin's on-chain metadata account holds `metadataUri`; the document on the gateway carries the name, ticker, description, `external_url` and all seven links under `extensions`; the image is on the gateway with its content type and bytes.
- `tests/backend/src/launch.test.ts`, "launch form validation": "requires an image", "rejects a file that is not an image, whatever its declared type", "rejects images over 2 MB", and the tables of links taken and refused by host.
- `tests/backend/src/launchModes.test.ts`, "prepares the same coin again, so only one of the two transactions can ever land": a retry keeps `metadataUri`.
- `tests/backend/src/config.test.ts`, "refuses the settings that only work on the local chain: static prices, local route pools, a plain-http RPC, the Turbo and Jupiter stand-ins": a mainnet API does not start with a plain-http gateway or a Turbo upload address on a bare IP.
- `tests/backend/src/evm-launch.test.ts`, "a reported launch turns from pending to indexed, and the coin's page shows what the form held": an EVM coin's metadata is 404 before the Indexer has read the launch and resolves after, its item carries `Launch-Mint` and `Chain-Id`, and its image answers 200 as `image/png` at `/metadata/<coin>/image`; the same file's refusals hold "an image is required" and "image must be PNG, JPEG, WebP or GIF" on that path.
- `tests/ui/src/flows.spec.ts`, "a Creator launches a SOL-paired coin and finds it on the board and its coin page": the coin page's image loads from the API's address as `image/png`, byte for byte what the form sent.
- `tests/ui/src/launchChecks.spec.ts`, "a file that is no image is refused when it is picked, and one that can't be read is taken back out": the form's own check of a picked file.
- `tests/backend/src/evm-robustness.test.ts`, "every Solana job succeeds with EVM coins on the board, whatever the order of the files": the job run by hand, and again through the every-minute tick (`/__scheduled` with the cron's string), ends `succeeded` or `skipped`; it proves the tick reaches the job, not what the job uploads.

Not tested:

- A draft that is never sent, with the job run over it: the tests check only the moment between prepare and landing; the guarantee is the job's join on `launches`.
- The top-up's refusals and waits: a second top-up held back while one is in flight, an operations wallet too poor for one, Turbo still wanting payment after one, a transfer that fails or expires, and a transfer credited by a later run.
- A signed item missing from R2, and Turbo answering another id than the one signed.
- The `job_failed` alert for this job by name.
- JPEG, WebP and GIF: every test sends a PNG, so three of `sniffImageType`'s four signatures are not tested.
- The cache header and `nosniff` on the two routes, and `GET /metadata/<mint>.json` for a coin from before permanent metadata (the R2 image address in its document).
- The cron picking up an item the run after indexing missed: the tick is shown to reach the job, but no test leaves an item behind for it.
- `TURBO_PAYMENT_URL` on mainnet, by itself.
- The real ArDrive Turbo and `arweave.net`: no suite talks to either; every test runs against the stand-in, and `packages/arweave` has no unit tests of its own beyond the stand-in parsing what it signs.

## How to change it

Read `docs/agents/traps/api-jobs.md` first (the Ledger's event indexes, Turbo's free tier in tests) and `docs/agents/traps/deploy-ops.md` before any deploy.

- The image size limit: change `LAUNCH_IMAGE_MAX_BYTES` in `packages/contract/src/index.ts`.
  The words "2 MB" are written out beside it and must follow: the API's refusals in `apps/api/src/index.ts`, `apps/api/src/routes/copies.ts` and `apps/api/src/evm/launch.ts`, the form's in `apps/web/src/components/LaunchForm.tsx` and `apps/web/src/components/EvmLaunchForm.tsx`, the test's own figure in `tests/backend/src/launch.test.ts`, and ADR 0008's and `docs/runbooks/mainnet.md`'s arithmetic of launches per top-up.
- An image type: add it to `LAUNCH_IMAGE_TYPES` and its first bytes to `sniffImageType` in `apps/api/src/images.ts`, which is a second list of the types by nature.
  The words "PNG, JPEG, WebP or GIF" are written out in the same three API files and two forms, and the file picker's `accept` in `apps/web/src/components/LaunchFields.tsx` is a literal copy of the list.
  The image's difference hash must be able to read the new type, or Copy Protection answers `unchecked` for it (`docs/features/copy-protection.md`).
- The top-up: set `ARWEAVE_TOP_UP_LAMPORTS` for the environment in `apps/api/wrangler.jsonc`; the default is `ARWEAVE_TOP_UP_DEFAULT_LAMPORTS`.
  The figure is repeated in the comment above the var, in `docs/runbooks/mainnet.md` and in ADR 0008; a throwaway stack sets its own in `tools/stack/src/index.ts`, on purpose.
- The gateway or Turbo's addresses: set the three vars; mainnet refuses anything that is not https on a public host.
  The defaults are repeated as devnet's vars in `apps/api/wrangler.jsonc`, in `tests/backend/src/config.test.ts` and in `docs/runbooks/mainnet.md`.
  A new gateway changes the address of coins launched afterwards only.
- A new field in the metadata JSON: add it to `metadataDocument`, to `launch_metadata` (a migration) and, when the form sends it, to `PrepareLaunchFields`.
  The description's 1,000 characters are written three times in `packages/contract/src/index.ts` (Solana's fields, an EVM chain's, and the copy check's) and once more as `DESCRIPTION_MAX` in `apps/web/src/components/LaunchFields.tsx`.
- A new kind of link: add it to `LINK_KINDS` and `LINK_HOSTS`, a column to `launch_metadata`, a key to `metadataDocument`'s `extensions`, both prepare handlers' inserts, and its label in `apps/web/src/lib/links.ts` (`docs/agents/traps/web.md` has the list).
- Switching the upload off: there is no setting.
  It means removing `uploadAfterLaunch` from the webhook and the fast path and the job from the cron in `apps/api/src/index.ts`; signed items then wait in R2 as `signed`, and each coin's on-chain URI answers nothing until they are posted.
- The schedule: the cron string lives in `apps/api/wrangler.jsonc` (once at the top and once more for devnet) and again as `CRONS.graduationWatch` in `apps/api/src/index.ts`, which a Cron Trigger's own string is compared with, so the three must match or the job stops running.
  The tests hold more copies: `GRADUATION_WATCH_CRON` in `tools/stack/src/index.ts`, and the string itself in `tests/backend/src/graduation.test.ts` and `tests/backend/src/reward-launch.test.ts`.
- The R2 key of a coin's image is written three times as a literal (`apps/api/src/index.ts` twice, `apps/api/src/evm/launch.ts` once), and `launch_metadata.image_key` stores it but nothing reads the column: the image route builds the key from the address again.
  A change of the key's form must change all three and leaves `image_key` true only for the coins prepared after it (see the table's note under "Where the code lives").
  The image's address `<PUBLIC_API_URL>/metadata/<mint>/image` is built in five places (the four route files above and `GET /metadata/:file`); change them together.
- The cache header is the same literal on both routes; a document or image is served as immutable for a year, so a change to what a route answers does not reach a browser that already holds it.
- The stand-in's prices: `tests/backend/src/arweave.test.ts` keeps its own copies of the three figures of `tools/stack/src/turbo.ts` and fails when they part.

What depends on it: the launch transaction (`docs/features/launch.md`), the Indexer's trigger of the upload and its `launches` rows (`docs/features/indexer.md`), Copy Protection's image hash on the same bytes and row (`docs/features/copy-protection.md`), every list and page that shows a coin's image, the Ledger and the operator view (both recorded by other lanes), and the Operations Wallet's float, which pays the top-ups.
The pictures of wallets and X accounts on a chart share the bucket and nothing else (`docs/features/chart-marks.md`).

What cannot change:

- An item already signed: its id is the hash of its signature, and a launched coin's URI names it on chain for good.
  Changing a tag, the anchor, `APP_NAME` or `metadataDocument` changes the items of coins prepared afterwards alone; a draft already prepared keeps the items in `metadata_uploads`.
- The operations key signs the items, so a new operations key signs later coins' items under another owner; earlier items stay valid.
- A gateway address already on chain; this is why mainnet refuses a temporary one.
- A Ledger entry: the table is append-only.

The Meteora rebuild (ADR 0031) leaves this module as it is: `apps/api/src/metadata.ts` reads nothing of LaunchLab's, only a coin's row in `launches`.
What moves is around it: the launch transaction that carries the URI is LaunchLab's today (`packages/chain/src/instructions.ts`), and slice #10 writes the same address into the Meteora launch; the comments in `apps/api/src/env.ts` and ADR 0008 say the URI cannot change because LaunchLab holds the update authority, a sentence that slice must restate for the new venue.
Slice #16 moves the Indexer, which must keep answering `launched` so the upload still runs right after a launch, and must keep writing `launches.created_signature` and `created_slot`, which a `metadata_upload` entry is keyed by.
Each updates this record when it lands.

## History

- 2026-09-27, stoker's first backend commit: launch metadata hosted by the API (the `launch_metadata` table, the image in R2, `sniffImageType`).
- 2026-10-03, stoker#44 (PR stoker#58), ADR 0008: permanent metadata on Arweave through ArDrive Turbo; `packages/arweave`, `apps/api/src/metadata.ts`, the stand-in, migration 0014.
- 2026-11-02, stoker#136 (PR stoker#165): the links became seven, with TikTok, Instagram and YouTube in the document's `extensions` (migration 0023).
- 2026-11-18, stoker#223 (PR stoker#228): every link but the website takes its own site's hosts alone (`LINK_HOSTS`).
- 2026-11-25, stoker#252 (PR stoker#272): the three tables carry a `chain` (migration 0035).
- 2026-11-28, stoker#253 (PR stoker#288): an EVM coin prepared through the API gets its two items, with the `Chain-Id` tag.
- 2026-12-02, stoker#257 (PR stoker#314): the `Chain-Id` tag takes the deployment's own chain id, so a testnet's coin names the testnet.
- 2026-12-04, stoker#315 (PR stoker#319): the operator's counts fixed to count each coin's own uploads.
- 2026-12-09, #4: this repository's devnet bucket is `stoker-meteora-metadata-devnet`, never stoker's.
- 2026-12-10, #22: this record written, as the product stands.
- 2026-12-10, #40: `launch_metadata.image_key` and `image_content_type` said for what they are, a written note nothing reads; no code and no column changed.
