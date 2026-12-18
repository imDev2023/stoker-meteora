# The Meteora venue in packages/chain

- In one line: Everything the API needs to put a coin on Meteora and follow it there, as pure functions: addresses, instructions, quotes and the decoder.
- Venue: DBC and DAMM v2

## What it does

It is everything the API needs to put a coin on Meteora and follow it there, as pure functions with no chain in them: addresses, instructions, quotes and a decoder.
A coin launches on the Dynamic Bonding Curve (DBC), trades on its curve, graduates into a DAMM v2 pool and trades on there.

- Instructions, one builder each: a config, a launch with an optional First Buy, a curve trade, Graduation's three steps (`create_locker`, `migration_damm_v2`, `withdraw_leftover`), the platform's fee claim and surplus on a curve, a swap on the graduated pool, an addition to the platform's locked position with the lock that follows it, the position's fee claim, and the Creator's claim of a Creator Lock from the Locker's escrow.
- A Creator Lock's escrow decoded, with what has unlocked of it at any moment as the Locker counts it (`docs/features/creator-lock.md`).
- Quotes in the wallet's figures: what leaves the trader's account and what reaches it, a taxed coin's transfer fee already counted and named, on the curve and in the pool, with the slippage floor the program checks.
- A buy is always a partial fill, so the buy that completes a curve is charged only for the coins the curve has left.
- A decoder that turns a confirmed transaction into the records the Indexer stores: a launch, a curve trade, a Graduation, a pool swap. A trade carries what the curve had raised and what its coin vault held before it, and a swap the pool's reserves before it, which neither program's event says.
- The decoder reads a call that reaches either program through another one (a router) as it reads a direct call, in a legacy, a version 0 or a version 1 transaction. The trader of a trade is the wallet it was for: the swap's payer when that account signed, otherwise the one signer whose coins the trade moved (`walletBehind`). A Graduation carries the wallet that sent it.
- Prices, in whole Quote Asset units for one whole coin, from both programs' square-root prices, and the price a curve or a graduated pool stood at before a trade.
- The coins a curve holds against the Quote Asset at its price, and the coins it has sold: what a sale by the platform's own wallet is bounded by.
- What left a curve's vaults for its pool at Graduation, from which follows what Meteora kept of the raise.
- The fee a trader pays on a curve and on a graduated pool, in basis points, with Meteora's share of it.

A trader can rely on a quote being what the trade pays, to the raw unit.
The operator can rely on every instruction being the one Meteora's own SDK would build.

## The rule it follows

ADR 0031 (`docs/adr/0031-solana-on-meteora-dbc-and-damm-v2.md`, owner, 2026-12-09): the venue, built from Meteora's MIT SDKs and the IDLs they ship, with nothing of the programs' source copied in.
ADR 0003: instructions are built server-side only, so `apps/web` may import neither the SDKs nor this module.
The settled rule on slippage: a floor is set on the figure that reaches the wallet.
Agent calls of issue #9, the owner's to overrule: every buy is sent as a partial fill, not only the last one; the venue is a subpath (`@launchpad/chain/meteora`) so that nothing bundles the SDKs before it asks for them, and what belongs to no venue stays in the package's own entry; the decoder's record kinds carry a `meteora_` prefix.

## Settings

