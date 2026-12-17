# Creator Lock

- In one line: Coins a Launch sets aside for its Creator out of what the curve sells, held by the chain from launch and claimed by the Creator's own wallet as they unlock after Graduation.
- Venue: LaunchLab (its vesting)

A coin launched on Meteora has the lock of `docs/features/creator-lock-meteora.md` (issue #13): steps in place of a range, none on a taxed coin, and the Locker's escrow in place of the curve's vault.
The two share the launch request's fields, the two endpoints and their refusals; this record is LaunchLab's half, which leaves with LaunchLab (issue #19).

Coins a Launch sets aside for its Creator, taken out of what the curve sells: the chain holds them from launch, nothing unlocks until the cliff has passed after the curve sells out, a claim needs Graduation, and the Creator's own wallet claims what has unlocked.
This record is Solana's, on LaunchLab's vesting; an EVM coin's lock is a contract of its own (`contracts/src/StokerCreatorLock.sol`), with its limits in `contracts/src/StokerFactory.sol`, a day apart from Solana's on the four years.

## What it does

- The launch form offers the lock off by default, and leaves the section out where the pair allows none.
  Switched on, it offers a size in steps of 5% up to a fifth of the supply (those at or under the pair's cap, or the cap itself where it is under 5%), a lock time of 7, 14, 30, 90 or 180 days or a year, and how the coins come free: all at once when the time ends, or gradually after the first 7 days.
- The API takes more than the form offers: any size from 1 basis point up to the pair's cap, and any cliff and unlock time within the limits.
- The lock comes out of the sale: the sale and the lock add up to the launch shape's sale, 793.1 billion coins of 1 trillion.
  The pool's share stays 20.69%, the Graduation Target raises the same amount, and the coin graduates at the same market cap.
- The buyers pay for it, and the form says so from two launch quotes: with a 10% lock the curve opens 31% higher, with 20% it opens 79% higher; the price at Graduation is the same.
- LaunchLab keeps the locked coins in the curve's own vault, and the launch transaction gives the whole lock to the Creator's wallet, so no share can go to a second wallet later and no coin is stranded.
- The clock starts at the buy that sells the curve out: that block's time plus the cliff.
  Nothing is claimable before the cliff ends; from then the coins unlock in proportion to the unlock time gone by, rounded down, and all at once when there is no unlock time.
  A coin that never sells out never unlocks.
- A claim is signed and paid for by the Creator's own wallet; nothing goes through the operations key.
  `POST /v1/launches/:mint/lock/claim` prepares it and refuses, in words, a wallet with no share (403), a claim before Graduation, while the cliff runs, and when nothing new has unlocked (409 each).
  It builds a transaction for a wallet, so a caller without an API key meets the tighter prepare limit on it (since #34; `docs/features/api-keys-and-rate-limits.md`).
- A Reward Launch's coin withholds its Reward Tax on a claim as on any transfer, and the claim's answer says what reaches the wallet (`received`).
  A Stoke Launch may carry a lock too, since nothing refuses `liquidityTax` with `lockBps`, and its tax is withheld on a claim the same way: `received` is worked out from the coin's tax rate, whichever kind it is.
- `GET /v1/launches/:mint/lock` answers the terms as the Indexer stored them, and reads from the chain on every request the curve's status, when the unlock starts and ends, and the Creator's share with what has unlocked, been claimed and is claimable; 404 for a coin whose Launch has no lock.
- A Quote Asset's cap is `creatorLockCapBps` on `GET /v1/quotes`: the least of our fifth, Raydium's own limit on a lock, and what the sale can give up before it falls under Raydium's least sale.
  Where it is 0, prepare refuses a lock.
- Where a Quote Asset allows a lock, both of its curve rule groups give the sale and the lock a range each; a rule cannot hold the two to one sum, so the Indexer does.
  A coin sent straight to the chain whose sale and lock do not add up, or whose lock is shorter than seven days, is never listed; a coin with a lock we accept is listed whoever built it.
- LaunchLab's vault is a program's account, so the Holding Check and a Reward Round's snapshot leave it out, and the trust figures do too.
  The board's holder count is by trades, so neither the vault nor a claim counts in it.
  The holder list labels the vault `lock` once the coin has graduated.
- The coin's page shows a fourth trust mark, in words for each stage (before the sell-out, during the cliff, while it unlocks, once all has unlocked).
  The Creator's wallet, and no other, sees what is locked, claimed and claimable and claims with one signature.
  The board's card and the share card carry the lock's size as a badge.

## The rule it follows

- ADR 0023, accepted by the owner on 2026-11-13 (stoker#186), after LaunchLab's vesting was proven on a private local chain; it amends ADR 0005.
- The owner's: the lock comes out of the sale through ranges in the two existing rule groups; a fifth of the supply at most; and "can we start by giving options of 7 days, 30 days etc?", read as a seven-day floor with the form's steps above it.
- The owner's review of the site half (2026-11-15, PR stoker#213): 14 days among the lock times, and the gradual unlock after 7 days.
- Three calls of the session's, the owner's to overrule: a cliff and an unlock time of four years each at most; any lock size up to the cap is accepted from the chain, whatever steps the form offers; the form's steps themselves.
- ADR 0003: the claim is built by the API and signed by the wallet.
- ADR 0031 (2026-12-09, not built) amends it for Meteora: no Creator Lock on a taxed coin, and steps in place of a range.

## Settings

| Setting | Home | Today | Who may change it |
|---|---|---|---|
| The largest lock | `CREATOR_LOCK.maxBps` in `packages/chain/src/shape.ts` | 2,000 basis points of the supply | The owner, by a deploy and one rewrite of each rule that allows a lock |
| The shortest lock, cliff and unlock time together | `CREATOR_LOCK.minSeconds` in `packages/chain/src/shape.ts` | 604,800 seconds (7 days) | The owner, by a deploy |
| The longest cliff and the longest unlock time | `CREATOR_LOCK.maxCliffSeconds` and `CREATOR_LOCK.maxUnlockSeconds` in `packages/chain/src/shape.ts` | 1,461 days each | A deploy and a rewrite of each rule |
| One Quote Asset's cap | The asset's curve rule on chain, written by the Quote Registry and stored as `quote_assets.creator_lock_cap_bps` | Per asset; worked out by `creatorLockCapBps` from Raydium's GlobalConfig | Follows Raydium's config and our largest lock |
| The sizes the form offers | `LOCK_SIZE_STEPS` in `apps/web/src/lib/creatorLock.ts` | 500, 1,000, 1,500, 2,000 basis points | A deploy of the web |
| The lock times the form offers | `LOCK_TIME_STEPS` in `apps/web/src/lib/creatorLock.ts` | 7, 14, 30, 90, 180 days, 365 days | A deploy of the web |
| The cliff of a gradual unlock | `GRADUAL_AFTER_SECONDS` in `apps/web/src/lib/creatorLock.ts` | 7 days | A deploy of the web |
| The lock time the form starts on | `LOCK_TIME_STEPS[2]`, an index written in `apps/web/src/components/LaunchOptions.tsx` and again in `apps/web/src/components/EvmLaunchOptions.tsx` | 30 days | A deploy of the web |
| The claim's compute-unit limit | `CLAIM_COMPUTE_UNITS` in `packages/chain/src/creatorLock.ts` | 250,000 | A deploy |
| One coin's lock | The curve's account on chain; copied to `launches.locked_amount`, `lock_cliff_seconds` and `lock_unlock_seconds` by the Indexer, and kept as `launch_drafts.creator_lock_bps` and its two schedule columns from prepare | Per coin | Nobody |

## Where the code lives

The limits and the rule are `packages/chain/src/shape.ts`: `CREATOR_LOCK`, `creatorLockProblem`, `creatorLockCapBps`, `saleWithLock`, `supplyShare`, `isOurLockedShape`, and the ranged `standardLaunchConstraints` and `rewardLaunchConstraints`.
The lock on chain is `packages/chain/src/creatorLock.ts`: `readCreatorLock`, `unlockedAmount`, `unlockEndsAt` and `prepareCreatorLockClaim`.

- `packages/chain/src/launch.ts`: `prepareLaunch` puts `create_vesting_account` for the Creator right after the launch instruction, and `quoteFirstBuy` prices a First Buy on the smaller sale.
- `packages/chain/src/instructions.ts`: the vesting parameters of a launch, `createVestingAccountIx` and `claimVestedTokenIx`.
- `packages/chain/src/decode.ts`: a decoded launch's `lock` and `standardShape`.
- `apps/api/src/launch.ts`: `creatorLockChoice`, `checkCreatorLock` and the draft's lock. Since #21 the check itself, the lock in the chain's terms (`lockOf`) and the shortest schedule a quote assumes are the venue's (`Venue.creatorLockProblem`, `Venue.shortestLock`; LaunchLab's in `apps/api/src/venues/launchlab/launch.ts`).
- `apps/api/src/routes/launchModes.ts`: the launch quote takes `lockBps`.
- `apps/api/src/routes/creatorLock.ts`: `GET /v1/launches/:mint/lock` and `POST /v1/launches/:mint/lock/claim`, which hand an EVM coin to `apps/api/src/evm/coinReads.ts` and read a Solana coin's lock through its venue (`Venue.creatorLock`, `Venue.prepareCreatorLockClaim`; LaunchLab's in `apps/api/src/venues/launchlab/creatorLock.ts`).
- `apps/api/src/venues/launchlab/rules.ts`, `apps/api/src/venues/launchlab/quotes.ts` and `apps/api/src/quotes/registry.ts`: `ruleUpdate` with `maxLockBps`, `lockCapOf`, and the stored cap.
- `apps/api/src/indexer.ts`: ignores an off-shape launch and stores the lock as the launch transaction set it.
- `apps/api/src/routes/launches.ts`: `creatorLock` on every coin summary, and the holder list's `lock` label.
- `packages/contract/src/launchModes.ts`: `lockBps`, `lockCliffSeconds`, `lockUnlockSeconds`, `CreatorLockTerms` and `CREATOR_LOCK_LIMITS`.
- `packages/contract/src/creatorLock.ts`: `CreatorLockStatus`, `CreatorLockClaimRequest` and `PreparedCreatorLockClaim`.
- `packages/db/src/schema.ts`: the columns above with the checks `launches_creator_lock` and `launch_drafts_creator_lock`; migration `packages/db/migrations/0032_creator_lock.sql`.
- `apps/web/src/lib/creatorLock.ts`: the form's steps, the lock's sentence, its stage and what a claim brings after a tax.
- `apps/web/src/components/LaunchOptions.tsx`: the form's section (`LockChoice`).
- `apps/web/src/components/CreatorLockCard.tsx`: the Creator's card and the claim.
- `apps/web/src/components/TrustCard.tsx` and `apps/web/src/components/CoinMarket.tsx`: the fourth trust mark.
- `apps/web/src/components/BoardCard.tsx`: the badge.

## What guards it

- `tests/backend/src/creator-lock.test.ts`, on the local chain, which runs Raydium's own program:
  - the rule: the Quote Registry writes it in both groups up to the cap and the quotes list says the cap; it is the rule of before, constraint for constraint, where no lock is allowed; it gives the lock and the sale a range each with one constraint more; the cap follows mainnet's four kinds of GlobalConfig; `creatorLockProblem` says what is wrong with a lock;
  - the launch: it fits one transaction with the longest name and a First Buy, gives the Creator the whole lock, and prices the First Buy on the smaller sale; a lock we do not launch is refused before anything is built; a coin with a lock of ours is listed whoever built it;
  - what each side holds: the rule refuses a lock above the cap and a cliff past four years; the rule cannot refuse a sum that does not add up or a lock under seven days, and the decoder does; LaunchLab refuses a schedule without a lock;
  - the claim: the clock starts at the sell-out, the coins stay in LaunchLab's vault through Graduation, and the Creator is paid what has unlocked; a Creator whose account has an unlucky address is paid; a Reward Launch's tax is withheld on a claim;
  - the API: the four refusals at prepare with their words; the lock built and listed, and a retry of the landed coin answering 409; 404 without a lock; a claim refused while the cliff runs, before Graduation and for a wallet with no share; the vault out of the holder count, the trust figures, the holder list's people, the Holding Check and the Reward Round.
- `tests/ui/src/creatorLock.spec.ts`, on a stack that launches on Meteora since #18 ([The Creator Lock on Meteora](creator-lock-meteora.md)): a lock from the form on chain, in the API and on the page; no lock on a taxed coin; no lock without the choice; a refused lock stopped before the wallet signs; the mark at each stage and no claim for another wallet; the Creator's own card; the badges. The form's own range (`LOCK_SIZE_STEPS`, `LOCK_TIME_STEPS`, the gradual unlock) is LaunchLab's and the EVM form's, and no UI test draws LaunchLab's any more.
- The API's refusal of a claim when nothing new has unlocked since the last claim: tested on a Meteora coin (`tests/backend/src/meteora-lock.test.ts`), through the same endpoint; not on a LaunchLab coin.
- A retry that rebuilds a draft's lock before the coin has landed: tested on Meteora in the same file, through the same route; not on LaunchLab.
- A Stoke Launch with a lock: not tested on LaunchLab, where nothing refuses it; on Meteora it is refused, in a test.
- A pair whose cap is 0 leaving the form's section out and refusing at prepare: not tested on the local chain, whose GlobalConfigs are devnet's loose ones; the cap is checked by arithmetic.
- Mainnet's limits (Raydium's 15% floor for the pool, its least sale): checked by arithmetic in the cap's test, never by a launch that fails.

## How to change it

- Change the largest lock or the shortest lock.
  The limits are written in many places, and this is the hazard:
  - `CREATOR_LOCK` in `packages/chain/src/shape.ts`, the home;
  - `CREATOR_LOCK_LIMITS` in `packages/contract/src/launchModes.ts`, a copy for clients that the web reads;
  - the check `launch_drafts_creator_lock` in `packages/db/src/schema.ts`, which says "between 1 and 2000" (a migration);
  - `LOCK_SIZE_STEPS` in `apps/web/src/lib/creatorLock.ts`, whose last step is the cap;
  - `MAX_CREATOR_LOCK_BPS` and `MIN_CREATOR_LOCK_TIME` in `contracts/src/StokerFactory.sol`, the EVM factory's own;
  - `lockBps` capped at 2,000 in the EVM prepare fields of `packages/contract/src/evm.ts`;
  - in words: "Lock a fifth of the supply at most, for seven days at least." in `apps/api/src/evm/launch.ts`, and "four years each at most" in `creatorLockProblem`, where the other two refusals are worked out from the constants;
  - the form's shortest lock time and its gradual cliff, both 7 days in `apps/web/src/lib/creatorLock.ts`: a higher floor would leave the form offering a time the API refuses;
  - `tests/backend/src/creator-lock.test.ts`, which holds the cap to 2,000 by hand.
  A new cap also means one rewrite of each curve rule that allows a lock, which the Quote Registry's next refresh does, as a shape change is written (ADR 0005).
- The four years disagree by a day between the chains: Solana's `maxCliffSeconds` and `maxUnlockSeconds` are 1,461 days, and the EVM factory's `MAX_CREATOR_LOCK_PART` is `4 * 365 days`, 1,460.
- Offer other sizes or lock times on the form: the three constants in `apps/web/src/lib/creatorLock.ts`; the API already accepts anything within the limits.
  The EVM launch form reads the same steps (`apps/web/src/components/EvmLaunchOptions.tsx`).
  Two things do not follow the constants: the button's words "Gradually after 7 days", written out in both forms, and the starting lock time, an index into the list in both, so a step added before it moves the default without a word.
  `tests/ui/src/creatorLock.spec.ts` asserted both lists and the 30-day start until #18 moved the UI suite's stack to Meteora, whose steps it asserts now.
- Hold the API to the form's steps: a check in the venue's `creatorLockProblem`, which `checkCreatorLock` asks; the Indexer would still list a coin with any size up to the cap that was sent straight to the chain, by the session's call.
- Switch the lock off for new coins: there is no switch.
  The Quote Registry writes each rule with what `creatorLockCapBps` answers, so `CREATOR_LOCK.maxBps` at 0 pins every rule to no lock on the next refresh and makes every cap 0; the form then leaves the section out and prepare refuses.
  Coins already launched keep their locks and their claims.
  One caveat, not covered by a test: the decoder's shape rule reads the same constant, so at 0 a launch with a lock that lands before the refresh has rewritten its rule would never be listed.
- What depends on it: the First Buy's price (the launch quote takes `lockBps`), the Quote Registry's rules, the Indexer's shape rule, the trust marks, and every figure that reads a coin's own sale (`totalBaseSell` is the coin's, never the shape's).
- What cannot change: a launched coin's lock, its schedule and who holds its share; the clock's start, which is the program's; and a rule's group count, which is why there is no group per lock size.
- On Meteora (ADR 0031, built in issue #13): `docs/features/creator-lock-meteora.md`.
  A standard coin's lock is DBC's locked vesting, held by the Locker (Jupiter Lock) from Graduation; a Reward Launch and a Stoke Launch have none; the size and cliff are a config's, so a launch asks for 5%, 10% or 20% for 7 or 30 days and nothing between.
  The venue's check takes the deployment's settings and whether the coin carries a tax since then (`Venue.creatorLockProblem`), which LaunchLab's ignores.

## History

- 2026-11-13, PR stoker#208: the chain's side, with the limits, the ranged rule constraints, the launch, the reader and the claim (stoker#186, ADR 0023).
- 2026-11-14, PR stoker#210: the API's side, with the Quote Registry's ranged groups, the prepare fields, the Indexer's listing, the lock's read and claim; migration `0032`.
- 2026-11-15, PR stoker#213: the site's side, with the form's lock, the coin page's mark and claim, the badges; 14 days and the gradual unlock from the owner's review (stoker#211).
- 2026-11-24, PR stoker#269: the EVM contracts' Creator Lock (stoker#244).
- 2026-11-27, PR stoker#284: the claim's compute-unit limit raised to 250,000 for an unlucky address (stoker#282).
- 2026-11-29, PR stoker#307: an EVM coin's lock and claim through the same two endpoints (stoker#256).
- 2026-12-09, ADR 0031: amended for Meteora, not built.
- 2026-12-10, #24: this record, as the product stands on LaunchLab.
- 2026-12-10, #21: the lock's check, its read and its claim are reached through the venue seam (`docs/features/venue-seam.md`); nothing about a lock changed.
- 2026-12-10, #13: the Creator Lock on Meteora, a record of its own (`docs/features/creator-lock-meteora.md`). Here: the venue's check takes the settings and the coin's tax, `GET /v1/platform` answers `creatorLockSteps` (null on LaunchLab), and `CONTEXT.md` names the sell-out as the moment the clock starts.
- 2026-12-17, #18: `lockSentence` says a Solana lock's days "after the curve sells out", the chain's own clock, and "after Graduation" on an EVM chain alone; the form's range is used where a venue offers no steps.
