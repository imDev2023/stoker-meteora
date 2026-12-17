# Stoke Launch

- In one line: The third launch type: a coin whose whole tax, the Stoke Tax, is added to the coin's own pool as locked liquidity, and whose holders are paid nothing from it.
- Venue: LaunchLab, then the Raydium CPMM pool and Raydium's lock program; DBC, then DAMM v2, for a coin launched on Meteora

"Stoke Launch" and "Stoke Tax" are display names that may change; in code, the contract, the database and the Ledger it is a Liquidity Launch (`liquidity`, `liquidityTax`).

## What it does

- A Creator picks the Stoke Launch on the launch form and one tax rate, from the rates a Reward Tax may have: 1%, 2%, 3%, 4% or 5%.
- The coin is the same Token-2022 coin a Reward Launch's is: the tax is withheld on every transfer, fixed at launch, and locked after Graduation by the same job.
- It has no Reward Round, no Payout Asset, no Reward Burn and no Reward Liquidity share, and it is offered with whichever Quote Asset a coin can be paired with.
- `liquidityTax` on prepare and on the launch quote makes the coin one.
  Both refuse it with 400, in words, together with `rewardTax`, `rewardBurn` or `rewardLiquidity` ("0" included); prepare also refuses it with `rewardPayout` and with `earningsDestination` `holders`.
- The Creator's earnings on it may go to the Creator's wallet, a burn or liquidity, but not to holders.
- Nothing refuses a Creator Lock on it today: prepare takes `liquidityTax` together with `lockBps`, and a claim then pays the tax like any transfer.
- The kind is fixed at launch and never changes: kept with the draft as `tax_kind`, copied to the Launch by the Indexer, rebuilt unchanged by a retry.
  A coin with a tax made without our API has no draft and is a Reward Launch.
- Every ten minutes the Reward Engine gives the coin a turn of its own: it harvests the withheld tax to the mint and withdraws all the mint holds straight into the account the Reward Liquidity keeps a coin's share in, opening it first when it is not there.
  A withdrawal is no transfer, so nothing is withheld on the way, and the tax never passes through the operations wallet's associated account of the coin, so none of it can be swept as revenue.
- From that account on it is the Reward Liquidity's addition unchanged: it waits before Graduation, and afterwards, once what is kept is worth the minimum, one transaction sells part in the coin's own pool, deposits the pair and locks the LP tokens, the Fee Key going to the operations wallet.
- The Ledger records an addition as the Reward Liquidity's is recorded: up to three `reward_liquidity` entries, never revenue and never a spending of the Budget Table.
- The engine never sells the tax for a payout, never opens a round for the coin, never pays anyone from it, and the Holding Checks leave the coin out.
- A coin's summary carries `liquidityTax` (`{ bps, locked }`) beside a null `rewardTax`, so a client that reads `rewardTax` to decide whether a coin pays its holders leaves it out without knowing the type exists.
- `GET /v1/launches/:mint/liquidity-tax` answers what waits for the pool, from the chain, and what every addition has put into it, from the Ledger; `GET /v1/launches/:mint/rewards` answers 404 for the coin.
- The site says, wherever the type is offered or shown, that the tax goes to the pool and not to holders: the launch form's row, the coin's facts and card, the board's card and row, the share card.

## The rule it follows

- ADR 0006's fourth amendment (2026-11-16, stoker#215), on the owner's three answers of that day: the type has no burn share, and it is offered with any Quote Asset a coin can be paired with.
- The name was left to the main session, which picked Stoke Launch and Stoke Tax; it is the owner's to overrule.
- The builder's call, the owner's to overrule: the Creator's earnings on a Stoke Launch may not go to holders, since a coin offered as paying its holders nothing should open no round.
- With the Reward Liquidity's, the owner's to overrule: the locked positions' fees go to the platform's operations wallet through their Fee Keys.
- A kind of Ledger entry of its own was considered and left out: the movements are the Reward Liquidity's, and the coin's type is on the coin.

## Settings

