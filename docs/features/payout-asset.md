# Payout Asset

- In one line: What a Reward Launch pays its Holder Rewards in: the coin itself, never sold, or the paired Quote Asset, bought with the tax through Reward Sales.
- Venue: The coin's own market (Reward Sales): LaunchLab's curve then the CPMM pool, or DBC's curve then the DAMM v2 pool

The Reward Sale belongs to this record, since only a Quote Asset payout has one.

## What it does

- The Creator of a Reward Launch chooses the Payout Asset on the launch form: the coin (the default) or the Quote Asset.
  On the form the choice is which launch type's row is picked, "Reward Launch, paid in the coin" or "Reward Launch, paid in" the pair's asset; the second is disabled until a Quote Asset is chosen.
- The choice is fixed at launch and never changes.
  It is kept with the launch draft, copied to the Launch by the Indexer, rebuilt unchanged by a retry, and no endpoint ever updates it.
- A Reward Launch created on our PlatformConfig without our API has no draft and pays in the coin.
- A Payout Asset without a Reward Tax is refused at prepare with 400, and so is one on a Stoke Launch.
- A coin payout pays what the operations wallet's associated account of the coin holds, after the Reward Burn and the Reward Liquidity have taken their shares.
  Nothing is ever sold.
- A Quote Asset payout sells the collected tax into the coin's own market through Reward Sales:
  - one slice per coin per run of the Reward Engine, so one every ten minutes at most;
  - at most 0.5% of the coins the market holds against the Quote Asset: on the curve the constant-product coin reserve, and never more than the curve has sold; in the pool its tradeable coin reserve, the vault less the fees held in it;
  - with a slippage limit of 1% under its quote, so a sale that would fill worse fails whole;
  - on the curve before Graduation and in the Raydium pool after it, and nothing while Raydium is moving the coin, while the pool is paused or before it opens;
  - nothing while an earlier sale may still land, and nothing while the coin's own tax round is still paying.
- A sale is a sell like any other: it pays Raydium's fee and the Platform Fee, and the coin's own Reward Tax is withheld from the coins going in.
- Every sale is written down with its signature before it is sent, settled by its signature, recorded on the Ledger as two `reward_sale` entries (the coins out, the Quote Asset in) and indexed as a trade of the coin.
- The pot of a Quote Asset payout is what the landed sales brought in, less every payout paid, in flight or still to be sent; a `returned` payout stays in.
- A Quote Asset payout's round opens once the coins sold since the last round reach the rules' threshold, and the round records the coins sold for its pot.
- SOL is paid as plain SOL; any other Quote Asset goes into the holder's own account of it, opened by the operations wallet when the holder has none.
- The Fee Collector's sweep leaves SOL pots in the operations wallet; a pot in any other asset is never swept, since the sweep moves only Ledger revenue.
- The launch form, the launch summary, the coin's facts, its Holder Rewards card and every round page name the Payout Asset; the card shows the bounds, what waits to be sold, what was sold and for how much, the pot, and each sale with its transaction.

## The rule it follows

- ADR 0006's first amendment (2026-10-03, stoker#43), by the owner's decision: the two Payout Assets, the Reward Sale and its bounds.
- The ADR gives the reason for the bounds (a slice of 0.5% moves a constant-product price by about 1%) and does not record whether the two figures were the owner's or the build's.
- `docs/agents/settled.md`, "Rewards and budgets": the Payout Asset's bullet, with the sweep's rule for pots.

## Settings

| Setting | Home | Today | Who may change it |
|---|---|---|---|
| The assets a launch may choose | `RewardPayoutAsset` in `packages/contract/src/launchModes.ts` | `coin` and `quote` | A deploy; the column is plain text with no database check, so no migration |
| What a Reward Launch pays in when nothing was chosen | `saveDraft` in `apps/api/src/launch.ts` | `coin` | A deploy; new coins only |
| The largest slice of one sale | `REWARD_SALE_MAX_RESERVE_BPS` in `packages/contract/src/rewards.ts` | 50 basis points of the market's coins | A deploy |
| A sale's slippage limit | `REWARD_SALE_SLIPPAGE_BPS` in `packages/contract/src/rewards.ts` | 100 basis points under its quote | A deploy |
| Sales per coin per run | The shape of `runRewardRounds` in `apps/api/src/rewards/engine.ts`, which calls `sellSlice` once | One | A deploy |
| How often a slice is sold | `triggers.crons` in `apps/api/wrangler.jsonc`, once per environment, with the matching `CRONS.rewardRounds` in `apps/api/src/index.ts` | Every ten minutes, so 144 a day at most | A deploy |
| The coins that must be sold before a round opens | `reward_rules.round_threshold` of the version in force | See [Reward Rounds](reward-rounds.md) | The operator, by an announced version |
| One coin's Payout Asset | `launches.reward_payout`, from `launch_drafts.reward_payout` | Per coin | Nobody |

