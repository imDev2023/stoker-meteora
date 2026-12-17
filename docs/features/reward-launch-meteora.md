# Reward Launch on Meteora

- In one line: A Reward Launch on Meteora: a Token-2022 coin on a tax-step config, its tax fixed at launch, harvested from holders and the venue's vaults, sold or paid by the Reward Engine.
- Venue: DBC (a config with a transfer fee) and DAMM v2 (a Compounding pool)

This record is the Reward Launch of a coin launched on Meteora: what the venue adds to the launch type.
A coin launched on LaunchLab keeps `docs/features/reward-launch.md` until LaunchLab leaves (issue #19).
What a harvested tax becomes is the same on both venues and stays in the records of the [Payout Asset](payout-asset.md), the [Reward Burn](reward-burn.md), [Reward Rounds](reward-rounds.md) and [Holding Weight](holding-weight.md).

## What it does

- A Creator picks a Reward Launch and one tax step: 1%, 2%, 3%, 4% or 5%.
  Each step is a config of its own for each Quote Asset and Graduation Target, made by the operations wallet the first time a launch asks for it (`docs/features/config-registry.md`).
- The coin is a Token-2022 coin whose transfer fee is the tax, with its metadata in the mint.
  Every transfer withholds the step's share, rounded up to a whole raw unit, in the receiving account.
- Nobody can change the tax, from the launch on.
  DBC creates the coin with no key as the authority over its transfer fee, so there is nothing for the platform to give up after Graduation, as there is on LaunchLab.
  The every-minute job reads each new coin's mint and records the tax as final with the launch itself as the transaction that fixed it (`rewardTax.locked` on the coin's summary).
  It records nothing on the config's word alone: a mint that names a key raises the operator's `reward_tax_unlocked` alert, which ends once the chain says nobody can.
- The operations wallet is the coin's withdraw-withheld authority, as the config's fee claimer.
- A coin with a tax has no Creator Lock: DBC refuses the two together (`docs/features/creator-lock-meteora.md`).
- A buy, a sell and a First Buy are quoted in the wallet's own figures: what leaves it and what reaches it, the tax already counted, on the curve and in the graduated pool.
  A quote names the tax it withholds (`transferFees.base`) and the rate (`transferFeeBps.base`), and the slippage floor is held to what reaches the wallet.
- The tax collects wherever a transfer of the coin arrived: holders' accounts on every buy and payout, the curve's own coin vault on every sell, and after Graduation the pool's coin vault, on every sell and on the coins Graduation itself moved in.
  The Reward Engine harvests all of them and withdraws the tax in the fewest transactions the chain allows: one, while the accounts fit it (see "Reward Launch", `docs/features/reward-launch.md`).
- A Quote Asset payout's Reward Sale sells on the coin's curve while it sells and in its DAMM v2 pool after, one slice a run.
  The slice is at most 0.5% of the coins the market holds against the Quote Asset: the coin side of the curve's constant product at its price, and the pool's own coin reserve after Graduation.
  A curve also takes back no more than it has sold.
  Nothing is sold between the curve's last buy and the pool's opening.
- The Reward Burn burns its share in the withdrawal's own transaction: Token-2022 allows it on every venue, so there is no case here where it cannot.
- The coin graduates like any other, by the graduation watch as keeper (`docs/features/meteora-api-venue.md`).
  Its pool is Compounding, which is all DBC allows a taxed coin, with none of the fee added to the pool's liquidity, so the fee stays claimable in the Quote Asset.
- What Meteora kept of the raise at Graduation is on record for every coin graduated on this venue, standard coins too: `graduation.venueKept` on the coin's summary, in raw units of its Quote Asset.
  It is the part of the Graduation Target that did not reach the pool: Meteora's 0.2% of the graduated liquidity and, on a taxed coin, the tax rate's share of the rest.
  The pool's coins pay the coin's own tax on the way in, so the pool takes that much less Quote Asset beside them, and DBC books what is left as its own.
- A coin with a tax launched on a tax-step config of ours without our API is a Reward Launch: it pays in the coin and burns and keeps nothing.
- A Stoke Launch launches on Meteora since issue #15, on the same tax-step config, and a Reward Liquidity share is added to the coin's one locked position after Graduation (`docs/features/locked-liquidity-meteora.md`).
  A Reward Launch's Reward Liquidity share is collected into its own account as on any venue and waits there, with the reason in the job's summary, until that slice adds it.

