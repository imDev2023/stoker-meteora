# The Creator Ladder

- In one line: A graduated coin climbs the Creator Tiers by its Active Days, and each tier gives its Creator a larger share of what the platform collects from its pool.
- Venue: LaunchLab and CPMM; DBC and DAMM v2 since #12 (ADR 0031): a tier's share is taken of each `pool_fee` collection, whichever venue paid it

## What it does

Every coin starts on the first Creator Tier, on the curve and after Graduation: half of what the platform collects on it is its Creator's.
A graduated coin climbs by its Active Days.
An Active Day is a day (a UTC day everywhere but a test stack) on which the indexed trades in the coin's pool came to at least the floor in force, 1% of the coin's own Graduation Target in its Quote Asset under version 1.
Days need not follow one another, only pool trades count (so the count starts at Graduation), and the current day counts as soon as its volume passes the floor.
Under version 1 the second tier is reached at 15 Active Days and gives the Creator 60% of each pool creator fee collection, and the top tier is reached at 30 and gives 70%.
The curve share never climbs: it is the first tier's half, always.
The Fee Collector, every hour before it collects, counts the Active Days of every graduated Solana coin below the top tier, stores each count on the coin's `graduations` row (`active_days`), and writes one `creator_tiers` row for each tier a coin has newly reached, with the chain's confirmed slot.
A pool creator fee collection is then shared at the highest tier recorded in an earlier slot than the collection (the first tier without one), at that tier's share under the ladder version in force at the collection's block time.
The collections of the same run land in later slots, so they already earn the new tier.
Nothing collected before a tier was recorded moves, a `creator_tiers` row is never changed or removed, and a coin on the top tier is no longer counted.
A tier belongs to the coin, never to the Creator across their coins.
A coin's count and tier follow its trades by up to an hour: indexing a trade alone moves nothing.
The ladder is versioned.
The operator announces the next version with `POST /v1/operator/creator-ladder`; it must climb (second share above 5000 bps, top above the second and at most 10000, top days above second days, floor from 1 to 10000 bps), take effect no sooner than `FEE_CHANGE_LEAD_SECONDS` after the announcement and later than every earlier version, and is never edited or withdrawn.
A coin keeps every tier it was recorded on through every version; only the tier's share is the new version's.
The floor in force now is applied to every day since Graduation at each count, so a stored count can fall under a version with a higher floor, while the tier does not.
Where it shows: `GET /v1/platform` under `creatorForward.ladder` (the version in force and any announced), `GET /v1/creator-ladder` (every version), `creatorTier` on a graduated coin's `GET /v1/launches/:mint`, `tier` per coin on `GET /v1/creators/:address/earnings`, the Fees page's "What a Creator earns: the Creator Ladder" section (the only place with the shares), `/announcements` (every version after the first), and the tier in words with the Active Days count on the coin page and on `/creator`.

