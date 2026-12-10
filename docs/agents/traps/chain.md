# Traps: the chain, LaunchLab, CPMM and transactions

Read before touching `packages/chain`, `tools/localnet`, `tools/mainnet`, a transaction's accounts or size, or a key.
Moved out of `CLAUDE.md` on 2026-11-12 so it is read on demand; `CLAUDE.md` keeps the index.
The text is the original's, one sentence a line.

## LaunchLab and CPMM

- The `PlatformConfig` address is derived from the admin key and the admin can never change (ADR 0004).
- Our platform sets `restrict_curve_param`, so every launch must pass the curve-rule PDA as the last account; a mismatched shape fails with 6025 `CurveParamNotMatchPlatformRule`.
- Trades must include the platform and creator fee-vault accounts or fail with 6018.
- A Creator Fee vault is per (Creator, Quote Asset) across every LaunchLab platform; ours pays nothing into it (ADR 0009), but every trade must still name it (or fail with 6018), and the program opens it on the first trade that does, at that trader's expense.
  The Indexer tracks no claims and the webhook does not watch the vault authority.
- `migrate_to_cpswap` wants the CPMM `support_mint` PDAs in the pool's token order (sorted mint bytes), not quote then base; WSOL sorts first for all but about 1 in 40 mints, so the wrong order fails only now and then with 2502 `RequireKeysEqViolated`.
- A migrated CPMM pool opens one second after migration by the chain's clock, which lags the wall clock on the local validator; check `Pool.chainTime` against `openTime`, never `Date.now()`.
- The deployed CPMM's `collect_creator_fee` wants one account more than Raydium's published IDL: the `creator_fee_share` PDA (creator, CPMM config) last, even when it doesn't exist, or it fails with 3005 `AccountNotEnoughKeys`.
  Raydium's LP-lock program only has a legacy IDL; `packages/chain/idl/lock.json` is it converted to the current Anchor format.
- CPMM's ExceededSlippage is 6005 (LaunchLab's is 6004), and CPMM emits `SwapEvent` to the log (`Program data:`), not through a self-invocation like LaunchLab's `TradeEvent`.
- A curve's coins sit in `launchlabPdas.vault(pool, mint)`, owned by the LaunchLab vault authority PDA, not in an associated token account; after Graduation the CPMM authority PDA owns the pool's.
- A Quote Asset with no curve rule account is unrestricted even with `restrict_curve_param` on, so the Quote Registry refresh (`/__scheduled`, run once by `tools/stack` at startup) gives every GlobalConfig a rule, a closed one when unpriced (ADR 0005).
  The dev API needs `OPERATIONS_KEY` (the operations key as a JSON byte array, `tools/localnet/.keys/operations.json`) in `apps/api/.dev.vars` and one `curl localhost:8791/__scheduled` before anything can launch.
