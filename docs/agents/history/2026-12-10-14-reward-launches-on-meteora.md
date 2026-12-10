# 2026-12-10: Reward Launches launch on Meteora, and the Reward Engine harvests in the fewest transactions the chain allows (#14, lane `types`)

The config registry's gate returns a tax step, so a Reward Launch at 1% to 5% is a DBC config made on first use: a Token-2022 coin whose tax nobody can change from the launch on, withdrawn by the operations wallet, graduating into a Compounding pool.
A Stoke Launch stays refused on Meteora until #15, and a Reward Liquidity share waits in its own account until then.
The Reward Engine, which names no venue, now sends a coin's harvest and its withdrawal as one transaction while the accounts fit, with the Reward Burn and the kept share in it, so LaunchLab coins are collected that way too; the job's summary lists each collection's transactions.
A Reward Sale sells on the DBC curve and in the DAMM v2 pool, bounded to 0.5% of the market's coin reserve.
A venue says from when its tax is final (`taxFinalFrom`): the lock job records a Meteora coin's at launch, on the mint's own word, and a LaunchLab coin's at Graduation as before.
Migration `0042` adds `graduations.venue_kept`, what Meteora kept of the raise, shown as `graduation.venueKept`; the site does not show it yet (#18).
The record is `docs/features/reward-launch-meteora.md`, and the calls made with the owner away are on #14.