## The rule it follows

- ADR 0031 (`docs/adr/0031-solana-on-meteora-dbc-and-damm-v2.md`, owner, 2026-12-09), under "Taxed coins", "Fees" and "Configs".
- The owner's: a tax of 1% to 5%, a config each, fixed for good; the platform's wallet withdraws it; the pool is Compounding with `compounding_fee_bps` 0; no Creator Lock on a taxed coin; `/fees` says what Meteora keeps of a taxed coin's raise.
- ADR 0006 and the settled verdicts on Rewards stand: Reward Rounds, the Payout Asset, the Reward Burn, Holding Weight and the treasury's eligibility work on the harvest as on LaunchLab.
- The settled rule on slippage stands on this venue, proven on the local chain: DBC and DAMM v2 hold a trade's floor to what reaches the wallet (`tests/backend/src/meteora-tracer.test.ts`, "is what reaches the wallet, a coin's tax already withheld: a floor one raw unit above it fails, and the figure itself lands").

Agent's calls of issue #14, made with the owner away, each the owner's to overrule:

- "The Ledger books it" is read as: the Ledger books what it already books of a harvest, the Reward Burn and the Reward Sale, under the same kinds.
  A harvest that is paid out in the coin moves the holders' own money and writes nothing, as on LaunchLab (ADR 0006); no new Ledger kind was added.
- The harvest and the withdrawal became one transaction on every venue, not on Meteora alone: both are Token-2022's and the engine is venue-neutral.
- A Reward Sale's bound on a curve is 0.5% of the coin side of the curve's constant product, the same measure LaunchLab's bound used, since the launch shape and the price path are the same.
- The tax is recorded as final at launch on this venue, with the launch's own signature, since that is when it became so.
- What Meteora kept is stored as the Quote Asset alone, read from the Graduation's own transaction.
  Meteora also keeps 0.2% of the pool's coins; the transaction tells that figure to a raw unit only, and it is not stored.
- Until issue #15 a Stoke Launch stayed refused and a Reward Liquidity share was accepted and waited: the first was a launch type whose whole purpose would not have worked yet, the second an option whose coins were kept safe apart until it did. Both are open since issue #15.

## Settings

| Setting | Where it is set | Value today | Who may change it |
|---|---|---|---|
| The tax steps a launch may ask for | `REWARD_TAX_RATES` in `packages/contract/src/launchModes.ts` | 100, 200, 300, 400, 500 basis points | The owner, by a deploy |
| The tax steps a config may carry | `REWARD_TAX_BPS` in `packages/chain/src/shape.ts`, which `buildConfig` in `packages/chain/src/meteora/config.ts` holds every config to | The same five | The owner, by a deploy; a new step is a new config per Quote Asset |
| Who withdraws the withheld tax | `withheldAuthority` in `buildConfig`, written into each config | The config's fee claimer, the operations wallet | Nobody, for a config made; a deploy, for new configs |
| Who may change a coin's tax | `migratedTransferFeeAuthorityOption` in `buildConfig`, written into each config | Nobody | Nobody, for a config made |
| The graduated pool's fee mode and compounding share | `buildConfig`, with `METEORA_FEES.compoundingBps` in `packages/chain/src/meteora/config.ts` | Compounding, 0 | Nobody, for a config made |
| From when a tax is recorded as final | `taxFinalFrom` in `apps/api/src/venues/meteora/index.ts` | `launch` | A deploy |
| The most one Reward Sale sells, and its slippage | `REWARD_SALE_MAX_RESERVE_BPS` and `REWARD_SALE_SLIPPAGE_BPS` in `packages/contract/src/rewards.ts` | 50 and 100 basis points | The owner, by a deploy (`docs/features/payout-asset.md`) |
| What Meteora keeps of a graduated liquidity | DBC itself, `protocol_liquidity_migration_fee_bps` on each curve's account | 20 basis points | Meteora |
| One coin's cut at Graduation | `graduations.venue_kept`, written once by the Indexer | Per coin | Nobody |

## Where the code lives