- LaunchLab's vesting, behind the Creator Lock (ADR 0023, proven on the local chain 2026-11-13): a curve rule holds ten groups at most (6027 on the eleventh), each about 0.0017 SOL of rent, and compares a field with a constant, so no rule can say that the sale and the lock add up.
  A launch that locks nothing must have a cliff and an unlock time of 0 (2501 `RequireEqViolated` otherwise), so one group cannot both admit a lock and demand a least lock time.
  The clock starts at the buy that sells the curve out (`start_time` is that block's time plus the cliff, and the migration leaves it alone), a claim needs the migration (6015), and coins the creator gave to no wallet stay in the vault for ever: the program takes a share until the cliff ends and never after.
  After Graduation LaunchLab's own vault still holds the locked coins, owned by its authority, so anything that counts holders must go on leaving that vault out.
  The local chain's GlobalConfigs are devnet's loose ones; mainnet's want at least 15% of the supply in the pool and, on SOL's, at least 20% sold and at most 80% locked, so a limit that mainnet enforces is checked by arithmetic (`creatorLockCapBps`), never by a launch failing locally.
  A script that starts a local chain and stops it keeps running on web3.js's websocket retries: end it with `process.exit(0)`, and never pipe a long run through `tail`, which shows nothing until it ends.

## Meteora: DBC and DAMM v2

Added with `packages/chain/src/meteora` (#9, 2026-12-10); the spike's own gotchas are in `spike/meteora-dbc-devnet/README.md` and still apply.

- An exact-in buy of more than a curve has left is refused, in the SDK's quote ("Liquidity in bonding curve is insufficient") as by the program, so every buy is quoted and sent as a partial fill (`curveSwapMode`): it takes what it asks for while the curve has it, and only what is left at the end.
  By Meteora's docs `amount_1` is the least output in both modes, so a partial fill is still held to its floor, and the program's own refusal of the exact-in case is `AmountLeftIsNotZero` (6047); neither was exercised on a chain in #9, only the completing buys of the spike, which carried a floor and landed above it.
- The spike's devnet config with a Creator Lock took the lock out of the pool's coins (the pool kept 10.69% of the supply), which is not ADR 0023's rule.
  `buildConfig` takes it out of the sale, and devnet's program accepts that for every step (`test/fixtures/devnet-simulated/configs.json`); the solver reproduces the spike's figures only when it is given the spike's split (`solveCurve({ locked })` with the sale left whole).
- A simulation of `create_config2` with `sigVerify: false` returns the config account as the program would store it (`accounts` in the simulate call), for no SOL and no key: that is how a new launch option gets devnet's answer.
- DBC emits three events for one swap (`EvtSwap`, `EvtSwap2`, `EvtSwap3`): only `EvtSwap3` carries the wallet-side amounts of a taxed coin (`included_transfer_fee_amount_in`, `excluded_transfer_fee_amount_out`), and only `EvtSwap2` the Graduation Target (`migration_threshold`); the decoder joins the two.
  Its `trading_fee` is the part the config's fee claimer collects and `protocol_fee` Meteora's, so the fee a trader paid is their sum.
- Both programs emit events through a self-invocation (`emit_cpi!`), never to the log, so an event is an inner instruction after the one that caused it; DAMM v2's trade direction 0 is the coin for the Quote Asset (a sell), DBC's 1 is a buy.
- The DBC SDK offers its swap quotes only as methods of a client that wants a `Connection` (`pool.swapQuote2`); `programs.ts` builds the client once on a connection that is never used.
  Since #10 the same client runs inside the Worker, where it is built on first use, never when the module loads.
  A taxed coin's quote needs no mint: with nothing passed, the SDK takes the tax from the config's own `transferFeeFlag` and `transferFeeBasisPoints`.
  A Token-2022 Quote Asset does need its decoded mint and the epoch.
- The SDK's own first buy (`createPoolWithFirstBuy`) and the DAMM v2 SDK's `swap` send the older exact-in `swap` instruction; ours send `swap2` on the same accounts.
- `migration_damm_v2` still names a `migration_metadata` account (the PDA of `"damm_v2"` and the curve) that nothing creates any more, wants both position NFT mints as signers whoever the liquidity goes to, and takes DAMM v2's config as a remaining account.
- An optional account left out of an Anchor instruction is the program's own id in its place, read-only; `ix.ts` writes it so, and the decoder reads a referral account only when the event says the trade was referred.
- The SDKs bring Anchor 0.31 beside the package's own 0.32, and Anchor 0.31's CommonJS build asks for the bare `util` module: a bundle for the Worker resolves it through Wrangler's `nodejs_compat` handling, and under `wrangler dev` both SDKs load and quote, build and decode (#10, the whole backend suite).
  Not established: the bundle's size and start-up time against a deployed Worker's limits, since nothing is deployed.
  The Worker's types read a slice of a `Buffer` as a plain `Uint8Array`, whose `toString` takes no encoding: `packages/chain` compiles for itself and fails in the API's typecheck, so copy the slice with `Buffer.from` before `toString("base64")`.
- A recording of devnet (`test/fixtures/rpc/`) answers by method and parameters, so a test that hands the SDK a random key asks for an account the recording never saw: use a fixed key wherever the SDK looks a token account up.
- Two of the spike's taxed buys ("taxed-buy" and "taxed-buy-2") are not consecutive trades: the curve's reserve shows a sell of the run's first, interrupted attempt between them that the README does not list, so a quote for the second cannot be rebuilt from the first.

- Met in #10, the tracer bullet through the API (`docs/features/meteora-api-venue.md`):
  Neither program's swap event carries the price before the trade, and DBC's carries nothing of the coin side.
  A curve's reserve before a trade follows from the event's own amounts (the fee stays in the vault and outside `quote_reserve` until it is claimed, so the Quote Asset vault's balance is no reading of the reserve), its coins sold from the coin vault's balance in the transaction's token balances, and its price before from the reserve (`packages/chain/src/meteora/prices.ts`); a graduated pool's from the reserves the swap left, with no liquidity needed.
  A buy is prepared with what the trader offered, never with the amount a completing buy is quoted as charged: an amount cut to the quote could fall a raw unit short of completing the curve, and a partial fill gives back what it does not use when the wrapped-SOL account closes.
  DBC holds a trade's floor to what reaches the wallet, a coin's tax already withheld, and refuses with `ExceededSlippage`, 6002 (DAMM v2's has the same number): proven on the local chain with a floor one raw unit above the wallet-side figure.
  `getQuoteFromInputAmount` takes a config's parameters in place of a stored config, so a First Buy is quoted with no RPC call before its config exists; from parameters it needs `baseTransferFeeBasisPoints` for a taxed coin and `quoteTokenFlag` for a Token-2022 Quote Asset.
  An enum-typed mode (`curveSwapMode`) loses its literal type when it rides in an object that is then spread into the SDK's call: name it in the call itself.
  `create_config2` takes any new key for the config's account, so a registry that derives the key (from the operations key and the config's content) creates each config once however many requests race; nobody else can create an account at that address.
  A config that names our wallet as its fee claimer proves nothing: only a config in the registry makes a coin the platform's.
  Measured on the Mac's local validator, which meters above devnet: a curve trade 50,000 to 72,000 units of its 200,000, a swap on a graduated pool 32,000 to 37,000, a launch 114,000 of 400,000, a launch with a First Buy 186,000 of 600,000 and 1,099 bytes through the Platform Lookup Table with the longest name and ticker, `migration_damm_v2` 167,000 of 600,000, `withdraw_leftover` 58,000 of 200,000 with the receiver's account opened.
  `UNITS_REPORT=<file> pnpm test:backend` lists DBC's and DAMM v2's transactions beside Raydium's since #10.

- Met in #13, the Creator Lock on Meteora (`docs/features/creator-lock-meteora.md`):
  A lock's clock starts at the buy that sells the curve out, not at Graduation and not when `create_locker` lands, whatever `cliff_duration_from_migration_time` is called: the escrow's `vesting_start_time` is the curve's `finish_curve_timestamp`, and devnet's escrow of the spike started 128 seconds before its `create_locker`.
  A curve that still sells has a `finish_curve_timestamp` of 0.
  A program stamps its own clock, which a block's time can lead by a second, so a test compares a stamped time with a block time to within one second (`stampedAt`).
  The escrow's maker is DBC's pool authority and its cancel mode is "creator only", so no person can cancel it (DBC has no instruction that does); its update-recipient mode is "recipient only", so a Creator can hand the right to claim to another wallet, and a read must take the recipient from the escrow, never from the Launch.
  A lock released whole is written as all but one raw unit at the cliff and one unit a second later, so a claim sent in the cliff's own second pays one raw unit short: name the release as the second after the cliff.
  The escrow's address follows from the curve alone (`meteoraPdas.locker.escrow(pool)`), and before Graduation there is no account there: the lock is then read from the config's `locked_vesting_config` and the curve's creator.
  The Locker's `claim_v2` names the Memo program at its fixed address, and the claim lands on both local runtimes (Surfpool offline too); it used 43,321 units on Surfpool when the transaction also opened the recipient's coin account.
  Meteora's lock SDK (`@meteora-ag/met-lock-sdk` 1.0.1, MIT on npm, though its repository shows no licence file) exports no IDL: take it from the program it builds, `createLockProgram(connection).rawIdl`, and build an Anchor `Program` of the package's own version on it.
  Adding it changed 22 lines of `pnpm-lock.yaml`.
  A figure that only a test stack changes (the length of a lock's day) is part of what a config is made with, so it is part of the registry's key and of `readLaunchConfig`'s reading: a config made under a six-second day does not read back as a step under a real one.

- Met in #14, Reward Launches on Meteora (`docs/features/reward-launch-meteora.md`):
  DBC creates a taxed coin with no key as the authority over its transfer fee from the launch on, not only after Graduation (the mint reads the all-zero key), and with the config's fee claimer as its withdraw-withheld authority: there is nothing to give up after Graduation, and nothing to wait for.
  What Meteora keeps of the raise at Graduation is the Graduation Target less the Quote Asset that left the curve's vault in `migration_damm_v2`, to the raw unit: it equals the curve's `protocol_migration_quote_fee_amount` on the spike's three devnet Graduations and on the local chain at a 5% tax and for a standard coin.
  The coins are not told so exactly: on the spike's locked standard coin one raw unit more stayed behind than `protocol_migration_base_fee_amount` books, since the pool takes whole units.
  A token account's `amount` in a transaction's token balances leaves out what is withheld in it, so a vault's balance change is what moved, the tax apart.
  Tax is withheld wherever a transfer arrives: a buy's on the wallet, a sell's on the curve's or the pool's vault, the coins Graduation moves in on the pool's vault, and a payout's or a Reward Sale's again on whoever receives it, so a run that harvests an account can leave new tax in it by its own later steps (three assertions of the first test run forgot that).
  One Token-2022 harvest instruction takes any number of accounts and only the transaction's 1,232 bytes bound it: 33 bytes an account, 31 accounts alone (1,229 bytes) and 27 beside a withdrawal with its burn, at about 450 compute units an account on the local validator; the engine measures the size instead of holding a figure (`harvestFor` in `apps/api/src/rewards/engine.ts`).
  A DBC curve of the launch shape is one liquidity, so its coin reserve at a square-root price is `liquidity / sqrtPrice` in raw units and what it has sold is the difference of that between the start price and now (`curveCoinReserve`, `curveCoinsSold`); a DAMM v2 Compounding pool keeps its own reserves in `token_a_amount` and `token_b_amount`, which leave out withheld tax.
  The DAMM v2 pool quote of #10 answered `transferFees` of zero for a taxed coin while the amounts were right; a quote's tax is now named on both markets.

## Transactions and web3.js

- A SOL transfer of less than an account's rent-exempt minimum (890,880 lamports) to a wallet with no SOL fails; the Creator Forward lets such a share wait, and a Reward Round returns such a payout to the pot.
- `simulateTransaction` returns account lamports with the network fee already taken off; subtracting `getFeeForMessage` again double-counts it.
- A launch transaction is about 980 bytes with the longest name, so a launch with a First Buy only fits Solana's 1,232 bytes through the Platform Lookup Table (`PLATFORM_LOOKUP_TABLE`, owned by the operations wallet, built from `platformLookupAddresses`).
  A SOL First Buy also needs SOL's own accounts in it (1,256 bytes without); other Quote Assets fit on the shared accounts alone (about 1,020 bytes), and a table holds at most 256 addresses, so on mainnet list SOL and the busiest Quote Assets only.
- A compute-unit limit sized on the transactions seen is enough by luck (#282): what a transaction costs moves with the addresses it names, since a program that opens a wallet's account for an asset (its associated token account), checks that an account is the wallet's, or names a program-derived address by its seeds searches for that address on-chain, bump 255 first and then down, at 1,500 units a try.
  One try serves half of all addresses and each further try half of the rest, so an address of 14 tries turns up once in 8,000, and a wallet meets a new address with every asset: the operations wallet with every Quote Asset and every graduated coin, a Creator with their own coin.
  LaunchLab's two claims (`claim_platform_fee_from_vault`, `claim_vested_token`) open the account themselves and derive its address three times between LaunchLab and the program that opens it, 4,500 units a try: the Platform Fee claim costs 47,000 units with lucky addresses, plus 1,500 for every further try of its vault's address, and passed its old limit of 100,000 at 14 tries whatever the vault (at 12 on the day it was found, with an unlucky vault besides), and nothing else opens that account, so the Fee Collector failed on every run; a Creator Lock's claim (50,000) passed the same limit at 13.
  Once the account is open either claim derives its address once, 1,500 a try.
  CPMM's `collect_creator_fee` checks both of the creator's accounts and our own instructions open them, 3,000 a try each; a Fee Key's collection and a trade derive an account's address once, in the instruction of ours that opens it.
  So a limit is the costliest case measured with every address at one try plus room for at least 40 more tries of the address the transaction derives most often (`PLATFORM_FEE_CLAIM_COMPUTE_UNITS` in `packages/chain/src/revenue.ts` holds the arithmetic), never the costliest transaction seen plus a round margin.
  Measure with `UNITS_REPORT=<file> pnpm test:backend` (`tests/backend/src/units.ts`: every kind of transaction of the run, the least and the most it used of its limit, and what the costliest left, in units and in tries), and prove a limit with an unlucky address rather than a lucky run: the backend stack's unlucky Quote Asset (`unluckyQuoteMint` in `tools/localnet`, 14 tries for that stack's operations wallet) and `mintWithUnluckyAccount` in `tests/backend/src/client.ts`.
  Measured on 2026-11-27, the most a transaction of the suite used, its limit, and the tries of room that leaves at 1,500 units a try: a curve buy 129,000 of 200,000 (47), a curve sell 70,000 of 200,000 (86), a pool swap 66,000 of 150,000 (55), a launch 160,000 of 400,000 (160), a launch with a First Buy 250,000 of 600,000 (233), a buy paid with SOL 164,000 of 360,000 (130), a Fee Key's collection 146,000 of 250,000 (69).
  The most differs from run to run by some thousands, as the addresses do: these are the highest of two runs of the suite, about 720 transactions each.
  The four limits #282 raised, with the cost at lucky addresses and the room at the transaction's own steepest cost a try: the Platform Fee claim 47,000 of 250,000 (45 tries at 4,500; it was 100,000), a Creator Lock's claim 50,000 of 250,000 (44 at 4,500; it was 100,000), a pool's creator fee 79,000 of 250,000 (56 at 3,000; it was 150,000, which left 23), a liquidity addition 234,000 at most of 400,000 (36 at 4,500, the steepest any program showed, since the lock's own was not measured; it was 300,000, which left 14).
  No transaction of ours sets a compute-unit price, so the room costs nothing; with a price a transaction pays it on the limit it asked for, whatever it used (at 10,000 micro-lamports a unit, 2,500 lamports for a limit of 250,000 against 1,000 for 100,000, on top of the 5,000 a signature costs), and a limit should then come from a simulation of the transaction.
  A transaction that sets no limit (the sweep, the Creator Forward) gets Solana's default of 200,000 units for each instruction that calls a program, 1.4 million at most, which is room for a hundred tries and more.
- A retry must never mint a second coin: launch mint keys are derived from `MINT_KEY_SECRET` and a nonce in `launch_drafts`, so `POST /v1/launches/:mint/prepare` rebuilds the same address.
  Airdrop transactions for a wallet are only handed out again once every earlier one has expired (`airdrop_recipients.sendable_until`).
- A v0 transaction through an address lookup table is dropped until the table's last extension is rooted (about 32 slots, 15 s locally); create tables ahead of use.
  The migration needs one (1,471 bytes as legacy); the local migrate wallet's table is made at bootstrap.
- Sending the same transaction twice in a row (same signers, same instructions) makes web3.js wait for a new finalized blockhash and fail after 10 s ("Unable to obtain a new blockhash"); batch such work into one transaction.
- `Keypair.publicKey` returns a new `PublicKey` on every access: compare keys with `.equals`, never `===`.
- web3.js `confirmTransaction` rejects with a bare object (`{ InstructionError, stacks: [] }` on Surfpool) when the transaction failed before the subscription; `confirmOutcome` and `sendLanding` in `tests/backend/src/client.ts` and `landedError` in the web app treat that as a landed failure, not a lost connection.
- Buys paid with SOL (#19, #64) swap through a route source: Jupiter's Swap API v2 on mainnet (`jupiterSwapIn` in `packages/chain`, `GET /swap/v2/build`), and locally `raydium-cpmm`, the SOL-USDC and SOL-JTO CPMM pools `tools/localnet/src/routes.ts` seeds (NVDAx has none on purpose).
  Jupiter v2 has no exact-out, so every source swaps an exact amount of SOL and promises the least it delivers (`ROUTE_TOLERANCE_BPS`, a fixed 0.3%, owner's choice) into the buyer's own Quote Asset account; the trade spends that minimum and the rest stays in the wallet (`route.kept` on the quote).
  The quote endpoint has no trader, so it prices for a stand-in taker; prepare asks once for the real trader.
  A routed buy only fits a transaction through the Platform Lookup Table, so a `raydium-cpmm` route pool's accounts must be in it (the local chain adds them); Jupiter brings its own tables.
  A Token-2022 transfer-fee Quote Asset can't be routed.
  The local chain has no Jupiter: `pnpm --filter @launchpad/mainnet jupiter-route <wallet with SOL> [mint]` with a mainnet `RPC_URL` simulates the real swap (proven 2026-10-04 for USDC and NVDAx).

## The local chain and keys

- `solana account --output json` dumps `rentEpoch` as u64 max; a JSON round-trip turns it into a float the validator rejects, so write 0. A mainnet account cloned into the local chain must also have its `owner` rewritten to the devnet program id the chain runs (the CPMM is `DRaycpLY...` there, `CPMMoo8L...` on mainnet), or LaunchLab's owner constraint fails (2004) at bootstrap, and a PDA must be moved to the address its seeds derive under that program (a CPMM config at `["amm_config", index]`, bump byte included), or LaunchLab answers `InvalidCpSwapConfig` (6016).
- Surfpool's websocket is not on `rpc+1`; `tools/localnet` forwards the adjacent ports so web3.js's default derivation works.
  A chosen port is checked before Surfpool starts, by a bind on every address and by a connection to `127.0.0.1` (#34): on macOS a port can be bound on `0.0.0.0` and on `127.0.0.1` at once, so a bind alone would let a forward on localhost answer in place of a validator another session runs on that port.
  `pkill -f` on a pattern that matches the calling shell kills the shell; kill by pid.
- The six quote cases (`tools/localnet/fixtures/quotes`) are clones of mainnet mints whose mint authority the local admin key holds; fund a test wallet with `mintLocalQuote`, never by transfer.
  The development chain's other 600 mints keep their real authorities (the Quote Registry reads an asset's kind from them), so they can't be minted locally, and only the cases and the forty deepest markets are in the lookup tables: a coin paired with any other asset launches, but not with a First Buy.
- Meteora's programs on the local chain (#8, 2026-12-10; `docs/features/local-chain-meteora-programs.md`): they are fetched from devnet, never built and never committed, and `tools/localnet/meteora.json` is the list.
  The two runtimes meter compute units differently for the same program: Surfpool 1.6.0 gave devnet's own figures (`create_config2` 30,564 on both, `permanent_lock_position` 6,796) and `solana-test-validator` 2.2.20 more (30,726 and 6,850, and 98,926 against devnet's 65,017 for a curve buy, 170,378 against 153,452 for `migration_damm_v2`), so a limit for a DBC or DAMM v2 transaction is sized from a Surfpool run (`LOCALNET_RUNTIME=surfpool UNITS_REPORT=<file> pnpm test:backend`) or from devnet's figures in the spike's README, never from the Mac's default runtime alone.
  Both local runtimes charge the old rent (8,184,960 lamports for a config's 1,048 bytes against 3,028,200 on devnet and mainnet), so no rent figure of the local chain is a real cluster's.
  A `PoolConfig` holds nothing of its chain: the same `create_config2` with the same fee claimer stores the same 1,048 bytes on devnet and on both runtimes, which is what `tests/backend/src/meteora-programs.test.ts` compares; `quote_mint` is at byte 8, `fee_claimer` at 40, `swap_base_amount` at 256, `migration_quote_threshold` at 264.
  DBC's pool authority (`FhVo3mqL...`) is funded by the chain's start, 100 SOL; a chain made any other way (a bare `solana-test-validator --clone`) must fund it too, or `migration_damm_v2` fails inside DAMM v2 with "insufficient lamports 0".
  Only DAMM v2's customizable migration config (`A8gMrEPJ...`) is on the local chain: a DBC config with a fixed migration fee option (0 to 5) graduates through one of DAMM v2's other six configs, which the chain does not have (ADR 0031 uses the customizable option alone, and no other was tried here); a slice that needs one adds it to `tools/localnet/meteora.json` first.
- A vanity prefix that starts with a letter after `J` costs 1,000 times what 58^n says: 94% of keys encode to 44 base58 characters, which can only begin with `1` to `J`, so a first character from `K` to `z` (every lowercase one included) needs a 43-character key, 1 in 1,000, and the rest of the prefix is 1 in 58 each.
  `Stoker` is therefore 1 in 6.6e11 keys.
  `solana-keygen grind` on this Mac (20 threads, Xeon W-2150B) does about 424,000 keys/s, read from the `Searched N keypairs in Ts` lines of its log (`grind.log`, kept with stoker's keys), so one `Stoker` key is 18 days expected and four about 72 (measured 2026-10-09: 1.1e11 searched in 74 h and nothing found, which is the 84% case); `Stoke` is 7.4 h a key and `Stok` 8 minutes.
  A suffix is worse again.
  Estimate from the log's rate and this arithmetic, never from 58^n.
  Two chains side by side (the dev stack's and a suite's) slow the longest flows too: `burn.test.ts`'s graduated Reward Launch takes 80 s alone and overran 90 s in a full run next to the dev stack, so it has 180 s.
