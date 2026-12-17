# Locked liquidity additions on Meteora

- In one line: On Meteora every liquidity addition (a Stoke Launch's tax, a Reward Liquidity share, a `liquidity` Destination) joins the coin's one locked position and is locked in the same transaction.
- Venue: DAMM v2 (the pool a DBC curve graduates into)

This record is the addition itself for a coin launched on Meteora: what goes into the pool, into which position, and how it is locked.
What decides that a coin keeps coins or a pot for its pool is in the records of the three rules: `docs/features/stoke-launch.md`, `docs/features/reward-liquidity.md` and `docs/features/creator-earnings-destinations.md`.
A coin launched on LaunchLab keeps the additions those records describe, a locked position of its own per addition under Raydium's lock program, until LaunchLab leaves (issue #19).

## What it does

- A graduated coin's whole liquidity is one position, the platform's, permanently locked by Graduation (`docs/features/graduation.md`).
  Every addition goes into that position: a coin never has a second one.
- An addition is one transaction, signed by the operations wallet alone: a swap in the coin's own pool for the side the addition lacks, `add_liquidity` to the position, and `permanent_lock_position` of exactly the liquidity just added.
  Either all of it lands or none of it, so nothing of the platform's is ever unlocked between two transactions.
- Nobody can take liquidity out again, the platform's own wallet included: DAMM v2 refuses `remove_liquidity` and `remove_all_liquidity` on a position whose liquidity is permanently locked, each with its error `InsufficientLiquidity` (6023).
- Three rules add, each from money that is the coin's own and never the platform's revenue:
  - A Stoke Launch's whole tax, which the Reward Engine withdraws straight into an account kept for the pool.
    A Stoke Launch launches on Meteora since issue #15, on the config of its tax step, the same config a Reward Launch of that step uses.
  - A Reward Launch's Reward Liquidity share, kept apart in that same account by the transaction that withdraws the tax.
  - A Creator Earnings Destination of `liquidity`: the coin's pot, in its Quote Asset.
- An addition of kept coins (the first two rules) sells about half of them in the coin's own pool for its Quote Asset, into an account of the Quote Asset that belongs to the kept coins alone, and deposits what is then in the two accounts.
  The sale fails rather than bring less than 1% under its quote.
- An addition paid for in the Quote Asset (the third rule) buys an exact number of coins with about half of the pot, into the rule's own account of the coin, and deposits them beside the Quote Asset that is left.
  The buy fails rather than cost more than 1% over its quote, and the transaction can never take more out of the wallet than the pot.
  SOL is wrapped inside the transaction and what is left is unwrapped at its end.
- The deposit is sized 1% short of what is on hand, so a pool that moved a little since the plan does not fail it.
  What the deposit leaves of either side stays in the rule's own accounts, and the next addition pairs it.
- A taxed coin's sale and deposit pay the coin's tax like any other transfer: it is withheld on the pool's vault, and the Reward Engine's next harvest takes it from there for the same rule.
  The addition loses nothing to it; each addition leaves a little tax behind to be harvested again.
- Before Graduation the pot and the kept coins wait: the curve has no pool.
  A job's summary says so in words.
- An addition also waits while the coin's Graduation is not indexed yet (the position is found through it), while the pool is not open for swaps, and while what there is adds no liquidity at all.
- An addition waits until what there is to add is worth the minimum, `LIQUIDITY_ADD_MIN_LAMPORTS`, at the Quote Registry's price.
  A Quote Asset the registry has no price for waits too, whatever the amount, on every venue: the minimum is what keeps additions rare, and it cannot be held against an amount nobody can value.
  The summary names the missing price as the reason.
- Because each addition leaves its slack behind, the runs after it add what was left, smaller each time, until it is worth less than the minimum; then it waits for the next harvest or the next collection.
- Any Quote Asset works: the swap is in the coin's own pool and needs no route.
- The position's fees are the pool's fees after Graduation, which the Fee Collector already claims as `pool_fee` and the Creator has a share of (`docs/features/fee-collector.md`).
  An addition makes no new Fee Key and no new claim: the row of `fee_keys` for the pool stays the only one.
- The Ledger books every addition, never as revenue:
  - kept coins: up to three `reward_liquidity` entries on the addition's signature, the coins its sale took into the pool (index 0, to the pool), then the coins and the Quote Asset its deposit put in (indexes 1 and 2, to the position);
  - a `liquidity` Destination: two `creator_liquidity` entries, the Quote Asset that left the wallet (index 0) and the coins the deposit put in (index 1), both to the pool, with both sides' amounts on the buyback's row.
- The swap inside an addition is a trade of the coin like any other, by the operations wallet, on the chart and in the history.
- The read API is unchanged: `GET /v1/launches/:mint/liquidity-tax`, `liquidity` on `GET /v1/launches/:mint/rewards` and `GET /v1/launches/:mint/earnings` answer what waits and what was added; the position they name is the same one every time.

## The rule it follows

- ADR 0031 (`docs/adr/0031-solana-on-meteora-dbc-and-damm-v2.md`, 2026-12-09), under "Graduation": the three rules add to the one position and lock the addition in the same transaction; a coin never has a second position.
  That is an agent's call in the ADR, the owner's to overrule.
- The spike's second question (`spike/meteora-dbc-devnet/README.md`, under "2. Liquidity added to a locked position"): `add_liquidity` works on a permanently locked position, the addition arrives unlocked, and one `permanent_lock_position` locks it, on a standard coin's pool and on a taxed coin's Compounding pool.
- ADR 0006's amendments (the Reward Liquidity and the Stoke Launch) and ADR 0011 (the `liquidity` Destination) say what is added and from which money; they stand as they are.
- The owner's triage of issue #43 (2026-12-10), a criterion of issue #15: with no price the addition waits.

Agent's calls of issue #15, made with the owner away, each the owner's to overrule:

- The slippage of the swap and the slack of the deposit are LaunchLab's two figures, 1% each, shared by both venues.
- An addition's swap is exact-out for a buy and exact-in for a sale, as on LaunchLab, so the side the deposit is sized by is known to the raw unit.
- A pot or kept coins whose Quote Asset has no price wait on LaunchLab too: the minimum is one rule, and the code that asks it is shared.
  Every other minimum (a collection, a forward) still lets an unpriced asset pass, as before.
- The `liquidity` Destination's Ledger entries keep their LaunchLab shape, the Quote Asset out of the wallet and the coins into the pool: "both sides' amounts" are those two, and the Quote Asset the deposit itself took is on the buyback's row (`creator_buybacks.quote_added`).
- The rule's coin account and the kept coins' two accounts are at the addresses LaunchLab's additions use, derived from the operations wallet and the coin.
- The position is found through the Graduation the Indexer stored, so an addition waits for the index rather than search the chain for a position.

## Settings

| Setting | Where it is set | Value today | Who may change it |
|---|---|---|---|
| What an addition must be worth | `LIQUIDITY_ADD_MIN_LAMPORTS` in `apps/api/wrangler.jsonc`, per environment; the fallback is `LIQUIDITY_ADD_MIN_DEFAULT_LAMPORTS` in `apps/api/src/env.ts` | 250,000,000 lamports (0.25 SOL) at the top level; 5,000,000 on devnet; 100,000 on a test stack | The owner, by a deploy |
| The swap's slippage limit inside an addition | `LIQUIDITY_BUY_SLIPPAGE_BPS` in `packages/chain/src/liquidity.ts` | 100 basis points | A deploy |
| The slack a deposit is sized with | `LIQUIDITY_DEPOSIT_SLACK_BPS` in `packages/chain/src/liquidity.ts` | 100 basis points | A deploy |
| The compute-unit limit of an addition | `ADDITION_COMPUTE_UNITS` in `apps/api/src/venues/meteora/liquidity.ts` | 300,000 | A change that measures it |
| The position additions join | The coin's Graduation on chain; kept in `fee_keys` once read (`lockedPosition` in `apps/api/src/venues/meteora/position.ts`) | Per coin | Nobody |
| The accounts kept coins and their Quote Asset sit in | `liquidityCoinAccount` (keeper `reward`) and `rewardLiquidityQuoteAccount` in `packages/chain/src/liquidity.ts` | Derived from the operations wallet and the coin | Nobody, once a coin has kept coins there |
| The account a `liquidity` Destination buys into | `liquidityCoinAccount` (keeper `earnings`) in `packages/chain/src/liquidity.ts` | Derived from the operations wallet and the coin | Nobody, once a coin has coins there |

The first three are shared with LaunchLab's additions; the shares and steps that decide how much is kept are in the three rules' own records.

## Where the code lives

`apps/api/src/venues/meteora/liquidity.ts` owns it in the API, behind the venue seam: `planLiquidityAdd` (an addition paid for in the Quote Asset), `planRewardLiquidity` (an addition of kept coins), `decodeLiquidityAdd` and `readRewardLiquidity` (a landed one read back) and `recordPosition`.
Other code reaches it through `Venue.planLiquidityAdd`, `Venue.decodeLiquidityAdd`, `Venue.recordPosition`, `Venue.planRewardLiquidity` and `Venue.readRewardLiquidity` in `apps/api/src/venues/venue.ts` alone.

Behind it, `packages/chain/src/meteora/liquidity.ts` is the pure half: `planAdditionWithQuote`, `planAdditionWithCoins`, `poolAfterSwap` and `decodeLockedAddition`, on the SDK's arithmetic, with no chain in reach.

- `packages/chain/src/meteora/damm.ts`: `lockedLiquidityInstructions` (`add_liquidity`, then `permanent_lock_position`), `poolSwapIx` and `poolBuyExactOutIx`.
- `apps/api/src/venues/meteora/position.ts`: `lockedPosition`, the coin's one position, read from its Graduation.
- `apps/api/src/rewards/liquidity.ts`: `addRewardLiquidity` sends an addition of kept coins, written down first and settled by its signature, and books it; `WAITS` holds the two reasons the minimum gives.
- `apps/api/src/rewards/engine.ts`: `runRewardRounds` gives a Stoke Launch and a Reward Launch with a share their addition.
- `apps/api/src/fees/rules/index.ts`: `applyEarningsRules` holds a `liquidity` pot to the minimum and sends its addition through `sendBuyback` in `apps/api/src/fees/rules/buyback.ts`.
- `apps/api/src/fees/value.ts`: `worthAgainst`, which says whether an amount is worth the minimum, worth too little, or of no known worth.
- `apps/api/src/venues/meteora/launch.ts`: `launchConfig`, which no longer refuses a Stoke Launch.

## What guards it

`tests/backend/src/meteora-liquidity.test.ts`, on an API of its own whose launches go to Meteora:

- "launches on its tax step's config, the one a Reward Launch of that step uses, and keeps its whole harvest for the pool before Graduation": a Stoke Launch launches, its harvest is kept whole, and the addition waits for Graduation.
- "adds the kept tax to the coin's one locked position once it has graduated, in one transaction that sells about half and locks what it adds": the addition is the plan made from the pool as the test read it, to the raw unit; the position's and the pool's permanently locked liquidity rise by exactly the planned liquidity with nothing left unlocked; the sale's floor is the published slippage under its quote; the leftovers stay in the two accounts; the tax of the sale and the deposit is on the pool's vault; the three Ledger entries are exact and nothing else is booked on the transaction.
- "gives nothing back: the platform's own wallet cannot take a unit of liquidity out of the position": DAMM v2 refuses both withdrawals, signed by the operations wallet, with `InsufficientLiquidity`; the same check follows the Reward Liquidity's addition and each Destination's.
- "adds what an addition left while it is worth the minimum, waits once it is worth less, and goes on when a harvest brings more": the minimum, by name.
- "keeps its share of every harvest apart before Graduation, and adds it to the coin's one locked position after, selling for USDC in the coin's own pool": a Reward Liquidity share on a pool paired with USDC, to the raw unit, with the Quote Asset's Ledger entry in USDC and the holders' round opened on the rest.
- "waits while the Quote Registry has no price for USDC, however much is kept, and adds once it has one again": no price, no addition.
- The three tests whose titles end "the pot waits for Graduation, then buys the coin and adds to the coin's one locked position, locked in the same transaction": a `liquidity` Destination's pot on a standard coin's pool paired with SOL, on one paired with USDC, and on a Reward Launch's Compounding pool paired with SOL, whose coin withholds its tax from what the buy delivers and from what the deposit sends.
  On SOL the buy and the deposit are the plan's to the raw unit, the taxed coin's included; on USDC the pot waits while USDC has no price and lands once it has one.

Every landed addition in that file goes through one check: the position and the pool gained exactly the liquidity added, nothing is unlocked or vesting, the transaction holds `addLiquidity` then `permanentLockPosition`, the position is the only one DAMM v2 holds for the pool, and the pool has one row in `fee_keys`.

`packages/chain/test/meteora/liquidity.test.ts`, with no chain in reach, on the spike's two devnet pools:

- "a Compounding pool's two reserves and its price after devnet's sell and after its buy, to the raw unit" and "a standard coin's pool, one position over a range: its price, and nothing else a deposit reads": the pool a swap leaves behind is the one devnet had.
- "sells about half, at most the published slippage under its quote, and deposits what is left beside what the sale brings", "sells less when an earlier addition left Quote Asset, and nothing when that pairs every coin" and "plans on a standard coin's pool too, and plans nothing from nothing or before the pool takes swaps": the plan from kept coins.
- The two tests under "an addition paid for in the Quote Asset": it never plans to spend more than it was given, about half goes each way, and coins on hand are paired first.
- "refuses devnet's addition that was sent without its lock: an addition locks what it adds in its own transaction" and "is none for a lock alone, for a swap, and for an addition to another pool": the read-back.

`packages/chain/test/meteora/instructions.test.ts` holds `add_liquidity` and `permanent_lock_position` to the SDK's own transactions and to devnet's, and `packages/chain/test/meteora/quotes.test.ts` holds a deposit's quote to the liquidity devnet added.

LaunchLab's additions keep their own tests: `tests/backend/src/reward-liquidity.test.ts`, `tests/backend/src/liquidity-launch.test.ts` and `tests/backend/src/earnings-liquidity.test.ts`.

- Not tested: an addition that fails on chain because the pool moved past the swap's limit between the plan and the transaction; the limit is in the transaction a test decodes, and nothing moves a pool inside a run.
- Not tested: an addition left in flight by a run that died, on Meteora by name; the writing down and the settling are venue-neutral code that the LaunchLab files test (`tests/backend/src/liquidity-launch.test.ts`, "adds nothing while an earlier addition may still land, and goes on once it has expired").
- Not tested: an unpriced Quote Asset on LaunchLab, where the same shared check now makes an addition wait.
- Not tested: a budget of the Burn or the Flywheel sent to `liquidity`, which is issue #17's and calls the same `planLiquidityAdd`.

## How to change it

- Change what an addition must be worth: `LIQUIDITY_ADD_MIN_LAMPORTS`, once per environment in `apps/api/wrangler.jsonc`.
  It moves all three rules and both venues.
- Let an unpriced Quote Asset add at any amount again: `WAITS.unpriced` in `apps/api/src/rewards/liquidity.ts` becomes null, and the `unpriced` branch of `applyEarningsRules` in `apps/api/src/fees/rules/index.ts` goes; both read `worthAgainst`.
- Change the slippage or the slack: the two constants in `packages/chain/src/liquidity.ts`, for both venues.
  The unit tests and the backend test read the constants, so neither holds a copy.
- Send an addition to a position of its own instead of the coin's one: `addable` in `apps/api/src/venues/meteora/liquidity.ts` would make a position (`create_position`, a new NFT that signs) where it now reads `lockedPosition`; the Fee Collector then needs a claim per position, which `recordPosition` and `feeClaims` in `apps/api/src/venues/meteora/fees.ts` do not do today.
  The spike found that this works and costs a position's rent each time.
- Stop additions for a rule: see the rule's own record; nothing here switches one off.
- A DAMM v2 SDK upgrade: change the pinned version in `packages/chain/package.json` and run `pnpm test:chain`, which holds the arithmetic to devnet's own figures.
- What depends on it: the three rules, the Fee Collector (the same position's fees grow with every addition), the Reward Engine's harvest (the tax an addition leaves on the pool's vault), and issue #17's `liquidity` budget.
- What cannot change: liquidity once locked, the position a coin's Graduation made, and the derived addresses once they hold coins.

## History

- 2026-12-17, issue #15: built. The three rules add to the one position on Meteora, a Stoke Launch launches there, and an addition whose Quote Asset has no price waits on every venue.
