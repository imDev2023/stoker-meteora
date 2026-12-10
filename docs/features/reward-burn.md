# Reward Burn

- In one line: The share of every harvested Reward Tax that a Reward Launch burns instead of paying out.
- Venue: LaunchLab coins; the burn itself is Token-2022's

The Reward Burn has nothing to do with the Burn of the Platform Token, which spends the platform's own revenue.

## What it does

- The Creator of a Reward Launch chooses the share on the launch form: none, a tenth, a quarter or half of every harvest.
- The share is fixed at launch and never changes: kept with the launch draft, copied to the Launch by the Indexer, rebuilt unchanged by a retry, never updated.
- A Reward Launch created without our API burns nothing.
- A Reward Burn without a Reward Tax is refused at prepare and at the launch quote with 400, a burn of "0" included; so is any share that is not one of the four steps, and any Reward Burn on a Stoke Launch.
- The Reward Burn and the Reward Liquidity together may take half of every harvest at most, so holders keep at least half.
- The burn rides in the transaction that withdraws the tax.
  The Reward Engine reads what is withheld, in the mint and in the accounts whose harvest rides with the withdrawal, and sends one transaction that harvests those accounts, withdraws what the mint then holds to the operations wallet's account of the coin and burns the share of what it read, rounded down.
  The withdrawal and the burn land together or not at all, so the wallet never holds the burned share.
  The harvest shares that transaction since issue #14 (`docs/features/reward-launch.md`); accounts it has no room for are harvested to the mint before it.
- Tax withheld between the read and the withdrawal, or harvested to the mint by anyone else meanwhile, goes to the holders whole.
- The chain allows the burn in the withdrawal's own transaction on every venue: the harvest, the withdrawal and the burn are Token-2022's own instructions, so no venue has a case where it cannot.
- The transaction is written to `job_transactions` before it is sent and settled by its signature.
  While one may still land, the coin's tax is not collected again; selling and paying go on.
- Everything after the burn sees only what is left: a coin payout's round pays the kept share, and a Quote Asset payout's Reward Sales sell only the kept share.
- Each landed burn is one `reward_burn` Ledger entry on the withdrawal's signature: the coins destroyed, from the operations wallet to the burn address, under the coin.
  It is the holders' tax: never revenue, never a spending of a Budget Table row, and never listed among the Burn's or the Flywheel's burns.
- The launch form offers the steps; the launch summary, the coin's facts and its Holder Rewards card say the share in words ("a quarter of every reward"), the card with what has been burned and each burn's transaction.
  The launch form's buttons and `/fees` show the steps as percentages.

## The rule it follows

- ADR 0006's second amendment (2026-11-13, stoker#183), from the owner's read of an outside critique of StonkFun's reward bot: burning part of the tax is the cheapest way to shrink a Quote Asset payout's standing sell pressure.
- The steps (none, a tenth, a quarter, half) are the amendment's.
- That the two shares together are half at most is the owner's (2026-11-15, stoker#214).
- Fee figures live on `/fees` (owner, 2026-10-30), which is why the summary, the coin's facts, the tag and the card say the share in words; the form's own buttons show the steps as percentages.

## Settings

| Setting | Home | Today | Who may change it |
|---|---|---|---|
| The shares a launch may choose | `REWARD_BURN_SHARES` in `packages/contract/src/launchModes.ts` | 0, 1000, 2500, 5000 basis points of every harvest | The owner, by a deploy |
| The most the burn and the Reward Liquidity take together | `REWARD_SHARES_MAX_BPS` in `packages/contract/src/launchModes.ts` | 5000 basis points | The owner, by a deploy and a migration |
| What a Reward Launch burns when nothing was chosen | `saveDraft` in `apps/api/src/launch.ts` | 0 | A deploy; new coins only |
| The share's rounding | `rewardBurnShare` in `apps/api/src/rewards/burns.ts` | Down, on what the run read in the mint | A deploy |
| Where burned coins are recorded as going | `BURN_DESTINATION` in `apps/api/src/burn/decode.ts` | The system program's address | A deploy |
| The words for each step | `WORDS` in `apps/web/src/lib/rewardBurn.ts` | "a tenth", "a quarter", "half" | A deploy |
| One coin's share | `launches.reward_burn_bps`, from `launch_drafts.reward_burn_bps` | Per coin; null for a coin that is no Reward Launch | Nobody |

