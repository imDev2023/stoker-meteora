# Reward Rounds

- In one line: One published cycle of paying a coin's holders, and who counts as a holder in it, the treasury included.
- Venue: Any: a round snapshots a coin's accounts and pays by plain transfers; LaunchLab and Meteora coins alike

How a holder's coins are weighed by their age is the [Holding Weight](holding-weight.md)'s record; what a tax round's pot is made of is the [Payout Asset](payout-asset.md)'s.

## What it does

- A round has one source and one pot.
  A `tax` round pays a Reward Launch's collected Reward Tax as Holder Rewards, and the Reward Engine opens it.
  An `earnings` round pays a coin's Creator Earnings to its holders as Holder Dividends, and the Creator Forward job opens it; the Reward Engine pays both kinds.
- A tax round opens once the rules' threshold of tax has collected, counted in coins.
  For a coin payout that is what the operations wallet's account of the coin holds; for a Quote Asset payout it is the coins sold since the last round.
- A coin has at most one tax round paying at a time, and while it pays, the coin's tax is not collected again.
  A tax round and an earnings round of the same coin can pay side by side.
- The snapshot counts every wallet that holds at least the rules' minimum holding.
  An account whose owner is not a wallet's key never counts: any program-derived address, so the curve's vault, the pool's vault and a Creator Lock's vault, and equally a multisig's or a smart wallet's vault.
  Neither does the operations wallet.
  The treasury counts like any other holder, and every coin of it counts once whatever its age.
- A payout is `pot * weightedHolding / weightedTotal`, rounded down.
  A share that rounds to nothing is no payout, and what the rounding leaves stays in the pot for the next round.
- The round and every payout are written in one database transaction before anything is paid.
- Payouts go out a few per transaction, each marked as sent with its transaction before it goes out.
  A run that dies leaves nothing the next run could pay twice: a landed payout is settled by its signature, an expired one goes back to unpaid.
- A coin payout withholds the coin's Reward Tax again on the way to the holder, so a paid round can open the next one.
- One holder's account never holds a round up (#62).
  A SOL payout under an account's rent minimum to a wallet that holds no SOL cannot land, and is set aside before anything is sent.
  A token payout goes out with the others of its batch, and a batch that cannot land as one transaction is sent again in the same run, one payout a transaction: the ones that can land are paid, and one that its holder's own account refuses is set aside.
  Three failures count as the holder's own: the account at the holder's address belongs to another key, its issuer froze it, or it takes no transfer without a memo.
  A payout set aside is marked `returned`: nothing is sent for it, its amount stays in the pot for the next round to share out among that round's holders, and the round finishes without it.
  The holder is told nothing beyond "returned to the pot" on the round's page and on the wallet's, and no later round owes that wallet the amount: both are the owner's to decide.
  The round's page heads such a round "Finished", never "Paid in full".
- A payout that fails for any other reason is ours or the network's (the operations wallet's balance, its own account frozen, a blockhash, a node): it is never set aside, it stays unpaid, the run fails as a job, and the next run tries it again.
  What the run did pay and set aside before the failure is in its summary and in the round's own figures all the same.
- The operations wallet pays every payout's network fee and the rent of a holder's new account.
- A tax round writes nothing on the Ledger, since it pays holders their own money; an earnings round writes one `holder_dividend` entry per payout transaction.
- The rules are versioned and public.
  The operator announces a version, it takes effect no sooner than the lead time, and a round follows the version in force at its snapshot.
- A round still paying an hour after it opened raises the `reward_round_stalled` alert, resolved once it finishes.
- Everything is public: `GET /v1/rewards/rules`, `GET /v1/launches/:mint/rewards`, `GET /v1/rewards/rounds/:id` with every payout, and `GET /v1/wallets/:address/rewards`.

## The rule it follows

