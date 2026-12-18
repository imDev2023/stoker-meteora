# Reward Rounds pay in the coin or the Quote Asset from the operations wallet; Burn and Flywheel budgets come from the Ledger

Status: implemented on the local chain (#17, #18); amended on 2026-10-03 by the owner's decision in #43 (the Payout Asset, below), on 2026-11-13 by #183 (the Reward Burn, below), on 2026-11-15 by #214 (the Reward Liquidity, below), and on 2026-11-16 by #215 (the Liquidity Launch, shown as a Stoke Launch, below).

Note (2026-12-17, issue #17 of `imDev2023/stoker-meteora`): "The buy is always in the coin's own graduated pool" is LaunchLab's rule.
On Meteora (ADR 0031) the Burn's buy is DBC's own exact-out swap on the coin's curve before Graduation and DAMM v2's in its pool after, as that issue asks, so the Platform Token is bought and burned from its launch on; the coin's own market, an exact number of coins, the 1% allowance and the burn in the same transaction all stand.
The Flywheel's rule is unchanged, graduated coins alone, so only the Burn ever buys on a curve.
Since the same issue every buy and every liquidity addition of the two budgets is written to `job_transactions` before it is sent and settled by the next run (issue #31), as the other jobs' transactions are.
The record is `docs/features/burn-and-flywheel.md`.
Note (2026-12-18, issue #19 of `imDev2023/stoker-meteora`): Meteora is the only venue (ADR 0031), and the decisions below stand on it.
A coin's tax is final from its launch, with no authority to give up: the `reward-tax-lock` job only reads the mint and records it.
Every liquidity addition joins the coin's one locked position, so where the text says an addition opens a position, locks LP tokens or mints a Fee Key, read that it adds to that position and locks what it added; the position's fees are the coin's `pool_fee` revenue, which its Creator shares, and there is no `fee_key` revenue.
Where the text names a curve rule or the PlatformConfig, read the launch config.

A Reward Launch's coin is a Token-2022 mint whose transfer fee is the Reward Tax.
LaunchLab's own authority holds the fee-config authority until Graduation, and the migration hands it to the PlatformConfig's fee-extension authority, our operations wallet, which gives it up for good in the next minute (the `reward-tax-lock` job), so nobody can ever change a coin's tax.
The withdraw-withheld authority is the operations wallet from the launch, so the Reward Engine can harvest the tax at any time: it harvests withheld tax from the coin's accounts to the mint, withdraws it to the operations wallet's account of the coin, and once that holds the rules' threshold opens a Reward Round.
A round snapshots every wallet holding at least the rules' minimum (program-owned accounts such as the curve's and pool's vaults, and the operations wallet, never count; the treasury counts like any other holder, an owner decision of 2026-10-04 that stands unless the community asks for it to be excluded, and then changes as an announced rule change), writes every payout before paying any, and pays holders in the coin itself with `transfer_checked`, a few per transaction, marking each payout as sent with its transaction before it goes out.
(That is a coin-payout Reward Launch; the amendment below adds the other Payout Asset.)
A run that dies mid-round leaves nothing the next run could pay twice: sent payouts are settled by their signature, expired ones go back to unpaid.
The rules are versioned and public; a new version takes effect no sooner than a lead time (a day on mainnet) after it is announced, and a round follows the version in force at its snapshot.

Burn and Flywheel budgets are shares of revenue as the Ledger records it: every Platform Fee, pool fee and Fee Key collection valued in SOL at the Quote Registry's latest prices, less what earlier runs spent, which the Ledger also records (kinds `burn` and `flywheel`, two entries per transaction: the SOL spent and the coins destroyed).
Each buy is an exact-output swap for what the budget buys at the current price less a 1% slippage allowance, followed by a burn of exactly that many coins in the same transaction, so a buy never spends more than its budget and the wallet never keeps any of the coin.
The buy is always in the coin's own graduated pool. A coin paired with a Quote Asset other than SOL takes one more step in the same transaction (#64): the SOL route swaps the budget into that Quote Asset first, and the pool then sells the coins for no more than the least the route delivers; what the route delivers beyond that stays in the operations wallet as the Quote Asset, outside the Ledger's revenue.
The Fee Collector's sweep leaves the unspent budgets in the operations wallet on top of its float.
The Platform Token is named by the operator (`PUT /v1/operator/platform-token`) once Launch #1 has landed; until then the Burn is idle.
The Flywheel rule is the top N graduated Launches by 24-hour trading volume valued in SOL, each bought with an equal share; a coin without a SOL route (paired with something else, and off Jupiter) is skipped and its share waits.

## Considered Options

- Paying Holder Rewards through a queue of per-holder jobs (Cloudflare Queues) with Durable Object locks: more moving parts than a resumable table of payouts and the job lease the other jobs already use; the table gives the same guarantee and is easier to read back.
- Selling the collected tax and paying holders in SOL as the only model: rejected by the PRD; holders complained about exactly that at StonkFun.
  The amendment below lets the Creator choose it per Launch, with the selling bounded and published, because the demand for "hold a meme, earn a stock" is the main reason people hold reward coins there (`research/social/x-gap-analysis.md` (private repo `imDev2023/Stoker-Markets-research`), gap 1).
- Burning from a fixed percentage of each Fee Collector run rather than from the Ledger: a run that fails half way, or revenue collected while the burn is idle, would be lost or double counted; the Ledger makes the shares exact and reproducible.
- Exact-input buys: the burn instruction needs to know how many coins to burn, and leaving dust in the wallet breaks the "never keeps any" property.

## Consequences

- Reward Round payouts withhold the Reward Tax again on the way to the holder, as any transfer does; a payout of 100 coins on a 5% coin lands as 95.
- The operations wallet pays every payout's network fee and the rent of new coin accounts for holders who moved coins elsewhere; the rules' minimum holding keeps that bounded.
- Revenue in Quote Assets without a price counts for nothing in the budgets until the registry prices them; coins paid out by Fee Keys never count.
- Prices move between runs, so the budget is what the share is worth at run time; the Ledger shows the SOL actually spent.
- A Reward Launch paired with a taxed Quote Asset, or bought with SOL through a route, meets two transfer fees; the quotes allow for both.

## Amendment (2026-10-03, #43): the Payout Asset

A Reward Launch fixes its Payout Asset at launch, and it can never change: the coin itself (everything above, unchanged), or the paired Quote Asset, as StonkFun pays NVDAx to the holders of a coin paired with NVDAx.
The choice is stored with the launch draft and copied to the Launch by the Indexer; no endpoint ever updates it, the retry of a launch rebuilds it unchanged, and a Reward Launch created on our PlatformConfig without our API (there is no draft) pays in the coin.
It is shown on the launch form, in the review, on the coin page and on every round page.

### Reward Sales

For a Quote Asset payout the Reward Engine turns the collected Reward Tax into the Quote Asset by selling it into the coin's own market, the curve before Graduation and the Raydium pool after it (nothing while Raydium is moving the coin), one slice per run, on the engine's schedule of one run every ten minutes.
A slice is bounded, and the bound is published with the rules:

- At most 0.5% of the coins the market holds against the Quote Asset (`REWARD_SALE_MAX_RESERVE_BPS`, 50): the curve's constant-product base reserve, or the pool's coin vault.
  On a constant-product market a sale of that size lowers the price by about 1%, so a slice is never the large, unpredictable sell holders complained about at StonkFun.
- One slice per coin per run, so at most 144 a day; what the slice does not sell waits for the next run.
- A sale is a sell like any other, server-built with a slippage limit of 1% under its quote (`REWARD_SALE_SLIPPAGE_BPS`, 100), so a sale that would fill worse fails whole and nothing is sold cheaply.
  It pays Raydium's fee, the Platform Fee and the Creator Fee like any sell, and the coin's own Reward Tax is withheld from the coins going in, back into the pot.

Every sale is written down with its signature before it is sent (`reward_sales`), settled by its signature on the next run if the run dies, recorded on the Ledger as two `reward_sale` entries (the coins sold out of the operations wallet into the market, and the Quote Asset received), and indexed as a trade of the coin, so the sale shows in the coin's trade history like anyone else's.
The pot a Quote Asset payout pays from is what the landed sales brought in, less every payout that was paid or is in flight; it is held in the operations wallet, and the Fee Collector's sweep leaves it behind (in SOL on top of the float and the Burn's budgets; in any other token the sweep only ever moves Ledger revenue).

### Rounds for either Payout Asset

The rules are the same for both, in coins: a wallet must hold at least the minimum holding at the snapshot, and a round opens once the threshold of tax has collected.
For a coin payout "collected" is the tax withdrawn to the operations wallet; for a Quote Asset payout it is the coins sold since the last round, since the pot's size in the Quote Asset says nothing about how much tax it came from.
A round records its Payout Asset and, for a Quote Asset payout, the coins that were sold for its pot; payouts are pro rata of the snapshot holdings as before, in the Payout Asset: SOL as plain SOL, any other Quote Asset into the holder's token account, opened by the operations wallet if need be.
A SOL payout under an account's rent-exempt minimum to a wallet that holds no SOL cannot land: such a payout is marked `returned`, its amount stays in the pot for the next round, and the round finishes without it rather than stalling every later round on one empty wallet.
The same rule holds for a token payout since 2026-12-10 (stoker-meteora #62, the owner's triage): a batch that cannot land is sent again one payout a transaction, and a payout that fails on its holder's own account (the account at the holder's address is another key's, its issuer froze it, it takes no transfer without a memo) is `returned` the same way, while a failure that is ours or the network's is tried again.
What a holder is told about a payout set aside, and whether a later round tries it again, is not decided.

### What holders are told

The launch form says, beside the Reward Tax, in which asset the tax is paid out, and the review repeats it before anything is signed.
The coin page states the Payout Asset in the coin's facts, and its Holder Rewards card shows, for a Quote Asset payout, the sale bounds above, the coins waiting to be sold, what has been sold and for how much, the pot for the next round, and each sale with its transaction.
Round pages show every amount in the Payout Asset, and the rewards page explains both models.

### Consequences of the amendment

- A Quote Asset payout sells into the coin's own chart; the bound makes each slice small and the schedule makes it predictable, and both are public.
- The sales pay trading fees, so holders of a Quote Asset payout receive less than the tax's face value, and the Creator and the platform earn from the sales as from any trade.
- A Reward Launch paired with a taxed Quote Asset loses that asset's transfer fee twice: on the sale's proceeds and again on each payout.
- A Quote Asset payout's first round waits for the sales to reach the threshold, which on a coin with little tax takes several runs.

## Amendment (2026-11-13, #183): the Reward Burn

From the owner's read of an outside critique of StonkFun's reward bot (point 2): a Quote Asset payout makes the Reward Engine the biggest standing seller of its coin, and the cheapest answer is to burn part of the tax instead of selling all of it.
A Reward Launch therefore fixes one more choice at launch, beside the Payout Asset and as unchangeable as the tax itself: the Reward Burn, the share of every harvested Reward Tax burned instead of paid out, none, a tenth, a quarter or half (`REWARD_BURN_SHARES`: 0, 1000, 2500 or 5000 basis points).
It is kept with the launch draft (`reward_burn_bps`), copied to the Launch by the Indexer, rebuilt unchanged by a retry and never updated; a Reward Launch made on our PlatformConfig without our API burns nothing, and a burn without a Reward Tax is refused at prepare.

### How a harvest is burned

The engine harvests the withheld tax to the mint as before, reads what the mint holds, and withdraws it to the operations wallet's account of the coin in a transaction that also burns the Reward Burn's share of what it read, rounded down.
The withdrawal and the burn land together or not at all, so the wallet never holds the burned share and nothing harvested is ever counted twice.
Tax harvested to the mint by anyone else between the read and the withdrawal goes to the holders whole.
The transaction is written to `job_transactions` before it is sent and settled by its signature: a run that dies leaves it for the next one, which records what landed, and while it may still land the coin's tax is not collected again.

Everything after the burn is unchanged and sees only what is left: a coin payout's round pays the kept share, and a Quote Asset payout's Reward Sales sell only the kept share, so the standing sell pressure falls by the burned share.

### The Ledger

Each landed burn is one `reward_burn` entry on the withdrawal's signature: the coins destroyed, from the operations wallet to the burn address (the system program's address), under the coin.
It is the holders' tax, so it is never revenue (revenue kinds are named positively), never a spending of any row of the Budget Table, and never one of the Burn's or the Flywheel's entries, which buy the Platform Token or a top Launch with the platform's own revenue.

### What holders are told

The launch form offers the steps beside the Reward Tax, and the launch summary, the coin's facts and its Holder Rewards card say the share in words ("a quarter of every reward"), the card with what has been burned so far and each burn's transaction.
The steps as percentages are on `/fees` with the other figures (owner, 2026-10-30).

### Consequences of the second amendment

- Holders of a coin with a Reward Burn receive less than the tax's face value by the burned share; the burned coins shrink the supply, which every holder keeps a larger share of.
- A Quote Asset payout with a Reward Burn sells less into its own chart, and its rounds take longer to reach the threshold, which counts coins sold.
- The burn costs one instruction in a transaction the engine sent anyway: no extra network fee.

## Amendment (2026-11-13, #184): a budget's buys can go to locked liquidity

From Stross's article on StonkFun (point 3), a burn gives a thin market the deflation that buy-side liquidity would give it, and liquidity also deepens the market and earns fees.
So the Burn's and the Flywheel's budgets each have a destination, an operator setting: `burn` (everything above, and the default) or `liquidity`.
The operator changes it with `PUT /v1/operator/budget-destinations`, kept as two `platform_settings` rows, and the run after the change follows it.
A destination says where a budget's buys go, never how big the budget is: the shares stay the Budget Table's, announced ahead (ADR 0019).

Pointed at `liquidity`, a run adds what the budget buys to the coin's own graduated pool in one transaction, the one a Creator's `liquidity` destination sends (ADR 0011): it buys the coin in the pool with about half of the SOL, deposits what it bought with the matching SOL for an exact number of LP tokens, and locks them for good with Raydium's lock program, which opens a position of its own and mints its Fee Key to the operations wallet.
The Fee Collector collects that position's fees as `fee_key` revenue, never shared, which enters the Platform Net whole.
An addition is only made once its budget is worth `LIQUIDITY_ADD_MIN_LAMPORTS` as well as the Burn's own minimum, since each one is a position with its own rent and its own collections; a smaller budget waits and grows.
Coins a deposit could not take stay in the rule's account of that coin, the one a Creator's additions to the same pool use, and go into the coin's next addition, whoever pays for it.

A landed addition is two Ledger entries, kind `burn_liquidity` or `flywheel_liquidity`: the SOL that went into the pool (what its SOL vault gained, the buy and the half paired with it), and the coins that went in, with the locked position as their destination.
The first is the budget's spending, counted against its row beside its burns; the position's rent and the network fee are the platform's, as for a Creator's addition.
The Fee Key is put on record as the addition lands, and the Fee Collector's search for the Fee Key a migration minted leaves these positions out, as it does a Creator's.
`GET /v1/burns` carries the destinations and the protocol-owned liquidity added so far (`liquidity`: the SOL, the additions, the pools and the latest additions with their positions and Fee Keys), and the Stats page shows it as its own figure beside the burns.

Liquidity is added only to a pool paired with SOL: a coin paired with another Quote Asset is skipped and its share waits, as a coin without a SOL route is.
The Burn's two-step buy does not carry over, because the route's swap and the addition, which alone takes up to 1,226 of a transaction's 1,232 bytes, do not fit one transaction, and in two the Quote Asset between them would sit in the operations wallet outside every budget.
The Platform Token is paired with SOL (the runbook, section 10), so only the Flywheel's picks paired with something else wait.

## Amendment (2026-11-15, #214): the Reward Liquidity

The owner, trying the Creator Lock on a local stack, asked whether a Reward Launch's tax could go into liquidity as well as being burned, and chose two rows on the launch form: a share burned and a share added to the coin's pool.
So a Reward Launch fixes a second share beside the Reward Burn, as unchangeable as it: the Reward Liquidity, the share of every harvested Reward Tax added to the coin's own pool as locked liquidity instead of paid out, in the same steps (`REWARD_LIQUIDITY_SHARES`: 0, 1000, 2500 or 5000 basis points).
The two together are at most half of every harvest (`REWARD_SHARES_MAX_BPS`, 5000), so holders always keep at least half of every reward; the launch form refuses a larger sum in its own words, and prepare and the launch quote refuse it with 400, as they refuse a share without a Reward Tax.
It is kept with the launch draft (`reward_liquidity_bps`), copied to the Launch by the Indexer, rebuilt unchanged by a retry and never updated; a Reward Launch made without our API keeps none, and both tables check the sum.

### How a harvest keeps the share

The share rides in the withdrawal's transaction with the Reward Burn: after the withdrawal (and the burn), it moves from the operations wallet's associated account of the coin, which holds the holders' pot, to the Reward Liquidity's own account, a token account the operations wallet owns at an address derived from it and the coin (`liquidityCoinAccount`, "reward", never the Creator Earnings rule's account of the same coin).
Every Token-2022 transfer withholds the coin's tax in the receiving account, so the same transaction withdraws what the move withheld straight back into that account, which only the withdraw authority can do: the kept share pays no tax for being kept apart, and pays the tax once, as every trade does, when it goes into the pool.
Nothing else holds it, so its balance is the share waiting, read from the chain, and no table records it.
The transaction is written down and settled as the Reward Burn's is, under `reward_split`, so a run that dies keeps no harvest twice, and while one may still land the coin's tax is not collected again.

Everything after it sees only what is left: a coin payout's round pays what remains after the burn and the share, and a Quote Asset payout's Reward Sales sell only that.

### How the share is added

Before Graduation the share waits, since the curve has no pool.
After it, once what is kept is worth `LIQUIDITY_ADD_MIN_LAMPORTS` at the pool's price (every addition is a locked position of its own), one transaction sells part of the kept coins in the pool for its Quote Asset (`swap_base_input`, at most 1% under its quote), deposits what is then on hand of each for an exact number of LP tokens, and locks them with Raydium's lock program, which mints the position's Fee Key to the operations wallet, exactly as a Creator's `liquidity` destination does (ADR 0011), with the same slack and the same Platform Lookup Table.
The deposit draws only on the Reward Liquidity's own two accounts, the coin account and a Quote Asset account opened by the first addition and kept, so what the deposit leaves of either, the slack and anything the sale brought in above its least, stays there for the next addition, and none of the holders' tax ever mixes with the platform's money.
Any Quote Asset works: the sale is in the coin's own pool, so no route is needed.
The addition is written down in `job_transactions` (`reward_liquidity`) before it is sent and settled by its signature, and while one may still land the coin adds nothing more; the coins it adds are its account's own, so no run can add them twice.
An addition that fails is a problem of the run, and never keeps the coin's round from being opened or paid.

### The Ledger

A landed addition is up to three `reward_liquidity` entries on its signature: the coins its sale took into the pool (index 0, to the pool), then the coins and the Quote Asset its deposit put in (indexes 1 and 2, to the locked position).
It is the holders' tax, so it is never revenue and never a spending of any row of the Budget Table; the position's rent and the network fee are the platform's, as for a Creator's addition.
The Fee Key is put on record as the addition lands, and the Fee Collector collects the position's fees as `fee_key` revenue from its next run (the second call the owner may overrule: the pool fees go to the platform's operations wallet through the Fee Key).
`GET /v1/launches/:mint/rewards` carries `liquidity`: the share, the coins and Quote Asset waiting, what every addition has added, and the latest additions with their positions.

### Consequences of the third amendment

- Holders of a coin with a Reward Liquidity receive less than the tax's face value by the share; the pool deepens with every addition, and the position's fees are the platform's.
- A Quote Asset payout with a Reward Liquidity sells less into its own chart through Reward Sales, though each addition sells part of its coins into the pool.
- The keep costs two instructions in a transaction the engine sent anyway; each addition costs a transaction and a locked position's rent, which the minimum keeps rare.

Note (2026-12-17, issue #15 of `imDev2023/stoker-meteora`): the minimum holds for a Quote Asset the Quote Registry has no price for too. The code had let any amount of an unpriced asset pass, so nothing kept such a coin's additions rare; what is kept now waits until the asset has a price, on LaunchLab and on Meteora alike (the owner's triage of issue #43).
On Meteora (ADR 0031) an addition joins the coin's one locked position and is locked in the same transaction, so it costs a transaction and no position's rent, and the position's fees are the pool's fees the Creator already has a share of.

## Amendment (2026-11-16, #215): the Liquidity Launch, shown as a Stoke Launch

The owner, after choosing the two rows of #214, asked for a launch type of its own "later": a coin whose whole tax deepens its own pool, with no holder rewards.
On 2026-11-16 the owner answered its three questions: the name was left to the main session, which picked Stoke Launch and Stoke Tax (every trade stokes the coin's own pool) and which the owner may overrule; the type has no burn share; and it is offered with whichever Quote Asset a coin can be paired with.
So there are three kinds of Launch: a standard coin with no tax, a Reward Launch whose Reward Tax pays its holders, and a Liquidity Launch whose tax is all added to the coin's own pool as locked liquidity and pays its holders nothing.

### What the kind is, and where the name lives

A Liquidity Launch's coin carries the same Token-2022 transfer fee as a Reward Launch's, 1% to 5%, fixed at launch and locked after Graduation by the same job, and launches under the same curve rules (rule group 1).
What differs is what the tax is for, so the kind is stored as that: `tax_kind` on `launch_drafts` and `launches`, `reward` or `liquidity`, null for a standard coin (migration `0034`), beside `reward_tax_bps`, which holds the tax's rate for either kind.
A Liquidity Launch has no Payout Asset, no Reward Burn and no Reward Liquidity share, so those three columns are null for it, as for a standard coin, and both tables check it; a coin with a tax made without our API has no draft and is a Reward Launch, as before.
The kind is kept with the draft, copied to the Launch by the Indexer, rebuilt unchanged by a retry and never updated: a coin's type never changes after launch.

The name may change, so identifiers, the contract, the database and the Ledger say `liquidity`, never `stoke`: the display name and its line live in one file of the web app (`apps/web/src/lib/liquidityLaunch.ts`) and one entry of `CONTEXT.md`.

### The contract

`liquidityTax` on `POST /v1/launches/prepare` and `GET /v1/launch-quote` (100 to 500 basis points) makes the coin a Liquidity Launch.
Both refuse it with 400, in words, together with `rewardTax` (a coin's tax pays its holders or deepens its pool, never both), `rewardBurn` or `rewardLiquidity` ("0" included), and prepare also with `rewardPayout` and with `earningsDestination` `holders`.
A launch carries `liquidityTax` (`{ bps, locked }`) beside `rewardTax`, which is null for it: a client that reads `rewardTax` to decide whether a coin pays its holders leaves a Liquidity Launch out without knowing the type exists.
`GET /v1/launches/:mint/liquidity-tax` answers what waits for the pool, from the chain, and what every addition has put into it, from the Ledger; `GET /v1/launches/:mint/rewards` answers 404 for a Liquidity Launch.

The Creator's earnings on a Liquidity Launch may go to the Creator's wallet, a burn or liquidity, but not to holders (the builder's call, for the owner to overrule): Holder Dividends are Reward Rounds, and a coin offered as paying its holders nothing should open none.

### How the tax reaches the pool

The Reward Engine gives a Liquidity Launch a turn of its own: it harvests the withheld tax to the mint and withdraws all the mint holds straight into the account the Reward Liquidity keeps a coin's share in (`liquidityCoinAccount`, "reward"), opening it first when it is not there yet.
A withdrawal is no transfer, so nothing is withheld on the way and #214's move and withdraw-back are not needed; and the tax never passes through the operations wallet's associated account of the coin, where pool fees collected in the coin wait for the sweep, so every coin of the harvest, whatever was harvested by the time the withdrawal lands, is the pool's, and none of it can be swept as revenue.
Withdrawing twice moves nothing twice, so the withdrawal needs no record of its own.

From that account on it is #214's addition unchanged: it waits before Graduation, and afterwards, once what is kept is worth `LIQUIDITY_ADD_MIN_LAMPORTS`, one transaction sells part of it in the coin's own pool, deposits the pair and locks the LP tokens, the Fee Key minted to the operations wallet, written to `job_transactions` (`reward_liquidity`) before it is sent, so a run that dies never adds the same coins twice.
The Ledger records it as #214's is recorded, up to three `reward_liquidity` entries on the addition's signature: never revenue and never a spending of the Budget Table.
A kind of its own was considered and left out: the entries are the same three movements to the same kind of position, and the coin's type is on the coin.

The engine never sells a Liquidity Launch's tax for a payout, never opens a Reward Round for it and never pays anyone from it, and the Holding Checks leave the coin out, since no round can ever weigh its holders.

### Consequences of the fourth amendment

- A buyer of a Liquidity Launch pays the tax on every transfer and is paid nothing from it; the site says so wherever the type is offered or shown, under its own name, so nobody buys it expecting Holder Rewards.
- The pool deepens with every addition and the liquidity is locked for good; the locked positions' fees go to the platform's operations wallet through their Fee Keys, as #214's do (the owner may overrule both together).
- Every addition sells part of the tax into the coin's own pool, as a Reward Liquidity addition does, and costs a transaction and a locked position's rent, which the minimum keeps rare.
- `reward_tax_bps` now names the tax's rate for either kind; renaming the column was left out, since every transfer-fee calculation reads it and none of them depends on the kind.
