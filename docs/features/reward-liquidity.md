# Reward Liquidity

- In one line: The share of every harvested Reward Tax that a Reward Launch adds to its own pool as locked liquidity instead of paying out.
- Venue: DAMM v2 (the pool a DBC curve graduates into)

The [Stoke Launch](stoke-launch.md) uses the same account and the same addition for its whole tax.
The addition itself, into the coin's one locked position, is the record of [Locked liquidity additions](locked-liquidity.md).

## What it does

- The Creator of a Reward Launch chooses the share on the launch form, in the Reward Burn's steps: none, a tenth, a quarter or half of every harvest.
- The Reward Liquidity and the Reward Burn together may take half of every harvest at most, so holders keep at least half.
  The form refuses a larger sum in its own words, and prepare and the launch quote refuse it with 400.
- The share is fixed at launch and never changes: kept with the launch draft, copied to the Launch by the Indexer, rebuilt unchanged by a retry, never updated.
- A Reward Launch created without our API keeps none; a share without a Reward Tax is refused, "0" included, and so is any share on a Stoke Launch.
- The share is kept apart in the transaction that withdraws the tax.
  After the withdrawal and the Reward Burn, it moves from the operations wallet's associated account of the coin, which holds the holders' pot, to the Reward Liquidity's own account of the coin: a token account the operations wallet owns at an address derived from it and the coin.
  The move withholds the coin's tax in the receiving account, and the same transaction withdraws that straight back into it, so the kept share pays no tax for being kept apart.
- Nothing else holds the share, so the account's balance is the share waiting, read from the chain; no table records it.
- Everything after it sees only what is left: a coin payout's round pays what remains, and a Quote Asset payout's Reward Sales sell only that.
- Before Graduation the share waits, since the curve has no pool.
- After Graduation, once what is kept is worth the minimum, one transaction sells about half of the kept coins in the coin's own pool for its Quote Asset (at most 1% under its quote), adds the pair to the coin's one locked position and locks exactly what it added.
  A Quote Asset the Quote Registry has no price for waits, whatever the amount.
  The position's fees are the pool's, which the Fee Collector claims as `pool_fee`.
- Any Quote Asset works, since the sale is in the coin's own pool and needs no route.
- An addition also waits while the pool is not open for swaps, until the coin's Graduation is indexed, and while what is kept adds no liquidity at all.
- The deposit draws only on the Reward Liquidity's own two accounts, the coin account and a Quote Asset account opened by the first addition and kept.
  What a deposit leaves of either stays there for the next addition, so the holders' tax never mixes with the platform's money.
- An addition is written to `job_transactions` before it is sent and settled by its signature; while one may still land the coin adds nothing more.
- An addition that fails is a problem of the run, and never keeps the coin's round from being opened or paid.
- A landed addition is up to three `reward_liquidity` Ledger entries on its signature: the coins its sale took into the pool (index 0), then the coins and the Quote Asset its deposit put in (indexes 1 and 2, to the locked position).
  It is the holders' tax: never revenue and never a spending of a Budget Table row.
- The network fee and the rent of the kept accounts are the platform's.
- `GET /v1/launches/:mint/rewards` carries `liquidity`: the share, the coins and Quote Asset waiting, what every addition has added, and the latest additions with their positions.

## The rule it follows

- ADR 0006's third amendment (2026-11-15, stoker#214): the owner, trying the Creator Lock on a local stack, asked for the tax to go into liquidity as well as being burned, and chose two rows on the launch form.
- Holders keep at least half of every reward: the owner, 2026-11-15.
- The session's call, the owner's to overrule: the locked position's pool fees are the platform's to collect.
- The minimum worth of an addition is the Creator Earnings `liquidity` rule's own (ADR 0011).
- ADR 0031, under "Graduation": the addition joins the coin's one locked position.

## Settings

