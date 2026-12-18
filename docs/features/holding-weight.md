# Holding Weight (Diamond Hands)

- In one line: In a Reward Round a coin kept longer counts for more, coin by coin; holders see the rule as Diamond Hands.
- Venue: Any: it reads the balances of a coin's accounts from the chain, so it names no venue

Holders see the rule under the name Diamond Hands; the term in the rules, the API, the code and `CONTEXT.md` is Holding Weight.

## What it does

- Every Reward Round is weighed, Reward Tax rounds and Holder Dividends alike: a wallet's share of the pot is its Weighted Holding over the round's total, rounded down.
- A coin counts once (10,000 basis points) until its Holding Lot has reached a step of the rules in force, then that step's weight.
  With no steps in force every coin counts once, and a payout is the earlier pro-rata payout to the unit.
- What counts as holding longer is each coin's own age, never the wallet's.
- Once in every Holding Day (a UTC day) the Reward Engine makes a coin's Holding Check: it reads every account of the coin and brings the coin's Holding Lots in step with what each wallet holds.
  - A wallet that holds more than its lots add up to gets a new lot for the difference, since this check.
  - A wallet that holds less loses its newest lots first, so the coins it keeps keep their age.
  - A wallet that holds the same has nothing written.
- Coins that arrive from another wallet are new there, however they came, and the sender's newest lots go.
- The coins checked are the ones that can ever have a round: every Reward Launch, and every coin whose Creator Earnings go to its holders; never a Stoke Launch.
- The wallets recorded are the ones a round counts: no program's vault and never the operations wallet.
  A wallet under the rules' minimum holding is recorded too: the minimum decides who is paid, not whose coins age.
- A run checks at most 25 coins, the never-checked first, then the ones unchecked for longest, and leaves the rest of the day's checks to its next runs.
- A check's row and the lots it changed are written in one database transaction, so a day is checked once or not at all.
- A round's snapshot reads the lots and never writes them.
  It takes a wallet's lots oldest first up to its balance, so what the wallet sold since the last check comes off its newest lots for this round, and whatever it holds beyond its lots counts once.
- The treasury stays an eligible holder, and every coin it holds counts once whatever its lots say.
  That is Solana's rule: an EVM chain's round names no flat wallet.
- Between two checks nothing is seen: a wallet that sells and buys back inside a day keeps its lots.
- Nothing before a coin's first Holding Check counts, and a coin's age runs from the check that first saw it, up to a day after it was bought.
- Published:
  - `GET /v1/rewards/rules`: each version with its `holdingWeights`, and `holdingDaySeconds`;
  - every payout's `weightedHolding` and every round's `weightedTotal`, so a payout can be recomputed from the round's own page;
  - `GET /v1/launches/:mint/holdings/:wallet`: a wallet's lots as the latest check left them, each with its `since` and its weight now, the wallet's Weighted Holding, and `flat` for the treasury.
- The Rewards page explains the rule under Diamond Hands with the steps in force or announced, and shows nothing of it while no version with steps is in force or announced.
  A coin's rewards cards show the connected wallet's own lots while the rules in force have steps, and a round's page shows each payout's weight once any payout counts for more than once.

## The rule it follows

