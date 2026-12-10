# Creator Earnings Destinations

- In one line: On the launch form a Creator chooses where their share of the platform's revenue on the coin goes (wallet, holders, burn or liquidity), and the choice never changes.
- Venue: LaunchLab and CPMM; on DBC and DAMM v2 the pots and the burn since #12, the liquidity rule since #15

## What it does

On the launch form a Creator chooses where their share of the platform's revenue on the coin goes, and the choice never changes.
There are four Destinations: `wallet` (the default, paid by Creator Forwards), `holders`, `burn` and `liquidity`.
The form's "Creator earnings" section offers them as "Your wallet", "Your holders", "Buy back and burn" and "Liquidity", each with one line, with "Your wallet" checked first and the note "Fixed at launch: where a coin's earnings go can never be changed."
Any launch type goes with any Destination, with one exception: a Liquidity Launch (the Stoke Launch) may not choose `holders`, because it pays its holders nothing; the API refuses it with 400 and the form removes the row.
The share itself is the same wherever it goes: half, and more of a graduated coin's pool fees as it climbs the Creator Ladder.

### How it is chosen and kept

`POST /v1/launches/prepare` takes the field `earningsDestination` and refuses any value but the four with 400.
The choice is written on the `launch_drafts` row when the launch is first prepared, read back by a retry (`POST /v1/launches/:mint/prepare` sends no fields), and copied to `launches.earnings_destination` by the Indexer when the launch transaction is indexed.
A coin launched on the PlatformConfig without the API has no draft and pays the wallet.
Nothing in the API changes it afterwards; it is fixed in the database, not on chain.

A coin with a rule (any Destination but the wallet) has a pot of its own in its Quote Asset.
The pot is the Creator's share the platform has collected on that coin, less the coin's Graduation Fee withheld so far, less what the rule has applied.
Applied means, for `holders`, every payout of the coin's earnings rounds that is `paid`, `sending` or `unpaid` (a `returned` one stays in the pot), and for a buyback, what every landed run spent plus the budget of every run still `sending`.
A Creator Forward is owed only on the coins that pay the wallet, so a rule coin's share never reaches the Creator's wallet.

### How the rules run

The `creator-forward` job applies every Solana coin's rule right after its wallet forwards, hourly, one action per coin per run.
It first settles every buyback an earlier run left `sending`; a coin with one still in flight is skipped.
A coin's rule runs once what it can use is worth `CREATOR_FORWARD_MIN_LAMPORTS` at the Quote Registry's price (an unpriced asset always is); a smaller pot waits and grows.
For a pot in a token, what it can use is the smallest of the pot, what the operations wallet holds of that token, and what the Ledger shows it holds as revenue; a shortfall is reported as a problem.
A coin that fails does not stop the others; any problem fails the job with its summary and raises the `job_failed` alert.

`holders`: the run opens one Reward Round of source `earnings` with the pot as its pot, paid in the Quote Asset (SOL as plain SOL).
The round snapshots every wallet holding at least the Reward Round rules' minimum holding, under whichever token program the coin lives in, and sets each payout by Weighted Holding, written in one database transaction.
It is skipped while an earlier earnings round of the coin is still paying, when no wallet holds enough, or when the pot is too small to pay any holder a whole unit.
The Reward Engine pays the round on its own ten-minute cron; each landed payout transaction is one `holder_dividend` Ledger entry from the operations wallet, with the coin's mint as destination and as the launch.
A payout that cannot land (SOL under the rent minimum to an empty wallet, or a token payout the holder's own account refuses, #62) is returned to the pot; `docs/features/reward-rounds.md` says which and how.
A Reward Launch may have a tax round paying at the same time; the two never share a pot.

`burn`: one transaction per run buys an exact number of coins and burns exactly that number.
The number is what the pot buys at the current price less a 1% slippage allowance (`SLIPPAGE_BPS` 100); the buy's limit is the pot, so it fails on chain rather than take more.
Before Graduation it is LaunchLab's exact-out buy on the curve, with the Platform Fee like any trade, so half of that fee comes back to the coin's pot and the rule compounds.
After Graduation it is the CPMM's exact-out swap in the coin's pool.
No route through Jupiter or SOL is involved: the pot is already in the coin's Quote Asset.
The coins are delivered into a token account that exists only inside the transaction, burned, and the account is closed, which the token program refuses unless it is empty; the operations wallet's own account of the coin is never touched.
A Reward Launch's own tax on the buy is harvested to the mint in the same transaction.
Nothing is bought while the curve is `graduating`, when the curve has no coins left, while the pool's swaps are paused, or before the pool has opened; the run says why.

`liquidity`: before Graduation there is no pool, so the share waits in the pot and is never spent on the curve; the coin's page says it is waiting.
After Graduation the pot must also be worth `LIQUIDITY_ADD_MIN_LAMPORTS`, because every addition is a locked position of its own.
A pot whose Quote Asset the Quote Registry has no price for waits, whole, since issue #15: this minimum, unlike the forward's, cannot be met by an amount nobody can value, and the job's summary names the missing price.
One transaction then buys the coin in its pool with about half of what it uses (1% buy slippage), deposits the coins with the matching Quote Asset for an exact number of LP tokens (sized with 1% slack), and locks those LP tokens with Raydium's lock program, which mints the new position's Fee Key to the operations wallet.
The position can never be withdrawn; its fees are collected by the Fee Collector with the Fee Key, 25 positions a run, and are platform revenue (`fee_key`), never shared.
Coins the deposit leaves stay in an account of the rule's own (a seeded address, not the wallet's associated account) and go into the coin's next addition.
The transaction only fits through the Platform Lookup Table; if the table lacks the three addresses an addition names, the rule extends the table itself and adds on a later run, 64 slots after the extension.
It is skipped while the pool is paused or not open.

