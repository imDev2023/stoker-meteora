# Copy Protection

- In one line: For a window after a coin launches nobody but its Creator may launch its name, its ticker or its image; afterwards a copy carries a label naming the original.
- Venue: Any: reads the index alone

## What it does

For a window after a coin launches on Stoker, nobody but its Creator may launch another coin with its name, its ticker or its image, on any chain Stoker runs on.
After the window anyone may, and a coin that takes an earlier coin's name, ticker or image carries a label naming that coin and stays listed.

What a Creator, a trader and a client of the API can rely on:

- **The check before sending.** `POST /v1/launches/check` takes a name, a ticker and an image, each optional, and the Creator's wallet, and answers one verdict per field sent: `free`, `taken` (with the protected coin, the kind of copy and the sentence a prepare would refuse with) or, for an image alone, `unchecked`.
  It also answers `protectionSeconds`, the window every launch gets.
- **The refusal.** `POST /v1/launches/prepare` runs the same check and answers 409 with `{ error, copy }` for the first field found taken, the ticker first, then the name, then the image.
  The `error` is the same sentence the check gave as `reason`.
- **By any fold.** A ticker or name is the same when its folded key is equal: case, `$` and other punctuation, lookalike letters of other scripts, leetspeak digits and claim words such as OFFICIAL, REAL, V2 or a trailing 2 all fold away.
  One edit away on keys of five characters or more, or a derivative word such as BABY or MINI in front, is a near copy (`kind: "near"`) and is refused like a copy.
- **The image.** A resized, re-encoded or recoloured copy of a protected coin's picture is taken (`kind: "image"`).
  A picture the API cannot hash (WebP, GIF, an interlaced PNG, under 16 pixels a side, over 4 million pixels, or too flat) is `unchecked`: it is never refused, and the coin launched with it protects no image.
- **The Creator's own.** A coin never counts against the wallet that launched it, so a Creator may reuse their own name, ticker and image on the chain where they launched them.
  The same person's wallet on another chain family is another address and is refused like anyone else.
- **Every chain.** A name protected on Solana is refused on an EVM chain, and the reverse; a verdict names the chain of the coin it found.
  Every Solana coin is protected, one launched without the API included.
  An EVM coin is protected only when it was launched through the API; one sent straight to the factory protects nothing.
- **Protected once indexed.** A coin protects its name from the moment the Indexer has written it, from its launch's own time; a prepared launch that never lands holds nothing.
- **The label.** When a launch is indexed and it takes an earlier coin's name, ticker or image (after that coin's window, or inside it by a launch made without the API or prepared just before the original was indexed), the coin carries `copyOf` on its summary: the earlier coin, when it launched, and how it copies (`ticker`, `name`, `image` or `near`).
  The original is never a copy of the later coin.
- **Until when.** Every coin's summary carries `protection.until`, its launch time plus the window.
- **On the site.** The launch form shows each field's verdict under it as the Creator types, and a coin's page has a "Copy protection" row in its About block: the window's length, when it ends or ended, and the label when the coin is a copy.
  The form never blocks on a copy verdict; the refusal is prepare's.
  The board's rows and cards show no label.

## The rule it follows