The venue's part is in `apps/api/src/venues/meteora`, behind the venue seam (`docs/features/venue-seam.md`); the Reward Engine itself names no venue.

- `apps/api/src/venues/meteora/configs.ts`: `configOptions`, the one gate, turns a tax into a config's `taxBps`.
- `apps/api/src/venues/meteora/launch.ts`: `launchConfig` names the tax step's config, for a Reward Launch and a Stoke Launch alike; `prepareLaunch` builds the Token-2022 launch; `quoteFirstBuy` prices a First Buy with the tax.
- `apps/api/src/venues/meteora/market.ts`: `tradeMarket` quotes the tax on the curve and in the pool; `planSale` is a Reward Sale.
- `apps/api/src/venues/meteora/tax.ts`: `lockTax` reads whether anyone can still change a coin's tax.
- `apps/api/src/venues/meteora/decode.ts`: `decode` reads the tax step from the registry's config and works out `venueKept` at a Graduation.
- `apps/api/src/venues/meteora/graduate.ts`: `graduate` signs a taxed coin's leftover as its receiver.
- `packages/chain/src/meteora/config.ts`: `buildConfig` and `readLaunchConfig`, the tax-step configs.
- `packages/chain/src/meteora/quotes.ts`: `quoteCurveTrade`, `quotePoolSwap` and `quoteFirstBuy`, each with what the tax withholds.
- `packages/chain/src/meteora/prices.ts`: `curveCoinReserve` and `curveCoinsSold`, a sale's two bounds on a curve.
- `packages/chain/src/meteora/decode.ts`: `curveSent` on a decoded Graduation, what left the curve's vaults for the pool.
- `apps/api/src/rewardTax.ts`: `lockRewardTaxes`, the job, which asks a venue from the moment its `taxFinalFrom` names.
- `apps/api/src/rewards/engine.ts`: `harvestFor`, `collectTax` and `collectLiquidityTax`, the harvest and the withdrawal.
- `apps/api/src/rewards/sales.ts`: `sellSlice` asks the venue's `planSale`.
- `apps/api/src/indexer.ts`: `indexGraduation` stores `venueKept`.
- `packages/db/src/schema.ts`: `venueKept` on `graduations`, by `packages/db/migrations/0043_graduation_venue_kept.sql`.
- `packages/contract/src/trades.ts`: `venueKept` on `Graduation`.
- `apps/api/src/routes/launches.ts`: the coin's summary carries it.

## What guards it

`tests/backend/src/meteora-reward.test.ts`, through an API that launches on Meteora:

- "launches at %i bps on a config made on first use, and trades at the quote with the step's share withheld": each of the five steps; the config is the step's, a Token-2022 coin whose pool compounds; nobody holds the authority over the tax and the operations wallet withdraws it; a buy delivers the quoted coins with the step's share withheld on the wallet's account, a sell the quoted SOL with the step's share withheld on the curve's vault.
- "refuses a tax beside a Creator Lock and a rate that is no step, with no config made for either": both refusals, and no config made for either.
- "records the tax as final from the launch, on the chain's own word".
- "harvests the holders' accounts and the curve's vault in one transaction, burns its share there, and pays a round in the coin": the one transaction names all three accounts and leaves nothing withheld in them; the Reward Burn is in it and on the Ledger under its signature; the round pays the rest pro rata in the coin.
- "harvests more accounts than one transaction holds in the fewest that do, the withdrawal and its burn in the last": forty-one accounts, two transactions.
- "sells one bounded slice of the tax on the curve, books it on the Ledger and pays the holders in SOL".
- "graduates into a Compounding pool, with what Meteora kept of the raise on record as the curve's own account has it": `venueKept` equals the curve account's `protocol_migration_quote_fee_amount` and the part of the target the pool's vault did not receive; trades in the pool land at the quote with the tax withheld.
- "harvests the pool's vault with the curve's and the holders' in one transaction, and sells the next slice in the pool".
- "settles a withdrawal a run that died left in flight, and collects nothing of the coin meanwhile".
- "alerts the operator while a coin's mint names someone who could change its tax, and ends the alert once the chain says nobody can".
- "takes a coin launched on our config without our API for a Reward Launch that pays in the coin and burns nothing".

Beside it:

