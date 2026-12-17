# 2026-12-17: the site says what is true on Meteora, and the UI suite launches there (#18)

`apps/web` takes every word of a venue from one module, `apps/web/src/lib/venue.ts`: a coin's page reads its own venue, a page about the site the venue new coins launch on.
The launch form offers the Creator Lock as the venue's steps and tells a Reward Launch and a Stoke Launch they have none; `/fees` draws its rows from `feeModel`; `/risk`, `/terms` and `/api` state no rate.
`GET /v1/platform` gained `venuePrograms` and `schedule`, so the footer names the venue's programs and the pages say "every hour" and "a day ahead" from the deployment's own clocks.
The UI suite's stack launches on Meteora (`launchVenue` of `startStack`), and its baselines were shot again on it.
The work was paused from 2026-12-10 to 2026-12-17 with every other lane.
On its return devnet had redeployed DAMM v2 as SBPF v3, which the Mac's `solana-test-validator` 2.2.20 does not run: #82, and `startLocalnet` now starts the chain on Surfpool where the validator cannot run a program.
The record is `docs/features/site-on-meteora.md`.