- The SDK versions, pinned exactly in `packages/chain/package.json`: `@meteora-ag/dynamic-bonding-curve-sdk` 2.0.1 (DBC program 0.2.2), `@meteora-ag/cp-amm-sdk` 1.5.1 (DAMM v2 program 0.2.5) and `@meteora-ag/met-lock-sdk` 1.0.1 (the Locker's IDL 0.5.0).
- The program ids and the DAMM v2 config every Graduation names: `METEORA` in `packages/chain/src/meteora/programs.ts`, taken from the SDK's own constants; the same on devnet and mainnet.
- `GRADUATION_COMPUTE_UNITS` in `packages/chain/src/meteora/instructions.ts`: 600,000, the SDK's own limit for `migration_damm_v2`.
- The swap mode of a trade: `curveSwapMode` in `packages/chain/src/meteora/instructions.ts`, a partial fill for a buy and exact-in for a sell.
- The fees and the launch options are the launch configs' (`docs/features/config-registry.md`).

## Where the code lives

`packages/chain/src/meteora/index.ts` is the interface, imported as `@launchpad/chain/meteora`; other code calls what it exports and nothing behind it.

- `packages/chain/src/meteora/programs.ts`: the program ids, and the coders and the SDK client built once on a connection that is never used.
- `packages/chain/src/meteora/config.ts`, `packages/chain/src/meteora/shape.ts` and `packages/chain/src/meteora/configKey.ts`: a launch config, its curve and its address (`docs/features/config-registry.md`).
- `packages/chain/src/meteora/pda.ts`: `meteoraPdas`, every derived address.
- `packages/chain/src/meteora/ix.ts`: one instruction from an IDL, by account name.
- `packages/chain/src/meteora/instructions.ts` and `packages/chain/src/meteora/damm.ts`: the builders, for DBC and for DAMM v2.
- `packages/chain/src/meteora/creatorLock.ts`: the Locker's escrow of a Creator Lock decoded, a config's lock, and the claim.
- `packages/chain/src/meteora/state.ts`: the four accounts decoded, and where a curve stands (`curveStatus`, `graduationStep`).
- `packages/chain/src/meteora/quotes.ts`: `quoteCurveTrade`, `quoteFirstBuy` (from a config on chain, or from one `buildConfig` made that is not on chain yet), `quotePoolSwap`, `quoteDeposit`, and the exact-out buys `quoteCurveBuyExactOut` and `quotePoolBuyExactOut` (`curveBuyExactOutIx` and `poolBuyExactOutIx` build them).
- `packages/chain/src/meteora/liquidity.ts`: an addition to a locked position planned from a pool as it stands (`planAdditionWithQuote`, `planAdditionWithCoins`, with `poolAfterSwap` for the pool the addition's own swap leaves) and a landed one read back (`decodeLockedAddition`); the record is `docs/features/locked-liquidity.md`.
- `packages/chain/src/meteora/decode.ts`: `decodeMeteoraTransaction` and its four record types.
- `packages/chain/src/meteora/prices.ts`: `sqrtPriceToPrice`, `curveSqrtPriceAt`, `graduatedPoolPrices`, `curveCoinReserve`, `curveCoinsSold`.
- `packages/chain/src/meteora/quoteMint.ts`: `quoteMintStanding`, whether DBC takes a mint as a Quote Asset by itself, by Meteora's token badge or never, from the mint's account and the epoch; `isTokenBadge`; `tokenBadgeData`, a badge's bytes for a local chain. A badged Quote Asset's badge is the account after `createConfigIx`'s and `launchIx`'s own (`quoteBadged`), at `meteoraPdas.dbc.tokenBadge`.
- `packages/chain/src/meteora/routePool.ts`: `openRoutePool`, `routePoolAddress` and `routePoolAccounts`, a DAMM v2 pool of SOL against a Quote Asset as anyone may open one, which is what a chain without Jupiter routes a buy paid with SOL through. It is the one file here that reads a chain, through the SDK's own client, and only the local chain calls it.
- `packages/chain/src/meteora/fees.ts`: `curveFeeBps`, `graduatedPoolFeeBps`, and `METEORA_SHARES` with a referrer's part of a fee.
- `packages/chain/src/meteora/claims.ts`: what a curve and a position hold for the platform, and each claim's instructions; `packages/chain/src/meteora/revenue.ts`: a landed claim read back from its event.
- `packages/chain/src/meteora/lookup.ts`: `platformLookupAddresses`, what the Platform Lookup Table holds.
- `eslint.config.js` and `scripts/web-imports.mjs`: the rule that keeps all of it out of `apps/web`, and the check that holds the rule.

Its caller in the product is the API's Meteora venue, `apps/api/src/venues/meteora/index.ts` (`docs/features/venue-seam.md`); the lint lets no other file of `apps/api` import it.
The local chain (`tools/localnet/src/meteora.ts`, `tools/localnet/src/routes.ts`) calls it for the token badges it plants and the route pools it seeds, and so do the go-live scripts in `tools/mainnet`.

## What guards it

- `packages/chain/test/meteora/instructions.test.ts`: every builder against the SDK's own transaction for the same call (accounts, flags and bytes, over a recording of devnet) and against the transaction devnet took in the spike.
- `packages/chain/test/meteora/quotes.test.ts`: every quote against what a devnet trade really paid, on the curve and on the pool, standard and taxed, the completing buy's partial fill included; a liquidity addition against what devnet added.
- `packages/chain/test/meteora/liquidity.test.ts`: the pool a swap leaves behind against devnet's own reserves, the two plans of an addition against the rules a job relies on, and the read-back refusing an addition sent without its lock.
- `packages/chain/test/meteora/creatorLock.test.ts`: the escrow devnet made for the spike's locked coin, and the claim against the lock SDK's own transaction.
- `packages/chain/test/meteora/decode.test.ts`: every record against the spike's devnet transactions and the amounts its README states; all 47 transactions decode.
  And against nine mainnet transactions of 2026-12-10 (`packages/chain/test/fixtures/mainnet`, named in `packages/chain/test/fixtures/transactions.ts`): trades through Jupiter and three other programs on DBC and DAMM v2, four of version 0 and five of version 1, each held to the transaction's own token balances; a router that swaps from an account of its own, for two different wallets; two swaps in one transaction; and the payer left as the trader where no one signer's coins moved.
- `scripts/web-imports.mjs`, part of `pnpm lint`: an import of either SDK, of Anchor or of the chain package in `apps/web` fails the lint.
- `pnpm test:chain` runs them, in CI's `check` job too; none needs a chain or a network (`packages/chain/test/fixtures/` holds what was fetched once).
- `packages/chain/test/meteora/prices.test.ts`: the reserve, the vault and the price before a trade, each against the spike's consecutive devnet trades, where the state one trade left is the state the next one found; a First Buy quoted from a config that is not on chain, against the spike's first buy.
- `tests/backend/src/meteora-tracer.test.ts`: all of it inside the API's Worker and against the local chain, from a launch to trades on the graduated pool, each amount the quote's.
- `packages/chain/test/meteora/revenue.test.ts` holds the claim decoder to the spike's recorded devnet claims (248,942 lamports of curve fees, 1,698,157 and 1,638,640 of position fees, surpluses of 0, 0 and 1 lamport).
- `packages/chain/test/meteora/quoteMint.test.ts` holds the rule for Quote Assets, case by case, and the badge account.

## How to change it

- A new instruction or event: add the builder or the record kind in the file that owns it, export it from `packages/chain/src/meteora/index.ts`, and hold it to an SDK transaction and, when the spike has one, to a devnet transaction.
  The decoder's union `MeteoraEvent` is what the Indexer switches on.
- A router the decoder names the wrong trader for: save one of its transactions as a fixture (add its signature to `MAINNET_TRANSACTIONS` and run `pnpm --filter @launchpad/chain fixtures`, which reads the public mainnet RPC, free and without a key), write the test, and change `walletBehind` in `packages/chain/src/meteora/decode.ts`.
  Rows already written with the wrong trader are set right by the operator's replay (`docs/features/indexer.md`).
- A transaction version after 1: `MAX_TRANSACTION_VERSION` in `apps/api/src/transactions.ts`, beside `fetchRawTransaction` is what the Indexer asks a node for, and a fixture of the new version says whether the decoder reads it as it stands.
- An SDK upgrade (a new DBC or DAMM v2 release): change the pinned versions, run `pnpm test:chain`, and read every failure as a real change in the program's accounts or arithmetic.
  The recordings under `packages/chain/test/fixtures/rpc/` are re-made with `RECORD_FIXTURES=1 pnpm test:chain` (public devnet, read-only).
- Sending buys exact-in again: `curveSwapMode`; a buy of more than the curve has left is then refused by the program, so the completing buy must still be a partial fill.
- Another Quote Asset: nothing here names SOL; a Token-2022 Quote Asset needs its mint and the epoch passed to the curve quotes (`quoteMint`, `currentEpoch`).
- What depends on it: the API's Meteora venue, and through it the prepare endpoints, the Indexer, the graduation watch, the Fee Collector, the Reward Engine, the budgets' buys and the liquidity additions.
- What cannot change: an instruction's accounts and a program's events are Meteora's.

## History

- 2026-12-10, PR #41 (issue #9): built, with no caller.
- 2026-12-10, issue #10: its first caller. Added: a trade's reserve and vault before it and a swap's reserves before it in the decoder, the prices, the fee figures, a First Buy quoted from a config not yet on chain, a quote's transfer fees and a pool quote's fee in its parts.
- 2026-12-10, issue #13: the Creator Lock's escrow and claim, from Meteora's lock SDK; `lockerProgram` beside the other two programs.
- 2026-12-10, issue #16: the decoder names the wallet behind a routed trade and a Graduation's sender, and is held to nine mainnet transactions through routers, five of them version 1.
- 2026-12-10, #12: claims, the claim decoder, exact-out buys and Meteora's shares.
- 2026-12-10, issue #14: a pool quote names the tax it withholds (`transferFees`), a decoded Graduation what left the curve's vaults (`curveSent`), and `curveCoinReserve` and `curveCoinsSold` bound a sale on a curve.
- 2026-12-10, issue #11: the Quote Asset rule (`quoteMintStanding`), the token badge's address, check and bytes, the badge account on a config and a launch, and the DAMM v2 route pool.
- 2026-12-18, #19: this is the one venue of `packages/chain`; a config's address is derived here, and the Platform Lookup Table's contents are listed here.
