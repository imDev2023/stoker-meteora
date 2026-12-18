# Reward Launch

- In one line: The launch type whose coin charges a Reward Tax on every transfer, fixed for good at launch and collected for its holders.
- Venue: DBC (a config with a transfer fee) and DAMM v2 (a Compounding pool)

This record holds the tax itself: its rates, how it is fixed, and how it is harvested.
What the harvested tax becomes is in the records of the [Payout Asset](payout-asset.md), the [Reward Burn](reward-burn.md), the [Reward Liquidity](reward-liquidity.md), [Reward Rounds](reward-rounds.md) and [Holding Weight](holding-weight.md).
An EVM coin's tax is its hook's (`docs/features/evm-chain-family.md`).

## What it does

- A Creator picks the Reward Launch on the launch form and one Reward Tax rate: 1%, 2%, 3%, 4% or 5%.
  Each rate is a step of the launch configs, a config of its own for each Quote Asset and Graduation Target, made by the operations wallet the first time a launch asks for it (`docs/features/config-registry.md`).
- The coin is a Token-2022 coin whose transfer fee is the tax, with its metadata in the mint.
  Every transfer withholds the step's share, rounded up to a whole raw unit, in the receiving account: a buy, a sell, a send between wallets, a Reward Round's payout.
- Nobody can change the tax, from the launch on.
  DBC creates the coin with no key as the authority over its transfer fee, so there is nothing for the platform to give up after Graduation.
  The every-minute job reads each new coin's mint and records the tax as final with the launch itself as the transaction that fixed it (`rewardTax.locked` on the coin's summary).
  It records nothing on the config's word alone: a mint that names a key raises the operator's `reward_tax_unlocked` alert, which ends once the chain says nobody can.
- The operations wallet is the coin's withdraw-withheld authority, as the config's fee claimer.
- A coin with a tax has no Creator Lock: DBC refuses the two together (`docs/features/creator-lock.md`).
- A buy, a sell and a First Buy are quoted in the wallet's own figures: what leaves it and what reaches it, the tax already counted, on the curve and in the graduated pool.
  A quote names the tax it withholds (`transferFees.base`) and the rate (`transferFeeBps.base`), and the slippage floor is held to what reaches the wallet.
  The launch summary and the coin's About row say the share of a First Buy that reached the wallet.
- The tax collects wherever a transfer of the coin arrived: holders' accounts on every buy and payout, the curve's own coin vault on every sell, and after Graduation the pool's coin vault, on every sell and on the coins Graduation itself moved in.
  Every ten minutes the Reward Engine harvests all of them to the mint, and withdraws what the mint holds to the operations wallet's associated account of the coin.
  It does neither while the coin's tax round is still paying, nor while an earlier withdrawal that burns or keeps a share may still land.
- The harvest and the withdrawal take the fewest transactions the chain allows.
  One instruction harvests any number of accounts and a transaction's size is what bounds it, so the withdrawal's own transaction carries the harvest of as many accounts as it still has room for, and only the accounts beyond that are harvested before it, a full transaction at a time.
  While the accounts fit, a coin's collection is one transaction, the Reward Burn and the Reward Liquidity's share included.
  A harvest only moves tax to the mint, which anyone may do, so a run that dies between two of these transactions has lost nothing.
- A Quote Asset payout's Reward Sale sells on the coin's curve while it sells and in its DAMM v2 pool after, one slice a run.
  The slice is at most 0.5% of the coins the market holds against the Quote Asset: the coin side of the curve's constant product at its price, and the pool's own coin reserve after Graduation.
  A curve also takes back no more than it has sold.
  Nothing is sold between the curve's last buy and the pool's opening.
- The Reward Burn burns its share in the withdrawal's own transaction: the harvest, the withdrawal and the burn are all Token-2022's.
- The coin graduates like any other, by the graduation watch as keeper (`docs/features/graduation.md`).
  Its pool is Compounding, which is all DBC allows a taxed coin, with none of the fee added to the pool's liquidity, so the fee stays claimable in the Quote Asset.
- What Meteora kept of the raise at Graduation is on record for every graduated coin, standard coins too: `graduation.venueKept` on the coin's summary, in raw units of its Quote Asset.
  It is the part of the Graduation Target that did not reach the pool: Meteora's 0.2% of the graduated liquidity and, on a taxed coin, the tax rate's share of the rest.
  The pool's coins pay the coin's own tax on the way in, so the pool takes that much less Quote Asset beside them, and DBC books what is left as its own.