- ADR 0006 (stoker#17, 2026-09-28): the round, the resumable table of payouts, the versioned rules and their lead time.
- The treasury is an eligible holder: the owner's decision of 2026-10-04, which stands unless the community asks for it to be left out, and then changes as an announced rule change.
- ADR 0011 (2026-11-10): the `earnings` source, with a pot of its own.
- #62 (the owner's triage, 2026-12-10; `docs/adr/0006-reward-rounds-and-burn-budgets.md`, under "Rounds for either Payout Asset"): a token payout that cannot land is set aside by the rule a SOL payout already followed, and only for a failure that is the recipient account's own.
  Which failures those are, and that our own frozen account is told from the holder's by reading it, were the build's calls.
  What a holder is told about a payout set aside, and whether a later round tries it again, are the owner's and not decided.
- ADR 0022 (owner, 2026-11-12): payouts by Weighted Holding, and the treasury always counted once.
- `docs/agents/settled.md`, "Chain and launches": the rules stay absolute coin counts, whatever the launch shape.
- The owner's: the treasury's eligibility, the lead time's day on mainnet.
  The first version's two figures were the build's, written for the 1 billion shape; the owner owes a version 2 with the 1 trillion shares (`docs/runbooks/mainnet.md`, sections 6 and 18).

## Settings

| Setting | Home | Today | Who may change it |
|---|---|---|---|
| The minimum holding | `reward_rules.min_holding` of the version in force | Version 1, seeded by `packages/db/migrations/0009_reward_rounds.sql`: 10,000 coins (10000000000 raw) | The operator, by an announced version |
| The threshold of tax that opens a round | `reward_rules.round_threshold` of the version in force | Version 1: 100,000 coins (100000000000 raw) | The operator, by an announced version |
| The lead time of a rules change | `REWARD_RULES_LEAD_SECONDS` in `apps/api/wrangler.jsonc`, per environment | 86,400 seconds in both environments; 60 on a test stack | The owner, by a deploy |
| The shortest lead time any deployment may set | `REWARD_RULES_LEAD_SECONDS_MIN` in `packages/contract/src/rewards.ts` | 60 seconds | A deploy |
| The shortest lead time mainnet may set | `REWARD_RULES_LEAD_MAINNET_MIN_SECONDS` in `apps/api/src/env.ts` | 86,400 seconds, the day ADR 0006 promises holders: `config()` refuses mainnet with less (#39) | A code change, and the ADR's promise with it |
| Payouts per transaction | `PAYOUT_BATCH` in `apps/api/src/rewards/engine.ts` | 6 | A deploy |
| The failures a payout is set aside for | `RECIPIENT_FAULTS` in `apps/api/src/recipientFaults.ts`, the only place they are named, and the Creator Forward's list too (#76) | Three, each the instruction that failed, its program's error code and a check of the two accounts: the associated token program's 0 on opening the holder's account, which another key owns; the token program's 17 on the transfer, with our own account not frozen; Token-2022's 36 on the transfer, with the holder's account asking for a memo | A deploy |
| Payouts per run | The default of `maxPayouts` on `runRewardRounds` in `apps/api/src/rewards/engine.ts`, for the cron's runs | 200 | A deploy; the operator's manual run names its own |
| When a paying round counts as stalled | `ROUND_STALL_SECONDS` in `apps/api/src/rewards/engine.ts` | 3,600 seconds | A deploy |
| The treasury, counted once | `TREASURY_WALLET` in `apps/api/wrangler.jsonc`, per environment | Empty in both environments, so no wallet is counted once; required on mainnet | The owner |
| The wallet that pays and never counts | The Worker's `OPERATIONS_KEY` secret | Not set: nothing is deployed | The owner |
| How often rounds are opened and paid | `triggers.crons` in `apps/api/wrangler.jsonc`, once per environment, with the matching `CRONS.rewardRounds` in `apps/api/src/index.ts` | Every ten minutes | A deploy |

This project has no database yet, so no version is in force anywhere; a new database starts on version 1.
The Holding Weight's steps are part of a version too, and are in that feature's record.

## Where the code lives

The Reward Engine, `apps/api/src/rewards/engine.ts`, owns a round from its opening to its last payout.
Its interface is `runRewardRounds` (one run), `rulesInForce`, `publishedRules` and `taxWaiting`.

- Inside the engine a round's payouts are `payRound`'s: `sendPayouts` simulates one transaction of them, claims its payouts and sends it, `recipientFault` reads a failed payout's error against `RECIPIENT_FAULTS`, and `setAsideUnpaid` marks a payout `returned`.
- `apps/api/src/recipientFaults.ts` (since #76; it was the engine's own until then): `recipientFault` and the list it reads, `RECIPIENT_FAULTS`, which say whether a token payment failed on its recipient's own account.
  The Creator Forward asks the same function, so a failure is added or dropped for both at once (see [Creator Earnings](creator-earnings.md)).
- `apps/api/src/rewards/snapshot.ts`: `snapshotRound`, the one snapshot both sources take.
- `apps/api/src/rewards/holders.ts`: `readCoinAccounts`, `walletBalances` and `eligibleHolders`, which leave out program-owned accounts and the operations wallet.
- `apps/api/src/rewards/weights.ts`: `roundPayouts`, the split of a pot.
- `apps/api/src/fees/rules/holders.ts`: opens the `earnings` rounds.
- `apps/api/src/routes/rewards.ts`: the four public reads and the operator's `POST /v1/operator/rewards/rules`.
- `apps/api/src/index.ts`: the `reward-rounds` cron job and `POST /v1/operator/jobs/reward-rounds`.
- `packages/contract/src/rewards.ts`: the rules, a round, a payout and a wallet's rewards as the API answers them.
- `packages/db/src/schema.ts`: `reward_rules`, `reward_rounds` and `reward_payouts`; migrations `packages/db/migrations/0009_reward_rounds.sql`, `packages/db/migrations/0015_payout_asset.sql`, `packages/db/migrations/0027_earnings_destination.sql` and `packages/db/migrations/0029_holding_weight.sql`.
- `apps/web/src/app/(terminal)/rewards/page.tsx`: the Rewards page, which explains the rounds and says the treasury takes part.
- `apps/web/src/app/(terminal)/rewards/rounds/[id]/page.tsx`: one round with every payout.
- `apps/web/src/app/(terminal)/rewards/[wallet]/page.tsx`: one wallet's rewards.
- `apps/web/src/components/RewardsCard.tsx`: a coin's rounds on its page.

## What guards it

- `tests/backend/src/reward-rounds.test.ts`:
  - the rules in force are published;
  - a round pays the two holders above the minimum pro rata in the coin and leaves the one below it out, each payout landing less the tax it withholds, and each wallet's own lookup answers;
  - a round cut short by a run's budget is finished by the next run with every holder in exactly one transaction, and a third run pays nothing more of it;
  - an announcement inside the lead time is refused with 422, one without the operator's token with 401, and an announced version waits its turn;
  - a SOL payout to an empty wallet under the rent minimum is `returned` and stays in the pot;
  - a USDC payout lands in the holder's own account;
  - the engine runs on its Cron Trigger.
- `tests/backend/src/holding-weight.test.ts`: the treasury is paid in a round and each of its coins counts once ("pays a Reward Launch's tax by Weighted Holding ...").
- `tests/backend/src/creator-lock.test.ts`: LaunchLab's vault, a program's account, is left out of a round ("... leaves LaunchLab's vault out of the Holding Check and the Reward Round").
- `tests/backend/src/earnings-holders.test.ts`: earnings rounds, their `holder_dividend` entries, and a tax round and an earnings round of one coin paying side by side from separate pots.
- `tests/ui/src/earnings.spec.ts` and `tests/ui/src/rewardsWeight.spec.ts`: a round's page.
- `tests/ui/src/visual.spec.ts`: the coin page's Holder rewards card (`coin-rewards.png`).
- The operations wallet left out of a snapshot: not tested by name; the eligible-holder counts of `tests/backend/src/reward-rounds.test.ts` would change if it were counted.
- `tests/backend/src/reward-engine-faults.test.ts`, on a stack of its own, with a second API that reads the chain through a stand-in (`tests/backend/src/solana-rpc.ts`):
  - "a payout transaction that fails on chain for a reason of ours goes back to unpaid, every payout of it, and a later run pays each once": a batch of two fails on chain with the operations wallet's own account frozen under it, the error a frozen holder's account gives too; sent again one by one each would fail the same way, so nothing is set aside, both are unpaid with no transaction to their name and the run fails; they are unpaid again when a later run finds them left in flight under the failed transaction; the next run pays both in one transaction, and each holder has received exactly what its payouts say;
  - "two rounds of one coin that owe the same wallet the same amount never share a payout transaction": a tax round and an earnings round whose payouts would sign to one signature on one blockhash (the `twin` check in `payRound`); the tax round is paid, the earnings round waits a run and is paid in a transaction of its own, which is the one its `holder_dividend` entry names;
  - "a round still paying an hour after it opened is an operator alert, raised once and resolved when the round is paid": no `reward_round_stalled` alert for a round minutes old, one alert and one post to the operator's webhook however many runs find it stalled, raised by a run that itself fails, and resolved by the run that finishes the round.
- The same file, under "a payout its holder's own account cannot take (#62)", each with three holders in one batch and the engine run on the stack's own API, as the Cron Trigger runs it:
  - "is set aside when the account at the holder's address belongs to another key: the others of its batch are paid, the round finishes, the run succeeds, and the amount is in the pot of the next round": one holder hands its USDC account to a stranger; the run succeeds as a job and leaves no `job_failed` alert, the other two are paid in a transaction each, the third is `returned` with its reason in the run's summary and nothing sent, the round finishes, what it did not pay is the coin's pot again, the coin's tax is collected and sold again, the next round's pot is that sale's proceeds and what the first round left, and every wallet holds exactly what its paid payouts say;
  - "is set aside when the issuer has frozen the holder's account, and the others of its batch are paid": the same with an account of the stack's freezable Quote Asset frozen by its issuer, the error our own frozen account gives in the first test above;
  - "in the coin can be blocked one way, an account that takes no transfer without a memo, and is set aside for it; a coin's account cannot change hands or be frozen": a Reward Launch's coin has no freeze authority and its account refuses a change of owner, and a holder who asks its coin account for a memo with every transfer has its payout in the coin set aside while the others are paid;
  - "of an earnings round is set aside the same way: the others are paid, the Ledger holds what was sent and no more, and the amount is back in the coin's pot": an earnings round in USDC; the `holder_dividend` entries are the two payout transactions that landed, and what was set aside waits in the coin's pot again.
- The cap of 200 payouts a run as a default: not tested; the tests name their own.
- An account that its mint opens frozen (a Token-2022 mint whose new accounts start frozen): not tested, since no Quote Asset of a local chain has such a mint; it fails with the error the frozen account above does.
- A payout refused in its simulation for a reason of the network's (a blockhash, a node that does not answer): not tested; the stand-in changes what a transaction meets on chain, not the node's own answers.

## How to change it

- Change the minimum holding or the threshold: announce a rules version with `POST /v1/operator/rewards/rules`, at least the lead time ahead.
  A version states all of its rules, so the announcement must repeat `holdingWeights` as they are, or it ends them (`docs/runbooks/mainnet.md`, section 18).
  Both figures are raw units of a 6-decimal coin and are not shares of the supply: version 1's were written for the 1 billion shape and are a thousandth of the intended share on a 1 trillion coin.
- Change the lead time: `REWARD_RULES_LEAD_SECONDS` in `apps/api/wrangler.jsonc`, once per environment.
  The same 86,400 is the fallback `REWARD_RULES_LEAD_DEFAULT_SECONDS` in `apps/api/src/env.ts`, a second copy that applies when the variable is unset.
  The Rewards page says it in words, "A change is announced at least a day before it applies" (`apps/web/src/app/(terminal)/rewards/page.tsx`), and the API reference says the floor as "never under a minute" (`apps/web/src/app/(terminal)/api/reference.tsx`).
  A test stack's 60 seconds is in `tools/stack/src/index.ts`.
  Nothing refuses a short lead time on mainnet beyond the 60-second floor, unlike the fee change's lead time.
- Leave the treasury out of rounds: there is no switch.
  It is a code change in `eligibleHolders` in `apps/api/src/rewards/holders.ts`, and by the owner's verdict it goes out as an announced rule change; the Rewards page's sentence about it changes with it.
- Pay more holders a run or a transaction: `maxPayouts` and `PAYOUT_BATCH`; a transaction's size bounds the second.
  The 200 is written twice: the default on `runRewardRounds`, and the manual job's own fallback in `apps/api/src/index.ts`, which is what the operator's run takes when it names none.
- Run more or less often: the cron is written in both `triggers.crons` lists of `apps/api/wrangler.jsonc` and again in `CRONS` in `apps/api/src/index.ts`, which compares the firing cron with its own string, so a change to one alone stops the job.
  The same ten-minute string also starts the EVM Keeper, the EVM Reward Engine and the mentions job.
  Three more copies follow the schedule by hand: `REWARD_ROUNDS_CRON` in `tools/stack/src/index.ts`, which the suites fire, and the words "about once every ten minutes" in `apps/web/src/components/RewardsCard.tsx` and "about every ten minutes" in `apps/web/src/app/(terminal)/rewards/page.tsx`.
- Change what happens to a payout that cannot land (#62): all of it is `payRound` in `apps/api/src/rewards/engine.ts` and what it calls.
  - Set one more kind of failure aside, or stop setting one aside: one entry of `RECIPIENT_FAULTS` in `apps/api/src/recipientFaults.ts`, the instruction, the error code and the check that tells the holder's account from ours, with a test in `tests/backend/src/reward-engine-faults.test.ts` that brings the failure about on a local chain.
    The list is the Creator Forward's too (#76), so the same entry makes a Creator's forward wait or stop waiting, and `tests/backend/src/creator-forward-faults.test.ts` wants its twin.
    An error left off the list stalls a round loudly, as before #62; one wrongly on it leaves holders unpaid with no alert, so the check is not optional.
    With the list empty every such payout fails its run again.
  - Try a payout set aside again in a later round, or keep its amount for that wallet: not built, and the owner's to decide.
    Today the amount is in the pot and the next round shares it among that round's holders, the same wallet among them if it still holds enough.
    Keeping it for the wallet needs a status beside `returned` and pots that leave it out: `quotePot` in `apps/api/src/rewards/sales.ts` and `rulePots` in `apps/api/src/fees/creatorShares.ts`, which count what is `paid`, `sending` or `unpaid`.
  - Tell the holder why: the reason is in the job run's summary alone (`setAside` in `apps/api/src/rewards/engine.ts`), not in `reward_payouts`.
    A column for it, the payout as the API answers it (`RewardPayoutStatus` in `packages/contract/src/rewards.ts`) and the sentence on the round's page (`apps/web/src/app/(terminal)/rewards/rounds/[id]/page.tsx`, "returned to the pot") are the change; the wording is the owner's.
  - Pay an account that asks for a memo instead of setting it aside: a memo instruction before each transfer in `payoutInstructions`, and that entry of the list goes; a transaction then has room for fewer payouts (`PAYOUT_BATCH`).
  - Send every payout in a transaction of its own from the start: `PAYOUT_BATCH` of 1; a round then costs six times the transactions.
- Switch rounds off for one coin: there is no switch; a coin's kind and its Creator Earnings Destination are fixed at launch.
- What depends on it: the Payout Asset's pots, the Reward Burn and the Reward Liquidity (what is left of a harvest is what a round pays), the Holding Weight (how a pot is split), the `holders` Creator Earnings Destination, the Fee Collector's sweep (it leaves a SOL pot behind), and the EVM Reward Engine, which reads the same `reward_rules`.
- What cannot change: a round already written.
  Its rules version, snapshot and payouts are fixed when it opens, and a rules change never reaches back.

## History

- 2026-09-28, PR stoker#34: Reward Rounds in the coin, the rules and their lead time (stoker#17, ADR 0006).
- 2026-10-03, PR stoker#59: a round's Payout Asset, and `returned` payouts (stoker#43).
- 2026-10-04, PR stoker#62: the Rewards page says the treasury takes part (owner, 2026-10-04).
- 2026-11-10, PR stoker#193: the `earnings` source, paid by the same engine (ADR 0011).
- 2026-11-12, PR stoker#202: payouts by Weighted Holding, `weightedTotal` on a round (ADR 0022).
- 2026-11-29, PR stoker#301: an EVM chain's rounds in tables of their own, apart from these (stoker#255).
- 2026-12-10, #24: this record, as the product stands on LaunchLab.
- 2026-12-10, #52: tests for a failed payout, two rounds on one payout transaction and the stalled-round alert; #62 filed for a token payout that cannot land.
- 2026-12-10, #14: rounds pay Reward Launches on Meteora, in the coin and in the Quote Asset (`tests/backend/src/meteora-reward.test.ts`); nothing of a round changed.
- 2026-12-10, #62: a payout its holder's own account refuses is set aside and the others of its batch are paid in the same run; a payout transaction is simulated before its payouts are claimed; the round's page says the SOL reason for a SOL payout alone, and "Finished" in place of "Paid in full" over a round with a payout returned.
- 2026-12-10, #76: the list of failures and the function that reads it moved out of the engine to `apps/api/src/recipientFaults.ts`, shared with the Creator Forward; nothing of a round changed.