### What a buyback records

Each run of `burn` or `liquidity` is one `creator_buybacks` row written with its signature and its budget before it is sent, and settled by its transaction.
A landed one writes two Ledger entries of kind `creator_burn` or `creator_liquidity`: index 0 is the Quote Asset that left the wallet (destination the curve or the pool), index 1 is the coins burned (destination the burn address) or the coins added to the pool.
The Quote Asset spent is read from the chain: for SOL, what the market's accounts gained in wrapped SOL; for any other asset, what left the operations wallet's accounts of it.
The buy is also indexed as a trade of the coin by the operations wallet.
A liquidity addition also registers its Fee Key in `fee_keys`.

### Where it shows

`GET /v1/launches/:mint` carries `earningsDestination`.
`GET /v1/launches/:mint/earnings` carries the Destination, `collected`, `withheld`, `applied`, `waiting`, `minLamports` (for `liquidity` the larger of the two minimums), `waitsForGraduation`, the latest ten rounds or buybacks, and all-time totals.
`GET /v1/creators/:address/earnings` carries each coin's `destination` and `applied`, and per Quote Asset `toRule`.
The coin page's About row ends with the rule's sentence, and a coin with a rule has the "Creator earnings" card, which says no program on the chain enforces the rule and links the Ledger.
`/creator` shows a pill per rule coin and the line "To holders, burns or liquidity".

