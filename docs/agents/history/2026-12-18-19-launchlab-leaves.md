# 2026-12-18: LaunchLab leaves, and Meteora is the only Solana venue (#19, lane chain)

The last slice of the PRD (#7).
What went: the LaunchLab and CPMM modules of `packages/chain`, the API's LaunchLab venue with its curve rules, the settings `LAUNCH_VENUE`, `PLATFORM_CONFIG`, `PLATFORM_ADMIN` and `QUOTE_RULE_WRITES_MAX`, the local chain's Raydium programs, accounts and crank, `tools/mainnet/platform-config.ts`, the site's LaunchLab words, the spike `spike/launchlab-devnet` and the research `research/onchain`.
What took its place: the Meteora venue alone behind the same seam (`docs/features/venue-seam.md`), with launch configs for curve rules, our own graduation watch for Raydium's crank, one locked position for Fee Keys, the Locker for LaunchLab's vesting, DAMM v2 pools for the local SOL route, and go-live scripts for the operations wallet, the launch configs and a Graduation by hand (`tools/mainnet`).
A fee change is announced with the curve's and the pool's rate and takes effect by a release, for the coins launched after it.
Migration `0047` refuses a database that still holds a LaunchLab coin or draft, and empties none.
A check of the lint (`scripts/checks/raydium-gone.mjs`) fails on Raydium's SDK, on one of its program ids, and on a feature record that names LaunchLab.
Where the old code is: in `imDev2023/stoker`, which is unchanged, and in this repository's history up to 15679972.