- ADR 0012 (`docs/adr/0012-copy-protection-window.md`), accepted by the owner on 2026-10-26 (stoker#120, item 1): a window, not a permanent registry, because a dead coin would hold its ticker for good and bots could lock names by mass-launching.
- The owner's decisions: the feature itself, the window as a setting (seven days, which may become thirty), near copies refused inside the window like copies (the owner's default of 2026-10-26), and the Creator's right to reuse their own.
- An agent's calls, recorded in the ADR and the owner's to overrule: the three folded keys and their word lists, the five-character floor for near matches (from Top-pad's copycat research of 2026-10-26), the 64-bit difference hash and its distance of 10 as "a starting value to re-measure on real launches".
- The amendment of 2026-11-25 (stoker#253, and stoker#279 item 1): the window covers every chain, every Solana coin is protected, and an EVM coin only when Stoker holds its prepared record.
- The settled verdict is in `docs/agents/settled.md` ("Copy Protection"), and the term in `CONTEXT.md`.
- Not decided: which coins outside Stoker are protected (a Quote Asset's own ticker, Jupiter-verified coins); ADR 0012 leaves it as a follow-up on stoker#120.
  On an EVM chain a Stock Token's ticker and the chain's brand names are refused by that chain's own naming rules (`apps/api/src/evm/names.ts`, ADR 0028), which are not Copy Protection and only share its folding.

## Settings

| Setting | Its home | Today | Who may change it |
|---|---|---|---|
| The window | The API's variable `COPY_PROTECTION_SECONDS`, set per environment in `apps/api/wrangler.jsonc` (the top-level `vars` and `env.devnet.vars`), read into `cfg.copyProtectionSeconds` by `apps/api/src/env.ts` | `604800` (seven days) in both; 45 on every test stack (`tools/stack/src/index.ts`) | The owner |
| The window when the variable is unset | `COPY_PROTECTION_DEFAULT_SECONDS` in `apps/api/src/env.ts` | `7 * 86_400` | The owner |
| The image distance that makes a copy | `COPY_DISTANCE` in `apps/api/src/copies/imageHash.ts` | 10 bits of 64, or under | An agent, re-measured on real launches (ADR 0012) |
| The smallest picture compared | `MIN_HASHED_SIDE` in `apps/api/src/copies/imageHash.ts` | 16 pixels a side | An agent |
| The flattest picture compared | `MIN_HASH_BITS` in `apps/api/src/copies/imageHash.ts` | fewer than 6 bits set is not compared | An agent |
| The largest picture decoded | `MAX_PIXELS` in `apps/api/src/copies/imageHash.ts` | 4,000,000 pixels | An agent |
| The hash's grid | `cols` and `rows` in `dHash`, `apps/api/src/copies/imageHash.ts` | 9 by 8 grey cells, 64 bits, stored as 16 hex digits | Nobody without recomputing every stored hash |
| Near matches count from | `MIN_NEAR` in `apps/api/src/copies/keys.ts` | 5 characters | An agent |
| Lookalike letters | `LOOKALIKES` in `apps/api/src/copies/keys.ts` | Cyrillic, Greek and a few others mapped to Latin capitals | An agent |
| Leetspeak digits | `LEET` in `apps/api/src/copies/keys.ts` | 0, 1, 3, 4, 5, 7, 8 read as O, I, E, A, S, T, B | An agent |
| Claim words | `CLAIM_AFFIXES` in `apps/api/src/copies/keys.ts` | `OFFICIAL`, `ORIGINAL`, `REAL`, `THE`, `OG`, `CTO`, `ONSOL`, `COIN`, `TOKEN`, `V2`, `V3`, `II`, `2`, `3` | An agent |
| Derivative words | `DERIVATIVE_AFFIXES` in `apps/api/src/copies/keys.ts` | `BABY`, `MINI`, `LIL`, `KID`, `SUPER`, `MEGA`, `GIGA`, `SON`, `DAUGHTER`, `JR` | An agent |
| What an affix must leave | The literal `4` in `coreKey` and `nearTo`, `apps/api/src/copies/keys.ts` | 4 characters | An agent |
| How many launches one check reads | `WINDOW_ROWS` in `apps/api/src/copies/check.ts` | the newest 20,000 | An agent |
| The form's wait before asking | `DEBOUNCE_MS` in `apps/web/src/components/CopyCheck.tsx` | 350 ms | An agent |
| The order a refusal names | `firstCopy` in `apps/api/src/copies/check.ts` | ticker, name, image | An agent |

There is no switch that turns Copy Protection off, no per-coin exemption and no table of claims: the window is a coin's launch time plus the setting, read at check time.
The image's size and type limits on the check (`LAUNCH_IMAGE_MAX_BYTES`, `LAUNCH_IMAGE_TYPES` in `packages/contract/src/index.ts`) are the launch's own and belong to `docs/features/launch.md`.
`MIN_CORE` (3) in `apps/api/src/copies/keys.ts` is read only by `sameAs`, which nothing calls: it is not a setting in force.

## Where the code lives

The module is `apps/api/src/copies/`, and its interface is `apps/api/src/copies/check.ts`:

- `checkCopies(db, cfg, candidate, now, { window })` answers the three verdicts.
  It reads the launches inside their window at `now` (every earlier launch when `window` is false), newest first, leaves out the candidate's own Creator, and keeps Solana's coins and the EVM coins whose `metadata_uri` is not empty.
- `firstCopy(verdicts)` is the one field a prepare refuses with and the Indexer labels with.
- `launchKeys(name, symbol)` is the pair of keys a launch is stored with.

Behind it:

- `apps/api/src/copies/keys.ts`: the strict, loose and core keys, `nearTo` and the edit distance.
- `apps/api/src/copies/imageHash.ts`: `imageHash(bytes, contentType)`, `hashDistance`, a PNG decoder of its own and JPEG through `jpeg-js`.

Who calls it:

- `apps/api/src/routes/copies.ts`: `POST /v1/launches/check`, mounted in `apps/api/src/index.ts`.
  For an EVM chain it adds that chain's naming `refusals` from `apps/api/src/evm/names.ts`.
- `apps/api/src/index.ts`: Solana's `POST /v1/launches/prepare` hashes the image, checks, refuses with 409, and stores the hash on `launch_metadata`.
- `apps/api/src/evm/launch.ts`: an EVM chain's prepare does the same on its first call; a later call names the stored picture by its salt and checks the name and ticker alone.
- `apps/api/src/indexer.ts` (`indexLaunch`): when a Solana launch lands it stores the keys and the hash and labels a copy, checking at the launch's block time with `window` false.
- `apps/api/src/evm/prepared.ts` (`preparedColumns`, called by `apps/api/src/chains/evm/indexer.ts`): the same for an EVM coin, from the record its launch was prepared with; a coin with no record gets its keys, an empty `metadata_uri` and so no protection.
- `apps/api/src/routes/launches.ts`: `protection.until` and `copyOf` on every coin summary, the earlier coin joined by `launches.copy_of`.

Not a caller: `POST /v1/launches/:mint/prepare` (`apps/api/src/routes/launchModes.ts`), which prepares a stored draft again for the same coin address, runs no check.

The data (`packages/db/src/schema.ts`, migration `packages/db/migrations/0021_copy_protection.sql`):

- `launches.name_key` and `launches.symbol_key`: the core keys, indexed, set when the launch is indexed.
- `launches.image_hash`: 16 hex digits or null, copied from `launch_metadata.image_hash`, which prepare wrote.
- `launches.copy_of` and `launches.copy_kind`: the label, null for an original.
- `launches.metadata_uri` and `launches.chain`: what makes an EVM coin protected.

The contract (`packages/contract/src/index.ts`): `CopyKind`, `ProtectedCoin`, `CopyVerdict`, `CopyCheckFields`, `CopyCheck`, and `protection` and `copyOf` on `LaunchSummary`.

The site:

- `apps/web/src/components/CopyCheck.tsx`: `useCopyCheck`, the hook both launch forms call, and the verdicts' words; it asks through `checkCopy` in `apps/web/src/lib/api.ts`.
- `apps/web/src/components/LaunchFields.tsx`: `CheckedField` and `CheckLine`, the line under each field (`data-field`, `data-status`).
- `apps/web/src/components/LaunchForm.tsx` and `apps/web/src/components/EvmLaunchForm.tsx`: the two forms.
- `apps/web/src/components/CoinFacts.tsx` and `apps/web/src/components/EvmCoinFacts.tsx`: the "Copy protection" row and the label's sentence (`copyKind`, written once in each file).
- `apps/web/src/app/(terminal)/api/reference.tsx`: the public reference's entry for the check.

## What guards it

`tests/backend/src/copies.test.ts`, on Solana, with a 45-second window:

- `protection.until` is the launch time plus the window, and an original's `copyOf` is null.
- The check says taken for the ticker in lower case, with a `$` and in leetspeak, for the ticker with a `2` added (`ticker`), one letter changed (`near`), the name with "Official" in front, and the picture at twice the size in other shades.
- Another name, ticker and picture are free, and the answer carries `protectionSeconds`.
- A picture of 8 pixels and a flat picture are `unchecked`.
- The Creator's own wallet gets `free` and a 200 from prepare.
- Prepare answers 409 with the same sentence as the check, the ticker first, and by the image alone.
- After the window the check says free, the copy launches and carries `copyOf` naming the original, and the original stays unlabelled.
- A pool created on our PlatformConfig without our API, inside the original's window, is indexed and labelled a copy.

`tests/backend/src/evm-copies.test.ts`, on the stack's fork (skipped by name without one):

- A Solana coin's name, ticker and image are refused on the EVM chain, by the check and by prepare, with the verdict naming the coin and `solana`.
- An EVM coin launched through the API is free until indexed, then refused on Solana and on its own chain from another wallet; its Creator reuses it in any case of the address.
- A coin sent straight to the factory protects nothing on either chain, and is labelled when it copies a protected Solana coin.

`tests/backend/src/evm-robustness.test.ts` ("Copy Protection on Solana does not read an EVM coin"): a name and ticker one edit from a factory-launched EVM coin's stay free on Solana, and the Solana coin lands without a label.

`tests/ui/src/copies.spec.ts`: the launch form shows no verdict before anything is typed, then "Taken by", "A copy of", "Too close to" and "Free" under the right fields, and the coin's page says "45 seconds from launch" and the sentence of an open window.

`tests/ui/src/launchChecks.spec.ts`: a file that is no image gets no verdict, a changed field reads "Checking" and never the last value's verdict, and a failed check leaves no line.

`tests/ui/src/visual.spec.ts` and `tests/ui/src/evmChain.spec.ts` wait for the verdicts (`copyCheckSettled`) before a shot of a filled form, and the second holds an EVM coin's page to the ended window's sentence and to no label.

Not tested:

- A lookalike letter of another script folding to a protected name (the `LOOKALIKES` table).
- A derivative word in front (BABY, MINI) answering `near`.
- A JPEG's hash, and WebP or GIF answering `unchecked`.
- The Creator's own later coin landing without a label.
- A launch prepared just before the original was indexed landing with the label.
- The check's 400 answers (no multipart body, a field too long, an image over the size limit or of no accepted type).
- The label's sentence on a coin's page ("Its ticker is that of ...").
- The read limit of 20,000 launches.
- A label naming the newest earlier coin when several earlier coins match.

## How to change it

**The window's length.**
Change `COPY_PROTECTION_SECONDS` in `apps/api/wrangler.jsonc`, in both places it is written, and deploy the API; nothing in the database changes.
The window is computed at read time from each coin's launch time, so a longer window protects again coins whose window had already ended, and a shorter one frees coins at once; `protection.until` on every coin moves with it.
The site reads the length from the API (`protection.until` less `createdAt`), so it needs no change.
Copies of the figure, each a hazard:

- `apps/api/wrangler.jsonc` writes `604800` twice, in the top-level `vars` and in `env.devnet.vars`, each with a comment saying "seven days".
- `apps/api/src/env.ts` holds the default `COPY_PROTECTION_DEFAULT_SECONDS` (`7 * 86_400`) and a comment on the variable saying "seven days unless set".
- `apps/api/src/copies/check.ts` says "seven days" in its header comment.
- `CONTEXT.md`, `docs/agents/settled.md`, `CLAUDE.md` and ADR 0012 say "seven days" in words.
- The test stack's 45 is written in `tools/stack/src/index.ts`, again as `WINDOW_SECONDS` in `tests/backend/src/copies.test.ts`, and as the text "45 seconds from launch" in `tests/ui/src/copies.spec.ts`; `docs/agents/traps/backend-tests.md` names it too.

**The image threshold.**
Change `COPY_DISTANCE` in `apps/api/src/copies/imageHash.ts`; stored hashes stay valid, since only the comparison moves.
`tests/backend/src/evm-copies.test.ts` chose its pictures by measured distances (8 inside the threshold, 40 outside), and its comment repeats "the 10 that make a copy"; ADR 0012 and `docs/agents/traps/backend-tests.md` repeat the 10 and the 6 bits in words.
Changing the grid, or decoding WebP and GIF, changes what a hash is: coins launched before keep their old hash or none, until their pictures are hashed again from the stored images.

**A folding rule** (a lookalike, a claim word, a derivative word, the near floor).
Edit the table or constant in `apps/api/src/copies/keys.ts`.
A candidate is folded with the new rule at once, but equal matches compare it with the core keys stored on `launches` at index time, so a changed `LOOKALIKES`, `LEET` or `CLAIM_AFFIXES` misses launched coins until their keys are written again with `launchKeys(name, symbol)`.
No script does that today; migration `0021` is the one precedent, and it wrote a plain key in SQL.
Near matches are computed from the stored name and ticker at check time, so `MIN_NEAR` and `DERIVATIVE_AFFIXES` take effect at once.
`apps/api/src/evm/names.ts` reads `strictKey` and `looseKey` for an EVM chain's naming rules, so a change to the strict or loose fold moves those refusals too.
The "four characters remain" floor is the literal `4` three times in `apps/api/src/copies/keys.ts`.

**Switching it off.**
There is no switch.
The variable must be a whole number above zero (`seconds` in `apps/api/src/env.ts` throws otherwise), so the shortest window is one second; labels would still be written, since the Indexer looks past the window.
A real off switch is new code at the three refusals (`apps/api/src/index.ts`, `apps/api/src/evm/launch.ts`, `apps/api/src/routes/copies.ts`) and an owner's decision against ADR 0012.

**Exempting a coin, or freeing a name early.**
Not built: there is no operator endpoint, and the check has no list of exemptions.
The only exemption is the Creator's own wallet.

**What depends on it.**

- Both launch forms and both prepares; a client without the form gets the same 409.
- The Indexer on each chain, which must have written a launch before it protects anything; see `docs/features/indexer.md`.
- The stored image and its record, which give the hash; see `docs/features/permanent-metadata.md`.
- Every test that launches: each launch needs a name, a ticker and (in the UI suite) a picture of its own, or it is refused as a copy of another test's (`docs/agents/traps/backend-tests.md`; `uniqueTag` in `tests/backend/src/client.ts`).
- A new UI spec must be named in the flows regex of `tests/ui/playwright.config.ts`, where `copies.spec.ts` once sat unmatched (`docs/agents/traps/ui-tests.md`).

**What cannot change.**

- The keys and the hash of a launched coin are set once at index time; a rule change reaches them only by rewriting the columns.
- A label already written (`copy_of`, `copy_kind`) is never recomputed.
- A coin launched without the API cannot be refused, on any chain; it can only be labelled.
- A Solana coin launched without the API has no stored picture, so its image is neither compared nor protected.

**The Meteora rebuild (ADR 0031).**
Nothing under `apps/api/src/copies/` reads LaunchLab: the check reads the `launches` table alone.
What is LaunchLab's is around it: `indexLaunch` in `apps/api/src/indexer.ts` takes the name, ticker, Creator and block time from LaunchLab's decoded pool creation, so slice #16 (the Indexer on DBC) must keep the same call, with `window` false, when a DBC pool lands.
ADR 0012's "a pool created on our PlatformConfig without our API" becomes a pool created on a config of ours by calling DBC directly, and the second case of `tests/backend/src/copies.test.ts`, which builds LaunchLab's `initializeV2Ix` by hand, must be rewritten for it before LaunchLab leaves (#19).
Solana's prepare in `apps/api/src/index.ts` checks before any chain is read, so the slices that move prepare keep that order.
Slice #18 (the site) left the verdicts and the "Copy protection" row as they were, since they name no venue, and took two dead things out of `apps/web/src/components/CopyCheck.tsx` (#37): the unused `windowWords`, and the `protectionSeconds` the hook answered to nobody. The API still answers `protectionSeconds`.

## History

- 2026-10-26: the owner accepts the feature, the seven-day window and the defaults (stoker#120, item 1); ADR 0012.
- 2026-10-27: built, stoker#122 (4ff81283): the keys, the image hash, the check endpoint, prepare's 409, the Indexer's label, migration `0021`.
- 2026-10-27 to 2026-10-28: `copies.spec.ts` sat unmatched by any Playwright project through two full runs of stoker#122; stoker#121 added it to the flows regex alone, and its launch left three baselines one coin stale until stoker#127 and stoker#129 (`docs/agents/traps/ui-tests.md`).
- 2026-10-31: the coin page's row says the window's length as well as its end (owner).
- 2026-11-02: the launch form's verdicts move inline under each field (stoker#136, PR stoker#165); the coin page reworked (stoker#134, PR stoker#164).
- 2026-11-08: the launch page's new look (stoker#172, PR stoker#173); the test coin becomes Hearth (stoker#174, PR stoker#176).
- 2026-11-17: a verdict stands only beside the value it was given for, and a failed check says nothing (stoker#222, PR stoker#226).
- 2026-11-25: ADR 0012 amended, the window covers every chain (stoker#253).
- 2026-11-27: the check is held to Solana's coins, so an EVM coin sent straight to the factory for cents locks no name (stoker#279 item 1, PR stoker#281).
- 2026-11-28: launching on an EVM chain through the API: a coin with a prepared record is protected on every chain (`preparedColumns`), and the check takes a `chain` and answers that chain's naming refusals beside the verdicts (stoker#253, PR stoker#288).
- 2026-12-10, #22: this record written, as the product stands.
