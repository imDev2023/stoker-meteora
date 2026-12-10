# The Meteora venue in packages/chain

- In one line: Everything the API needs to put a coin on Meteora and follow it there, as pure functions: addresses, instructions, quotes and the decoder.
- Venue: DBC and DAMM v2

## What it does

It is everything the API needs to put a coin on Meteora and follow it there, as pure functions with no chain in them: addresses, instructions, quotes and a decoder.
A coin launches on the Dynamic Bonding Curve (DBC), trades on its curve, graduates into a DAMM v2 pool and trades on there.

- Instructions, one builder each: a config, a launch with an optional First Buy, a curve trade, Graduation's three steps (`create_locker`, `migration_damm_v2`, `withdraw_leftover`), the platform's fee claim and surplus on a curve, a swap on the graduated pool, an addition to the platform's locked position with the lock that follows it, and the position's fee claim.
- Quotes in the wallet's figures: what leaves the trader's account and what reaches it, a taxed coin's transfer fee already counted, with the slippage floor the program checks.
- A buy is always a partial fill, so the buy that completes a curve is charged only for the coins the curve has left.
- A decoder that turns a confirmed transaction into the records the Indexer stores: a launch, a curve trade, a Graduation, a pool swap.

A trader can rely on a quote being what the trade pays, to the raw unit.
The operator can rely on every instruction being the one Meteora's own SDK would build.

## The rule it follows

ADR 0031 (`docs/adr/0031-solana-on-meteora-dbc-and-damm-v2.md`, owner, 2026-12-09): the venue, built from Meteora's MIT SDKs and the IDLs they ship, with nothing of the programs' source copied in.
ADR 0003: instructions are built server-side only, so `apps/web` may import neither the SDKs nor this module.
The settled rule on slippage: a floor is set on the figure that reaches the wallet.
Agent calls of issue #9, the owner's to overrule: every buy is sent as a partial fill, not only the last one; the venue is a subpath (`@launchpad/chain/meteora`) so that nothing bundles the SDKs before it asks for them; the decoder's record kinds carry a `meteora_` prefix beside LaunchLab's until LaunchLab leaves (issue #19).

## Settings

- The SDK versions, pinned exactly in `packages/chain/package.json`: `@meteora-ag/dynamic-bonding-curve-sdk` 2.0.1 (DBC program 0.2.2) and `@meteora-ag/cp-amm-sdk` 1.5.1 (DAMM v2 program 0.2.5).
- The program ids and the DAMM v2 config every Graduation names: `METEORA` in `packages/chain/src/meteora/programs.ts`, taken from the SDK's own constants; the same on devnet and mainnet.
- `GRADUATION_COMPUTE_UNITS` in `packages/chain/src/meteora/instructions.ts`: 600,000, the SDK's own limit for `migration_damm_v2`.
- The swap mode of a trade: `curveSwapMode` in `packages/chain/src/meteora/instructions.ts`, a partial fill for a buy and exact-in for a sell.
- The fees and the launch options are the launch configs' (`docs/features/meteora-launch-configs.md`).

## Where the code lives

`packages/chain/src/meteora/index.ts` is the interface, imported as `@launchpad/chain/meteora`; other code calls what it exports and nothing behind it.

- `packages/chain/src/meteora/programs.ts`: the program ids, and the coders and the SDK client built once on a connection that is never used.
- `packages/chain/src/meteora/pda.ts`: `meteoraPdas`, every derived address.
- `packages/chain/src/meteora/ix.ts`: one instruction from an IDL, by account name.
- `packages/chain/src/meteora/instructions.ts` and `packages/chain/src/meteora/damm.ts`: the builders, for DBC and for DAMM v2.
- `packages/chain/src/meteora/state.ts`: the four accounts decoded, and where a curve stands (`curveStatus`, `graduationStep`).
- `packages/chain/src/meteora/quotes.ts`: `quoteCurveTrade`, `quoteFirstBuy`, `quotePoolSwap`, `quoteDeposit`.
- `packages/chain/src/meteora/decode.ts`: `decodeMeteoraTransaction` and its four record types.
- `eslint.config.js` and `scripts/web-imports.mjs`: the rule that keeps all of it out of `apps/web`, and the check that holds the rule.

Nothing calls the venue yet: issue #10 is the first caller.

## What guards it

- `packages/chain/test/meteora/instructions.test.ts`: every builder against the SDK's own transaction for the same call (accounts, flags and bytes, over a recording of devnet) and against the transaction devnet took in the spike.
- `packages/chain/test/meteora/quotes.test.ts`: every quote against what a devnet trade really paid, on the curve and on the pool, standard and taxed, the completing buy's partial fill included; a liquidity addition against what devnet added.
- `packages/chain/test/meteora/decode.test.ts`: every record against the spike's devnet transactions and the amounts its README states; all 47 transactions decode.
- `scripts/web-imports.mjs`, part of `pnpm lint`: an import of either SDK, of Anchor or of the chain package in `apps/web` fails the lint.
- `pnpm test:chain` runs them, in CI's `check` job too; none needs a chain or a network (`packages/chain/test/fixtures/` holds what was fetched once).
- Not tested: the venue inside the API's Worker, and any of it against a running chain; both are issue #10's, on the local chain of issue #8.

## How to change it

- A new instruction or event: add the builder or the record kind in the file that owns it, export it from `packages/chain/src/meteora/index.ts`, and hold it to an SDK transaction and, when the spike has one, to a devnet transaction.
  The decoder's union `MeteoraEvent` is what the Indexer switches on.
- An SDK upgrade (a new DBC or DAMM v2 release): change the pinned versions, run `pnpm test:chain`, and read every failure as a real change in the program's accounts or arithmetic.
  The recordings under `packages/chain/test/fixtures/rpc/` are re-made with `RECORD_FIXTURES=1 pnpm test:chain` (public devnet, read-only).
- Sending buys exact-in again: `curveSwapMode`; a buy of more than the curve has left is then refused by the program, so the completing buy must still be a partial fill.
- Another Quote Asset: nothing here names SOL; a Token-2022 Quote Asset needs its mint and the epoch passed to the curve quotes (`quoteMint`, `currentEpoch`).
- What depends on it: nothing yet; from issue #10 on, the API's prepare endpoints, the Indexer, the graduation watch and the Fee Collector.
- What cannot change: an instruction's accounts and a program's events are Meteora's.

## History

- 2026-12-10, PR #41 (issue #9): built, with no caller.