- A coin with a tax launched on a tax-step config of ours without our API is a Reward Launch: it pays in the coin and burns and keeps nothing.
- A Stoke Launch uses the same tax-step config; a Reward Liquidity share is kept in its own account and added to the coin's one locked position after Graduation (`docs/features/locked-liquidity.md`).
- `GET /v1/launches/:mint/rewards` answers what waits: withheld in accounts, harvested to the mint, and collected in the operations wallet.

## The rule it follows

- ADR 0031 (`docs/adr/0031-solana-on-meteora-dbc-and-damm-v2.md`, owner, 2026-12-09), under "Taxed coins", "Fees" and "Configs".
- The owner's: a tax of 1% to 5%, a config each, fixed for good; the platform's wallet withdraws it; the pool is Compounding with `compounding_fee_bps` 0; no Creator Lock on a taxed coin; `/fees` says what Meteora keeps of a taxed coin's raise.
- The rates are the owner's: 1%, 3% and 5% at first, 2% and 4% added on 2026-11-07 (stoker#172).
- ADR 0006 and the settled verdicts on Rewards: Reward Rounds, the Payout Asset, the Reward Burn, Holding Weight and the treasury's eligibility work on the harvest.
- The settled rule on slippage, proven on the local chain: DBC and DAMM v2 hold a trade's floor to what reaches the wallet (`tests/backend/src/meteora-tracer.test.ts`, "is what reaches the wallet, a coin's tax already withheld: a floor one raw unit above it fails, and the figure itself lands").

Agent's calls of issue #14, made with the owner away, each the owner's to overrule:

- "The Ledger books it" is read as: the Ledger books the Reward Burn and the Reward Sale of a harvest, under their own kinds.
  A harvest that is paid out in the coin moves the holders' own money and writes nothing (ADR 0006).
- A Reward Sale's bound on a curve is 0.5% of the coin side of the curve's constant product.
- The tax is recorded as final at launch, with the launch's own signature, since that is when it became so.
- What Meteora kept is stored as the Quote Asset alone, read from the Graduation's own transaction.
  Meteora also keeps 0.2% of the pool's coins; the transaction tells that figure to a raw unit only, and it is not stored.

## Settings

| Setting | Where it is set | Value today | Who may change it |
|---|---|---|---|
| The tax steps a launch may ask for | `REWARD_TAX_RATES` in `packages/contract/src/launchModes.ts` | 100, 200, 300, 400, 500 basis points | The owner, by a deploy |
| The tax steps a config may carry | `REWARD_TAX_BPS` in `packages/chain/src/shape.ts`, which `buildConfig` in `packages/chain/src/meteora/config.ts` holds every config to | The same five | The owner, by a deploy; a new step is a new config per Quote Asset |
| Who withdraws the withheld tax | `withheldAuthority` in `buildConfig`, written into each config | The config's fee claimer, the operations wallet | Nobody, for a config made; a deploy, for new configs |
| Who may change a coin's tax | `migratedTransferFeeAuthorityOption` in `buildConfig`, written into each config | Nobody | Nobody, for a config made |
| The graduated pool's fee mode and compounding share | `buildConfig`, with `METEORA_FEES.compoundingBps` in `packages/chain/src/meteora/config.ts` | Compounding, 0 | Nobody, for a config made |
| How soon a tax is recorded as final | `CRONS.graduationWatch` in `apps/api/src/index.ts`, matching `triggers.crons` in `apps/api/wrangler.jsonc` | The next every-minute run after the launch | A deploy |
| How often the tax is harvested | `CRONS.rewardRounds` in `apps/api/src/index.ts`, matching `triggers.crons` in `apps/api/wrangler.jsonc` | Every ten minutes | A deploy |
| Accounts harvested per transaction | Measured, not set: `harvestFor` in `apps/api/src/rewards/engine.ts` fills each transaction to Solana's 1,232 bytes; `HARVEST_MOST` there is only where its search starts | 31 alone, 27 beside a withdrawal with its burn, fewer with a kept share | Solana |
| The most one Reward Sale sells, and its slippage | `REWARD_SALE_MAX_RESERVE_BPS` and `REWARD_SALE_SLIPPAGE_BPS` in `packages/contract/src/rewards.ts` | 50 and 100 basis points | The owner, by a deploy (`docs/features/payout-asset.md`) |
| What Meteora keeps of a graduated liquidity | DBC itself, `protocol_liquidity_migration_fee_bps` on each curve's account | 20 basis points | Meteora |
| One coin's cut at Graduation | `graduations.venue_kept`, written once by the Indexer | Per coin | Nobody |
| One coin's rate | The coin's config on chain; copied to `launches.reward_tax_bps` by the Indexer, and kept as `launch_drafts.reward_tax_bps` from prepare | Per coin | Nobody |

