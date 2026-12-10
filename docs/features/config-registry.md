# The config registry

- In one line: A DBC config for each Quote Asset, set of launch options and Graduation Target, made by the operations wallet the first time a launch asks for it.
- Venue: DBC

## What it does

Every coin launched on Meteora launches on a Dynamic Bonding Curve config, and a config pins a Quote Asset, a Graduation Target and a set of launch options for good.
The config registry is the platform's record of the configs it has made, and the one place that makes a new one.
A launch asks for its key (the Quote Asset, the launch options, the Graduation Target) and gets a config's address: the one already there, or one made at that moment, the first time the key is asked for.

A Creator can rely on a launch never failing for want of a config: preparing the first launch of a kind makes it, and takes a second or two longer.
The operator can rely on rent being spent only on what is used: a config costs 0.0030282 SOL once (ADR 0031's figure for devnet and mainnet), paid by the operations wallet, and a second launch with the same key reuses it.
The operator can also rely on never paying for the same config twice: two requests at once, or the same wallet working from two databases, arrive at one address.
A visitor can rely on the board showing the platform's coins and no others: the Indexer takes a launch, a curve trade or a Graduation for the platform's only when its config is in the registry.

The operations wallet is the fee claimer and the leftover receiver of every config it makes, so the fees of every coin on it, its graduated liquidity's one locked position and its leftover are the platform's.

In this first form the registry is asked for one key, a standard coin paired with SOL at the deployment's Graduation Target.
Its table and its interface already carry the other two parts of the key, so the slices after it add Quote Assets, the Creator Lock's steps and the tax steps without reshaping it.

## The rule it follows

- ADR 0031 (`docs/adr/0031-solana-on-meteora-dbc-and-damm-v2.md`, owner, 2026-12-09), "Configs": a config pins the Quote Asset, the Graduation Target, the coin's type, its tax and its Creator Lock, and can never be closed or changed; configs are created lazily by the platform's wallet (an agent's call in the ADR); anyone can launch on a config of ours by calling DBC themselves, and such a coin is a Stoker coin like any other.
- The PRD (issue #7), stories 24 and 29, and issue #10: the registry's first, minimal form, keyed by Quote Asset and launch options.

Agent's calls of issue #10, made with the owner away, each the owner's to overrule:

- A config's address is derived from the operations wallet's own key, the Quote Asset and the config's whole content, where DBC would take any new key. That is what makes creation safe to run twice, and it means a change to what a config is made with (a fee, the shape) gives a new address by itself.
- A coin is the platform's when its config is in the registry, never because a config names our wallet as its fee claimer: anyone can create such a config, with any curve, and its coins are not on the launch shape.
- A config found on chain at the derived address, made by the same wallet through another database, is adopted after every field is checked (`readLaunchConfig`, the Quote Asset, the fee claimer, the leftover receiver), with no creating transaction on its row.
- The Graduation Target is part of the key, so a target that has moved is simply another key; which target is offered for an asset, and when an old one stops being offered, is the registry's next slice (#11).
- A Reward Launch, a Stoke Launch and a Creator Lock are refused by the registry's one gate (`configOptions`) until their slices open them (#13, #14), though the config builder can already build all twelve option sets.

## Settings

| Setting | Where it is set | Value today | Who may change it |
|---|---|---|---|
| What a config is made with (the launch shape, the fees, the lock's and the tax's steps) | `buildConfig` in `packages/chain/src/meteora/config.ts`; see `docs/features/meteora-launch-configs.md` | The launch shape; 1.00% on the curve, 1.25% after Graduation | The owner; it reaches configs made afterwards only |
| Which launch options a launch may ask for | `configOptions` in `apps/api/src/venues/meteora/configs.ts` | A standard coin alone | The slice that opens an option (#13, #14) |
| Which Quote Assets a launch may pair with | `blocker` in `apps/api/src/venues/meteora/launch.ts` | SOL alone | The config registry's next slice (#11) |
| The Graduation Target of a coin paired with SOL | `GRADUATION_TARGET_LAMPORTS`, read once in `apps/api/src/env.ts` | 85 SOL on mainnet's settings, 1 SOL on the test stack | The owner, per deployment; a new value is a new config |
| Who pays for a config and owns its fees | The API's `OPERATIONS_KEY` | The operations wallet | The owner; another wallet has other configs |
| A config's address | Derived in `configKeypair`, `apps/api/src/venues/meteora/configs.ts` | From the operations key, the Quote Asset and the config's content | Nobody, for a config already made |
| The registry's rows | The table `launch_configs` | One row per config made | Nobody: a row is never updated or deleted |

## Where the code lives

`apps/api/src/venues/meteora/configs.ts` owns it.
Its interface is `ensureConfig` (the config for a key, made on first use), `findConfig` (the registry's config for a key, or none), `registeredConfig` (the registry's config at an address, which is how the Indexer tells the platform's coins), `configAddress` (the address a key's config has or will have), `configOptions` (a Creator's choices as launch options, or a refusal in words) and `builtConfig`.

Who calls it, all inside the Meteora venue:

- `apps/api/src/venues/meteora/launch.ts`: `launchConfig` makes or finds the config when a launch is prepared, and `quoteFirstBuy` prices a First Buy from what the config will be, before it exists.
- `apps/api/src/venues/meteora/decode.ts`: the Indexer's decoder looks every launch, curve trade and Graduation up by its config.
- `apps/api/src/venues/meteora/platform.ts`: the fee figures are read from the config standard coins paired with SOL launch on, and the Quote Registry's row carries that config's address.

The prepare endpoint (`apps/api/src/index.ts`) asks the venue for the config before it stores anything of a launch, and hands it the operations key.
The table is `launch_configs` in `packages/db/src/schema.ts`, by `packages/db/migrations/0041_launch_configs.sql`: the address, the venue, the Quote Asset, the launch options by their stable name, the Graduation Target, and the creating transaction.
A config's address also goes on the draft (`launch_drafts.config`) and on the Launch (`launches.config`), which `GET /v1/launches` and `GET /v1/launches/{mint}` answer as `config`.
A new config's address is added to the Helius webhook where one is configured (`apps/api/src/helius.ts`), since every launch and curve trade on it names it.
For the same reason every config of the registry is one of the Indexer's followed accounts: its poll reads the config's history beside the webhook, from the first run after the config was made and for good (`apps/api/src/venues/meteora/follow.ts`, `docs/features/indexer.md`).

## What guards it

- `tests/backend/src/meteora-tracer.test.ts`: the registry is empty before the first launch; preparing it makes one config, by the operations wallet, which reads back as the launch shape at the stack's target with the operations wallet as fee claimer and leftover receiver; a second launch reuses it and the registry still holds one row; the config's address is on both Launches; a launch with a tax, with a Creator Lock or paired with another asset is refused in words and makes nothing.
- The same file: the suite's own API, whose registry does not hold the config, is handed the launch's transaction and indexes nothing.
- `packages/chain/test/meteora/config.test.ts`: what `buildConfig` makes and `readLaunchConfig` reads back, for every option set.
- `tests/backend/src/row-security.test.ts` and `scripts/row-security.mjs`: the table has Row-Level Security.
- Not tested: two launches prepared at the same moment for a key with no config, and a config adopted from the chain by a second database (the second API of the tracer's test uses a database that never saw another's configs, on a key nobody had made). Both rest on the derived address, which is exercised on every creation.
- The webhook gaining the config's address, the poll following it, and a coin on a config outside the registry being nobody's: `tests/backend/src/meteora-indexer.test.ts`.

## How to change it

- Open a launch option (a Creator Lock step, a tax step): return it from `configOptions` in place of the refusal, mapped to the config builder's `LaunchOptions`. Each option is a config of its own for each Quote Asset, made on first use, and the Indexer reads its lock and its tax back from the registry's row.
- Offer another Quote Asset: admit it in `blocker` in `apps/api/src/venues/meteora/launch.ts` and list it in `quoteAssets` in `apps/api/src/venues/meteora/platform.ts`; the registry already takes any mint. A Token-2022 asset needs its mint passed to the curve quotes.
- Change a Graduation Target: change the setting. The next launch makes a new config; the old one stays on chain and in the registry, and its coins trade and graduate as before.
- Change a fee or the shape: change what `buildConfig` writes (`docs/features/meteora-launch-configs.md`). The derived address changes with it, so new launches get new configs and nothing collides with the old ones.
- Change the operations wallet: its configs are other configs. The old wallet stays the fee claimer of every config it made, for good, so its key must be kept for their claims.
- Stop offering a config: stop asking for its key. Nothing closes a config, and anyone can still launch on it by calling DBC; such a coin is indexed as the platform's while the row is there.
- What depends on it: every launch on Meteora, the Indexer's view of which coins are the platform's, the fee figures of `GET /v1/platform`, and from their slices on the Fee Collector's claims (a config's fee claimer) and the operator view's list of configs (#11).
- What cannot change: a config on chain, a registry row, and the config of a coin already launched.

## History

- 2026-12-10, issue #10: built in its first form, for a standard coin paired with SOL. Migration `0041`.
- 2026-12-10, issue #16: every config of the registry is followed by the Indexer's poll.