## Where the code lives

`apps/api/src/rewards/burns.ts` owns the Reward Burn.
Its interface is `rewardBurnShare`, `withdrawalInstructions`, `withdrawAndBurn`, `settlePendingBurns` and `burnsOf`.
The same file carries the Reward Liquidity's move in the same transaction, and `liquidityAccount`.

- `apps/api/src/rewards/engine.ts`: `collectTax` works out the share and calls `withdrawAndBurn`; `runRewardRounds` settles a burn in flight first.
- `apps/api/src/burn/decode.ts`: `decodeBurn` reads a landed burn back from its transaction.
- `apps/api/src/launch.ts`: `checkRewardShares` and `checkLiquidityLaunch` refuse, `saveDraft` fixes the share.
- `apps/api/src/routes/launchModes.ts`: the launch quote refuses as prepare does.
- `apps/api/src/indexer.ts`: copies the draft's share to the Launch, 0 without a draft.
- `apps/api/src/routes/rewards.ts`: `burn` on `GET /v1/launches/:mint/rewards`.
- `packages/contract/src/launchModes.ts`: `rewardBurn` on prepare and the launch quote, `burnBps` on a coin's `rewardTax`.
- `packages/db/src/schema.ts`: `reward_burn_bps` on `launches` and `launch_drafts` with their checks, and `job_transactions`; migration `packages/db/migrations/0031_reward_burn.sql`.
- `apps/web/src/components/LaunchOptions.tsx`: the steps on the form.
- `apps/web/src/lib/rewardBurn.ts`: the share in words, for the summary, the facts, the cards and the tag.
- `apps/web/src/components/RewardsCard.tsx`: what was burned, with each burn.
- `apps/web/src/app/(terminal)/fees/page.tsx`: the steps as percentages.

## What guards it

- `tests/backend/src/reward-burn.test.ts`:
  - "is a Reward Launch's choice among the offered shares, fixed with the draft": refused without a tax ("0" too), refused at 3000 and 10000, 0 when left out, and rebuilt by a retry;
  - "burns its share of every harvest in the withdrawal ...": the supply falls by exactly the share, one `reward_burn` entry to the burn address, nothing in revenue, no Budget Table row's spending moves, the round's pot is the harvest less the share, and the coin's rewards list the burn; a coin without a share burns nothing;
  - "sells only the kept share of a Quote Asset payout's tax".
- `tests/backend/src/reward-liquidity.test.ts`, "is a Reward Launch's choice among the offered shares, with the Reward Burn at most half, fixed with the draft": the sum above half is refused.
- `tests/backend/src/liquidity-launch.test.ts`: a Reward Burn on a Stoke Launch is refused at prepare, "0" included, and at the launch quote, in words, for a share of 1000.
- `tests/ui/src/rewards.spec.ts`: the form's steps and lines, the summary's words, the tag, the coin's facts, and the card's sentence and "Burned so far".
- `tests/ui/src/visual.spec.ts`: the launch form with a quarter burned (`launch-reward.png` and `launch-signing-reward.png`); the coin page's card in `coin-rewards.png` is a coin with no burn.
- `tests/ui/src/creatorLock.spec.ts`: the board's tag "3% tax, a tenth burned".
- A burn left in flight by a run that died, settled by the next run, and the coin not collected meanwhile: `tests/backend/src/meteora-reward.test.ts`, "settles a withdrawal a run that died left in flight, and collects nothing of the coin meanwhile", on a Meteora coin; the code names no venue.
- Tax harvested by someone else between the read and the withdrawal going to holders whole: not tested.
- A Reward Launch created without our API burning nothing: `tests/backend/src/meteora-reward.test.ts`, "takes a coin launched on our config without our API for a Reward Launch that pays in the coin and burns nothing".
- A transaction the node refuses being marked failed: not tested.
- The launch quote refusing a Reward Burn without a Reward Tax: not tested (`tests/backend/src/reward-liquidity.test.ts` asks it for the Reward Liquidity and for the sum).

