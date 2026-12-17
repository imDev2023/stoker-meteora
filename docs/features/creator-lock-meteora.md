# The Creator Lock on Meteora

- In one line: A standard coin's Creator Lock on Meteora, in steps: coins kept out of the curve's sale, moved to the Locker's escrow at Graduation and claimed by the Creator once released.
- Venue: DBC (its locked vesting) and the Locker (Jupiter Lock)

This record is the lock of a coin launched on Meteora.
A coin launched on LaunchLab keeps the lock of `docs/features/creator-lock.md` until LaunchLab leaves (issue #19), and an EVM coin's lock is a contract of its own (`docs/features/evm-chain-family.md`).

## What it does

- A Creator launching a standard coin may set coins aside for themselves in one of six steps: 5%, 10% or 20% of the supply, released all at once 7 or 30 days after the curve sells out.
  Nothing between the steps exists: a lock is the config's, and each step is a config of its own for each Quote Asset, made the first time a launch asks for it (`docs/features/config-registry.md`).
- A coin with a tax has no Creator Lock: a Reward Launch and a Stoke Launch are refused one, in words, before anything is priced, stored or built.
  The Dynamic Bonding Curve refuses the two together, so this is no choice of ours.
- The lock comes out of the sale: the coins the curve sells and the coins it locks add up to the launch shape's sale, 793.1 billion of 1 trillion, to within what pairing the target in a DAMM v2 pool takes.
  The pool's coins, the Graduation Target and the price a coin graduates at are a standard coin's.
  The buyers pay for it: the same Quote Asset buys fewer coins and the curve opens higher, which the launch quote shows before anything is prepared.
- From launch to Graduation the locked coins sit in the curve's own vault with the rest, where no trade can reach them.
- The clock starts at the buy that sells the curve out, not at Graduation: DBC counts a lock's cliff from the curve's own finish time, whatever the field's name says.
  So the release is known, and the read API names it, from that buy on, before the keeper has graduated the coin.
  A coin that never sells out never unlocks.
- At Graduation the keeper's first step, `create_locker`, moves the locked coins into an escrow of the Locker (Jupiter Lock) in the Creator's name, then graduates the coin (`docs/features/meteora-api-venue.md`).
  The escrow holds exactly the step's coins, and the Creator's own wallet holds none of them.
- Nobody can take the coins early.
  The escrow can be cancelled only by its maker, which is DBC's own authority, and DBC has no instruction that cancels one.
  The recipient alone may name another recipient: a Creator can hand the right to claim to another wallet, and the coins stay locked until the same moment.
- The whole lock is released at one moment, one second after the cliff ends.
  DBC refuses a lock with no period, so a lock released whole is written as all but one raw unit at the cliff and the last unit a second later; the API names that second as the release and refuses a claim before it, so a claim pays the whole lock.
- A claim is signed and paid for by the Creator's own wallet; nothing goes through the operations key.
  `POST /v1/launches/:mint/lock/claim` prepares it and refuses, in words, a wallet with no share (403), a claim before Graduation, while the cliff runs, and when nothing is left to claim (409 each).
  The claim opens the wallet's account for the coin when it has none.
- `GET /v1/launches/:mint/lock` answers the lock's size and cliff as the Indexer stored them, and reads from the chain on every request the curve's status, the release, and the Creator's share with what has unlocked, been claimed and is claimable; 404 for a coin with no lock.
- `GET /v1/platform` answers the steps a launch may ask for (`creatorLockSteps`), so no client writes them down, and `GET /v1/quotes` answers the largest step as every Quote Asset's `creatorLockCapBps`.
- The holder list labels the escrow `lock` once the coin has graduated; before that the curve's vault holds the lock, labelled `curve`.
  The escrow is a program's account, so a count of holders by wallet leaves it out.

## The rule it follows

- ADR 0031 (`docs/adr/0031-solana-on-meteora-dbc-and-damm-v2.md`, 2026-12-09), amending ADR 0023 (`docs/adr/0023-the-creator-lock.md`).
- The owner's: no Creator Lock on a taxed coin; a standard coin's lock is DBC's locked vesting, released by Jupiter Lock.
- ADR 0023's, which stand: the lock comes out of the sale, never out of the pool's share; a fifth of the supply at most; seven days at least.
- An agent's call in ADR 0031, the owner's to overrule: the steps themselves, 5%, 10% or 20% for 7 or 30 days.
- ADR 0003: the claim is built by the API and signed by the wallet.

Agent's calls of issue #13, made with the owner away, each the owner's to overrule:

- The lock comes out of the sale, as ADR 0023 says and issue #9 built, though issue #13's first criterion was written to the spike's devnet config, which took it out of the pool's coins.
  What the tests hold is the ADR's rule: the sale and the lock add up to 79.31% of the supply, and the pool is a standard coin's.
- ADR 0031 says "after Graduation" of the lock's days, and the chain counts them from the buy that sells the curve out.
  Nothing can change that, so the API, the glossary and this record name the sell-out; the keeper graduates within a minute of it, so the two are a minute apart.
- The release named everywhere is one second after the cliff, when the whole lock is free, so that no claim ever pays all but one raw unit.
- A launch request names a step in the request's existing fields, `lockBps` and `lockCliffSeconds`, with `lockUnlockSeconds` left out; the steps a deployment offers are read from `GET /v1/platform`.
- The length of a day of a lock's cliff is a setting, a day everywhere but on a test stack, as the Creator Ladder's and the Holding Weight's days are; mainnet refuses it.
- The lock is read and claimed through Meteora's MIT lock SDK (`@meteora-ag/met-lock-sdk`), for the IDL of the Locker it ships; nothing of the Locker's source is used.

## Settings

| Setting | Where it is set | Value today | Who may change it |
|---|---|---|---|
| The sizes and lock times offered | `CREATOR_LOCK_STEPS` in `packages/chain/src/meteora/config.ts` | 500, 1,000 and 2,000 basis points; 7 and 30 days | The owner, by a deploy; a new step is a new config per Quote Asset |
| The length of a day of a lock's cliff | `LOCK_DAY_SECONDS` in `packages/chain/src/meteora/config.ts`, unless the env var `CREATOR_LOCK_DAY_SECONDS` (read in `apps/api/src/env.ts`) shortens it | 86,400, the env var unset; the lock's backend test sets 6; mainnet refuses the env var | Only a test stack |
| One coin's lock | The coin's config on chain, then the Locker's escrow; copied to `launches.locked_amount`, `lock_cliff_seconds` and `lock_unlock_seconds` by the Indexer, and kept as `launch_drafts.creator_lock_bps` and its two schedule columns from prepare | Per coin | Nobody; the escrow's recipient alone may name another recipient |
| The claim's compute-unit limit | `CLAIM_COMPUTE_UNITS` in `apps/api/src/venues/meteora/creatorLock.ts` | 200,000 | A change that measures it |
| The lock SDK | `@meteora-ag/met-lock-sdk` in `packages/chain/package.json`, pinned exactly | 1.0.1 (the Locker's IDL 0.5.0) | A change that runs `pnpm test:chain` |

## Where the code lives

`apps/api/src/venues/meteora/creatorLock.ts` owns it in the API: `creatorLockSteps` (what a launch may ask for), `lockStep` (a Creator's choice as a step, or none), `creatorLockProblem` (the refusal in words), `shortestLock`, `creatorLock` (the read from the chain), `prepareCreatorLockClaim` and `lockHolder`.
Other code reaches it through the venue seam alone (`Venue.creatorLockProblem`, `Venue.shortestLock`, `Venue.creatorLockSteps`, `Venue.creatorLock`, `Venue.prepareCreatorLockClaim`, `Venue.holderKinds` in `apps/api/src/venues/venue.ts`).

Behind it, `packages/chain/src/meteora/creatorLock.ts` is the pure half: `decodeLockEscrow`, `lockedAmount`, `lockReleasedAt`, `lockUnlockedAt`, `configCreatorLock` and `claimCreatorLockInstructions`.

- `packages/chain/src/meteora/config.ts`: the steps, `creatorLockAmount`, and the lock in `buildConfig` and `readLaunchConfig`, with the day's length (`docs/features/meteora-launch-configs.md`).
- `packages/chain/src/meteora/programs.ts`: `lockerProgram`, the Locker's coders from the lock SDK's IDL.
- `packages/chain/src/meteora/instructions.ts`: `createLockerInstructions`, Graduation's first step.
- `apps/api/src/venues/meteora/configs.ts`: `configOptions` turns a Creator's choice into the step's config, and `lockOf` is the lock the Indexer stores.
- `apps/api/src/venues/meteora/graduate.ts`: the keeper sends `create_locker` while the chain says it is owed.
- `apps/api/src/venues/meteora/market.ts`: `holderKinds` names the escrow.
- `apps/api/src/launch.ts`: `creatorLockChoice` and `checkCreatorLock`, which every venue's launch goes through.
- `apps/api/src/routes/creatorLock.ts`: the two endpoints, shared by every venue and chain.
- `apps/api/src/routes/launchModes.ts`: the launch quote takes `lockBps`, and the retry of a draft rebuilds its lock.
- `apps/api/src/index.ts`: `creatorLockSteps` on `GET /v1/platform`.
- `packages/contract/src/index.ts`: `PlatformInfo.creatorLockSteps`; `packages/contract/src/creatorLock.ts`: `CreatorLockStatus` and the claim's two shapes; `packages/contract/src/launchModes.ts`: `lockBps`, `lockCliffSeconds` and `CreatorLockTerms`.

The site's side (#18):

- `apps/web/src/lib/creatorLock.ts`: `LockSteps`, and `lockSizes` and `lockTimes`, which offer the venue's own steps where `GET /v1/platform` answers `creatorLockSteps`; `lockSentence` says a Solana lock's days "after the curve sells out" (`LockClock`), where an EVM chain's are "after Graduation".
- `apps/web/src/components/LaunchOptions.tsx`: `useLaunchOptions` takes the steps, sends `lockBps` and `lockCliffSeconds` and never `lockUnlockSeconds`, and rules the lock out while a Reward Launch or a Stoke Launch is chosen (`lockRuledOut`); `LockChoice` then shows one plain sentence in place of the choice, and has no "Unlocks" row where locks come in steps.
- `apps/web/src/components/CreatorLockCard.tsx`: `refusal` counts from the sell-out, so the card has three stages: before the sell-out, until the release, released.
- `apps/web/src/components/TrustCard.tsx`: `lockFigure`, the fourth mark and its row, at the same stages.

## What guards it

`tests/ui/src/creatorLock.spec.ts`, on the UI suite's stack, which launches on Meteora with a real day (#18): "a Creator locks part of the supply on the form, and the coin carries the lock on-chain, in the API and on its page" (the form offers exactly `creatorLockSteps` and no way to unlock gradually), "a Reward Launch and a Stoke Launch are told plainly that they have no Creator Lock, and launch without one", "the coin page's mark reads at each of the lock's three stages, and another wallet sees no claim", and "says when the lock is released, offers the claim once it is, and shows the chain's refusal while it is not".
No UI run can wait seven days, so a released lock is shown the chain's own answer a week on, and the claim that lands on the chain is the backend file's.

`tests/backend/src/meteora-lock.test.ts`, on an API of its own whose new launches go to Meteora and whose lock day lasts six seconds:

- The steps: `GET /v1/platform` answers them and SOL admits the largest; a LaunchLab deployment answers none.
- The refusals, each before anything is priced, stored or made: a size or a lock time between the steps, a gradual unlock, no lock time, and any lock on a Reward Launch or a Stoke Launch, at prepare and at the launch quote; no config and no draft is written.
- The First Buy priced on the smaller sale, and landing at that quote.
- Each of the six steps, a coin of its own: the terms prepare answers; the step's config made on first use and reading back as the step; the sale and the lock adding up to the launch shape's sale with a standard coin's pool and Graduation price; the read while the curve sells; a claim refused before Graduation and for a wallet with no share; the curve sold out and owed its escrow; the release named from the sell-out before the escrow exists; the keeper's `create_locker` and Graduation; the escrow in the Creator's name holding exactly the step's coins, its clock started at the sell-out; the same release read from the escrow; the escrow labelled `lock` among the holders.
- The claim: refused while the cliff runs with the moment named, the whole lock claimable once released, refused for another wallet, paid to the Creator's wallet by a transaction they alone sign, and refused again when nothing is left.
- A retry before the coin has landed: the same coin, the same lock, the same config, and the retry's transaction launching it.

`packages/chain/test/meteora/creatorLock.test.ts`, with no chain in reach:

- The escrow devnet made for the spike's coin with a lock: the Locker's, in the Creator's name, a tenth of the supply, cancellable by DBC's authority alone, which no instruction of DBC's does.
- Its clock started at the buy that sold the curve out, 128 seconds before `create_locker` landed.
- The claim against the lock SDK's own transaction, and how the Locker counts what has unlocked.
- A config's lock read back for every step, and the day's length shortening the cliff and nothing else.

`packages/chain/test/meteora/config.test.ts` and `packages/chain/test/meteora/shape.test.ts`: every lock step's config accepted by devnet's program in simulation, and a lock leaving the pool's coins and the Graduation price untouched.

- Not tested: a recipient handing the lock to another wallet, which is the Locker's own instruction and none of ours; the read then answers the Creator no share and counts every claim in `stillLocked`.
- Not tested: a claim that lands in the release's own second. The API counts time by the latest block's, which can lead the programs' clock by a second on a local chain, so such a claim could pay one raw unit short and leave that unit claimable; the tests wait a second past the release by the chain's clock.
- Not tested: a claim by a Creator whose coin account has an address of many tries; the limit's room is arithmetic (`docs/agents/traps/chain.md`).
- Not tested: the API refusing to start on mainnet with `CREATOR_LOCK_DAY_SECONDS` set, as for the other two day lengths.
- Not tested: the keeper racing Meteora's own keeper on `create_locker`; a step that another keeper landed first is read again and passed over (`docs/features/meteora-api-venue.md`).

## How to change it

- Offer another size or lock time: add it to `CREATOR_LOCK_STEPS`.
  The launch options, the registry's keys, the refusal's words and `GET /v1/platform` follow; rerun `packages/chain/test/fixtures/simulate-configs.ts` (devnet, nothing sent) so the new step has devnet's answer, and give the step a line in the backend test's loop, which reads the same list.
  A size above 2,000 basis points also needs the check `launch_drafts_creator_lock` in `packages/db/src/schema.ts` raised, by a migration.
- Take a step away: remove it from the list.
  Its configs stay on chain and in the registry, coins on them keep their locks and their claims, and anyone can still launch on one by calling DBC.
- Switch the lock off for new coins: empty both lists of `CREATOR_LOCK_STEPS`; `creatorLockProblem` then refuses every lock, and every asset's cap is 0 on the Quote Registry's next refresh.
  There is no environment switch, and the empty lists are not tested, since they are constants.
- Offer a gradual unlock: DBC's vesting can release by periods, so it is a change to what `buildConfig` writes for a step and to `lockStep`, with a config per schedule; the read already counts periods as the Locker does.
- Change the claim: `claimCreatorLockInstructions`, held to the lock SDK's own transaction.
- A lock SDK upgrade: change the pinned version and run `pnpm test:chain`.
- What depends on it: the First Buy's price (the launch quote takes `lockBps`), the config registry's keys, the Indexer's stored lock, the holder list, and from issue #18 the launch form and the coin page.
- What cannot change: a config's lock, a launched coin's lock and its release, that the clock starts at the sell-out, and that a taxed coin has none; all four are the programs'.

## History

- 2026-12-10, issue #13: built. The six steps launch through the API, the keeper makes the escrow, the read API and the claim reach the Locker.
- 2026-12-17, #18: the launch form offers the steps from `creatorLockSteps` and tells a Reward Launch and a Stoke Launch they have no lock; the coin page and the Creator's card count from the sell-out.