`reward_tax_bps` holds the rate of a Stoke Launch's tax too; `tax_kind` says which kind the coin is (see the [Stoke Launch](stoke-launch.md)).

## Where the code lives

The venue's part is in `apps/api/src/venues/meteora`, behind the venue seam (`docs/features/venue-seam.md`); the Reward Engine itself names no venue.

- `apps/api/src/venues/meteora/configs.ts`: `configOptions`, the one gate, turns a tax into a config's `taxBps`.
- `apps/api/src/venues/meteora/launch.ts`: `launchConfig` names the tax step's config, for a Reward Launch and a Stoke Launch alike; `prepareLaunch` builds the Token-2022 launch; `quoteFirstBuy` prices a First Buy with the tax.
- `apps/api/src/venues/meteora/market.ts`: `tradeMarket` quotes the tax on the curve and in the pool; `planSale` is a Reward Sale.
- `apps/api/src/venues/meteora/tax.ts`: `taxAuthority` reads who could still change a coin's tax, behind `Venue.taxAuthority`.
- `apps/api/src/venues/meteora/decode.ts`: `decode` reads the tax step from the registry's config and works out `venueKept` at a Graduation.
- `apps/api/src/venues/meteora/graduate.ts`: `graduate` signs a taxed coin's leftover as its receiver.
- `packages/chain/src/meteora/config.ts`: `buildConfig` and `readLaunchConfig`, the tax-step configs.
- `packages/chain/src/meteora/quotes.ts`: `quoteCurveTrade`, `quotePoolSwap` and `quoteFirstBuy`, each with what the tax withholds.
- `packages/chain/src/meteora/prices.ts`: `curveCoinReserve` and `curveCoinsSold`, a sale's two bounds on a curve.
- `packages/chain/src/meteora/decode.ts`: `curveSent` on a decoded Graduation, what left the curve's vaults for the pool.
- `packages/chain/src/transferFee.ts`: `withheldFee`, `grossForNet`, `readTransferFees` and `rewardTaxFee`, the arithmetic every quote uses.
- `apps/api/src/rewardTax.ts`: `lockRewardTaxes`, the `reward-tax-lock` job, which sends nothing.
- `apps/api/src/rewards/engine.ts`: `harvestFor`, `collectTax`, `collectLiquidityTax` and `taxWaiting`, the harvest and the withdrawal.
- `apps/api/src/rewards/holders.ts`: `readCoinAccounts`, every account of the coin with what is withheld in it.
- `apps/api/src/rewards/sales.ts`: `sellSlice` asks the venue's `planSale`.
- `apps/api/src/indexer.ts`: `indexGraduation` stores `venueKept`.
- `packages/db/src/schema.ts`: `venueKept` on `graduations`, by `packages/db/migrations/0043_graduation_venue_kept.sql`.
- `packages/contract/src/trades.ts`: `venueKept` on `Graduation`.
- `apps/api/src/routes/launches.ts`: the coin's summary carries it.
- `apps/api/src/launch.ts`: `taxChoice`, `resolveLaunchModes` and `saveDraft`; the API routes are `POST /v1/launches/prepare`, `GET /v1/launch-quote` (`apps/api/src/routes/launchModes.ts`) and `POST /v1/operator/jobs/reward-rounds`.
- `packages/contract/src/launchModes.ts`: the `rewardTax` field of prepare and of the launch quote, and the `RewardTax` a coin's summary carries.
- `packages/db/src/schema.ts`: `launches` and `launch_drafts`; migrations `packages/db/migrations/0008_reward_launch.sql` and `packages/db/migrations/0034_liquidity_launch.sql`.
- `apps/web/src/components/LaunchOptions.tsx`: the launch type and the rate on the form.
- `apps/web/src/lib/coinTax.ts`: a coin's rate and what reaches a wallet after it, for the coin's page.
- `apps/web/src/components/RewardsCard.tsx`: the coin page's Holder Rewards card.
- `apps/web/src/components/CoinFacts.tsx`: the tax as fixed since the launch, and what Meteora kept at Graduation.
- `apps/web/src/app/(terminal)/fees/page.tsx`: the offered rates as figures.