## Where the code lives

Reward Sales are owned by `apps/api/src/rewards/sales.ts`.
Its interface is `sellSlice`, `settlePendingSales`, `quotePot`, `unassignedSales`, `salesOf` and `rewardPotLamports`.
Since #21 where a coin trades and how a sale there is priced and built is its venue's (`Venue.planSale`; LaunchLab's in `apps/api/src/venues/launchlab/market.ts`, Meteora's in `apps/api/src/venues/meteora/market.ts`), and `sellSlice` keeps the limits, the record of the sale and its settlement.

- `apps/api/src/rewards/engine.ts`: `openRound` reads the pot by the coin's Payout Asset, and `payRound` pays in it.
- `apps/api/src/launch.ts`: `resolveLaunchModes` refuses a Payout Asset without a Reward Tax, and `saveDraft` fixes it.
- `apps/api/src/indexer.ts`: copies the draft's choice to the Launch, `coin` without a draft.
- `apps/api/src/routes/rewards.ts`: `payoutRef` names a round's asset; `GET /v1/launches/:mint/rewards` answers `payout`, `waiting.pot` and `sales`.
- `apps/api/src/fees/collector.ts`: the sweep leaves `rewardPotLamports` behind.
- `packages/chain/src/curve.ts`, `packages/chain/src/trade.ts` and `packages/chain/src/cpmm.ts`: the quote and the sell, on the curve and in the pool, that a sale is built from.
- `packages/contract/src/launchModes.ts`: `rewardPayout` on prepare, and `payout` on a coin's `rewardTax`.
- `packages/contract/src/rewards.ts`: the two bounds, `RewardSale` and `RewardPayoutAssetRef`.
- `packages/db/src/schema.ts`: `reward_sales`, `launches.reward_payout`, `launch_drafts.reward_payout`, and a round's `payout_mint`, `payout_decimals` and `sold`; migration `packages/db/migrations/0015_payout_asset.sql`.
- `apps/web/src/components/LaunchOptions.tsx`: the choice on the form, with the slice's bound in its hint.
- `apps/web/src/components/RewardsCard.tsx`: the bounds, the sales and the pot on the coin's page.
- `apps/web/src/app/(terminal)/rewards/page.tsx`: both models explained, with the two bounds.

## What guards it

- `tests/backend/src/reward-launch.test.ts`, "fixes the Payout Asset at launch ...": a Payout Asset on a standard coin is refused with 400, a retry rebuilds the same choice, the Launch shows it, and a Reward Launch with none chosen pays in the coin.
- `tests/backend/src/reward-rounds.test.ts`:
  - "sells a Quote Asset payout's tax in bounded slices ...": the coin's rewards answer the two bounds, one run sells exactly the cap and leaves the rest collected, the sale is a trade in the coin's history by the operations wallet and two `reward_sale` Ledger entries, the round's pot is the sale's proceeds, holders are paid in SOL, and a `returned` payout stays in the pot;
  - "pays a Quote Asset payout paired with USDC in USDC, into the holder's own account";
  - "sells in the coin's Raydium pool once it has graduated, and nothing while Raydium is moving it".
- `tests/backend/src/reward-burn.test.ts` and `tests/backend/src/reward-liquidity.test.ts`: a sale sells only what the burn and the kept share left.
- `tests/backend/src/fee-collector.test.ts`: the sweep's amount leaves the reward pots behind (its `rewardPots` helper, in the SOL sweep's test).
- `tests/backend/src/earnings-holders.test.ts`: with a tax round paying, nothing more is sold or opened.
- `tests/backend/src/liquidity-launch.test.ts`: a Payout Asset on a Stoke Launch is refused.
- `tests/ui/src/rewards.spec.ts`: a Reward Launch paid in SOL from the form, and the coin page saying so.
- A coin launched without our API paying in the coin: `tests/backend/src/meteora-reward.test.ts`, "takes a coin launched on our config without our API for a Reward Launch that pays in the coin and burns nothing".
- A sale on Meteora, on the curve and in the pool, bounded, on the Ledger and paid out in SOL: `tests/backend/src/meteora-reward.test.ts`, "sells one bounded slice of the tax on the curve, books it on the Ledger and pays the holders in SOL" and "harvests the pool's vault with the curve's and the holders' in one transaction, and sells the next slice in the pool".
- `tests/backend/src/reward-engine-faults.test.ts`, on a stack of its own, with a second API that reads the chain through a stand-in (`tests/backend/src/solana-rpc.ts`):
  - "fails whole when the market moves past its slippage limit: nothing is sold, and the next run sells the slice again": a holder sells out between the sale's signing and its landing, the sale fails on LaunchLab's own check (error 6004), the run fails, the sale is recorded `failed`, every collected coin is still in the wallet, nothing is on the Ledger or in the trade history, no round opens, and the next run sells one bounded slice and pays the holder;
  - "left in flight by a run that died keeps the next slice from being sold until it has expired": while a sale may still land the coin is `unsold` with that reason, and once its blockhash has run out it is marked `expired`, having brought in nothing, and the next slice is sold;
  - "is not sent while the coin's pool is paused, and is sold once the pause is lifted": no sale is built, written down or sent, the tax stays collected, and the slice is sold in the pool once the pause is over.
