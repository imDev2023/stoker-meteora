# The Creator Lock: coins the chain holds for the Creator, taken out of the curve's sale

Status: accepted by the owner on 2026-11-13 (#186); the chain's side is built, so is the API's (2026-11-14), and so is the site's (#211, 2026-11-14): the launch form's lock, the coin page's mark and claim, and the badges.
It amends ADR 0005: a curve rule no longer pins the sale and "no vesting" exactly where a Quote Asset allows a lock, and the Indexer holds a coin with a lock to the launch shape instead.
Note (2026-12-18, issue #19 of `imDev2023/stoker-meteora`): the lock stands and its mechanism is ADR 0031's.
What stands: coins the chain holds for the Creator, out of the curve's sale, a fifth of the supply at most, seven days at least, counted from the buy that sells the curve out, claimed by the Creator's own wallet after Graduation.
What went with LaunchLab: the curve rules' ranges, the free choice of size and time, the gradual unlock, the lock on a taxed coin, and everything below that describes its vesting.
A lock is now a launch config's, in steps of 5%, 10% or 20% for 7 or 30 days, on a standard coin alone, held by DBC's locked vesting and then by the Locker (`docs/features/creator-lock.md`, proven by `tests/backend/src/meteora-lock.test.ts`).

#186 asks for the Creator's share to be locked and vested through LaunchLab itself, so that the one objection to rewarding Creators, the dump, is answered by something the chain enforces and the page shows.
LaunchLab has the mechanism (`vesting_param` at launch, `create_vesting_account`, `claim_vested_token`), and until now every launch of ours set it to zero.
What it really does was proven on a private local chain on 2026-11-13 before anything was built, and three questions that the proof raised went to the owner the same day:

1. How the on-chain rule admits a lock: by a range for the lock and for the sale in the two rule groups a Quote Asset already has, with the Indexer holding a coin to the exact shape.
2. The largest lock: a fifth of the supply.
3. The shortest lock: asked to choose among a 30-day floor, no floor and a 90-day floor, the owner answered "can we start by giving options of 7 days, 30 days etc?".
   Read here as: the form offers lock times that start at 7 days, so 7 days is the shortest lock we launch or list, and the steps above it (30 days and longer) are chosen with the form.

## What LaunchLab does with a lock

All of it was asserted on the local chain, which ran Raydium's own program then; the test stays in `imDev2023/stoker`.

- A launch names an amount to lock, a cliff and an unlock time, in seconds.
  The coins stay in the curve's own vault, which LaunchLab's authority owns, and are not for sale on the curve.
- The curve's creator, and nobody else, then gives shares of the locked coins to wallets (`create_vesting_account`): one share per wallet, never changed, and the shares cannot pass what was locked.
  The program still takes a share after the curve has sold out and after the migration, until the cliff ends.
  Coins nobody was given stay in the vault for ever.
- The clock starts at the buy that sells the curve out: the program stamps that block's time plus the cliff, and the migration leaves it alone.
  Nothing is claimable before the cliff ends; from then the share unlocks in proportion to the unlock time gone by, rounded down, and all of it once that time has passed or when there is none.
- A claim (`claim_vested_token`) is signed by the wallet that holds the share and pays what has unlocked and was not claimed, from the vault to the wallet's own account of the coin.
  It fails before the migration (6015), while the cliff runs (6012) and when nothing new has unlocked (6009).
  So a coin that never sells out never unlocks, and a stalled migration delays a claim but not the clock.
- At the migration the pool gets the supply less the sale and the lock, and the vault keeps exactly the lock; the mint's supply never changes.
- A Reward Launch's coin pays its Reward Tax on a claim like on any transfer: with a 5% tax, 95% of the claimed coins reach the Creator and 5% sit withheld for the holders.
- LaunchLab refuses a cliff or an unlock time on a launch that locks nothing.

## The lock comes out of the sale

A coin with a Creator Lock has the launch shape's supply, and its sale and its lock add up to the shape's sale: 793.1 billion coins of 1 trillion.
The pool's share stays 206.9 billion, 20.69%.

- The Graduation Target raises the same amount and the coin graduates at the same market cap as a coin without a lock, so every figure the site derives from the shape holds.
- Raydium's GlobalConfigs want at least 15% of the supply to reach the pool (every one of mainnet's 571 on 2026-09-26), so a lock taken out of the pool's share could be 5.69% at most.
- The buyers pay for it, and the page must say so: the same raise buys fewer coins.
  With a 10% lock the curve opens 31% higher and the average price over the whole curve is 14% higher; with 20%, the cap, it opens 79% higher and the average is 34% higher.
  The price at Graduation is the same.

## The limits

`CREATOR_LOCK` in `packages/chain/src/shape.ts`, checked by `creatorLockProblem`:

- At most 2,000 basis points of the supply (owner, 2026-11-13).
- At least 7 days from the curve selling out until the last coin unlocks, cliff and unlock time together (the owner's answer, as read above).
- A cliff and an unlock time of at most four years each, which is what the rule admits; mine, and the owner's to change.
- Per Quote Asset the cap is the least of ours, Raydium's own `max_lock_rate`, and what the sale can give up before it falls under Raydium's `min_base_sell_rate` (`creatorLockCapBps`).
  On mainnet that is the full 20% for SOL and nearly every other asset, and no lock at all for the one config that allows none.

The form's steps inside these (which sizes, which lock times, a cliff or a linear unlock or both) are the second half's, with the owner.

## The curve rule gets ranges, and the Indexer holds the shape

A curve rule compares each launch parameter with a constant.
It cannot say that the sale and the lock add up to 793.1 billion.

Where a Quote Asset allows a lock, each of its two rule groups therefore gives the sale a range (from the shape's sale less the cap, up to the shape's sale), the lock a ceiling (the cap) and the cliff and the unlock time a ceiling (four years), and pins everything else as before: one constraint more than today's group, no new group, no extra transaction when a band moves.
Where it allows none, the group is today's, constraint for constraint, so nothing is rewritten for it (`standardLaunchConstraints` and `rewardLaunchConstraints` with `maxLockBps`).

A launch sent straight to the chain can then have a sale and a lock that do not add up (a tenth less sold and nothing locked, say), or a lock shorter than seven days.
The decoder says so (`standardShape` is true only for the exact shape with no lock, or with a lock within our limits whose coins come out of the sale), and the Indexer ignores such a coin, as it already ignores a Token-2022 coin taxed at a rate we do not offer.
It never reaches the board.

## The whole lock is the Creator's, in the launch transaction

`prepareLaunch` puts `create_vesting_account` for the Creator's own wallet, for the whole locked amount, right after the launch instruction.
Nothing is then left to give, so no share can go to a second wallet later, and no coin is stranded in the vault.
The launch still fits one transaction through the Platform Lookup Table with the longest name, a metadata address as long as Arweave's and a First Buy paid in SOL.

A locked supply for a second wallet (a community treasury the Creator names) stays out of scope, as in #186.

## Claiming

The Creator's wallet signs and pays for its own claim (`prepareCreatorLockClaim`, ADR 0003); nothing goes through the operations key.
`readCreatorLock` reads the lock and a wallet's share from the chain, and `unlockedAmount` counts what has unlocked as the program does, so a page can show the schedule and what is claimable without an index of its own.

## What is built

The chain's side (2026-11-13, `packages/chain`): the limits, the rule constraints, the launch and its First Buy quote with a lock, the two instructions, the reader, the claim, the decoder's `lock` on a launch and its shape rule, and the GlobalConfig's own limits on `listGlobalConfigs`.

The API's side (2026-11-14, the second half of #186, its first part):

- The Quote Registry writes the ranged groups in both of a Quote Asset's rule groups where its GlobalConfig leaves room for a lock, and today's exact groups where it leaves none; the first refresh after the deploy rewrites each such rule once, as a shape change does.
  It stores what the rule on-chain admits as the asset's cap (`creatorLockCapBps` on `GET /v1/quotes`).
- `POST /v1/launches/prepare` takes `lockBps`, `lockCliffSeconds` and `lockUnlockSeconds`, refuses what `creatorLockProblem` refuses and anything above the cap the rule admits at that moment, and keeps the choice with the draft, so a retry builds the same lock; `GET /v1/launch-quote` takes `lockBps`, since the lock moves the First Buy's price.
- The Indexer lists a coin with a lock we accept, whoever built it, and stores the lock as the launch transaction set it; every coin summary carries `creatorLock`.
- `GET /v1/launches/{mint}/lock` reads the lock, what has unlocked and what the Creator has claimed from the chain, and `POST /v1/launches/{mint}/lock/claim` prepares the claim for the wallet holding the share, refusing it before Graduation, while the cliff runs and when nothing new has unlocked.
- What a lock changes after Graduation, each asserted by the backend suite:
  LaunchLab's vault is owned by a program's address, so the Holding Check, a Reward Round's snapshot, the board's holder count (by trades) and the trust figures leave it out as they leave out a curve's vault; the holder list labels it `lock` once the coin has graduated.
  Every figure reads the coin's own sale: the launch's row keeps `totalBaseSell` as the chain set it, and the curve's events carry it.
  A claim's answer says what reaches the wallet after a Reward Launch's Reward Tax.

The site's side (#211, 2026-11-14):

- The launch form offers the lock off by default and, where the pair's cap is above 0, as steps: the size in steps of 5% up to a fifth (those at or under the pair's cap, or the cap itself where it is under 5%), the lock time of 7 days, 14 days, 30 days, 90 days, 180 days or a year, and how it unlocks within that time.
  "All at once" is a cliff of the whole time; "Gradually after 7 days" is a 7-day cliff and then LaunchLab's linear unlock until the time ends, so it offers 14 days and longer (the owner's review of #213, 2026-11-15, which also added the 14 days).
  The summary says the lock in one sentence, and the form what it does to the opening price, from two launch quotes, with and without `lockBps`.
- The coin page shows a fourth trust mark for a coin with a lock, in words for each stage: before the sell-out (no date, since the clock has not started), during the cliff (until a date), while it unlocks (the share still locked), and once it has all unlocked.
- The Creator's wallet, and no other, sees what is locked, claimed and claimable, claims with one signature, and is told in plain words why a claim waits; on a Reward Launch the card says that a claim pays the Reward Tax and about what reaches the wallet.
- The board's card and the share card carry the lock's size as a badge, and the API reference lists the fields and the two endpoints.

## Considered Options

- A pair of rule groups per lock size, so that the chain itself refuses every other shape.
  A rule holds ten groups, found on the local chain, so four sizes at most and none ever after; a group costs 0.0017 SOL of rent per Quote Asset (about 1 SOL across mainnet's assets, per group; the local chain's rent, and `docs/agents/traps/chain.md` has what a real cluster charges, under half of it), and every band move would write five times the transactions it writes today (ADR 0005 counts them).
- Two extra groups for locked launches only, with an on-chain least lock time: about 2 SOL of rent and twice the rule transactions, and the sale and the lock would still need the Indexer to check their sum.
- The lock taken out of the pool's share: 5.69% at most under Raydium's 15% floor, and a different market cap at Graduation for every size.
- Jupiter Lock on coins the Creator buys (#141's first idea): a second program in the launch, and the Creator pays for the coins; LaunchLab's own vesting is enforced by the program that holds the curve and costs one small instruction.
- Any lock time, shown as it is: a lock claimable the moment a coin graduates would carry the same mark as a year's.

## Consequences

- Where a rule admits a lock, an off-shape coin can exist on our PlatformConfig on-chain, which ADR 0005's exact pins prevented.
  It pays the Platform Fee like any coin, is never listed, and on mainnet its pool share is bounded by the rule's ranges and Raydium's floor (between 15% and 40.69% of the supply).
- The limits are constants, so changing the cap or the least lock time is a deploy and, for the cap, one rewrite of each rule that allows a lock, as a shape change is (ADR 0005).
- The unlock starts at the sell-out and never at launch, so a lock cannot be dated when the coin launches: the page can only say "from Graduation" until the coin has graduated.
- The local chain's GlobalConfigs are devnet's loose ones (no floor on the sale or the pool's share), so mainnet's limits are checked by arithmetic (`creatorLockCapBps`) and not by a launch that fails locally.