## What guards it

`tests/backend/src/meteora-reward.test.ts`, on an API of its own:

- "launches at %i bps on a config made on first use, and trades at the quote with the step's share withheld": each of the five steps; the config is the step's, a Token-2022 coin whose pool compounds; nobody holds the authority over the tax and the operations wallet withdraws it; a buy delivers the quoted coins with the step's share withheld on the wallet's account, a sell the quoted SOL with the step's share withheld on the curve's vault.
- "refuses a tax beside a Creator Lock and a rate that is no step, with no config made for either": both refusals, and no config made for either.
- "records the tax as final from the launch, on the chain's own word".
- "harvests the holders' accounts and the curve's vault in one transaction, burns its share there, and pays a round in the coin": the one transaction names all three accounts and leaves nothing withheld in them; the Reward Burn is in it and on the Ledger under its signature; the round pays the rest pro rata in the coin.
- "harvests more accounts than one transaction holds in the fewest that do, the withdrawal and its burn in the last": forty-one accounts, two transactions.
- "sells one bounded slice of the tax on the curve, books it on the Ledger and pays the holders in SOL".
- "graduates into a Compounding pool, with what Meteora kept of the raise on record as the curve's own account has it": `venueKept` equals the curve account's `protocol_migration_quote_fee_amount` and the part of the target the pool's vault did not receive; trades in the pool land at the quote with the tax withheld.
- "harvests the pool's vault with the curve's and the holders' in one transaction, and sells the next slice in the pool".
- "settles a withdrawal a run that died left in flight, and collects nothing of the coin meanwhile".
- "alerts the operator once while a coin's mint names someone who could change its tax, and ends the alert once the chain says nobody can".
- "takes a coin launched on our config without our API for a Reward Launch that pays in the coin and burns nothing".

Beside it:

- `tests/backend/src/meteora-tracer.test.ts`, "is graduated by one run of the graduation watch, into one locked position the platform's wallet holds": a standard coin's `venueKept` is 0.2% of its Graduation Target.
- `packages/chain/test/meteora/decode.test.ts`, "the taxed coin: a Compounding pool that received 193,611,999 lamports and the coins left after the tax": what left the curve's vaults on devnet, against the figures the curve's account booked.
- `packages/chain/test/meteora/prices.test.ts`, "holds a coin reserve against the Quote Asset that falls as it sells, and has sold what its vault has let go".
- `packages/chain/test/meteora/quotes.test.ts`, "a buy on the taxed coin's pool: the coins after the 3% tax": the tax a pool quote names.
- `packages/chain/test/meteora/config.test.ts`: every tax-step config against devnet's own answer.
- `tests/backend/src/reward-launch.test.ts`, "works on a Quote Asset other than SOL, with a first buy that allows for the tax" and "refuses a tax at any other rate".
- `tests/backend/src/reward-rounds.test.ts`, "pays every eligible holder their pro-rata share of the collected tax, in the coin itself", and "runs on its Cron Trigger too".
- `tests/ui/src/rewards.spec.ts`, "a Creator launches a Reward Launch paid in SOL, and the coin page says so".
- `tests/ui/src/taxedCoins.spec.ts`: the trade panel names the coins that reached or left the wallet, and "the About's First Buy on a Reward Launch is the share the launch summary promised".
- Measured on the Mac's local validator (`HARVEST_REPORT`, 2026-12-10): a harvest of 14 accounts alone used 6,371 compute units, so the 31 accounts one transaction can name stay far inside the 200,000 it gets.
- Not tested: a Reward Sale in a DAMM v2 pool that has not opened yet; the same answer is tested on a paused pool (`docs/features/payout-asset.md`).

## How to change it