- ADR 0022, accepted by the owner on 2026-11-12 (stoker#199) with seven answers: each coin's own age; 1.5 times from 7 days and twice from 30; a sell takes the newest coins first; coins moved between wallets arrive as new; every round is weighed; the treasury counts once; holders see "Diamond Hands".
- It amends ADR 0006 (payouts are no longer plainly pro rata) and ADR 0011 (Holder Dividends follow the same rule).
- Three calls the session made, the owner's to overrule: balances are looked at once a day and not at every run; a wallet under the minimum holding keeps its coins' ages; a version carries at most six steps and none above five times.
- `docs/runbooks/mainnet.md`, under "18. The Holding Weight (operator)": the operator's announcement that puts the first weights in force.

## Settings

| Setting | Home | Today | Who may change it |
|---|---|---|---|
| The steps (`afterDays`, `weightBps`) | `reward_rules.holding_weights` of the version in force | Version 1 has none, so nothing is weighed; the owner's first weights, 7 days at 15000 and 30 days at 20000, wait for the operator's announcement | The operator, by an announced version |
| What a coin counts for before any step | `HOLDING_WEIGHT_ONCE_BPS` in `packages/contract/src/rewards.ts` | 10,000 | Nobody: every stored `weighted_holding` is in these units |
| The heaviest a step may be | `HOLDING_WEIGHT_MAX_BPS` in `packages/contract/src/rewards.ts` | 50,000 (five times) | A deploy |
| The most steps a version may carry | `HOLDING_WEIGHT_STEPS_MAX` in `packages/contract/src/rewards.ts` | 6 | A deploy |
| The longest wait a step may ask | `HoldingWeightStep` in `packages/contract/src/rewards.ts` | 3,650 days | A deploy |
| The length of a Holding Day | `HOLDING_DAY_SECONDS`, read in `apps/api/src/env.ts`; unset in `apps/api/wrangler.jsonc` | 86,400 seconds, the fallback `HOLDING_DAY_DEFAULT_SECONDS`; 10 in the backend suite, 3 in the UI suite | Test stacks alone: mainnet refuses any other length |
| Coins checked per run | `HOLDING_CHECKS_PER_RUN` in `apps/api/src/rewards/checks.ts`; an EVM chain's checks have their own `CHECKS_PER_RUN` | 25, so 3,600 a day | A deploy |
| The wallet whose coins always count once | `TREASURY_WALLET` in `apps/api/wrangler.jsonc`, per environment | Empty in both environments; required on mainnet | The owner |
| The name holders see | No one home: shown by four files of the web (listed under "How to change it") | "Diamond Hands" | The owner, by a deploy of the web |
| How often checks can happen | `triggers.crons` in `apps/api/wrangler.jsonc`, once per environment, with the matching `CRONS.rewardRounds` in `apps/api/src/index.ts` | Every ten minutes | A deploy |

## Where the code lives

`apps/api/src/rewards/weights.ts` is the rule as arithmetic alone, with no database and no chain in it.
Its interface is `reconcileLots`, `lotWeightBps`, `weightedHolding` and `roundPayouts`.

- `apps/api/src/rewards/checks.ts`: `runHoldingChecks`, `writeLotChanges`, `lotsOf`, `latestCheck` and `holdingDay`; the only writer of the lots.
- `apps/api/src/rewards/snapshot.ts`: `snapshotRound`, which reads the lots for both sources of round.
- `apps/api/src/rewards/holders.ts`: `walletBalances`, the wallets a check records.
- `apps/api/src/rewards/engine.ts`: every run begins with the checks due; a failed check is a problem of the run and never keeps a round from being paid.
- `apps/api/src/fees/rules/holders.ts`: an earnings round takes the same snapshot.
- `apps/api/src/routes/rewards.ts`: the rules read, the holdings read and the operator's announcement.
- `apps/api/src/env.ts`: `holdingDaySeconds`, and the refusal of a short day on mainnet.
- `apps/api/src/chains/evm/holdings.ts`: an EVM chain's checks, written into the same tables through `writeLotChanges`.
- `apps/api/src/chains/evm/rounds.ts`: an EVM chain's round, weighed by `roundPayouts` with no flat wallet.
- `packages/contract/src/rewards.ts`: `HoldingWeightStep`, `HoldingWeights`, `WalletHolding`, and the limits.
- `packages/db/src/schema.ts`: `holding_lots`, `holding_checks`, `reward_rules.holding_weights`, `reward_payouts.weighted_holding`, `reward_rounds.weighted_total`; migration `packages/db/migrations/0029_holding_weight.sql`.
- `apps/web/src/lib/holding.ts`: the site's helpers for it (a weight as a multiple from the API's basis points, the steps in one line, a wallet's lots gathered by weight, the anchor); the words themselves are in the components.
- `apps/web/src/components/DiamondHandsRules.tsx`: the Rewards page's card.
- `apps/web/src/components/DiamondHands.tsx`: the connected wallet's own block inside `apps/web/src/components/RewardsCard.tsx` and `apps/web/src/components/EarningsCard.tsx`.
- `apps/web/src/app/(terminal)/rewards/rounds/[id]/page.tsx` and `apps/web/src/app/(terminal)/rewards/[wallet]/page.tsx`: a payout's weight.

## What guards it

- `tests/backend/src/holding-weight.test.ts`:
  - "records what each wallet holds as a Holding Lot, once in a Holding Day, and publishes a wallet's lots";
  - "opens a new lot for coins bought on a later day, takes a sell off the newest lot, and starts coins sent to another wallet again there";
  - "refuse steps that are missing, out of order, no heavier than once, above the cap or too many", and an announcement inside the lead time;
  - "pays a Reward Launch's tax by Weighted Holding: a long holder more per coin than a new one, the treasury once, each payout from the round's own page";
  - "weighs a coin's Creator Earnings round the same way, counting coins bought since the last check once and taking coins sold since off the newest lot";
  - "is plainly pro rata again, to the unit, whatever the lots say", under a version without steps.
- The curve's vault and a Creator Lock's escrow left out of the Holding Check, as `walletBalances` leaves out every program's account: not tested by name.
- `tests/backend/src/liquidity-launch.test.ts`: a Stoke Launch is never checked.
- `tests/backend/src/evm-rewards.test.ts`: an EVM chain's checks and weighed rounds, where the stack has a fork.
- `tests/ui/src/rewardsWeight.spec.ts`: the Rewards page says nothing until a version with steps is announced, then shows the steps and what a holder must know; a holder's own lots on a coin's card; a round's page with each payout's weight.
- `tests/ui/src/pages.spec.ts`: the API reference names `holdingWeights`, `holdingDaySeconds`, `weightedHolding` and `weightedTotal`.
- `tests/backend/src/reward-engine-faults.test.ts`, "are 25 at most: the coins never checked come first, then the ones unchecked for longest, and the rest wait for the next run": with 26 new coins beside the older ones, three runs a Holding Day apart are each held against the published order as the database had it before the run; each checks exactly 25 and counts the rest as left for later, the first only coins never checked in launch order, the second the coin the first left and then the oldest checks, the third the coins the second left before any it checked.
- `tests/backend/src/mainnet-day-lengths.test.ts`: on a mainnet configuration the API refuses a `HOLDING_DAY_SECONDS` shorter or longer than a UTC day, and starts with 86400 written out.
- A wallet under the minimum holding keeping its coins' ages: not tested by name.
- Two runs racing for one day's check, the second writing nothing: not tested.

## How to change it

- Put the first weights in force, or change the steps: announce a rules version with `POST /v1/operator/rewards/rules`, at least the lead time ahead, naming `minHolding`, `roundThreshold` and `holdingWeights` every time.
  The empty list ends the rule, so a later change of the minimum or the threshold must repeat the steps.
  Lots are never merged, so a version may add a longer step and find the ages it needs.
- Allow heavier, more or longer steps: the three limits in `packages/contract/src/rewards.ts`.
  `docs/runbooks/mainnet.md` (under "18. The Holding Weight (operator)") and ADR 0022 state the limits in words and need the same edit.
- Check more coins a run: `HOLDING_CHECKS_PER_RUN`; each check is one read of every account of a coin.
  The 25 is written again as `CHECKS_PER_RUN` in `apps/api/src/chains/evm/holdings.ts` ("as on Solana"), and in words in `docs/runbooks/mainnet.md` (under "18. The Holding Weight (operator)") and ADR 0022.
- Check more often than daily (the session's call): the day's length is the unit of `afterDays` as well as the check's period, so a shorter day changes what every step means.
  The two would have to be split first, in `holdingDay` and `lotWeightBps`.
- Leave the treasury out of the flat rule, or add a second flat wallet: `flatWallet` in `snapshotRound` takes one address; the holdings read repeats the rule (`flat` in `apps/api/src/routes/rewards.ts`), a second copy of "the treasury counts once" that must change with it; and an EVM chain's round passes none (`apps/api/src/chains/evm/rounds.ts`).
- Rename Diamond Hands: there is no one file for it, unlike the Stoke Launch's name, and this is a hazard.
  Four files show the words: `apps/web/src/components/DiamondHandsRules.tsx`, `apps/web/src/components/DiamondHands.tsx`, `apps/web/src/app/(terminal)/rewards/page.tsx` and `apps/web/src/app/(terminal)/rewards/rounds/[id]/page.tsx`; five more name it in comments alone.
  The anchor is written twice: the link `DIAMOND_HANDS_HREF` in `apps/web/src/lib/holding.ts`, and its target `id="diamond-hands"` in `apps/web/src/components/DiamondHandsRules.tsx`.
  Three specs look for the name: `tests/ui/src/rewardsWeight.spec.ts`, `tests/ui/src/empty.spec.ts` and `tests/ui/src/liquidityLaunch.spec.ts`; `CONTEXT.md` and `docs/runbooks/mainnet.md` say it in prose.
- Switch the rule off: announce a version with `holdingWeights` empty; the checks keep running, so ages are kept for the day it returns.
- What depends on it: every Reward Round's split, of either source; the EVM Reward Engine, which writes the same tables and reads the same steps.
- What cannot change: a round already written keeps the weights of its snapshot; a lot's `since` is never rewritten; ages cannot be had back for the time before a coin's first check.

## History

- 2026-11-12, PR stoker#202: the Holding Check, Holding Lots, the weighed snapshot for both sources of round, the holdings read, and Diamond Hands on the site; migration `0029` (stoker#199, ADR 0022).
- 2026-11-16, PR stoker#219: a Stoke Launch is never checked (stoker#215).
- 2026-11-29, PR stoker#301: an EVM chain's checks write the same lots through `writeLotChanges` (stoker#255).
- 2026-12-10, #52: tests for the bound of 25 Holding Checks a run and their order, and for mainnet refusing another Holding Day.