| Setting | Home | Today | Who may change it |
|---|---|---|---|
| The display name, the tax's name and the line that goes with them | `LIQUIDITY_LAUNCH` in `apps/web/src/lib/liquidityLaunch.ts`, and the entries "Stoke Launch" and "Stoke Tax" of `CONTEXT.md`; two more copies are listed under "How to change it" | "Stoke Launch", "Stoke Tax" | The owner, by a deploy of the web |
| The rates a launch may ask for | The Reward Tax's own lists, since `liquidityTax` is parsed by `rewardTaxField` in `packages/contract/src/launchModes.ts`; see the [Reward Launch](reward-launch.md) for every copy | 100, 200, 300, 400, 500 basis points | The owner, by a deploy |
| The kinds a coin's tax may be | `TAX_KINDS` in `packages/contract/src/launchModes.ts`, written again as the `tax_kind` column's list on `launches` and `launch_drafts` in `packages/db/src/schema.ts` | `reward`, `liquidity` | A deploy and a migration |
| The rule group the launch is held to | `RULE_GROUP.reward` in `packages/chain/src/shape.ts` | Group 1, the Reward Launch's | A deploy and a rewrite of every rule |
| What kept tax must be worth before an addition | `LIQUIDITY_ADD_MIN_LAMPORTS` in `apps/api/wrangler.jsonc`, per environment | 0.25 SOL at the top level; 0.005 SOL on devnet; 100,000 lamports on a test stack | The owner, by a deploy |
| Where the tax is kept | `liquidityCoinAccount` with keeper `reward` in `packages/chain/src/liquidity.ts` | The Reward Liquidity's own account of the coin | Nobody, once a coin has tax there |
| One coin's kind and rate | `launches.tax_kind` and `launches.reward_tax_bps`, from the draft and the chain | Per coin | Nobody |

The harvest's schedule, the tax's cap and the lock after Graduation are the [Reward Launch](reward-launch.md)'s settings; the addition's are the [Reward Liquidity](reward-liquidity.md)'s.

## Where the code lives

The type has no module of its own: it is one branch of the Reward Engine and one kind in the launch's choices.

- `apps/api/src/rewards/engine.ts`: `collectLiquidityTax`, and the branch of `runRewardRounds` that ends a Liquidity Launch's turn after its collection and its addition.
- `apps/api/src/rewards/liquidity.ts`: `addRewardLiquidity`, shared with the Reward Liquidity.
- `apps/api/src/rewards/burns.ts`: `liquidityAccount`, the account and the instructions that open it.
- `apps/api/src/rewards/checks.ts`: `runHoldingChecks` leaves the coin out.
- `apps/api/src/launch.ts`: `taxChoice` and `checkLiquidityLaunch` refuse, and `saveDraft` fixes the kind with three nulls beside it.
- `apps/api/src/routes/launchModes.ts`: the launch quote refuses as prepare does.
- `apps/api/src/indexer.ts`: the Launch's `tax_kind`, `reward` for a taxed coin with no draft.
- `apps/api/src/routes/rewards.ts`: `GET /v1/launches/:mint/liquidity-tax`, and the 404 of the rewards read.
- `apps/api/src/routes/launches.ts`: a coin summary's `liquidityTax` and its null `rewardTax`.
- `apps/api/src/rewardTax.ts`: the lock after Graduation, for either kind.
- `packages/contract/src/launchModes.ts`: `liquidityTax` on prepare and the launch quote, `TaxKind`, and `LiquidityTax` on a coin's summary.
- `packages/contract/src/rewards.ts`: `CoinLiquidityTax`.
- `packages/db/src/schema.ts`: `tax_kind` on `launches` and `launch_drafts`, with the checks `launches_tax_kind` and `launch_drafts_tax_kind`; migration `packages/db/migrations/0034_liquidity_launch.sql`.
- `apps/web/src/lib/liquidityLaunch.ts`: every word of the type on the site.
- `apps/web/src/components/LaunchOptions.tsx`: the launch type's row and its rate.
- `apps/web/src/components/LiquidityTaxCard.tsx`: the coin page's card, from the liquidity-tax read.
- `apps/web/src/lib/coinTax.ts`: the coin's rate for its page, whichever kind it is.

## What guards it

- `tests/backend/src/liquidity-launch.test.ts`:
  - "is a launch type of its own ...": refused with a Reward Tax, with each of a Reward Launch's choices ("0" included) and with earnings to holders; refused at rates of 50, 600 and 0; accepted on USDC with earnings to a burn; rebuilt by a retry; and the launch quote refuses a Reward Tax, a burn and a liquidity share with it, by their words (its status and the "0" case are not asserted there), and prices a First Buy as a Reward Tax of that rate would;
  - "keeps its whole harvest for the pool before Graduation, and opens no round, makes no sale and checks no holding": the whole harvest is in the kept account with nothing withheld, the wallet's associated account of the coin does not exist, the rewards read answers 404, no round, sale or Holding Check exists for the coin, nothing is on the Ledger, and a second run moves nothing;
  - "adds the kept tax to the pool once the coin has graduated, in one transaction, exactly as planned from the pool";
  - "adds nothing while an earlier addition may still land, and goes on once it has expired".