- Add or remove a rate.
  The five rates are written in four places, and this is the hazard: `REWARD_TAX_RATES`, the `RewardTaxBps` union and `rewardTaxField`'s list of strings, all three in `packages/contract/src/launchModes.ts`, and `REWARD_TAX_BPS` in `packages/chain/src/shape.ts`.
  `LAUNCH_OPTIONS` in `packages/chain/src/meteora/config.ts` follows `REWARD_TAX_BPS`, and a new step is a new config per Quote Asset, made on first use.
  The EVM factory holds its own copy as a range, `taxBps` from 100 to 500 in steps of 100, in `contracts/src/StokerFactory.sol`.
  The rates are also said in words in `apps/web/src/app/(terminal)/api/reference.tsx` and in `apps/api/src/evm/launch.ts` ("A tax is 1% to 5% in whole percents.").
  Two tests carry the list by hand and fail on a change: `tests/ui/src/rewards.spec.ts` and `tests/backend/src/evm-launch.test.ts`.
  To stop offering a rate, take it out of the contract's three and leave `REWARD_TAX_BPS` alone: the registry reads the configs of coins already launched by it.
- Change who withdraws the tax, or let someone change it: both are written into a config when it is made, so only configs made after the deploy differ, at new addresses, and `readLaunchConfig` must read the new ones.
  A coin already launched keeps what its config said.
- Change a Reward Sale's bound or slippage: the two constants of `docs/features/payout-asset.md`; the measure a bound is taken of is `planSale` in `apps/api/src/venues/meteora/market.ts`.
- The rounding of the tax (up, to a whole unit) is Token-2022's and is written three times: `withheldFee` in `packages/chain/src/transferFee.ts`, `afterCoinTax` in `apps/web/src/lib/coinTax.ts` and `receivedAfterTax` in `apps/web/src/lib/creatorLock.ts`.
  The web cannot import the chain package (ADR 0003), which is why it has its own; the two in the web are one more than it needs.
  All three assume a tax with no cap per transfer, which is what `REWARD_TAX_MAXIMUM_FEE` in `packages/chain/src/transferFee.ts` says.
- Harvest more or less often: the cron is written in both `triggers.crons` lists of `apps/api/wrangler.jsonc` and again in `CRONS` in `apps/api/src/index.ts`, which compares the firing cron with its own string, so a change to one alone stops the job.
  The same ten-minute string also starts the EVM Keeper, the EVM Reward Engine and the mentions job, and `REWARD_ROUNDS_CRON` in `tools/stack/src/index.ts` is a copy the suites fire.
  The Reward Sale's "one slice per run" and the Holding Checks' 25 coins a run ride on the same schedule; the site's words follow it (`schedule` on `GET /v1/platform`).
- Store what Meteora keeps of the coins too: `curveSent.base` on the decoded Graduation tells it to a raw unit; a column beside `venue_kept` and a field beside `venueKept` would carry it.
- Switch the launch type off: take the Reward Launch out of the form's launch type rows in `apps/web/src/components/LaunchOptions.tsx` and refuse `rewardTax` in `taxChoice`; the engine keeps serving the coins that exist.
- What depends on it: the Payout Asset, the Reward Burn, the Reward Liquidity and Reward Rounds read the harvest; the Stoke Launch shares the rates, the configs and the job; every quote reads the coin's transfer fee; `/fees` states Meteora's cut of a taxed coin's raise.
- What cannot change: a launched coin's tax, its withdraw authority and its pool's fee mode; a config already made; what Meteora took at a Graduation.

## History

- 2026-09-28, PR stoker#34: Reward Launches at 1%, 3% and 5%, built on another venue (stoker#16, stoker#17).
- 2026-11-08, PR stoker#173: 2% and 4% added (owner, 2026-11-07, stoker#172).
- 2026-11-16, PR stoker#219: `tax_kind` beside `reward_tax_bps`, so the same tax can be a Stoke Launch's (stoker#215).
- 2026-11-17, PR stoker#225: a taxed coin's trade result and First Buy name the wallet's amounts (stoker#221).
- 2026-12-10, #14: rebuilt on Meteora, with the tax steps in the config registry, the tax fixed from the launch, `venueKept` with migration 0043, and the harvest in the fewest transactions the chain allows.
- 2026-12-17, #18: the coin's page links "launched with nobody able to change it" to the launch transaction and shows `graduation.venueKept` as an amount; the Fees page states Meteora's share of a taxed coin's raise.
- 2026-12-18, #19: this record and the one for Meteora became one; the job reads the mint and never gives an authority up.