On an EVM chain the ladder is the same three tiers with a different mechanism (ADR 0027, stoker#248, stoker#254).
The factory writes the three shares into each coin's terms at launch, the hook credits the Creator the current tier's share of every Platform Fee, and the `evm-ladder` job counts Active Days from the indexed trades after Graduation and has the ladder key call `raiseTier` on the hook.
The day thresholds and the floor come from the same `creator_ladders` version in force; the shares come from the coin's own terms on the chain, not from that row.
The floor is measured against `launches.graduation_quote` (the Quote Asset it took to carry the coin from its start price to its Graduation Target).
The Indexer writes `creator_tiers` from the hook's `CreatorTierRaised` event, so a page never shows a tier the chain has not given.
The ladder key can only raise, never before a recorded Graduation, and the Admin is refused by name.

### On Meteora (ADR 0031, #12)

The tier rules are unchanged: the same versions, the same Active Days counted from the coin's indexed pool trades, the same shares.
What a tier's share is taken of is the `pool_fee` collection, which on Meteora is the fees of the coin's one locked position (the pool's fee less Meteora's fifth) where on LaunchLab it is the pool creator fee.

## The rule it follows

- ADR 0020 (`docs/adr/0020-the-creator-ladder.md`), accepted by the owner on 2026-11-10 (stoker#188).
- It amends ADR 0009 (the half is the first tier) and supersedes the tier table in ADR 0019 (60% from the Graduation itself).
- The owner's decisions (2026-11-10): Active Days as the measure, "50% during and after graduation and 60% after 15 days and 70% after 30", a tier is the coin's, and earlier coins are on the same ladder; the floor of 50% over 25% is the owner's of 2026-11-09.
- An agent's reading, recorded as such in the ADR: the 15 and the 30 are read as Active Days and not calendar days.
- An agent's call (per `docs/agents/settled.md`): on EVM an Active Day is 1% of the Quote Asset it took to reach the Graduation Target from the start price.
- The 1% floor (`activeDayFloorBps` 100) is in the ADR and the migration; the settled text does not attribute the figure to the owner by name.
- The settled line: `docs/agents/settled.md`, under "Fees and Creator Earnings", the Creator Ladder bullet; EVM under ADR 0027.
- On Meteora, ADR 0031 (Solana on Meteora, accepted by the owner on 2026-12-09, not built): the tiers and their rules are unchanged, and each tier's share is a share of what the platform collects after Meteora's 20% of each trading fee; issue #12 of this repository moves it.

## Settings

| Setting | Home | Value today | Who changes it |
| --- | --- | --- | --- |
| Second tier share and days, top tier share and days, the Active Day floor | One row per version in the table `creator_ladders` (`packages/db/src/schema.ts`), version 1 written by `packages/db/migrations/0026_creator_ladder.sql` | Version 1: `6000`, `15`, `7000`, `30`, `100`, note "first ladder" | The operator, by announcing a new version with `POST /v1/operator/creator-ladder`; a row is never edited |
| First tier share | The constant `CREATOR_SHARE_FLOOR_BPS` in `packages/contract/src/ladder.ts` | `5_000` | The owner, by a code change (see [Creator Earnings](creator-earnings.md)) |
| How many tiers | `TOP_TIER` in `apps/api/src/fees/ladder.ts`, `CREATOR_TIERS` in `packages/contract/src/ladder.ts`, the columns of `creator_ladders`, the check `tier in (2, 3)` on `creator_tiers` | Three | A migration and a code change |
| A version's lead time | Env var `FEE_CHANGE_LEAD_SECONDS` in `apps/api/src/env.ts`, shared with fee changes and the Budget Table | Default `24 * 60 * 60`; `"86400"` in both blocks of `apps/api/wrangler.jsonc`; at least `60 * 60` on mainnet whatever is set; 3 seconds on the test stack | The owner, by a wrangler var and a deploy |
| The length of an Active Day | Env var `ACTIVE_DAY_SECONDS` in `apps/api/src/env.ts` | Unset in `apps/api/wrangler.jsonc`, so `86_400`; the backend test stack sets 10; mainnet refuses any other length | Only a test stack |
| What the floor is a share of | `launches.graduation_target` on Solana and `launches.graduation_quote` on EVM, fixed at launch | Per coin | Nobody after launch |
| When tiers are recorded | The Fee Collector's cron `15 * * * *` | Hourly, before collecting | The owner (see [the Fee Collector](fee-collector.md)) |
| Bounds of an announced version | `AnnounceCreatorLadder` in `packages/contract/src/ladder.ts` and three check constraints on `creator_ladders` | `secondActiveDays` at least 1, `topActiveDays` at least 2, floor 1 to 10000, note at most 200 characters | A code change and a migration |
| EVM: the three shares | The factory's settings, written into each coin's terms on chain: `contracts/script/config/decided.json`, recorded per deployment in `packages/evm/deployments/46630.json` | `5000`, `6000`, `7000` | The Admin's deployment; a launched coin's terms never change |
| EVM: the key that raises | Worker secret named by chain, `ROBINHOOD_LADDER_KEY` on the test stack (`tools/stack/src/evm.ts`) | A secret; without it the job reports the raises as waiting | The owner; appointed on chain by the Admin through `StokerKeys` |

## Where the code lives

- The owner is `apps/api/src/fees/ladder.ts`: `tiersOf`, `ladderVersion`, `ladderVersions`, `split`, `publishedLadder`, `ladderPage`, `announceLadder`, `poolShareBps` (the SQL every pool share is computed with), `tierFor`, `recordCreatorTiers(db, connection, daySeconds, now)`, `coinTiers(db, mints, now)`.
- Its comment says it is "the one place a tier's share is read and a coin's tier is recorded".
- `apps/api/src/fees/collector.ts` calls `recordCreatorTiers` before it collects.
- `apps/api/src/fees/creatorShares.ts` uses `poolShareBps` in every pool share.
- `apps/api/src/routes/ladder.ts`: `ladderRoutes` (`GET /v1/creator-ladder`) and `operatorLadderRoutes` (`POST /v1/operator/creator-ladder`).
- `apps/api/src/index.ts` puts `publishedLadder` on `GET /v1/platform`.
- `apps/api/src/routes/launches.ts` and `apps/api/src/routes/creatorEarnings.ts` call `coinTiers`.
- `packages/contract/src/ladder.ts`: `CREATOR_SHARE_FLOOR_BPS`, `CREATOR_TIERS`, `CreatorTierNumber`, `LadderTier`, `CreatorLadderVersion`, `PublishedCreatorLadder`, `CreatorLadderPage`, `AnnounceCreatorLadder`, `CoinCreatorTier`.
- Tables in `packages/db/src/schema.ts`: `creator_ladders`, `creator_tiers`, `graduations.active_days`.
- Web: `apps/web/src/lib/ladder.ts` (`TIER_NAMES`, `tierProgress`, `tierCount`, `poolBpsAt`, `ladderLine`), the ladder section of `apps/web/src/app/(terminal)/fees/page.tsx`, `apps/web/src/app/(terminal)/announcements/page.tsx`, `apps/web/src/components/CoinFacts.tsx`, `apps/web/src/components/CreatorDashboard.tsx`, and `getCreatorLadder` in `apps/web/src/lib/api.ts`.
- EVM: `apps/api/src/chains/evm/ladder.ts` (`runEvmLadder`, job `evm-ladder`, run in the Fee Collector's cron after the rebates when `EVM_DEPLOYMENTS` is set), `apps/api/src/chains/evm/books.ts` (writes `creator_tiers` from `CreatorTierRaised`), `contracts/src/StokerHook.sol` (`raiseTier`, `creatorTierOf`, `FIRST_TIER`, `TOP_TIER`), `contracts/src/StokerKeys.sol` (`Role.LadderKey`).
- Runbook: `docs/runbooks/mainnet.md` has the announcement's curl.

## What guards it

`tests/backend/src/creator-ladder.test.ts` (an Active Day lasts ten seconds on this stack):

- Version 1 is published on both endpoints with tiers 5000 / 6000 at 15 / 7000 at 30, floor 100 and note "first ladder", and `creatorForward.shareBps` equals the first tier's share: "is published with its three tiers: half from the launch, then the shares and Active Days that climb from it".
- Seven non-climbing or out-of-range ladders are refused with 400, one inside the lead time with 422 ("no sooner than"), and a request without the operator token with 401: "refuses a ladder that does not climb, one announced inside the lead time, and anyone but the operator".
- A graduated coin starts on tier 1 with 0 days; an announced version shows under `upcoming` and then `inForce`; a version dated before an earlier one is refused with 422; a day under the floor is not an Active Day; the count moves only when the Fee Collector runs; the second and third Active Days record tiers 2 and 3; the four collections are shared at 5000, 5000, 6000 and 7000 bps of the Ledger's `pool_fee` entries; the forward pays exactly that less the Graduation Fee; after the first ladder is announced again the coin stays on tier 3 with 3 days and its next collection is shared at the top tier's share: "climbs by its Active Days: each pool fee collection is shared at the tier the coin held then, and a tier never falls".
- A coin on its curve is on tier 1 with 0 days and the next tier named: "stays on the first tier on the curve, with no Active Days to count".

EVM, `tests/backend/src/evm-ladder-rebates.test.ts` (skipped unless the stack has a fork and `ROBINHOOD_RPC_URL` is set, which CI does not set):

- After sixteen ten-second days of trading the job raises the coin to tier 2 once, the coin's page shows tier 2 with at least 15 Active Days, the hook reads tier 2, a second run raises nothing, the next swap credits the Creator 6000 bps of its Platform Fee, and the Ledger shows `creator_credit` entries to the Creator: "a coin that reaches 15 Active Days is raised to the second tier once, and the next trade credits the higher share".

UI:

- The Fees page shows three rungs with shares from the API, "After N Active Days", what a pool trade then pays, the floor, "a tier, once reached, is never lost", asserts the shares are `[5000, 6000, 7000]`, and `/announcements` says "The ladder has not changed since the start.": `tests/ui/src/pages.spec.ts`, "the Fees page lists every fee from the platform facts, and the landing's footer leads to it".
- A graduated coin's page names the tier in words with "N of 15 Active Days to the second", no "%", and links to `/fees#creator-ladder`: `tests/ui/src/visual.spec.ts`, "coin page after graduation".

Backend, `tests/backend/src/creator-ladder-versions.test.ts`, on the suite's own stack:

- Two quick versions whose shares differ (6000 and 7000, then 6500 and 8000) and the first ladder again: five collections of one coin are shared at 5000, 6000, 6500, 8000 and 7000 bps, each at its tier's share under the version in force when it landed; a version taking effect moves nothing collected before it, a tier reached under one version earns the next version's share from that version's start, and the Creator Forward pays exactly those shares less the Graduation Fee: "shares each collection at the share of the version in force when it landed, and moves nothing collected before it".

Backend, `tests/backend/src/mainnet-day-lengths.test.ts`:

- On a mainnet configuration the API refuses an `ACTIVE_DAY_SECONDS` other than a UTC day, and starts with 86400 written out.

Not tested:

- A stored count falling for a coin below the top tier when a version raises the floor: not tested.
- A coin that graduated before the ladder existed: not tested as its own case.
- The Postgres check constraints on `creator_ladders` and `creator_tiers` directly: not tested (the API's zod refusals are).
- `/announcements` listing a version after the first, and the Fees page's `upcoming` line: not tested (the UI stack never announces one).
- The EVM job's waiting path without a ladder key, and the top tier on EVM: not tested in the backend suite; the contracts' own tests under `contracts/test` were not read for this record.

On Meteora (#12), `tests/backend/src/meteora-earnings.test.ts` announces a quick ladder on its own database and sees a graduated DBC coin reach the second tier after one Active Day, with the collection before it shared in half and the one after at six tenths.

## How to change it

Changing a share, the days or the floor:

1. Announce a new version: `POST /v1/operator/creator-ladder` with `secondBps`, `secondActiveDays`, `topBps`, `topActiveDays`, `activeDayFloorBps`, `effectiveAt` and an optional `note`, with the operator token (the curl is in `docs/runbooks/mainnet.md`).
2. It must take effect at least `FEE_CHANGE_LEAD_SECONDS` ahead and after every earlier version, or it is refused with 422.
3. The Fees page and `/announcements` pick it up from the API; nothing is deployed.
4. From `effectiveAt` on, collections are shared at the new shares; coins keep their recorded tiers; new tiers are recorded under the new days; the new floor is applied to every day since Graduation at the next count.
5. On EVM only the days and the floor follow the new version; the shares of coins already launched are in their terms, and new coins take the factory's settings, which are the Admin's to change on chain.

Reading the 15 and the 30 as calendar days instead: the ADR says that is a new version of the rule and a change of the count in `apps/api/src/fees/ladder.ts`, not of the model.

A fourth tier: a migration (new columns on `creator_ladders`, the `creator_tiers` check), `TOP_TIER` in both ladder files, `CREATOR_TIERS`, `tiersOf`, `tierFor`, the `case` in `poolShareBps`, `TIER_NAMES` in the web app, and the hook's `TOP_TIER` on EVM.

The first tier's share: the constant, with every hazard listed in [Creator Earnings](creator-earnings.md).

Switching it off: there is no switch.
A version cannot set the second share at or under 5000, so "no ladder" is not announceable; the nearest is a version with very high day counts, which only stops new tiers.

What depends on it: every pool share in `creatorShares.ts` (forwards, rule pots, the Graduation Fee's base, the sweep's keep, the Platform Net), the Fees page, the coin page, `/creator`.

What cannot be changed: a `creator_tiers` row (a coin's tier never falls), a version already announced (never edited or withdrawn), version 1 being in force from the first lamport, shares already paid, and on EVM a launched coin's three shares and a raised tier.

Hazards:

- The count depends on the Indexer having seen the pool's trades; a missed trade can only delay a tier (ADR 0020).
- On the backend stack a day is ten seconds, so a coin whose pool trades 1% of its target in fifteen separate windows would climb mid-suite; `creator-ladder.test.ts` announces a quick ladder and restores the first, so the version number grows by two a run and no test may assert it (`docs/agents/traps/backend-tests.md`).
- The day's length goes into the SQL as text, not as a parameter, so the selected and grouped expressions match (`apps/api/src/fees/ladder.ts`).
- A tier raise on EVM is written from the chain's event with the Active Days the job last counted (`docs/agents/traps/api-jobs.md`).

### Repeated figures (hazards)

- Version 1's five figures: the seed in `packages/db/migrations/0026_creator_ladder.sql` (`VALUES (1, 6000, 15, 7000, 30, 100, 'first ladder', now(), now())`); `tests/backend/src/creator-ladder.test.ts` `const FIRST: Rule = { secondBps: 6000, secondActiveDays: 15, topBps: 7000, topActiveDays: 30, activeDayFloorBps: 100 };`; `tests/ui/src/pages.spec.ts` `toEqual([5000, 6000, 7000])`; `tests/ui/src/visual.spec.ts` `of 15 Active Days to the second`; `tests/backend/src/evm-ladder-rebates.test.ts` `(fee!.args.fee * 6_000n) / 10_000n`.
- The same shares for EVM: `CREATOR_SHARE_BPS`, `SECOND_TIER_SHARE_BPS` and `TOP_TIER_SHARE_BPS` in `tools/stack/src/evm.ts` (`5_000`, `6_000`, `7_000`); `creatorShareBps`, `secondTierShareBps` and `topTierShareBps` in `contracts/script/config/decided.json`; the same three keys in `contracts/script/config/robinhood.json`, in `contracts/script/config/robinhood-testnet.json` and, under `settings`, in `packages/evm/deployments/46630.json`.
- The same figures in prose: `CONTEXT.md` (Creator Ladder, Active Day), this repository's `CLAUDE.md`, `docs/agents/settled.md`, `docs/adr/0020-the-creator-ladder.md`, and the comments above `tierProgress` and `tierCount` in `apps/web/src/lib/ladder.ts` ("4 of 15 Active Days").
- The floor 5000 under the second tier: the check `creator_ladders_shares_climb` in `packages/db/src/schema.ts` (`${t.secondBps} > 5000`) beside the constant `CREATOR_SHARE_FLOOR_BPS` in `packages/contract/src/ladder.ts`.
- The top tier's number: `apps/api/src/fees/ladder.ts` `const TOP_TIER = 3;`; `apps/api/src/chains/evm/ladder.ts` `const TOP_TIER = 3;`; `contracts/src/StokerHook.sol` `uint8 public constant TOP_TIER = 3;`; the literals in `poolShareBps` (`when 3 then cl.top_bps when 2 then cl.second_bps`) and `tierFor` in `apps/api/src/fees/ladder.ts`; the check `creator_tiers_tier` in `packages/db/src/schema.ts` (`${t.tier} in (2, 3)`).
- The lead time "a day": `FEE_CHANGE_LEAD_DEFAULT_SECONDS` in `apps/api/src/env.ts`, `FEE_CHANGE_LEAD_SECONDS` in `apps/api/wrangler.jsonc` (the top-level `vars` and `env.devnet.vars`), and in copy `FeesPage` in `apps/web/src/app/(terminal)/fees/page.tsx` ("A change to the ladder is announced at least a day ahead") and `AnnouncementsPage` in `apps/web/src/app/(terminal)/announcements/page.tsx` ("A new ladder is announced here at least a day ahead").
- The day's length: `apps/api/src/env.ts` `export const ACTIVE_DAY_DEFAULT_SECONDS = 86_400;` and `startStack` in `tools/stack/src/index.ts` (`activeDaySeconds: opts.activeDaySeconds ?? 86_400`).
- "Hourly": `FeesPage` in `apps/web/src/app/(terminal)/fees/page.tsx` ("before each hourly collection") and the comment above `activeDays` in `CoinCreatorTier`, `packages/contract/src/ladder.ts`.
- The Active Day count has two implementations with the same shape: `countActiveDays` in `apps/api/src/fees/ladder.ts` and in `apps/api/src/chains/evm/ladder.ts`.

### Docs and copy that disagree with the code

This record changed none of them, and each is named on issue #23 of this repository.

- `docs/adr/0020-the-creator-ladder.md`, under "Active Days" (the bullet that starts "Days need not follow one another"), says the count of Active Days only grows, and `CONTEXT.md` ("Active Day") said so; `recordCreatorTiers` in `apps/api/src/fees/ladder.ts` recounts every day since Graduation under the floor in force and stores the result, so a version with a higher floor can lower a stored count.
  The tier does not fall, which is the promise that matters; no test covers the falling count.
  Corrected on 2026-12-10 (issue #53 of this repository): `CONTEXT.md` in place, the ADR by a dated note under its status.

## History

- 2026-11-09: stoker#189 (for stoker#187, commit 20e1834b), ADR 0019: a tier table whose Graduated tier paid 60% from the Graduation itself; the owner set the floor at 50%.
- 2026-11-10: stoker#192 (for stoker#188, commit 62bfb75a), ADR 0020: the ladder as it stands, migration `0026`, `apps/api/src/fees/ladder.ts`, the Fees page section.
- 2026-11-10: the owner ran the devnet line for stoker#188 that day (`docs/agents/history.md`).
- 2026-11-25: stoker#272 (for stoker#252, commit d6f5631e): `chain` columns; the count and the climb scoped to Solana.
- 2026-11-27: stoker#278 (for stoker#248, commit b6fdfc3): the ladder key and `raiseTier` in `StokerHook`, the Admin refused by name and no raise before Graduation after the review.
- 2026-11-28: stoker#293 (for stoker#254, commit b855e65a): `apps/api/src/chains/evm/ladder.ts`, the `evm-ladder` job, `creator_tiers` written from `CreatorTierRaised`.
- 2026-12-10: this record written for issue #23 of this repository, from the code as copied at 2a3ec870: Solana on LaunchLab and CPMM, nothing of it moved to Meteora yet.
- 2026-12-10, #52: a test of collections across versions whose shares differ, and of mainnet refusing another Active Day.
- 2026-12-10, #12: the ladder holds on Meteora with no change of rule; a test climbs a DBC coin to the second tier.