| Setting | Home | Today | Who may change it |
|---|---|---|---|
| The shares a launch may choose | `REWARD_LIQUIDITY_SHARES` in `packages/contract/src/launchModes.ts` | 0, 1000, 2500, 5000 basis points of every harvest | The owner, by a deploy |
| The most this share and the Reward Burn take together | `REWARD_SHARES_MAX_BPS` in `packages/contract/src/launchModes.ts` | 5000 basis points | The owner, by a deploy and a migration |
| What kept coins must be worth before an addition | `LIQUIDITY_ADD_MIN_LAMPORTS` in `apps/api/wrangler.jsonc`, per environment | 250,000,000 lamports (0.25 SOL) at the top level; 5,000,000 on devnet; 100,000 on a test stack | The owner, by a deploy |
| The sale's slippage limit inside an addition | `LIQUIDITY_BUY_SLIPPAGE_BPS` in `packages/chain/src/meteora/liquidity.ts` | 100 basis points | A deploy |
| The slack a deposit is sized with | `LIQUIDITY_DEPOSIT_SLACK_BPS` in `packages/chain/src/meteora/liquidity.ts` | 100 basis points | A deploy |
| The address of the kept coins and of the kept Quote Asset | `liquidityCoinAccount` (keeper `reward`) and `rewardLiquidityQuoteAccount` in `packages/chain/src/liquidityAccounts.ts` | Seeds `rc` and `rq` with fourteen characters of the coin's address | Nobody, once a coin has kept coins there |
| One coin's share | `launches.reward_liquidity_bps`, from `launch_drafts.reward_liquidity_bps` | Per coin; null for a coin that is no Reward Launch | Nobody |

`LIQUIDITY_ADD_MIN_LAMPORTS` and the two slippage figures are shared with every other addition ([Locked liquidity additions](locked-liquidity.md)).

## Where the code lives

`apps/api/src/rewards/liquidity.ts` owns the addition.
Its interface is `addRewardLiquidity`, `liquidityWaiting` and `additionsOf`.
Whether the pool can take an addition, the transaction that makes it and what a landed one did are the venue's (`Venue.planRewardLiquidity` and `Venue.readRewardLiquidity`, in `apps/api/src/venues/meteora/liquidity.ts`); `addRewardLiquidity` keeps the job's record, the Ledger's entries and the settlement, and says in words why an addition waits on the minimum (`WAITS`).
The keep is in `apps/api/src/rewards/burns.ts`: `withdrawAndBurn` with `keep`, and `liquidityAccount`.

- `packages/chain/src/meteora/liquidity.ts`: `planAdditionWithCoins` and `decodeLockedAddition`.
- `packages/chain/src/liquidityAccounts.ts`: `liquidityCoinAccount`, `rewardLiquidityQuoteAccount` and `openSeededTokenAccount`.
- `apps/api/src/rewards/engine.ts`: `collectTax` works out the kept share, and `runRewardRounds` gives a coin with a share its addition before its round is paid.
- `apps/api/src/fees/value.ts`: `worthAgainst`, which says whether what is kept is worth the minimum, worth too little, or of no known worth for want of a price.
- `apps/api/src/launch.ts`: `checkRewardShares` refuses, `saveDraft` fixes the share.
- `apps/api/src/routes/rewards.ts`: `liquidity` on `GET /v1/launches/:mint/rewards`.
- `packages/contract/src/launchModes.ts`: `rewardLiquidity` on prepare and the launch quote, `liquidityBps` on a coin's `rewardTax`.
- `packages/db/src/schema.ts`: `reward_liquidity_bps` on `launches` and `launch_drafts` with their checks and `job_transactions`; migration `packages/db/migrations/0033_reward_liquidity.sql`.
- `apps/web/src/components/LaunchOptions.tsx`: the steps on the form, and the sum's refusal.
- `apps/web/src/lib/rewardBurn.ts`: the share in words (`rewardSharesTail`).
- `apps/web/src/components/RewardsCard.tsx`: what waits and what was added, on the coin's page.
- `apps/web/src/app/(terminal)/fees/page.tsx`: the steps as percentages.

## What guards it

- `tests/backend/src/reward-liquidity.test.ts`:
  - "is a Reward Launch's choice among the offered shares, with the Reward Burn at most half, fixed with the draft";
  - "keeps its share apart in the withdrawal, tax-free, before Graduation, and pays holders only what is left": the kept account is the operations wallet's and holds exactly the share with nothing withheld, the addition waits for Graduation, the round's pot is the harvest less both shares, and nothing is on the Ledger yet;
  - "sells only what is left of a Quote Asset payout's tax, and burns nothing without a burn";
  - "adds what is kept to the coin's one locked position once it has graduated, in one transaction, exactly as planned from the pool";
  - "adds nothing while an earlier addition may still land, and goes on once it has expired".