- `tests/ui/src/liquidityLaunch.spec.ts`: a Creator launches one on the form, which sends the tax alone, and the coin's page says the tax goes to the pool; the card, the board's card and row and the share card name the type and no other coin's; the launch type's row at every look.
- `tests/ui/src/taxedCoins.spec.ts`: a trade's result on a coin of each taxed type.
- The tax locked after Graduation for a Stoke Launch: not tested by name; `tests/backend/src/reward-launch.test.ts` proves the job on a Reward Launch, and the job does not read the kind.
- The Holder Dividends refusal holding in the database (the `launches_tax_kind` check): not tested apart from prepare's refusal.
- An addition to a pool paired with a Quote Asset other than SOL: not tested for a Stoke Launch; the same addition is tested for a Reward Liquidity share on a Meteora pool paired with USDC (`tests/backend/src/meteora-liquidity.test.ts`).
- On Meteora: `tests/backend/src/meteora-liquidity.test.ts`, the three tests under "a Stoke Launch on Meteora" and the one that cannot take liquidity back out, hold the launch, the kept harvest, the addition to the coin's one locked position and the minimum.
- A Stoke Launch with a Creator Lock, and the tax on its claim: not tested.

## How to change it

- Rename the type: `LIQUIDITY_LAUNCH` in `apps/web/src/lib/liquidityLaunch.ts`, and the two entries of `CONTEXT.md`.
  Since #18 the name is in that one file alone: the EVM fees row of `apps/web/src/app/(terminal)/fees/page.tsx` reads the tax's name from it, and the UI suite's `LIQUIDITY_LAUNCH` in `tests/ui/src/fixtures.ts`, which every spec reads, is built from that file's own exports (the file imports nothing, so the suite may read it).
  No identifier, endpoint, column or Ledger kind says the name; the UI baselines that show it change with it.
  The API says "Liquidity Launch" and "a liquidity tax" in words a Creator can read (`apps/api/src/launch.ts`, and "not a Liquidity Launch" in `apps/api/src/routes/rewards.ts`), which a rename leaves behind: reword them with it.
- Give the type rates of its own: today `liquidityTax` is parsed by `rewardTaxField` in `packages/contract/src/launchModes.ts`, the form offers `REWARD_TAX_RATES`, and the Indexer lists a taxed coin only at a rate in `REWARD_TAX_BPS` in `packages/chain/src/shape.ts`, whatever its kind; the two types move together until all three are split.
- Let the Creator's earnings go to holders (the builder's call): `checkLiquidityLaunch` in `apps/api/src/launch.ts`, the two `tax_kind` checks in `packages/db/src/schema.ts` (a migration), and the form, which drops the choice in two places of `apps/web/src/components/LaunchOptions.tsx` (the fallback when the type is picked, and the filter of the destinations).
  `runHoldingChecks` needs no change: it already checks any coin whose earnings go to its holders.
- Give it a burn share (the owner said no): it would be a Reward Launch's branch of `collectTax`, not this one's.
- Switch the type off for new coins: take its row off the form and refuse `liquidityTax` in `taxChoice`; the engine keeps collecting and adding for the coins that exist.
- What reads the kind: the Reward Engine's branch, the Holding Checks' query, the rewards and liquidity-tax reads, every coin summary, the operator view's count of Reward Launches (`apps/api/src/routes/operator.ts`), and the EVM chain code under `apps/api/src/chains/evm` and `apps/api/src/evm`.
  It depends on the Reward Launch (the coin, the rates, the lock job) and on the Reward Liquidity (the account, the addition, the Ledger kind, the Fee Key).
- What cannot change: a launched coin's kind and rate, and liquidity already locked.
- The column `reward_tax_bps` names the rate for either kind; renaming it was left out on purpose, since every transfer-fee calculation reads it.
- On Meteora (ADR 0031): a Stoke Launch launches since issue #15, on the config of its tax step, which a Reward Launch of that step shares (`configOptions` in `apps/api/src/venues/meteora/configs.ts`); it has no Creator Lock, its tax is fixed for good by its config, and its additions go to the coin's one permanently locked position (`docs/features/locked-liquidity-meteora.md`).
  To close the type on Meteora alone, refuse `taxKind` `liquidity` in `launchConfig` in `apps/api/src/venues/meteora/launch.ts`, where it was refused until issue #15.

## History

- 2026-11-16, PR stoker#219: the Stoke Launch, `tax_kind` in migration `0034`, the direct withdrawal into the kept account, the name in one file (stoker#215, ADR 0006's fourth amendment).
- 2026-11-17, PR stoker#225: a taxed coin's trade result and First Buy name the wallet's amounts, for this type too (stoker#221).
- 2026-11-24, PR stoker#268: the Stoke Tax on EVM chains, through the Tax Vault (stoker#245).
- 2026-12-10, #24: this record, as the product stands on LaunchLab.
- 2026-12-17, #15: a Stoke Launch launches on Meteora, and its tax joins the coin's one locked position.
