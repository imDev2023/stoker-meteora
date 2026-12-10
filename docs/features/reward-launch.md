# Reward Launch

- In one line: The launch type whose coin charges a Reward Tax on every transfer, collected for its holders.
- Venue: LaunchLab (`initialize_with_token_2022`)

This record holds the tax itself: its rates, how it is fixed, and how it is harvested.
A Reward Launch on Meteora is `docs/features/reward-launch-meteora.md`; the harvest below is the same code on both venues.
What the harvested tax becomes is in the records of the [Payout Asset](payout-asset.md), the [Reward Burn](reward-burn.md), the [Reward Liquidity](reward-liquidity.md) and [Reward Rounds](reward-rounds.md).

## What it does

- A Creator picks the Reward Launch on the launch form and one Reward Tax rate: 1%, 2%, 3%, 4% or 5%.
- The coin is a Token-2022 coin whose transfer fee is the tax.
  Every transfer of the coin withholds the rate, rounded up to a whole raw unit, in the receiving account: a buy, a sell, a send between wallets, a Reward Round's payout, a Creator Lock's claim.
- Nobody can change a coin's rate.
  Until Graduation LaunchLab's own authority holds the coin's fee-config authority, which is no key anyone holds.
  The migration hands it to the operations wallet, and the `reward-tax-lock` job gives it up for good on the next every-minute run, recording the transaction on the coin (`rewardTax.locked` on the coin's summary).
- The operations wallet is the coin's withdraw-withheld authority from the launch.
  Every ten minutes the Reward Engine harvests the tax withheld in the coin's accounts to the mint, and withdraws what the mint holds to the operations wallet's associated account of the coin.
  It does neither while the coin's tax round is still paying, nor while an earlier withdrawal that burns or keeps a share may still land.
- The harvest and the withdrawal take the fewest transactions the chain allows (issue #14).
  One instruction harvests any number of accounts and a transaction's size is what bounds it, so the withdrawal's own transaction carries the harvest of as many accounts as it still has room for, and only the accounts beyond that are harvested before it, a full transaction at a time.
  While the accounts fit, a coin's collection is one transaction, the Reward Burn and the Reward Liquidity's share included.
  A harvest only moves tax to the mint, which anyone may do, so a run that dies between two of these transactions has lost nothing.
- Every quote shows the tax (`transferFeeBps.base` and `transferFees.base`), and a trade's slippage limit is counted on what reaches the wallet after it.
- A First Buy's coins lose the tax on the way to the Creator, and the launch summary and the coin's About row say the share that reached the wallet.
- A coin with a tax launched on our PlatformConfig without our API is listed as a Reward Launch when its rate is one of the five: it pays in the coin and burns and keeps nothing.
  At any other rate the Indexer ignores it and it never reaches the board.
- `GET /v1/launches/:mint/rewards` answers what waits: withheld in accounts, harvested to the mint, and collected in the operations wallet.

## The rule it follows

- stoker#16, a slice of the v1 PRD stoker#5, built on 2026-09-28: a Reward Launch is LaunchLab's `initialize_with_token_2022` with a transfer fee.
- The rates are the owner's: 1%, 3% and 5% at first, 2% and 4% added on 2026-11-07 (stoker#172).
- ADR 0006, first paragraph: who holds the two authorities and when the fee-config authority is given up.
- ADR 0005: curve rule group 0 pins standard coins and group 1 Reward Launches.
- `docs/agents/settled.md`, "Chain and launches": LaunchLab checks `minimum_amount_out` against the wallet-side figure, so quotes are made from it (error 6004 otherwise).
- That the tax has no cap per transfer is the code's own choice (`REWARD_TAX_MAXIMUM_FEE`), with no owner verdict recorded.

## Settings

| Setting | Home | Today | Who may change it |
|---|---|---|---|
| The rates a launch may ask for | `REWARD_TAX_RATES` in `packages/contract/src/launchModes.ts` | 100, 200, 300, 400, 500 basis points | The owner, by a deploy |
| The rates the Indexer accepts from the chain | `REWARD_TAX_BPS` in `packages/chain/src/shape.ts` | The same five | The owner, by a deploy |
| The highest rate the chain takes | LaunchLab's program, as the comments in `packages/chain/src/shape.ts` and `packages/chain/src/instructions.ts` record it | 5% | Raydium |
| The most one transfer can withhold | `REWARD_TAX_MAXIMUM_FEE` in `packages/chain/src/launch.ts` | The largest 64-bit number, so no cap | A deploy; new coins only |
| The rule group a Reward Launch is held to | `RULE_GROUP.reward` in `packages/chain/src/shape.ts`, written on chain per Quote Asset by the Quote Registry | Group 1 | A deploy and a rewrite of every rule |
| Who receives the fee-config authority at Graduation, and withdraws the tax | The PlatformConfig's `transfer_fee_extension_authority`, on chain | The operations wallet, as `createPlatformConfigIx` builds it; this project has created no PlatformConfig | The cold admin key: when it creates the PlatformConfig, and afterwards through `update_platform_config`, which carries the same field |
| How often the tax is harvested | `triggers.crons` in `apps/api/wrangler.jsonc`, once per environment, with the matching `CRONS.rewardRounds` in `apps/api/src/index.ts` | Every ten minutes | A deploy |
| How soon after Graduation the tax is locked | `triggers.crons` in `apps/api/wrangler.jsonc`, once per environment, with the matching `CRONS.graduationWatch` in `apps/api/src/index.ts` | The next every-minute run | A deploy |
| Accounts harvested per transaction | Measured, not set: `harvestFor` in `apps/api/src/rewards/engine.ts` fills each transaction to Solana's 1,232 bytes; `HARVEST_MOST` there is only where its search starts | 31 alone, 27 beside a withdrawal with its burn, fewer with a kept share | Solana |
| From when a venue's tax is recorded as final | `taxFinalFrom` in `apps/api/src/venues/launchlab/index.ts` | `graduation` | A deploy |
| One coin's rate | The coin's mint on chain; copied to `launches.reward_tax_bps` by the Indexer, and kept as `launch_drafts.reward_tax_bps` from prepare | Per coin | Nobody |

`reward_tax_bps` holds the rate of a Stoke Launch's tax too; `tax_kind` says which kind the coin is (see the [Stoke Launch](stoke-launch.md)).

## Where the code lives

No single module owns the Reward Launch: the tax runs through the chain package, the API and the contract.

- `packages/chain/src/launch.ts`: `prepareLaunch` takes `rewardTaxBps` and builds `initialize_with_token_2022`; `rewardTaxFee` is the tax as a quote sees it.
- `packages/chain/src/instructions.ts`: `initializeWithToken2022Ix`, and `createPlatformConfigIx`, which names the operations wallet as the fee-extension authority.
- `packages/chain/src/transferFee.ts`: `withheldFee`, `grossForNet` and `readTransferFees`, the arithmetic every quote uses.
- `packages/chain/src/shape.ts`: `rewardLaunchConstraints`, the group 1 rule.
- `packages/chain/src/decode.ts`: a decoded launch's `rewardTaxBps`, null at a rate we do not offer.
- `packages/contract/src/launchModes.ts`: the `rewardTax` field of prepare and of the launch quote, and the `RewardTax` a coin's summary carries.
- `apps/api/src/launch.ts`: `taxChoice`, `resolveLaunchModes` and `saveDraft`.
- `apps/api/src/index.ts`: `POST /v1/launches/prepare`, the two cron jobs and `POST /v1/operator/jobs/reward-rounds`.
- `apps/api/src/routes/launchModes.ts`: `GET /v1/launch-quote`.
- `apps/api/src/indexer.ts`: the Launch row, with the rate from the chain and the kind from the draft.
- `apps/api/src/rewardTax.ts`: `lockRewardTaxes`, the `reward-tax-lock` job, which since #21 has the coin's venue make the tax final (`Venue.lockTax`; LaunchLab's, which gives up the authority the migration hands over, is `apps/api/src/venues/launchlab/tax.ts`).
- `apps/api/src/rewards/engine.ts`: `harvestFor`, `collectTax`, `collectLiquidityTax` and `taxWaiting`.
- `apps/api/src/rewards/holders.ts`: `readCoinAccounts`, every account of the coin with what is withheld in it.
- `apps/api/src/venues/launchlab/rules.ts`, `apps/api/src/venues/launchlab/quotes.ts` and `apps/api/src/quotes/registry.ts`: the Quote Registry writes group 1 for every Quote Asset.
- `packages/db/src/schema.ts`: `launches` and `launch_drafts`; migrations `packages/db/migrations/0008_reward_launch.sql` and `packages/db/migrations/0034_liquidity_launch.sql`.
- `apps/web/src/components/LaunchOptions.tsx`: the launch type and the rate on the form.
- `apps/web/src/lib/coinTax.ts`: a coin's rate and what reaches a wallet after it, for the coin's page.
- `apps/web/src/components/RewardsCard.tsx`: the coin page's Holder Rewards card.
- `apps/web/src/app/(terminal)/fees/page.tsx`: the offered rates as figures.
  The launch form shows them as buttons, and a coin's own rate is on its page, its Holder Rewards card and its cards.

## What guards it

- `tests/backend/src/reward-launch.test.ts`:
  - each of the five rates launches on SOL as a Token-2022 coin, with LaunchLab's authority as the fee-config authority and the operations wallet as the withdraw-withheld authority;
  - a trade withholds the tax, the quote shows it, and the wallet's coins are the quote's `amountOut` on a buy; a sell at zero slippage lands at the amount quoted beforehand and empties the wallet's coins;
  - a rate of 250, 600 or text is refused with 400;
  - a Reward Launch works on USDC with a First Buy whose exact fill allows for the tax;
  - after Graduation one every-minute run gives the authority up, the rate is unchanged, `rewardTax.locked` names a landed transaction, and the pool's quote shows the tax.
- `tests/backend/src/reward-rounds.test.ts`: a run harvests and withdraws the tax ("pays every eligible holder their pro-rata share of the collected tax, in the coin itself"), and the engine runs on its Cron Trigger.
- `tests/ui/src/rewards.spec.ts`: a Creator launches a Reward Launch on the form and the coin page says so.
- `tests/ui/src/taxedCoins.spec.ts`: the trade panel names the coins that reached or left the wallet, and the About's First Buy is the share the summary promised.
- The Indexer ignoring a taxed coin at a rate we do not offer: not tested.
- The harvest of more accounts than one transaction holds: `tests/backend/src/meteora-reward.test.ts`, "harvests more accounts than one transaction holds in the fewest that do, the withdrawal and its burn in the last", on a Meteora coin; the code is the same for a LaunchLab one.
- The `reward_tax_unlocked` alert: `tests/backend/src/reward-launch.test.ts`, "alerts the operator while someone else holds a graduated coin's tax authority, and the alert ends once the tax is final".
- LaunchLab refusing a rate above 5%: not tested.

## How to change it

- Add or remove a rate.
  The five rates are written in four places, and this is the hazard: `REWARD_TAX_RATES`, the `RewardTaxBps` union and `rewardTaxField`'s list of strings, all three in `packages/contract/src/launchModes.ts`, and `REWARD_TAX_BPS` in `packages/chain/src/shape.ts`.
  The EVM factory holds its own copy as a range, `taxBps` from 100 to 500 in steps of 100, in `contracts/src/StokerFactory.sol`.
  The rates are also said in words: "`100` to `500` basis points in steps of 100" in `apps/web/src/app/(terminal)/api/reference.tsx`, and "A tax is 1% to 5% in whole percents." in `apps/api/src/evm/launch.ts`.
  Two tests carry the list by hand and fail on a change: `tests/ui/src/rewards.spec.ts` and `tests/backend/src/evm-launch.test.ts`.
  To stop offering a rate, take it out of the contract's three and leave `REWARD_TAX_BPS` alone: the decoder reads old launches by it, and a coin launched at a rate it no longer lists would be dropped on a backfill.
  A rate above 5% is LaunchLab's to refuse, by the code's comments; no test sends one to the chain.
  The form, `/fees` and the EVM launch options read `REWARD_TAX_RATES`, so they follow.
  `tests/backend/src/reward-launch.test.ts` launches every rate in the list.
- Cap the tax per transfer: `REWARD_TAX_MAXIMUM_FEE`, for coins launched after the deploy; `afterCoinTax` in `apps/web/src/lib/coinTax.ts` and `receivedAfterTax` in `apps/web/src/lib/creatorLock.ts` assume no cap and would then be wrong.
- The rounding of the tax (up, to a whole unit) is Token-2022's and is written three times: `withheldFee` in `packages/chain/src/transferFee.ts`, `afterCoinTax` in `apps/web/src/lib/coinTax.ts` and `receivedAfterTax` in `apps/web/src/lib/creatorLock.ts`.
  The web cannot import the chain package (ADR 0003), which is why it has its own; the two in the web are one more than it needs.
- Harvest more or less often: the cron is written in both `triggers.crons` lists of `apps/api/wrangler.jsonc` and again in `CRONS` in `apps/api/src/index.ts`, which compares the firing cron with its own string, so a change to one alone stops the job.
  The same ten-minute string also starts the EVM Keeper, the EVM Reward Engine and the mentions job.
  Three more copies follow the schedule by hand: `REWARD_ROUNDS_CRON` in `tools/stack/src/index.ts`, which the suites fire, and the words "about once every ten minutes" in `apps/web/src/components/RewardsCard.tsx` and "about every ten minutes" in `apps/web/src/app/(terminal)/rewards/page.tsx`.
  The Reward Sale's "one slice per run" and the Holding Checks' 25 coins a run ride on the same schedule.
- Switch the launch type off: take the Reward Launch out of the form's launch type rows in `apps/web/src/components/LaunchOptions.tsx` and refuse `rewardTax` in `taxChoice`; the engine keeps serving the coins that exist.
- What depends on it: the Payout Asset, the Reward Burn, the Reward Liquidity and Reward Rounds read the harvest; the Stoke Launch shares the rates, the coin program, the rule group and the lock job; a Creator Lock's claim pays the tax; every quote reads the coin's transfer fee.
- What cannot change: a launched coin's rate, and after Graduation nothing at all, since the authority is gone.
  The rule groups are on chain per Quote Asset; changing what group 1 pins is a rewrite of each.
- When the Meteora slices move this feature (ADR 0031): the tax is fixed for good at launch by the config, no fee-config authority exists, so the lock job has nothing to do, and the harvest also reads the curve's vault and the graduated pool's vault.

## History

- 2026-09-28, PR stoker#34: Reward Launches at 1%, 3% and 5%, the tax lock after Graduation, the harvest (stoker#16, stoker#17).
- 2026-10-04, PR stoker#61: sweeps of a taxed coin leave the holders' coins alone.
- 2026-11-08, PR stoker#173: 2% and 4% added (owner, 2026-11-07, stoker#172).
- 2026-11-16, PR stoker#219: `tax_kind` beside `reward_tax_bps`, so the same tax can be a Stoke Launch's (stoker#215).
- 2026-11-17, PR stoker#225: a taxed coin's trade result and First Buy name the wallet's amounts (stoker#221).
- 2026-12-10, #24: this record, as the product stands on LaunchLab.
- 2026-12-10, #21: the tax lock and the curve rules are reached through the venue seam (`docs/features/venue-seam.md`); a Reward Launch is unchanged.
- 2026-12-10, #14: the harvest and the withdrawal share a transaction wherever they fit, on every venue; the job's summary lists each collection's transactions; the lock job asks a venue from the moment its `taxFinalFrom` names; Reward Launches on Meteora (`docs/features/reward-launch-meteora.md`).