On an EVM chain the four Destinations are contracts or the wallet (ADR 0025, stoker#248): the hook credits the Creator's share to the address fixed at launch (`launches.creator_destination`), and the Keeper's `applyEarnings` call makes a Destination apply one coin's earnings.
A deployment names its `destinations` addresses in `EVM_DEPLOYMENTS`, and the EVM prepare refuses a Destination the deployment does not offer.
The EVM liquidity Destination buys no coin: it adds the Quote Asset alone as Support Liquidity.

### On Meteora (ADR 0031, #12)

A coin's pot accrues from the same figures as a wallet coin's forwards: its Creator's share of what the platform collected on it, less its Graduation Fee, less what its rule has used.
The `holders` rule opens its earnings rounds as on LaunchLab, and the Reward Engine pays them.
The `burn` rule buys an exact number of coins in the coin's own market, on the curve before Graduation and in the pool after, with DBC's and DAMM v2's own exact-out swap (`planExactBuy` in `apps/api/src/venues/meteora/market.ts`), and burns them in the same transaction.
The `liquidity` rule adds to the coin's one locked position since issue #15: one transaction buys an exact number of coins in the coin's DAMM v2 pool with about half of the pot, adds them beside the Quote Asset that is left to the position Graduation made, and locks exactly what it added.
No position and no Fee Key is made: the buyback's row names the coin's one position and the NFT it belongs to, and the position's fees stay the pool's fees the Fee Collector already claims as `pool_fee`.
The addition itself, its limits and what guards it are in `docs/features/locked-liquidity-meteora.md`.

## The rule it follows

- ADR 0011 (`docs/adr/0011-creator-earnings-destination.md`), accepted by the owner on 2026-10-25 (stoker#113), the liquidity Destination added on 2026-11-09 (stoker#184), built on 2026-11-10.
- It amends ADR 0009 (what a Creator earns stays its rule) and ADR 0006 (Reward Rounds gain a second source).
- The owner's decisions: the four Destinations fixed at launch; the burn buys on the curve too (2026-10-25); locked liquidity with the Fee Key kept, not burned LP tokens (2026-11-09).
- Three calls the building session made and told the owner, his to overrule (`docs/agents/settled.md`): before Graduation the liquidity share waits and is never spent on the curve; the choice is a form section of its own and the "Holder rewards, Coming soon" launch type is gone; an addition needs the pot worth `LIQUIDITY_ADD_MIN_LAMPORTS`.
- The builder's call (settled text for stoker#215): a Liquidity Launch refuses `earningsDestination=holders`.
- Trust model, as the ADR says plainly: nothing is trustless; the job applies the rule and every action is on the public Ledger.
- Holders are paid by Weighted Holding since ADR 0022 (stoker#199); with no Holding Weight steps in force that is pro rata.
- On Meteora, ADR 0031 (Solana on Meteora, accepted by the owner on 2026-12-09, not built): the four Destinations stay; the `liquidity` Destination adds to the coin's one graduated position and locks the addition in the same transaction, so a coin never gains a second position (the ADR's own call, the owner's to overrule).
  Issue #12 of this repository moves the pots and issue #15 the additions.

## Settings

| Setting | Home | Value today | Who changes it |
| --- | --- | --- | --- |
| The Destinations a launch may choose | `EARNINGS_DESTINATIONS` in `packages/contract/src/launchModes.ts`; the same four as the enum of `earnings_destination` on `launches` and `launch_drafts` in `packages/db/src/schema.ts` | `["wallet", "holders", "burn", "liquidity"]`, default `wallet` | The owner, by code and a migration |
| A coin's Destination | `launches.earnings_destination`, copied from `launch_drafts.earnings_destination` | Per coin | Nobody after the launch is indexed |
| The least a pot is worth before any rule runs | Env var `CREATOR_FORWARD_MIN_LAMPORTS` (the forward's own minimum) | Default `10_000_000n`; wrangler top-level `"10000000"`, `env.devnet` `"1000000"`; test stack `"100000"` | The owner, by a wrangler var and a deploy |
| The least a pot is worth before a liquidity addition | Env var `LIQUIDITY_ADD_MIN_LAMPORTS` in `apps/api/src/env.ts` | Default `250_000_000n` (0.25 SOL); wrangler top-level `"250000000"`, `env.devnet` `"5000000"`; test stack `"100000"`; mainnet runbook `250000000` | The owner, by a wrangler var and a deploy |
| The burn's slippage allowance | `SLIPPAGE_BPS` in `apps/api/src/fees/rules/burn.ts` | `100` (1%) | A code change |
| The liquidity buy's slippage | `LIQUIDITY_BUY_SLIPPAGE_BPS` in `packages/chain/src/liquidity.ts` | `100` | A code change; shared with the Reward Liquidity and the budgets' liquidity |
| The deposit's slack | `LIQUIDITY_DEPOSIT_SLACK_BPS` in `packages/chain/src/liquidity.ts` | `100` | A code change; shared as above |
| Slots to wait after extending the lookup table | `LOOKUP_SETTLE_SLOTS` in `apps/api/src/venues/launchlab/liquidity.ts` | `64` | A code change |
| The Platform Lookup Table | Env var `PLATFORM_LOOKUP_TABLE` | `""` in both wrangler blocks (not deployable yet) | The owner |
| Locked positions looked at per Fee Collector run | `FEE_KEY_POSITIONS_PER_RUN` in `apps/api/src/venues/launchlab/fees.ts` | `25` | A code change |
| How long a sent buyback is watched before the run reports it pending | `apps/api/src/fees/rules/buyback.ts` | 150 blocks past its last valid block height | A code change |
| Rounds and buybacks listed on the coin's earnings endpoint | `EARNINGS_LIST` in `apps/api/src/routes/creatorEarnings.ts` | `10` | A code change |
| The minimum holding for a Holder Dividend | The Reward Round rules version in force (`rulesInForce` in `apps/api/src/rewards/engine.ts`) | Per rules version | The operator, by announcing a rules version |
| When rules run, and when earnings rounds are paid | Crons `15 * * * *` and `*/10 * * * *` in `apps/api/wrangler.jsonc` and `CRONS` in `apps/api/src/index.ts` | Hourly, and every ten minutes | The owner |
| The burn destination on the Ledger | `BURN_DESTINATION` in `apps/api/src/burn/decode.ts` | The tests read it as the system program's default address | A code change |
| EVM: the Destination contracts | `destinations` of a deployment in `EVM_DEPLOYMENTS`, which no block of `apps/api/wrangler.jsonc` sets since #34 (stoker's rehearsal block was taken out of `env.devnet`) | None in this project's settings; stoker's record `packages/evm/deployments/46630.json` holds three addresses for `holders`, `burn`, `liquidity` on `robinhood-testnet` | The owner; the lint holds the block to `packages/evm/deployments/46630.json` |
| EVM: the Keeper's least | `keeperMinLamports` on a deployment, else `CREATOR_FORWARD_MIN_LAMPORTS` | Not set in the devnet block | The owner |

## Where the code lives

- The pot is computed in one place: `rulePots(db, mints?)` in `apps/api/src/fees/creatorShares.ts`, returning `RulePot` (`collected`, `withheld`, `applied`, `available`).
- The runner is `apps/api/src/fees/rules/index.ts`: `applyEarningsRules(deps, now)` returning `RulesSummary`, called by `forwardCreatorShares` in `apps/api/src/fees/forward.ts`.
- `apps/api/src/fees/rules/types.ts`: `RuleDeps`, `Skipped`, `isSkipped`, `BuybackPlan`, `BuybackOutcome`.
- `apps/api/src/fees/rules/holders.ts`: `openDividendRound(deps, pot, amount, now)`.
- `apps/api/src/fees/rules/burn.ts`: `planBurn(deps, pot, amount)`, `decodeBurnRun`; the buy itself is the coin's venue's since #21 (`Venue.planExactBuy`, LaunchLab's in `apps/api/src/venues/launchlab/market.ts`).
- `apps/api/src/fees/rules/liquidity.ts`: `planLiquidityAdd`, `decodeLiquidityRun`, `registerFeeKey`, each asking the coin's venue since #21; the plan, `lookupTableWaits` and the read-back are LaunchLab's in `apps/api/src/venues/launchlab/liquidity.ts`, and `transactionBytes` is `apps/api/src/transactions.ts`.
- `apps/api/src/fees/rules/buyback.ts`: `sendBuyback`, `settleBuyback`, `settlePendingBuybacks`, `quoteSpent`.
- `apps/api/src/fees/held.ts`: `revenueHeld`.
- `packages/chain/src/liquidity.ts`: `planLiquidityAddition`, `liquidityAddInstructions`, `liquidityCoinAccount`, `liquidityLookupAddresses`, `decodeLiquidityAddition`.
- The choice: `LaunchModeFields.earningsDestination` in `packages/contract/src/launchModes.ts`; `checkLiquidityLaunch`, `resolveLaunchModes` and `saveDraft` in `apps/api/src/launch.ts`; the prepare handler in `apps/api/src/index.ts`; the copy to the Launch in `apps/api/src/indexer.ts`.
- The payer of earnings rounds: `apps/api/src/rewards/engine.ts` and `apps/api/src/rewards/snapshot.ts`.
- Endpoints: `GET /v1/launches/:mint/earnings` and `GET /v1/creators/:address/earnings` in `apps/api/src/routes/creatorEarnings.ts`; `earningsDestination` on the Launch in `apps/api/src/routes/launches.ts`.
- Contract types: `CoinEarnings`, `CreatorBuyback` in `packages/contract/src/creatorEarnings.ts`; `CreatorEarningsDestination` in `packages/contract/src/launchModes.ts`.
- Tables: `launches.earnings_destination`, `launch_drafts.earnings_destination`, `creator_buybacks`, `reward_rounds.source`, `reward_payouts`, `fee_keys`, `ledger_entries` (migration `packages/db/migrations/0027_earnings_destination.sql`).
- Web: `EarningsChoice` in `apps/web/src/components/LaunchOptions.tsx`, the summary row in `apps/web/src/components/LaunchForm.tsx`, every Destination word in `apps/web/src/lib/earnings.ts`, `apps/web/src/components/EarningsCard.tsx`, the About row in `apps/web/src/components/CoinFacts.tsx`, the pills in `apps/web/src/components/CreatorDashboard.tsx`, the Ledger's wording in `apps/web/src/components/LedgerList.tsx`.
- EVM: `apps/api/src/evm/launch.ts` (the choice), `apps/api/src/chains/evm/keeper.ts` (`applyEarnings`), `apps/api/src/chains/evm/books.ts` (the Ledger), `contracts/src/destinations/EarningsDestination.sol`, `contracts/src/destinations/HoldersDestination.sol`, `contracts/src/destinations/BurnDestination.sol`, `contracts/src/destinations/LiquidityDestination.sol`, and the EVM form `apps/web/src/components/EvmLaunchOptions.tsx`.

## What guards it

The choice, `tests/backend/src/creator-destination.test.ts`:

- Each of `holders`, `burn`, `liquidity` is prepared, kept by a field-less retry, shown on the Launch after indexing, and its earnings endpoint starts at zero: "is fixed at launch as %s: prepared, kept by a retry and shown on the Launch".
- No choice means `wallet` with `applied`, `waiting` and `minLamports` null; an unknown Destination is 400; a bad mint is 400 and an unknown one 404: "pays the wallet when nothing was chosen, and refuses a destination it does not know".
- A Reward Launch may choose `burn`: "goes with any launch type: a Reward Launch may point its Creator's earnings at a rule too".
- One Creator with a wallet coin and a liquidity coin: `toRule` and `pending` are told apart from the first trade, one forward pays the wallet coin's share alone, the rule coin's share waits in its pot with `waitsForGraduation` true, and a second run pays nothing twice: "splits one Creator's earnings by coin: the wallet's coin is forwarded, the rule's coin keeps a pot of its own".
- A Liquidity Launch refuses `earningsDestination` `holders` with 400: `tests/backend/src/liquidity-launch.test.ts`, "is a launch type of its own: a tax with no payout asset, burn, liquidity share or holders' earnings, with any Quote Asset".

Holders, `tests/backend/src/earnings-holders.test.ts`:

- Nothing is in the pot before collection; the forward opens one round with each payout pro rata to the holding at the snapshot; a wallet under the minimum holding is left out; a second collection waits while the round is paying ("earnings round ... is still paying"); the Reward Engine pays in plain SOL across two transactions, each one `holder_dividend` Ledger entry; the payout to a wallet with no SOL is returned to the pot; the Creator's wallet gets nothing and has no forwards; the next round pays what is left, the late buyer included; idle runs pay nobody twice: "pays the Creator's share to the holders pro rata in SOL, round by round, each payout transaction on the Ledger, and the Creator's wallet nothing".
- A pot under the minimum opens no round, then is paid whole: "lets a pot under the minimum wait, and pays it whole once it has grown past it".
- A USDC coin pays in USDC into each holder's own account, opened for a wallet with none, in one transaction and one Ledger entry: "pays the holders in USDC, into each one's own account, opened for a wallet that has none".
- A Reward Launch with `holders`: the tax round and the earnings round have separate pots in the same asset, pay side by side, only the dividend is on the Ledger, and with no holder left the run skips with "no wallet holds enough of the coin to be paid": "keeps the tax and the earnings in separate pots, each with rounds of its own, paying side by side".

Burn, `tests/backend/src/earnings-burn.test.ts`:

- LaunchLab's exact-out buy takes and delivers exactly what `quoteBuyExactOut` says for five pairings, and one unit under is refused (6004): "takes and delivers exactly what the math says, to the unit: %s".
- Asked for more than the curve has, the program fills short instead of failing: "gives what is left when asked for more than the curve has, which is why a burn never trusts the number it asked for".
- On the curve: nothing before collection; one buyback spends at most the pot and at least 98% of it, the supply falls by exactly what was burned, two `creator_burn` entries are written (Quote Asset to the curve, coins to the burn address), the buy is listed as the operations wallet's trade, the wallet has no account of the coin, the Creator gets nothing, the remainder under the minimum waits, and the buyback's own Platform Fee comes back to the pot: "buys the coin on its curve with the Creator's collected share and burns it, pays the wallet nothing, and compounds".
- USDC and a transfer-fee Quote Asset: "buys on the curve with the Quote Asset the wallet holds for the coin: %s".
- While `graduating` the run skips with "Raydium is moving the coin to its pool"; after migration the Graduation Fee comes out of the pot first, the buy is in the pool, and coins someone else put in the wallet's own account are untouched: "waits while Raydium moves the coin to its pool, then buys in the pool: %s".
- A Reward Launch's coin is burned on both venues, the buy's own tax goes to the mint, and the harvested tax in the wallet's account is unchanged: "burns a Reward Launch's coin, on the curve and in the pool, without touching the Reward Tax harvested for its holders".

Liquidity, `tests/backend/src/earnings-liquidity.test.ts`:

- Before Graduation the run skips with "waits for Graduation", nothing is forwarded and nothing is bought on the curve: "keeps the share waiting in its pot before Graduation, and forwards none of it to the Creator".
- After Graduation the Graduation Fee is withheld first; one transaction changes the pool, the rule's account and the lock exactly as `planLiquidityAddition` says; about half buys; the Fee Key's NFT is in the operations wallet and no LP token is; two `creator_liquidity` entries; the buy is a listed trade; the transaction is 1,195 bytes: "adds the pot to the pool as locked liquidity once the coin has graduated, in one transaction, exactly as planned from the pool".
- A pot under `minLamports` sends nothing and counts as below the minimum: "leaves a pot worth less than a position's minimum to wait".
- Leftover coins go into the next addition, which backs more LP tokens than it would without them: "puts the coins the first addition left into the next one".
- Each position's fees are collected under its own Fee Key as `fee_key` revenue, and the rule's own coins stay where they were: "has the Fee Collector collect the fees of the pool's positions, each under its own Fee Key".
- The rule keeps adding until the pot is under the minimum: "goes on adding whenever the pot is worth a position again, and stops once it is not".
- A Reward Launch's coin (1,226 bytes) and a transfer-fee Quote Asset (with SOL sent to the rule's address beforehand): "adds a Reward Launch's coin, whose Reward Tax is withheld on the way out of the pool and paid on top on the way in" and "adds to a pool whose Quote Asset has a transfer fee of its own, paid on top of both the buy and the deposit".
- A lookup table without the three addresses is extended by the rule, and the addition lands on a later run: "is extended by the rule itself, and the addition then lands on a later run".

UI, `tests/ui/src/earnings.spec.ts`:

- The form offers four radios with "Your wallet" checked, the summary's "You earn" row names each choice in words with no "%", the launch is prepared with `holders`, and the coin page's About row and card say where the earnings go and that no program enforces it: "a Creator points a coin's earnings at its holders on the launch form, and the coin's page says where they go".
- A liquidity coin's share waits, its card says "Waiting for the pool", a wallet coin has no card, and `/creator` shows the pill and "To holders, burns or liquidity": "a coin pointed at liquidity keeps its earnings waiting for its pool, and its Creator's page says where each coin's earnings go".
- A holders coin's round is paid, listed, and its round page, the holder's rewards and the Ledger name the Creator's earnings: "a coin's earnings are paid to its holders in a round, and the round's page says where its pot came from".
- A burn coin's buyback is listed with its transaction, and the Ledger shows both halves: "a coin's earnings buy it back on its curve and burn it, each buyback with its transaction".
- The form drops "Your holders" for a Liquidity Launch: `tests/ui/src/liquidityLaunch.spec.ts`, "a Creator launches a Liquidity Launch on the form, which sends its tax alone, and the coin's page says the tax goes to the pool".
- Pixel baselines: `tests/ui/src/visual.spec.ts`, the four "Creator earnings card of ..." tests and "launch form with the Creator's earnings pointed at liquidity".

Not tested:

- A coin launched without the API (no draft) paying the wallet: not found in the files read for this record.
- The liquidity minimum as a figure separate from the forward's minimum: on the test stack both are 100,000 lamports, so the test cannot tell them apart.
- A pot in a token that the operations wallet does not hold as revenue (the rule's "holds only ... as revenue" problem): not tested for a rule (it is for a forward).
- A buyback left `sending` by one run and settled by the next, the "an earlier buyback may still land" skip, and a failed or expired buyback freeing its budget: not tested in the backend files; the UI test only allows for a second run.
- The burn's skips for a paused pool and a pool not yet open, and the liquidity rule's "the pool is paused": not tested.
- The plan-over-pot guard ("the plan may spend ... more than the ... in the pot"): not tested.
- The database check that a Liquidity Launch's row never carries `holders`: not tested directly.
- The EVM Destinations in the backend suite were not read for this record (`tests/backend/src/evm-jobs.test.ts` is named for them in `docs/agents/code-map.md`).

On Meteora (#12), `tests/backend/src/meteora-earnings.test.ts`: a coin of each Destination accrues its pot from its Creator's share of what was collected on it, a `burn` coin's buyback burns what it bought on the curve, a buyback left `sending` is settled by the next run, and one that failed or expired frees its budget.
On Meteora (#15), `tests/backend/src/meteora-liquidity.test.ts`: a `liquidity` coin's pot waits for Graduation, then adds to the coin's one locked position on a pool paired with SOL and on one paired with USDC, and waits while its Quote Asset has no price.

## How to change it

Changing a minimum: `CREATOR_FORWARD_MIN_LAMPORTS` moves the forward, every rule and the EVM Keeper's default together; `LIQUIDITY_ADD_MIN_LAMPORTS` moves only additions.
Both are wrangler vars read at the next deploy, and the coin's card shows the larger one from the API.
A smaller liquidity minimum means more locked positions, each with rent the platform pays and a collection of its own, 25 looked at per Fee Collector run.

Changing the burn's slippage: `SLIPPAGE_BPS` in `apps/api/src/fees/rules/burn.ts`; the backend test asserts a buyback spends at least 98% of the pot, so it moves with it.

Changing the liquidity slippage or slack: the two constants in `packages/chain/src/liquidity.ts` are shared with the Reward Liquidity and the budgets' liquidity additions, so all three change together.

Adding a Destination:

1. Add it to `EARNINGS_DESTINATIONS`, to both `earnings_destination` enums in `packages/db/src/schema.ts`, and generate a migration.
2. Add a module under the rules folder that returns a `BuybackPlan` or opens a round, and a branch in `applyEarningsRules`.
3. Extend `rulePots` so what the rule applies counts against the pot, or the same share is applied twice.
4. If money leaves under a new Ledger kind, add it to `CREATOR_PAID_KINDS`, or the sweep and `revenueHeld` will count it as still held.
5. Add its words to `apps/web/src/lib/earnings.ts` and its row appears on the form (which maps over `EARNINGS_DESTINATIONS`).
6. On EVM it is a contract and a `destinations` entry per deployment.

Removing a Destination from the form: filter it in `EarningsChoice` and refuse it in prepare; coins already launched with it keep it and their rule must keep running.

Switching the rules off: there is no switch.
Removing the `applyEarningsRules` call leaves every rule coin's share waiting in its pot in the operations wallet, where the sweep leaves it.

What depends on it: the Creator Forward (`walletOnly`), the Graduation Fee (taken from a rule coin's pot), the Reward Engine (pays earnings rounds, `apps/api/src/rewards/checks.ts` includes `holders` coins in Holding Checks), the Fee Collector (collects the new positions' Fee Keys), the board's holder count and Bundle Radar (leave the operations wallet's buyback trades out), the Burn's and the Flywheel's liquidity additions and the Reward Liquidity (reuse the liquidity transaction).

What cannot be changed: a launched coin's Destination, a `creator_buybacks` row that landed, a round's payouts once written, a Ledger entry, coins burned, and a locked position (it can never be withdrawn; only its fees are collected).

Hazards from the traps:

- A rule runs for every coin on the stack whenever any backend file runs the Creator Forward, so a test file that launches a rule coin must leave its pot under the minimum when it ends (`docs/agents/traps/backend-tests.md`).
- A liquidity addition is up to 1,226 bytes and only fits through the Platform Lookup Table; a v0 transaction through a table is dropped until the table's last extension is rooted (`docs/agents/traps/chain.md`).
- A liquidity addition's compute limit was raised to 400,000 units by stoker#282 (`docs/agents/traps/chain.md`).
- A migrated pool opens one second after migration by the chain's clock; check `Pool.chainTime` against `openTime`, never the wall clock (`docs/agents/traps/chain.md`).
- A locked position whose fees are under one unit makes the pool refuse the collection with CPMM 6006, read as nothing to collect yet (`docs/agents/traps/backend-tests.md`).
- A buyback is a trade by the operations wallet and must stay out of holder counts (`docs/agents/traps/backend-tests.md`).
- On EVM a Destination's payment was once booked whole to the oldest coin through a correlated subquery (stoker#315, `docs/agents/traps/api-jobs.md`).

### Repeated figures (hazards)

- The four Destinations: `EARNINGS_DESTINATIONS` in `packages/contract/src/launchModes.ts`; `earningsDestination` in `launches` and in `launchDrafts` in `packages/db/src/schema.ts` (`enum: ["wallet", "holders", "burn", "liquidity"]`); the literal `'wallet'` in `paysWallet` and, as `"wallet"`, in `rulePots` in `apps/api/src/fees/creatorShares.ts`; `["holders", "burn", "liquidity"]` in `withRule` in `keepChain` in `apps/api/src/chains/evm/keeper.ts`; the records keyed by Destination in `apps/web/src/lib/earnings.ts` (`DESTINATION_NAMES`, `DESTINATION_SUMMARY`, `DESTINATION_TAGS` and `DESTINATION_APPLIED`); the refusal text "Choose your wallet, a burn or liquidity." in `checkLiquidityLaunch` in `apps/api/src/launch.ts`.
- 1% slippage and slack: `const SLIPPAGE_BPS = 100;` in `apps/api/src/fees/rules/burn.ts`; `LIQUIDITY_BUY_SLIPPAGE_BPS = 100` and `LIQUIDITY_DEPOSIT_SLACK_BPS = 100` in `packages/chain/src/liquidity.ts`; the test bound `(coin.waiting * 98n) / 100n` in `buyback` in `tests/backend/src/earnings-burn.test.ts`; "a 1% slippage allowance" in `docs/adr/0011-creator-earnings-destination.md`.
- 64 slots: `const LOOKUP_SETTLE_SLOTS = 64;` in `apps/api/src/venues/launchlab/liquidity.ts` and `lastExtendedSlot + 64` in `tests/backend/src/earnings-liquidity.test.ts`, "is extended by the rule itself, and the addition then lands on a later run".
- 0.25 SOL: `LIQUIDITY_ADD_MIN_DEFAULT_LAMPORTS` in `apps/api/src/env.ts`, `LIQUIDITY_ADD_MIN_LAMPORTS` in the top-level `vars` of `apps/api/wrangler.jsonc` (and in the `devnet` block's `vars` for devnet's 0.005), `LIQUIDITY_ADD_MIN_LAMPORTS` in `startStack` in `tools/stack/src/index.ts` (the test stack's own 0.0001), `docs/runbooks/mainnet.md`, under "5. The API Worker: production configuration checklist" (the row `LIQUIDITY_ADD_MIN_LAMPORTS`), `docs/agents/settled.md` and `docs/adr/0011-creator-earnings-destination.md` ("0.25 SOL on mainnet").
- Ten listed: `const EARNINGS_LIST = 10;` in `apps/api/src/routes/creatorEarnings.ts` and the words "the latest ten" in the comments on `rounds` and `buybacks` in `CoinEarnings` in `packages/contract/src/creatorEarnings.ts`.
- Transaction sizes asserted to the byte: `tests/backend/src/earnings-liquidity.test.ts`, "adds the pot to the pool as locked liquidity once the coin has graduated, in one transaction, exactly as planned from the pool" (1195), "puts the coins the first addition left into the next one" (1065), "adds a Reward Launch's coin, whose Reward Tax is withheld on the way out of the pool and paid on top on the way in" (1226) and "adds to a pool whose Quote Asset has a transfer fee of its own, paid on top of both the buy and the deposit" (1156), and "1,226 bytes" in `docs/agents/traps/backend-tests.md`.
- 25 positions a run: `FEE_KEY_POSITIONS_PER_RUN` in `apps/api/src/venues/launchlab/fees.ts` and `docs/agents/traps/backend-tests.md`.
- The Ledger kinds: `CREATOR_PAID_KINDS` in `apps/api/src/fees/creatorShares.ts` beside `LEDGER_KIND` in `apps/api/src/fees/rules/buyback.ts` (`{ burn: "creator_burn", liquidity: "creator_liquidity" }`) and `kind: "holder_dividend"` in `markPaid` in `apps/api/src/rewards/engine.ts`.
- "about once an hour" on the card: `NOT_YET` and `EarningsCard` ("The platform collects its fees about once an hour") in `apps/web/src/components/EarningsCard.tsx`, against the cron in the top-level `triggers` of `apps/api/wrangler.jsonc`.
- The Liquidity Launch refusal is written three times: `checkLiquidityLaunch` in `apps/api/src/launch.ts` (API), `EarningsChoice` and `setLiquidityTax` in `apps/web/src/components/LaunchOptions.tsx` (form), `launches_tax_kind` and `launch_drafts_tax_kind` in `packages/db/src/schema.ts` (database check).

### Docs and copy that disagree with the code

This record changed none of them, and each is named on issue #23 of this repository.

- `docs/adr/0011-creator-earnings-destination.md`, under "The decision" in the item "**Holders**", says holders are paid "pro rata", and the comment above `EARNINGS_DESTINATIONS` in `packages/contract/src/launchModes.ts` did; since ADR 0022 a round pays by Weighted Holding, which is pro rata only while no Holding Weight steps are in force.
  Corrected on 2026-12-10 (issue #53 of this repository): the comment in place, the ADR by a dated note under its status that names ADR 0022's amendment.

## History

- 2026-10-25: the owner pulled stoker#113 forward (wallet, holder dividend, buyback and burn, after PonsVault); a first draft sat on the unmerged stoker#116 (per ADR 0011).
- 2026-11-09: the owner added the liquidity Destination (stoker#184, locked liquidity with the Fee Key).
- 2026-11-10: stoker#193 (for stoker#113 and stoker#184, merged as 5960fa3a), ADR 0011, migration `0027`: the four Destinations, `rulePots`, the rules folder, `creator_buybacks`, the earnings endpoint and card; the "Holder rewards, Coming soon" launch type removed.
- 2026-11-12: ADR 0022 (stoker#199): Reward Rounds, earnings rounds included, pay by Weighted Holding.
- 2026-11-14: stoker#206 (stoker#184's other half, commit 594155ee): the Burn's and the Flywheel's budgets reuse the liquidity transaction.
- 2026-11-16: stoker#217 (for stoker#214, commit 2ae033be): the Reward Liquidity reuses `liquidityCoinAccount` with a keeper of its own.
- Stoke Launch (stoker#215): a Liquidity Launch refuses `holders`; its PR number was not found in `docs/agents/history.md`.
- 2026-11-25: stoker#272 (for stoker#252): rule pots scoped to Solana.
- 2026-11-27: stoker#278 (for stoker#248, commit b6fdfc3): the EVM Destination contracts.
- 2026-11-28: stoker#293 (for stoker#254): the Keeper applies a Destination's earnings.
- stoker#282: compute limits raised, a liquidity addition to 400,000 units (`docs/agents/traps/chain.md`); the PR's own number was not found there either.
- 2026-12-02: stoker#314 (for stoker#257): all four Destinations on the EVM form.
- 2026-12-04: stoker#319 (for stoker#315, commit a65bb6a): an EVM Destination's payment split by coin correctly.
- 2026-12-10: this record written for issue #23 of this repository, from the code as copied at 2a3ec870: Solana on LaunchLab and CPMM, nothing of it moved to Meteora yet.
- 2026-12-10, #21: a Destination's buy and its liquidity addition are planned by the coin's venue (`docs/features/venue-seam.md`); every rule, pot and record is unchanged.
- 2026-12-10, #12: pots on Meteora, and the burn rule's exact buy on DBC and DAMM v2; the liquidity rule waits for #15.
- 2026-12-10, #15: the liquidity rule on Meteora adds to the coin's one locked position (`docs/features/locked-liquidity-meteora.md`); on every venue a `liquidity` pot with no price of its Quote Asset waits.
