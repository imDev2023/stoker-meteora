# Launch configs on the Dynamic Bonding Curve

- In one line: Turns a Graduation Target and a Creator's launch options into a DBC config and reads one back: the launch shape, the fees, the Creator Lock's and the tax's steps.
- Venue: DBC and DAMM v2

## What it does

Every coin launched on Meteora launches on a DBC config, and the config decides the coin for good: its Quote Asset, its Graduation Target, the launch shape, the fees a trader pays on the curve and on the graduated pool, whether the coin is taxed and at what rate, and whether it carries a Creator Lock.
This feature turns a Graduation Target and a Creator's launch options into the exact arguments of `create_config2`, and reads a config on chain back into the launch options it holds.
A Creator can rely on the launch shape every Stoker coin has: 1 trillion coins at 6 decimals, 793.1 billion sold on a constant-product curve, the rest paired with the target at Graduation.
A trader can rely on a flat fee with no higher fee on a coin's first trades.
The operator can rely on a config never being built in a combination the program refuses, since the two refused combinations are refused here by name before any rent is spent.

There are twelve sets of launch options: the standard coin, six Creator Lock steps (5%, 10% or 20% of the supply, released 7 or 30 days after the curve sells out) and five tax steps (1% to 5%).
A lock's days are counted from the buy that sells the curve out: the config's field is named for the migration (`cliff_duration_from_migration_time`), and devnet's own escrow shows the clock starting at the curve's finish time (issue #13, `packages/chain/test/meteora/creatorLock.test.ts`).
A Reward Launch and a Stoke Launch share the tax steps; which of the two a coin is belongs to the Launch's own record, not to the chain.

## The rule it follows

ADR 0031 (`docs/adr/0031-solana-on-meteora-dbc-and-damm-v2.md`, owner, 2026-12-09) for the venue, the fees, the Creator Lock's steps and the taxed coin's Compounding pool.
ADR 0005 for the launch shape and ADR 0023 for the Creator Lock coming out of the curve's sale, never out of the pool's share.
The owner's decisions: traders pay 1.25%, on the curve and after Graduation (2026-12-17, #84); no opening fee, so no fee scheduler; no Creator Lock on a taxed coin.
Agent calls, the owner's to overrule: the lock's steps (ADR 0031), that a tax step outside 1% to 5% is refused by the builder, and that `readLaunchConfig` takes a config for ours only when every field that decides a coin's launch, trades and Graduation equals what `buildConfig` writes (issue #9).

One finding of issue #9 that the spike's own devnet config does not show: the spike took its Creator Lock out of the pool's coins (the pool kept 10.69% of the supply), which is not what ADR 0023 says.
The builder takes the lock out of the sale, and devnet's deployed program accepts that too: all 36 configs (the twelve options at three targets) were simulated against it with nothing sent, on 2026-12-10 and again on 2026-12-17 at the 1.25% curve fee, and it stored exactly what the solver computed (`packages/chain/test/fixtures/devnet-simulated/configs.json`).

## Settings

- The launch shape: `LAUNCH_SHAPE` in `packages/chain/src/shape.ts` (supply 10^18 raw units, sale 793.1 x 10^15, 6 decimals), shared with the LaunchLab code until it leaves.
- The fees: `METEORA_FEES` in `packages/chain/src/meteora/config.ts`: `curveBps` 125, `graduatedPoolBps` 125, `compoundingBps` 0, `creatorTradingFeePercentage` 0.
  This constant is read when a config is created and nowhere else; every fee shown to a visitor is read back from a config on chain.
- The Creator Lock's steps: `CREATOR_LOCK_STEPS` in `packages/chain/src/meteora/config.ts`: shares of 500, 1,000 and 2,000 basis points, cliffs of 7 and 30 days.
- The length of a day of a lock's cliff: `LOCK_DAY_SECONDS` in the same file, 86,400, unless a caller passes `lockDaySeconds` to `buildConfig` and `readLaunchConfig`, which the API does where its `CREATOR_LOCK_DAY_SECONDS` is set; only a test stack sets it, and mainnet refuses it.
- The tax steps: `REWARD_TAX_BPS` in `packages/chain/src/shape.ts`: 100 to 500 basis points.
- Fixed in `buildConfig`, not settings: the whole graduated liquidity to the platform and permanently locked, the coin's metadata immutable, the tax withdrawn by the platform and unchangeable by anyone (the local chain shows no key holding that authority from the launch on, not only after Graduation), activation by timestamp, no pool creation fee, no migration fee.
- The Graduation Target is an argument, in the Quote Asset's raw units; who chooses it per Quote Asset is the config registry's concern (issue #10 and #11).
- Meteora's own shares (20% of every trading fee, 0.2% of the graduated liquidity) are the program's and cannot be set.

Who may change them: the owner, by a change to the constant; a change reaches only configs created after it.

## Where the code lives

`packages/chain/src/meteora/config.ts` owns it, behind four names: `buildConfig` (a target and launch options to `create_config2`'s arguments, or a `ConfigRefusedError`), `LAUNCH_OPTIONS` with `launchOptionsKey` (the twelve option sets and a stable name for each, for a registry to key on), `validateConfig` (the SDK's own check), and `readLaunchConfig` (a config on chain back to its target and options, or null).
`packages/chain/src/meteora/shape.ts` is the solver behind it: `solveCurve` gives the one-point curve and what DBC will compute from it.
`createConfigIx` in `packages/chain/src/meteora/instructions.ts` is the instruction, and runs `validateConfig` first.
Its caller is the config registry, `apps/api/src/venues/meteora/configs.ts` (`docs/features/config-registry.md`), which makes a config on chain the first time its key is asked for, and reads one back to check it.

## What guards it

- `packages/chain/test/meteora/shape.test.ts`: the solver gives what devnet stored for the spike's configs at 0.2 and 85 SOL, standard, locked and taxed; a Creator Lock leaves the pool's coins and the Graduation price untouched; only a few raw units are ever left over.
- `packages/chain/test/meteora/creatorLock.test.ts`: a config's lock read back for every step, and a shorter day shortening the cliff and nothing else of the config.
- `tests/backend/src/meteora-lock.test.ts`: every lock step's config created by the API on the local chain, launched on and graduated, the escrow holding the step's coins.
- `packages/chain/test/meteora/config.test.ts`: every launch option at three targets passes the SDK's `validateConfigParameters`, was accepted by devnet's program in simulation, stored what the solver computed and reads back as the options it was built from; a tax with a Creator Lock and a tax without Compounding are refused by name; the fee figures; the instruction equals the one devnet took for the spike's two standard configs, byte for byte but for the curve fee, which the spike set at 1.00%; a config with an opening fee, or one field off, is not taken for ours.
- `tests/backend/src/meteora-tracer.test.ts`: a standard config created by the API on the local chain and launched on, reading back as the options it was built from; and a taxed config created and launched on straight from the builder.
- `tests/backend/src/meteora-reward.test.ts`: each tax step's config created by the API and launched on, reading back as the step, with the tax's two authorities as the mint has them.

## How to change it

- A fee: change `METEORA_FEES`, and the test "carries the fees of ADR 0031"; `docs/features/fee-model.md` lists the rest.
  Rerun `packages/chain/test/fixtures/simulate-configs.ts`, whose recorded answers the tests read back against today's constant.
  New configs carry the new fee; every config already on chain keeps its own for good, and so does every coin launched on it.
  Once deployed, every pairing's next launch makes a config at the new fee, and the registry knows the older ones by their address (#90, `docs/features/config-registry.md`).
  `readLaunchConfig` compares against today's constant and answers null for a config of an earlier fee or shape; the registry asks it only about the config a launch is about to use.
- A Creator Lock step: add it to `CREATOR_LOCK_STEPS`; `LAUNCH_OPTIONS` and the tests follow, and each new step is a new config per Quote Asset.
  Rerun `packages/chain/test/fixtures/simulate-configs.ts` (devnet, nothing sent) so the new option has devnet's answer.
- A tax step: `REWARD_TAX_BPS`; DBC itself refuses above 10%.
- The graduated pool's fee mode or the liquidity's owner: in `buildConfig`, with ADR 0031 amended first; a taxed coin's pool can only be Compounding.
- The launch shape: `LAUNCH_SHAPE`, which the LaunchLab code and its Indexer checks also read.
  On Meteora it reaches new launches as a fee does, and a coin on an older config is indexed, quoted and priced from that config's own account.
- Switching a launch option off: stop offering it in the registry; a config on chain can never be closed, and anyone can still launch on it by calling DBC.
- What cannot change: any config already on chain, and any coin already launched.

## History

- 2026-12-10, PR #41 (issue #9): built, with no caller.
- 2026-12-10, issue #10: the config registry calls it; a standard config is made on first use through the API.
- 2026-12-10, issue #13: the lock steps' configs are made through the API; the length of a lock's day is an argument of the builder and the reader.
- 2026-12-10, issue #14: the tax steps' configs are made through the API, for Reward Launches.
- 2026-12-17, issue #84: the curve fee is 1.25%, and devnet's answers are recorded again at it.
- 2026-12-18, issue #90: a change to what this module writes reaches every pairing at its next launch.