## How to change it

- Add, remove or move a step.
  The steps are written four times in `packages/contract/src/launchModes.ts`, and this is the hazard: `REWARD_BURN_SHARES`, the `RewardBurnBps` union, and the list of strings in the `rewardBurn` field of both `LaunchModeFields` and `FirstBuyQuoteQuery`.
  A new step also needs its words in `WORDS` in `apps/web/src/lib/rewardBurn.ts`, or the site says nothing for it.
  The EVM launch options answer `REWARD_BURN_SHARES` as the steps of both shares (`apps/api/src/evm/options.ts`), but the EVM factory does not read them: `_onStep` in `contracts/src/StokerFactory.sol` writes 0, 1,000, 2,500 and 5,000 out, one list for both shares.
  The API reference says the steps in words (`apps/web/src/app/(terminal)/api/reference.tsx`), and three tests carry them by hand: `tests/ui/src/rewards.spec.ts`, `tests/backend/src/evm-launch.test.ts` and `contracts/test/unit/TaxTerms.t.sol`.
- Raise or lower the half: `REWARD_SHARES_MAX_BPS`, and the same 5000 in four database checks in `packages/db/src/schema.ts` (`launches_reward_burn_bps`, `launches_reward_liquidity_bps`, `launch_drafts_reward_burn_bps`, `launch_drafts_reward_liquidity_bps`), which need a migration.
  A step above the cap can never be chosen, so the largest step and the cap move together.
  The half is also `BPS / 2` in `contracts/src/StokerFactory.sol`, "more than `5000`" in the API reference, and words in three places: the API's refusal in `apps/api/src/launch.ts`, the form's in `apps/web/src/components/LaunchOptions.tsx`, and "holders always keep at least half" on the Rewards page; tests assert those words.
- The fallback of 0 for a share nothing was chosen for is written in six places, for this share and the Reward Liquidity alike: `resolveLaunchModes` and `saveDraft` in `apps/api/src/launch.ts`, the Launch row in `apps/api/src/indexer.ts`, the coin list of `runRewardRounds` in `apps/api/src/rewards/engine.ts`, the coin summary in `apps/api/src/routes/launches.ts`, and the rewards read in `apps/api/src/routes/rewards.ts`.
- Switch the Reward Burn off for new coins: leave only 0 in the steps; the engine keeps burning for the coins that have a share.
- What depends on it: Reward Rounds and Reward Sales (they see what is left), the Reward Liquidity (it shares the withdrawal's transaction, the `reward_split` purpose and the cap), the Ledger's kinds, and the coin's supply on every page that shows it.
- What cannot change: a launched coin's share, and a burn that has landed.
- When the Meteora slices move this feature: ADR 0031 says nothing of the Reward Burn.
  This record's reading, and no decision: the burn is Token-2022's own and rides the withdrawal, so nothing of the venue is in it.

## History

- 2026-11-14, PR stoker#207: the Reward Burn, migration `0031`, the `reward_burn` Ledger kind (stoker#183, ADR 0006's second amendment).
- 2026-11-15, PR stoker#213: a Reward Launch's tag says its Reward Burn (the owner's review).
- 2026-11-16, PR stoker#217: the withdrawal also keeps the Reward Liquidity's share, under the purpose `reward_split`; the two shares are capped at half together (stoker#214).
- 2026-11-24, PR stoker#268: the EVM contracts take the same steps (stoker#245).
- 2026-12-10, #24: this record, as the product stands on LaunchLab.
- 2026-12-10, #14: the withdrawal's transaction also carries the harvest of the accounts that fit it (`withdrawalInstructions`); the in-flight withdrawal and the coin made without our API are tested, on Meteora.
