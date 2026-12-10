# 2026-12-10: the Creator Lock on Meteora, in steps (#13, lane `types`)

A standard coin launched on Meteora can carry a Creator Lock: one of six steps, 5%, 10% or 20% of the supply, released all at once 7 or 30 days after the curve sells out.
The record is `docs/features/creator-lock-meteora.md`.

- A step is a DBC config of its own for each Quote Asset, made by the operations wallet on the first launch that asks for it: the config registry of #10, with `configOptions` now returning the step.
  A lock outside the steps, and any lock on a Reward Launch or a Stoke Launch, is refused with a reason before anything is priced, stored or built.
- The keeper's `create_locker`, written in #10 and never run, is proven for every step: it moves the locked coins from the curve's vault into an escrow of the Locker (Jupiter Lock) in the Creator's name, then the coin graduates.
- `GET /v1/launches/:mint/lock` and `POST /v1/launches/:mint/lock/claim` reach the Locker through the venue seam; `GET /v1/platform` answers the steps as `creatorLockSteps`, null on LaunchLab.
- The lock is read and claimed with the IDL Meteora's MIT lock SDK ships (`@meteora-ag/met-lock-sdk` 1.0.1), a new dependency of `packages/chain`.
- A test stack can shorten a lock's day (`CREATOR_LOCK_DAY_SECONDS`), so `tests/backend/src/meteora-lock.test.ts` sees a seven-day lock released and claimed; mainnet refuses the setting.

What the chain said that the papers had not:

- The lock's clock starts at the buy that sells the curve out, not at Graduation, whatever DBC's field is called.
  Devnet's own escrow of the spike's coin started 128 seconds before its `create_locker` landed.
  `CONTEXT.md`, the API's wording and a dated note on ADR 0031 name the sell-out.
- Nobody can cancel the escrow, and its recipient alone can hand the right to claim to another wallet.
- A lock released whole frees its last raw unit one second after the cliff, so that second is the release the API names.

The ticket's first criterion asked that a locked coin still sell 79.31% of the supply, as the spike's devnet config did; ADR 0023 takes the lock out of the sale, and that is what #9 built and this slice launched and graduated for every step: the sale and the lock add up to 79.31%, and the pool is a standard coin's.
The other calls are on #13's closing record.
LaunchLab's own Creator Lock is untouched and its tests pass unchanged.