- `tests/backend/src/meteora-liquidity.test.ts`, "keeps its share of every harvest apart before Graduation, and adds it to the coin's one locked position after, selling for USDC in the coin's own pool", and "waits while the Quote Registry has no price for USDC, however much is kept, and adds once it has one again".
  The minimum, by name, on a Stoke Launch through the same code: "adds what an addition left while it is worth the minimum, waits once it is worth less, and goes on when a harvest brings more".
- `tests/backend/src/liquidity-launch.test.ts`: a Reward Liquidity share on a Stoke Launch is refused at prepare, "0" included.
- `tests/ui/src/rewards.spec.ts`: the form's steps, the sum's refusal on the form, the summary, and the card's "Kept for the pool" and "Added to the pool so far".
- `tests/ui/src/launchChecks.spec.ts`: the sum's refusal in the summary.
- `tests/ui/src/visual.spec.ts`: the launch form with a quarter kept (`launch-reward.png`); the coin page's card in `coin-rewards.png` is a coin with no share.
- An addition that fails on chain leaving the round to be paid all the same: not tested.
- An addition refused while the pool is paused or before it opens: not tested.

## How to change it

- Add, remove or move a step.
  The steps are written three times in `packages/contract/src/launchModes.ts`: `REWARD_LIQUIDITY_SHARES`, the `RewardLiquidityBps` union, and `rewardLiquidityField`'s list of strings.
  They are the Reward Burn's steps by decision, yet a separate list, and the EVM launch options answer `REWARD_BURN_SHARES` as the steps of both (`apps/api/src/evm/options.ts`), so a change to one list alone makes them say the wrong steps.
  The words come from `WORDS` in `apps/web/src/lib/rewardBurn.ts`.
  The EVM factory writes the steps out itself, one list for both shares (`_onStep` in `contracts/src/StokerFactory.sol`); the API reference says "the same steps" in words; and `tests/ui/src/rewards.spec.ts` carries them by hand.
- The fallback of 0 for a share nothing was chosen for is written in six places, for this share and the Reward Burn alike: `resolveLaunchModes` and `saveDraft` in `apps/api/src/launch.ts`, the Launch row in `apps/api/src/indexer.ts`, the coin list of `runRewardRounds` in `apps/api/src/rewards/engine.ts`, the coin summary in `apps/api/src/routes/launches.ts`, and the rewards read in `apps/api/src/routes/rewards.ts`.
- Raise or lower the half: see the [Reward Burn](reward-burn.md); the cap is one constant and four database checks.
- Change the minimum worth of an addition: `LIQUIDITY_ADD_MIN_LAMPORTS` in `apps/api/wrangler.jsonc`, once per environment.
  The fallback of 0.25 SOL is written again as `LIQUIDITY_ADD_MIN_DEFAULT_LAMPORTS` in `apps/api/src/env.ts`.
  It moves the Creator Earnings `liquidity` rule and Protocol-Owned Liquidity with it.
- Switch the Reward Liquidity off for new coins: leave only 0 in the steps; the engine keeps adding for the coins that have a share.
- What depends on it: the Stoke Launch (the same account, the same addition, the same Ledger kind), Reward Rounds and Reward Sales (they see what is left), and the Fee Collector (the position's fees grow).
- What cannot change: a launched coin's share; a locked position, which is locked for good; and the kept accounts' addresses, which are derived and already hold coins.
- Change the addition itself: [Locked liquidity additions](locked-liquidity.md).
- Let an unpriced Quote Asset add at any amount again: `WAITS` in `apps/api/src/rewards/liquidity.ts`, whose `unpriced` reason becomes null.

## History

- 2026-11-16, PR stoker#217: the Reward Liquidity, migration `0033`, the `reward_liquidity` Ledger kind, the cap of half with the Reward Burn (stoker#214, ADR 0006's third amendment).
- 2026-11-16, PR stoker#219: the same account and addition serve the Stoke Launch's whole tax (stoker#215).
- 2026-11-24, PR stoker#268: on EVM chains the share becomes Support Liquidity from the first trade (stoker#245, ADR 0025).
- 2026-12-17, #15: the addition joins the coin's one locked position on Meteora, and waits while its Quote Asset has no price.
