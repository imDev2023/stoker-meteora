# 2026-12-17: every liquidity addition on Meteora joins the coin's one locked position, and a Stoke Launch launches there (#15, lane `types`)

On an API whose `LAUNCH_VENUE` is `meteora` the three rules that put value into a coin's own pool are built: a Stoke Launch's whole tax, a Reward Launch's Reward Liquidity share, and a Creator Earnings Destination of `liquidity`.
Each addition is one transaction signed by the operations wallet alone: a swap in the coin's own DAMM v2 pool for the side it lacks, `add_liquidity` to the position Graduation made, and `permanent_lock_position` of exactly what was added, so a coin never has a second position and nothing is ever unlocked.
The plans are `packages/chain/src/meteora/liquidity.ts`'s, on the SDK's arithmetic and held to devnet's own pools; the venue's side is `apps/api/src/venues/meteora/liquidity.ts`, behind the same five methods of the venue seam LaunchLab implements.
A Stoke Launch is no longer refused on Meteora: it launches on its tax step's config, which a Reward Launch of that step shares.
From #43's triage: an addition whose Quote Asset the Quote Registry has no price for waits, on every venue, where any amount of an unpriced asset had passed the minimum (`worthAgainst` in `apps/api/src/fees/value.ts`); every other minimum is as it was.
No migration, no new endpoint, no new Ledger kind.
Built on 2026-12-10 and landed after the week's pause, on the DAMM v2 devnet redeployed meanwhile (#82): the additions' tests ran on Surfpool on the Mac and in CI.
The record is `docs/features/locked-liquidity-meteora.md`, and the calls made with the owner away are on #15.
