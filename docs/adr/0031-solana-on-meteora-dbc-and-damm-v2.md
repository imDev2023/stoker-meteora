# Solana on Meteora: the Dynamic Bonding Curve for the curve, DAMM v2 after Graduation

Status: accepted by the owner on 2026-12-09 (issue #3, after the spike of issue #2); built in issues #8 to #19, and deployed nowhere.
It replaced Raydium LaunchLab and CPMM as the venue of every Solana launch in this repository; their code left with issue #19 and stays in `imDev2023/stoker` and in this repository's history.
It supersedes ADR 0005's curve rules (they become configs), and amends ADR 0009 (the figures the platform nets), ADR 0015 (who sends Graduation) and ADR 0023 (the Creator Lock's sizes, and no lock on taxed coins).
The EVM ADRs (0024 to 0030) are untouched.

Note (2026-12-10, issue #13): the Creator Lock is built, and its days are counted from the buy that sells the curve out, not from Graduation.
DBC starts a lock's clock at the curve's own finish time, whatever its field's name says of the migration, as devnet's escrow of the spike shows; where this ADR says "after Graduation" of a lock, read "after the curve sells out", which the keeper follows within a minute.
The record is `docs/features/creator-lock.md`.

Note (2026-12-17, issue #84, owner): the curve fee is 1.25%, not the 1.00% first written under "Fees" below, which is corrected there.
The verdict of 2026-12-09 was that traders pay what they pay on stoker, and a curve trade there costs 1.25%: Raydium's 0.25% beside the 1.00% Platform Fee.
So traders pay 1.25%, before and after Graduation, as on LaunchLab; Meteora keeps 20%, so the platform collects 1.00%; there is still no opening fee.
After Graduation the platform collects 1.00% where stoker collects about 1.16%.
The record is `docs/features/fee-model.md`.

The owner had the project copied on 2026-12-09 to rebuild Stoker's Solana side on Meteora without risk to the original.
`spike/meteora-dbc-devnet/README.md` is the evidence for every line below: 47 transactions on devnet, a read of mainnet, and a local clone of devnet's programs.
Four questions went to the owner that day, each with the spike's recommendation, and the owner took the recommendation on all four; they are marked "owner" below.
Everything else is this ADR's own call from the spike's evidence, marked "agent call", and is the owner's to overrule.

## The venue

- A coin launches as a DBC pool on a config of ours and graduates into a DAMM v2 pool.
- The code is built from Meteora's MIT SDKs and the IDLs they ship; nothing of Meteora's program source is copied in.
- No program of our own: DBC's partner role is the platform's, as LaunchLab's `PlatformConfig` was.

## The launch shape

- Unchanged: 1 trillion coins at 6 decimals, 793.1 billion sold on a constant-product curve, the rest to the pool at Graduation.
- On DBC that is a fixed-supply config with a one-point curve, solved in integers against DBC's own rounding (`solveCurve` in `packages/chain/src/meteora/shape.ts`).
- 79.31% holds to within the pool's rounding: 75,159 coins at an 85 SOL target. The few raw units left over go to the platform's `leftover_receiver`.

## Fees (owner: traders pay the same)

- A trader pays 1.25% on the curve and after Graduation (1.00% on the curve as first written; the note of 2026-12-17 above).
- Meteora keeps 20% of every trading fee, so the platform collects 1.00% on the curve and after Graduation, and every share of ADR 0009 and of the Creator Ladder (ADR 0020) is a share of what the platform collects.
- The Creator Fee on-chain stays 0% (`creator_trading_fee_percentage` 0): the Creator's share is forwarded off-chain, on the Ledger, as before.
- Meteora also keeps 0.2% of the graduated liquidity at Graduation, and on a taxed coin the tax rate's share of the raised quote; `/fees` says both.
- `/fees` stays the only page with a percentage, and every figure it shows is read from the chain's configs.

## No opening fee (owner)

- The rule of 2026-10-26 stands on Solana: never a tax on the first trades. Every config has a flat fee and no fee scheduler.
- ADR 0026's Opening Fee stays EVM alone; DBC's scheduler would be platform revenue, a fifth of it Meteora's, and nothing for the coin.

## The Creator Lock (owner: none on taxed coins)

- A standard coin's Creator Lock is DBC's locked vesting: held out of the curve's sale and released by Jupiter Lock after Graduation.
- A Reward Launch and a Stoke Launch have no Creator Lock: DBC refuses locked vesting on a config with a transfer fee.
- A lock's size and cliff are the config's, so the launch form offers steps, not a range: 5%, 10% or 20% of the supply, for 7 or 30 days after the curve sells out (agent call: ADR 0023's cap of a fifth and its 7-day floor, as steps).

## Taxed coins

- A Reward Launch and a Stoke Launch are Token-2022 coins whose transfer fee (1% to 5%, a config each) is fixed for good: no fee config authority exists after launch.
- The platform's wallet is the withdraw-withheld authority and harvests the tax from holders' accounts, from the curve's vault and from the graduated pool's vault.
- Their graduated pool is Compounding (DBC allows nothing else) with `compounding_fee_bps` 0, so its fees stay claimable in the Quote Asset.

## Graduation

- Our own keeper sends it: the graduation watch runs `create_locker` when the config has a Creator Lock, then `migration_damm_v2`, then `withdraw_leftover`, and pays the graduated pool's rent (about 0.0084 SOL).
- Any wallet may send it, so Meteora's mainnet keeper racing ours is harmless and is the backstop; carrying it in the completing buy is left for later (agent call).
- The Graduation Fee (ADR 0015) is still withheld from the Creator's share of that coin.
- The whole graduated liquidity goes to the platform, permanently locked, as one position.
- The Reward Liquidity, the Stoke Launch and the `liquidity` Destination add to that one position and lock the addition in the same transaction; a coin never has a second position (agent call).

## Configs

- A config pins the Quote Asset, the Graduation Target in that asset's raw units, the coin's type, its tax and its Creator Lock, and can never be closed or changed.
- Configs are created lazily, by the platform's wallet, the first time a Quote Asset, launch options and Graduation Target are asked for together (agent call): rent is spent on what is used.
- A Graduation Target that has gone stale is a new config, and so is a changed fee or launch shape (issue #90); the old one stays on chain and the API stops offering it.
- Anyone can launch on a config of ours by calling DBC themselves; such a coin is a Stoker coin like any other, as launches are open to anyone (the keys' verdict of 2026-10-06).

## Quote Assets (agent call)

- The Quote Registry offers every mint the price source lists that the curve takes; no GlobalConfig of Raydium's is needed, so the wedge "any Raydium GlobalConfig quote" became any mint Meteora's curve takes and the registry prices.
- An SPL Token mint is taken always, a Token-2022 mint when its extensions are harmless to a pool or Meteora has badged it; one that charges a fee on transfers is not paired (`docs/features/quote-assets.md`).

## The local chain (owner: clone at start)

- The local chain and CI fetch Meteora's deployed programs from devnet when they start; no binary of Meteora's is ever committed.
- DBC's pool authority is cloned or funded with them, since it fronts the graduated pool's rent.
- Raydium's programs left `tools/localnet/fixtures/programs/` with the last of the LaunchLab code (issue #19); Metaplex's alone is committed there.
- The question goes to Meteora once more, in the owner's open ticket, naming CI.

## Consequences

- `packages/chain`, the Indexer, the Quote Registry, the Fee Collector, parts of the Reward Engine, the local chain and both suites were rebuilt on DBC and DAMM v2, slice by slice, with LaunchLab's path kept working until the slice that removed it.
- A coin's price path is the same curve, and the platform collects 1.00% of a trade before and after Graduation.
- Graduation no longer waits on anybody: it is ours to send, and ours to pay for.
- Per Quote Asset and Graduation Target there are twelve configs at most: one for standard coins, six for the lock steps and five for the tax steps, which a Reward Launch and a Stoke Launch share, each made on first use.