- `tests/backend/src/meteora-tracer.test.ts`, "is graduated by one run of the graduation watch, into one locked position the platform's wallet holds": a standard coin's `venueKept` is 0.2% of its Graduation Target.
- `packages/chain/test/meteora/decode.test.ts`, "the taxed coin: a Compounding pool that received 193,611,999 lamports and the coins left after the tax": what left the curve's vaults on devnet, against the figures the curve's account booked.
- `packages/chain/test/meteora/prices.test.ts`, "holds a coin reserve against the Quote Asset that falls as it sells, and has sold what its vault has let go".
- `packages/chain/test/meteora/quotes.test.ts`, "a buy on the taxed coin's pool: the coins after the 3% tax": the tax a pool quote names.
- `packages/chain/test/meteora/config.test.ts`: every tax-step config against devnet's own answer.
- LaunchLab's Reward Launch tests run unchanged on the same engine: `tests/backend/src/reward-launch.test.ts`, `tests/backend/src/reward-rounds.test.ts`, `tests/backend/src/reward-burn.test.ts`, `tests/backend/src/reward-liquidity.test.ts`, `tests/backend/src/liquidity-launch.test.ts` and `tests/backend/src/reward-engine-faults.test.ts`.
- Measured on the Mac's local validator (`HARVEST_REPORT`, 2026-12-10): a harvest of 14 accounts alone used 6,371 compute units, so the 31 accounts one transaction can name stay far inside the 200,000 it gets.
- Not tested: a Reward Launch paired with a Quote Asset other than SOL on this venue, which waits for the config registry's slice (issue #11); a Reward Sale refused while a DAMM v2 pool is not open; a Holding Weight's steps on a Meteora coin, which the venue-neutral `tests/backend/src/holding-weight.test.ts` covers on LaunchLab.

## How to change it

- Add or remove a tax step: the lists in `docs/features/reward-launch.md`, under "How to change it".
  On this venue a new step is one more entry of `LAUNCH_OPTIONS` in `packages/chain/src/meteora/config.ts`, which follows `REWARD_TAX_BPS`, and a new config per Quote Asset, made on first use.
  Never take a step out of `REWARD_TAX_BPS`: the registry reads the configs of coins already launched by it.
- Change who withdraws the tax, or let someone change it: both are written into a config when it is made, so only configs made after the deploy differ, at new addresses, and `readLaunchConfig` must read the new ones.
  A coin already launched keeps what its config said.
- Change a Reward Sale's bound or slippage: the two constants of `docs/features/payout-asset.md`; the measure a bound is taken of on this venue is `planSale` in `apps/api/src/venues/meteora/market.ts`.
- The Stoke Launch is open since issue #15: `planRewardLiquidity` in `apps/api/src/venues/meteora/liquidity.ts` adds a tax to the coin's locked position, and `launchConfig` in `apps/api/src/venues/meteora/launch.ts` refuses no launch type.
- Record a tax as final at another moment: `taxFinalFrom` in `apps/api/src/venues/meteora/index.ts`.
- Store what Meteora keeps of the coins too: `curveSent.base` on the decoded Graduation tells it to a raw unit; a column beside `venue_kept` and a field beside `venueKept` would carry it.
- Switch Reward Launches off on this venue: refuse `rewardTaxBps` in `configOptions`; the engine keeps serving the coins that exist.
- What depends on it: the Stoke Launch and the Reward Liquidity (issue #15) use the same tax-step configs and the same harvest; `/fees` (issue #18) states Meteora's cut.
- What cannot change: a launched coin's tax, its withdraw authority and its pool's fee mode; a config already made; what Meteora took at a Graduation.

## History

- 2026-12-10, issue #14: Reward Launches on Meteora. The tax steps open in the config registry, a Reward Sale on DBC and DAMM v2, `taxFinalFrom` and Meteora's own `lockTax`, `venueKept` with migration 0043, a pool quote that names its tax, and the Reward Engine's harvest in the fewest transactions the chain allows.
- 2026-12-17, #18: the coin's page says a Meteora coin's tax is "launched with nobody able to change it", linked to the launch transaction `locked` names, and shows `graduation.venueKept` as an amount; the Fees page states that Meteora also keeps the tax rate's share of a taxed coin's raise.