- A sale refused while the pool is not open yet: not tested.
- A pot in an asset other than SOL never being swept: not tested by name.

## How to change it

- Change a sale's bound or its slippage limit: the one constant in `packages/contract/src/rewards.ts`.
  The engine, the API's answer, the Rewards page and the coin's card read both; the launch form's hint reads the bound alone.
  Two tests carry the figures by hand and fail on a change: `tests/backend/src/reward-rounds.test.ts` (the slippage limit) and `tests/ui/src/rewards.spec.ts` (the bound, in the card's words), with the baselines that show the card and the form.
  ADR 0006 states both figures in words, and they are published as rules, so tell holders before the deploy.
- Sell more than one slice a run, or on another schedule: `runRewardRounds`, and the cron, which is written in both `triggers.crons` lists of `apps/api/wrangler.jsonc` and again in `CRONS` in `apps/api/src/index.ts`; the two must be the same string, or the job stops firing.
  The schedule is copied in prose twice, "about once every ten minutes" in `apps/web/src/components/RewardsCard.tsx` and "about every ten minutes" in `apps/web/src/app/(terminal)/rewards/page.tsx`, and once more as `REWARD_ROUNDS_CRON` in `tools/stack/src/index.ts`.
- Add a third Payout Asset: the choices are written in many places, and this is the hazard: `RewardPayoutAsset` in `packages/contract/src/launchModes.ts`; the `reward_payout` column's list on both `launches` and `launch_drafts` in `packages/db/src/schema.ts`; the engine's own type in `apps/api/src/rewards/engine.ts`; `payoutAssets` in `apps/api/src/evm/options.ts`; and the API reference's words in `apps/web/src/app/(terminal)/api/reference.tsx`.
  The two-way branch is in `openRound` in the engine, in the rewards read and in `rewardPotLamports` as well.
  `payoutRef` in `apps/api/src/routes/rewards.ts` tells the two apart by comparing mints, and `quotePot` by `payout_mint <> mint`, so a third asset needs both rewritten.
- The fallback `coin` is written six times: `saveDraft` and `resolveLaunchModes` in `apps/api/src/launch.ts`, the Launch row in `apps/api/src/indexer.ts`, the coin list of `runRewardRounds` in `apps/api/src/rewards/engine.ts`, the coin summary in `apps/api/src/routes/launches.ts`, and the EVM launch in `apps/api/src/evm/launch.ts`.
  The rewards read takes anything that is not `quote` for the coin.
- Switch Quote Asset payouts off for new coins: take that launch type's row off the form and refuse `rewardPayout` `quote` in `resolveLaunchModes`; the engine must keep selling for the coins that have it.
- What depends on it: Reward Rounds (the pot and the threshold's meaning), the Reward Burn and the Reward Liquidity (they shrink what is sold), the Fee Collector's sweep, the coin's trade history (a sale is a trade), and the Platform Fee a sale pays.
- What cannot change: a launched coin's Payout Asset.
  A sale goes through the venue's own sell, so its fees are the venue's and the platform's, never waived.
- On Meteora (issue #14, `docs/features/reward-launch-meteora.md`): a sale is a sell on the coin's DBC curve before Graduation and in its DAMM v2 pool after it.
  The bound's reserve is the coin side of the curve's constant product at its price (`curveCoinReserve` in `packages/chain/src/meteora/prices.ts`), the measure LaunchLab's bound used, and the pool's own coin reserve after Graduation.
  ADR 0031 says nothing of Reward Sales, so that measure is the building session's call, the owner's to overrule.

## History

- 2026-09-28, PR stoker#34: every Reward Launch pays in the coin (stoker#17).
- 2026-10-03, PR stoker#59: the Creator picks the Payout Asset at launch; Reward Sales, `reward_sales` and the `reward_sale` Ledger kind (stoker#43, ADR 0006 amended).
- 2026-11-14, PR stoker#207: a sale sells only what the Reward Burn left (stoker#183).
- 2026-11-16, PR stoker#217: and only what the Reward Liquidity left (stoker#214).
- 2026-12-10, #24: this record, as the product stands on LaunchLab.
- 2026-12-10, #21: a Reward Sale is planned by the coin's venue (`Venue.planSale`, `docs/features/venue-seam.md`); its limits and its records are unchanged.
- 2026-12-10, #52: tests for a Reward Sale that fails on its slippage limit, is left in flight and expires, or meets a paused pool.
- 2026-12-10, #14: Reward Sales on Meteora (`planSale` in `apps/api/src/venues/meteora/market.ts`), and a test for a coin made without our API.
