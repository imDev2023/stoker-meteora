# Spike: Meteora DBC and DAMM v2 in place of Raydium LaunchLab

Issue #2, step 2 of the map (#1).
Run on 2026-12-09.
Built only from Meteora's MIT SDKs, `@meteora-ag/dynamic-bonding-curve-sdk` 2.0.1 and `@meteora-ag/cp-amm-sdk` 1.5.1, and the IDLs they ship (DBC program 0.2.2).
No file of Meteora's program source is in this repository, no key came from stoker's folder, and no paid call was made.

## Status at a glance

| # | Question | Answer | Where the evidence comes from |
|---|---|---|---|
| 1 | Does DBC accept the launch shape, 1 trillion at 6 decimals with 79.31% sold? | **Yes.** `create_config2` accepts it at a 0.2 SOL target and at mainnet's 85 SOL; the coin launches, trades and graduates. | Real devnet, simulated (nothing sent); the launch, trades and Graduation on a local clone of devnet's programs |
| 2 | Can liquidity be added to an already locked DAMM v2 position? | **Yes.** `add_liquidity` works on a permanently locked position; the addition arrives unlocked and one `permanent_lock_position` locks it. A new locked position per addition works too. Both on the standard pool and on the taxed coin's Compounding pool. | Local clone of devnet's programs |
| 3 | A config with a transfer fee and a fee scheduler together, created and traded? | **Yes**, on the deployed 0.2.2, not only in 0.2.3. A 3% tax with a 50% to 1% opening fee was created, traded inside and after the window, taxed, harvested and graduated. | Real devnet, simulated (the config); the trades on the local clone |
| 4 | Does Meteora's keeper migrate a transfer-fee coin, how fast, and what must our own keeper do? | **On mainnet, yes, within about a second**, an 85 SOL target included. Meteora says its keeper runs on mainnet only, so on devnet and the local chain a keeper of ours is needed: one to three instructions that any wallet can send. | Mainnet, read-only; the keeper's steps on the local clone |
| 5 | Can a config with a stale Graduation Target be closed, and what does a config cost? | **No**: no instruction closes or changes a config. A config costs 0.0030282 SOL of rent, for good, and anyone can launch on it for ever. | The IDL; real devnet and mainnet rent reads |
| 6 | Meteora's terms, and may the program be built from source for the local chain? | **Not from source** (a non-commercial licence). A clone of the deployed devnet programs works end to end and is byte-identical; whether the project's local chain may rest on one is the owner's call, and the binaries can never be committed as stoker commits Raydium's. | The knowledge base's records of Meteora's answers; the local clone |

Three things the spike found that the map did not ask about, each of which the PRD must price in:

- **On a taxed coin Meteora keeps the tax rate's share of the raise at Graduation.** The coins sent to the graduated pool pay the coin's own transfer fee, so the pool takes that much less SOL beside them, and DBC books the SOL left over as its protocol migration fee: 6,388,001 lamports of a 200,000,000 target at a 3% tax, against 400,000 (the flat 0.2%) for a standard coin. At 85 SOL that is about 2.7 SOL at 3% and 4.4 SOL at 5%.
- **The Creator Lock is a property of the config**, not of the launch: its size and its cliff are the same for every coin on a config, so each lock size offered is a config of its own, for each Quote Asset.
- **Anyone can launch on our config** by calling DBC themselves, and nothing can stop it or retire the config, so the Indexer decides what is a Stoker coin, never the config.

## Where the evidence comes from

Devnet SOL could not be had on 2026-12-09.
`devnet-airdrop` ran from 19:58 UTC, every 15 and then every 4 minutes: Alchemy's devnet RPC answered 429 ("rate-limited due to unusually high global traffic") to every request, Helius's faucet 500, the public RPC faucet 410, and none of the 24 `devnet-pow` faucets can pay a reward of even 0.01 SOL.
dRPC, Infura, GetBlock and a second Helius key were tried, and none gave an airdrop.
So, as `spike/launchlab-devnet` did on its first day, the state-changing steps ran on a fork, and the same scripts run unchanged on devnet once the wallet holds about 1 SOL (`CLUSTER=devnet ./run.sh`).

Three sources, named on every claim below:

1. **Real devnet, nothing sent** (`src/q0_devnet_simulated.ts`, `out/devnet_simulated.md`).
   Every config of this spike was simulated against the deployed DBC program with signature checks off, so the answer "accepted" or the program's own refusal is devnet's.
   A simulation cannot carry state from one transaction to the next, so it proves configs, not trades.
2. **A local clone of devnet's programs** (`./localnet.sh`, `out/localnet/evidence.md`, 46 transactions and 11 expected refusals on the last clean run).
   `solana-test-validator` clones DBC, DAMM v2, the Locker and Metaplex from devnet, unmodified, with DAMM v2's seven migration configs and DBC's pool authority.
   The program bytes were hashed on both sides and are identical:

   | Program | Id | Last deployed (devnet slot) | Upgrade authority | Program bytes (sha256) | The local clone's bytes |
   |---|---|---|---|---|---|
   | DBC | `dbcij3LWUppWqq96dh6gJWwBifmcGfLSB5D4DuSMaqN` | 508712305 | `DHLXnJdACTY83yKwnUkeoDjqi4QBbsYGa1v8tJL76ViX` | `5edf76d972abaf35...` | identical |
   | DAMM v2 | `cpamdpZCGKUy5JxQXB4dcpGPiikHawvSWAd6mEn1sGG` | 503166267 | the same | `82bb9375921bb800...` | identical |
   | Locker (Jupiter Lock) | `LocpQgucEQHbqNABEYvBvwoxCPsSbG91A1QaQhQQqjn` | 366583728 | the same | `157d4c43f30166b1...` | identical |

   Signatures from the clone are real, confirmed transactions on that validator, with no explorer page.
   What the clone cannot show is devnet's own clock, its rent (see Costs) and whether anybody else acts on our pools there.
3. **Mainnet, read-only** (`src/q4_mainnet_keeper.ts`, `out/mainnet_keeper.md`).
   Three `getProgramAccounts` reads and a sample of transactions through the public RPC; nothing was sent.

## 1. The launch shape

**Accepted.**
The shape is a fixed supply of 1,000,000,000,000 coins at 6 decimals (10^18 raw units, which fits DBC's `u64` with room), 793,100,000,000 of them sold on the curve and the rest paired with the Graduation Target at Graduation.
On DBC a constant-product curve is a config whose curve has one point: one liquidity from the start price to the graduation price.
`src/shape.ts` solves it in integers: with T the target, M the coins for the pool and B the coins sold, the graduation square-root price is `sqrt(T / M)` and the start is `T / (B x graduation)`, a price multiple of (B / M)^2, 14.69 times.

Devnet's answers, simulated (`out/devnet_simulated.md`):

| Config | Devnet's answer | Compute units | Sold on the curve | Pooled | Leftover (raw units) |
|---|---|---|---|---|---|
| Standard coin, target 0.2 SOL, flat 1% | accepted | 30,414 | 793,098,450,550.981698 (79.3098%) | 206,901,549,449.018021 | 281 |
| Standard coin, target 85 SOL, flat 1% | accepted | 30,364 | 793,099,924,841.249110 (79.3100%) | 206,900,075,158.750854 | 36 |
| Standard coin with an opening fee, 50% to 1% over 30 s | accepted | 30,364 | the same | the same | 36 |
| Taxed coin (3%, immutable) with the opening fee, target 85 SOL | accepted | 48,847 | 793,099,999,999.999970 | 206,900,000,000.000024 | 6 |

On the clone the 0.2 SOL config was created (`create_config2`, 30,726 CU, 670 bytes), and DBC stored `swap_base_amount` 793098450550981698, `migration_base_threshold` 206901549449018021 and `migration_sqrt_price` 573527801524263, exactly what the solver computed.
A Creator launched a coin on it (`initialize_virtual_pool_with_spl_token`, 115,941 CU, 760 bytes), a trader bought with 0.02 SOL and sold half, and every received amount equalled the SDK's quote to the raw unit.

What matters for the build:

- **79.31% is not exact, and cannot be.** DAMM v2's graduated position spans DBC's price range, not zero to infinity, so pairing the target takes a little more than 206.9 billion coins: 75,159 coins more at 85 SOL (0.0000075% of the supply) and 1.55 million more at 0.2 SOL. The curve sells that much less. A taxed coin's pool is Compounding, plain constant product, and comes out exact to 30 raw units.
- **DBC rounds every step and refuses one raw unit too many** (`InvalidTokenSupply`, 6020), so the curve is solved against DBC's own arithmetic. The SDK's `getMigrationThresholdPrice`, `getBaseTokenForSwap`, `getSwapAmountWithBuffer` and `getMigrationBaseToken` mirror it and agreed with what the chain stored.
- **The SDK's own `buildCurve` also produces an accepted config** for this shape (`percentageSupplyOnMigration: 20.69`, simulated, 30,569 CU), so the exact solver is a choice, not a need; it is kept because it puts the Graduation price exactly on the curve's last point and leaves a leftover of a few raw units, not a rounding surprise.
- **A few raw units are left over** and go to the config's `leftover_receiver` by `withdraw_leftover` after Graduation (1,195 raw units on the standard coin, about 0.001 of a coin).
- **A buy near the end must be a partial fill.** `swap2` in `PartialFill` mode takes only what the curve has left; the completing buy offered 0.2009 SOL and was charged 0.19325. After it, any buy fails with `PoolIsCompleted` (6013).
- **Meteora's share is 20% of every curve fee**, measured: of 311,177 lamports of fees on two trades the protocol took 62,235 (19.9999%) and the fee claimer 248,942. A flat 1% therefore nets the platform 0.8%.
- **A fee claim opens an account for the coin.** `claim_trading_fee` wants a distinct, valid account in its coin slot even when it claims only SOL, so the first claim on each coin pays one account's rent. A wallet that is not the fee claimer is refused (`Unauthorized`, 6053).
- **Anyone can launch on our config.** A wallet that was neither the platform's nor the Creator's created a pool on it with one direct call to DBC.

## 2. Liquidity added to a locked position

**It can.**
After Graduation the whole graduated liquidity sits in one position whose NFT the fee claimer holds, permanently locked (the config asked for 100% to the partner, locked).
On the standard coin's pool and on the taxed coin's Compounding pool (`src/q2_locked_position.ts`, clone):

| Step | Standard pool | Taxed coin's pool |
|---|---|---|
| Position before | unlocked 0, permanently locked 118426463205884833401887694190222 | unlocked 0, permanently locked 114872808742664566182809864508416 |
| `add_liquidity` of 0.005 SOL and the coins beside it, to that locked position | accepted (72,338 CU): unlocked 9935647584594637348883611043171, locked unchanged | accepted (69,961 CU): unlocked 9663318330180156508968691115305, locked unchanged |
| `permanent_lock_position` on what was added | accepted (6,850 CU): unlocked 0, locked 128362110790479470750771305233393, and the pool's `permanent_lock_liquidity` the same | accepted (6,854 CU): unlocked 0, locked 124536127072844722691778555623721 |
| `remove_liquidity` of what was just locked | refused, `InsufficientLiquidity` (DAMM v2's 6023) | refused, the same |
| A new position, `add_liquidity`, `permanent_lock_position` | accepted (49,657 + 71,405 + 6,854 CU) | accepted (48,157 + 69,024 + 6,854 CU) |
| `claim_position_fee` on the locked position | paid 1,698,157 lamports | paid 1,639,869 lamports |

What matters for the build:

- **An addition is unlocked until it is locked.** `add_liquidity` puts it in the position's `unlocked_liquidity`; the lock is a second instruction. The two were sent apart here (728 and 367 bytes); a job sends them in one transaction, so nothing of the platform's is ever unlocked between two.
- **One position is enough.** Stoker on Raydium makes a locked position per addition; on DAMM v2 the additions can all go into the position Graduation made, so a coin keeps one position and one fee claim. A position of its own per addition also works and costs a position's rent each time.
- **A locked position still earns**, and its holder claims the fees in SOL.
- **A taxed coin's deposit pays the tax.** Adding liquidity is a transfer, so 3% of the coins deposited were withheld on the pool's vault; the withheld authority took them back from there (30,270,936,001.88142 coins from the vault after the sells and the two additions, one Token-2022 instruction, 2,065 CU). The Stoke Launch and the Reward Liquidity lose nothing to it, but each addition leaves a tax behind to harvest again.
- **The other side must be bought.** A tax arrives in coins, and an addition needs SOL beside them, so part of it is sold on the pool first, paying the pool's fee and the tax on that sell.

## 3. A transfer fee and a fee scheduler together

**Allowed and working on the deployed program** (`src/q3_tax_scheduler.ts`).
The config: Token-2022, a 3% transfer fee with `migrated_transfer_fee_authority_option` Immutable and the withheld authority the Partner, and a linear fee scheduler from 50% to 1% in ten steps over 30 seconds.
Devnet accepted it in simulation (48,847 CU); on the clone it was created (47,539 CU), launched (`initialize_virtual_pool_with_token2022`, 78,578 CU) and traded.

| Trade | The curve's fee | The tax |
|---|---|---|
| A buy of 0.01 SOL seconds after the launch | 5,000,000 lamports, 50.00% | 3% of the coins bought, withheld on the buyer's account |
| A buy of 0.01 SOL 35 seconds after the launch | 100,000 lamports, 1.00% | the same |
| A sell of half of that | 1% | 3% of the coins sold, withheld on the pool's own coin vault |

Every amount received equalled the SDK's quote, which already takes the tax off, so a slippage floor is set on the wallet-side figure, as on LaunchLab.

The mint as DBC made it: supply 10^18, no mint authority, a 300 bps transfer fee with no fee config authority (so the tax is fixed for good), and the fee claimer as the withdraw-withheld authority.
The fee claimer withdrew the withheld tax from the trader's account and from the pool's vault in one Token-2022 instruction (20,207 CU), and a wallet that is not the authority was refused (Token-2022's error 4, owner mismatch).

What devnet's program refuses (simulated on devnet and on the clone, the same answers):

| Config | Refusal |
|---|---|
| A transfer fee with a Creator Lock (locked vesting of a tenth of the supply, a lock the program accepts on a standard coin) | `InvalidVestingParameters` (6031) |
| A transfer fee with a graduated pool that does not compound | `InvalidMigratedPoolFee` (6044) |
| A transfer fee of 10.01% | `InvalidTransferFeeParameters` (6084) |
| A transfer fee of 1% and of 5% | accepted |

What matters for the build:

- **The one LaunchLab feature with no counterpart is confirmed on the chain**: a taxed coin cannot have a Creator Lock on DBC. Issue #3 decides what replaces it.
- **The opening fee is the platform's revenue, not a tax on the coin.** It is the curve's trading fee, in SOL, 80% to the fee claimer and 20% to Meteora. By the knowledge base, not tested here, it is charged to the Creator's own first buy too unless the config sets `enable_first_swap_with_min_fee`.
- **The window is counted from the pool's activation, in whole periods**: the config stored ten periods of 3 seconds with a reduction of 4.9 points each, so the fee steps down, it does not slide.
- **A taxed coin's graduated pool is Compounding**, whether wanted or not.

## 4. Graduation and the keeper

### On mainnet: Meteora's keeper migrates taxed coins, in about a second

Read-only, 2026-12-09 (`out/mainnet_keeper.md`):

- 777 configs on mainnet carry a transfer fee on the coin, under 419 fee claimers, 592 of them quoted in SOL.
- 194 migrated pools sit on such a config.
- Of the 12 most recent, the migration was found for 10: all within 0 or 1 second of the curve completing.
- Meteora's keeper `9rpVELNUXLoMjAcc19UCVLJ73xjXNoYKENvRMHcci2V2` sent two of them, three and four slots after the completing buy: a 2.75% coin at a target of 85.36 SOL, and a 3% coin quoted in `Xs3oZwbH...` at 4.456 units.
- So the docs' "10 SOL" row is not an exact match that an 85 SOL target fails: such a pool was migrated (the keeper's rule for Jupiter-verified quotes worth over 750 USD covers SOL at any target of that size).
- The other eight were migrated inside the completing buy's own transaction, by seven different wallets, on configs with targets of 85.99 and 85.02 SOL and taxes of 0.75% to 2.25%: there the buy that completes the curve carries `migration_damm_v2` itself, and the buyer pays for it.

### On devnet and the local chain: our own keeper

Meteora's docs say its keeper runs on mainnet only, and the devnet run is what will show it (the step waits 120 seconds before acting).
On the clone the spike ran every step itself, signed and paid for by a wallet that is nobody in particular, on three coins: the standard one, the taxed one and a standard one with a Creator Lock (`src/q4_graduate.ts`).

1. **Detect.** When the completing buy lands, `quote_reserve` reaches `migration_quote_threshold` and `migration_progress` leaves 0: it reads 1 on a config with a Creator Lock (the locker is owed) and 2 on one without, and 3 with `is_migrated` 1 only after step 3.
2. **`create_locker`**, only when the config holds a Creator Lock (83,119 CU, any payer). On a config with none it is refused (`NotPermitToDoThisAction`, 6022). It moved the locked coins, 100,000,000,000 of them, from the pool into a Jupiter Lock escrow in the Creator's name; the Creator's own wallet held none.
3. **`migration_damm_v2`** (165,878 to 180,851 CU, 1,139 bytes, any payer, signed also by two new keypairs for the position NFTs). It creates the DAMM v2 pool at the curve's last price, deposits both sides, mints the position to the fee claimer and locks it.
4. **`withdraw_leftover`**: any wallet for a standard coin (19,452 CU); for a taxed coin the `leftover_receiver` must sign, since the leftover pays the tax.
5. **`partner_withdraw_surplus`** and the fee claims, the fee claimer's own.

What matters for the build:

- **The keeper pays the graduated pool's rent** and is not paid back: 22,621,080 lamports on the clone for a standard coin, 22,711,560 for a taxed one and 27,616,400 with a Creator Lock, at the clone's old rent (see Costs: about 37% of that on devnet and mainnet).
- **Graduation is no longer a wait on somebody else's crank.** Any wallet can send it, so the completing buy can carry it, as the mainnet pools above do; a buy and the migration are 704 and 1,139 bytes, more than one legacy transaction holds.
- **The graduated pool's fee is the config's**: 1.25% here (`cliff_fee_numerator` 12,500,000), free to choose from 0.10% to 10%.
- **Meteora takes 0.2% of the migrated liquidity at Graduation**, both sides: 400,000 lamports of the 200,000,000 target and 413,803,098.898036 coins, on a standard coin.
- **On a taxed coin it takes the tax rate's share of the SOL as well.** The pool received 193,611,999 lamports of the 200,000,000 raised and 200,291,614,000 coins of the 206,486,200,000 sent, the rest of the coins being the 3% tax withheld on the pool's vault (ours to harvest); DBC kept the unpaired 6,388,001 lamports as `protocol_migration_quote_fee_amount`.
- **The trader sold back on the graduated pool** and received exactly the DAMM v2 SDK's quote, on the standard and on the taxed pool.
- **The local chain must give DBC's pool authority SOL.** `FhVo3mqL8PW5pH5U2CN4XE33DokiyZnUwuGpH2hmHLuM` fronts the graduated pool's rent inside the instruction; with none, `migration_damm_v2` fails inside DAMM v2 with "insufficient lamports 0". It holds 103.5 SOL on devnet and 68.8 on mainnet, and `localnet.sh` clones it.

## 5. Configs: no closing, and what they cost

**A config cannot be closed or changed** (`src/q5_config.ts`).
The IDL of program 0.2.2 has 35 instructions; three close an account (`close_claim_protocol_fee_operator`, `close_operator_account`, `close_token_badge`) and none of them takes a `PoolConfig`; none has "update" or "set" in its name; the only instructions that take a config as writable are the three that create one.

So:

- A Graduation Target is a number of the Quote Asset's raw units, fixed when the config is made. When the asset's price moves, the target's value moves with it, and the remedy is a new config; the old one stays open, and anyone can still launch on it.
- The rent is spent for good: 3,028,200 lamports (0.0030282 SOL) for a config's 1,048 bytes on devnet and on mainnet.
- A config pins the Quote Asset, the target, the curve, the fee and its scheduler, SPL or Token-2022, the tax and who withdraws it, the Creator Lock's size and cliff, the graduated pool's fee, and who holds the graduated liquidity.
- Configs needed, per Quote Asset: one for a standard coin, one for each Creator Lock size offered, and one for each tax rate offered to Reward and Stoke Launches (the tax is the config's too).
  With stoker's 614 Quote Assets, three launch types and nothing else varied, that is about 1,840 configs and 5.6 SOL of rent; each tax step and each lock size multiplies its part.
  A target re-priced once a month for every asset is the same again each month.
- All of a platform's configs are found by one `getProgramAccounts` on `fee_claimer` (byte 40); `migration_quote_threshold` is at byte 264 and `transfer_fee_flag` at 220.

## 6. Meteora's terms, and the local chain

What is on record, from the knowledge base (`raw/findings/2026-10-26-meteora-licences.md`, `2026-10-28-meteora-launchpad-answers.md`, `2026-11-02-meteora-badge-answers.md`), none of it new today:

- The SDKs are MIT; the DBC and DAMM v2 program repositories carry the "Meteora Non-commercial Licence", which ends at once on breach and excludes organisations affiliated with a blockchain project.
- The Terms of Service ask written approval for commercial use (6.2(k)); Meteora's support said on 2026-10-27 that building on Meteora is permissionless and needs no approval, and that a launchpad built on it is not a competing product. That is a moderator's statement in a support ticket, not a signed agreement.
- Asked whether its binaries may run, unmodified and never redistributed, in local and CI tests, support answered on 2026-10-28: "I would suggest to test with the deployed devnet programs." The IDLs in the SDK packages may back clients and CPI bindings in a commercial program ("you can").
- Token-2022 Quote Assets with extensions need a badge that only Meteora grants; it has said it can badge a devnet stand-in.

What the spike adds:

- **From source: no.** The licence does not cover a commercial launchpad, the repository's main branch is the unreleased 0.2.3, and nothing was built or copied from it.
- **A clone of the deployed programs works.** `./localnet.sh` clones four programs and eight accounts from devnet at start, the bytes are identical to devnet's, and the whole of this spike ran on it: launch, trades, the tax, Graduation, the lock, the liquidity additions.
- **The binaries can never be committed.** Stoker's local chain keeps Raydium's programs as files in this public repository (`tools/localnet/fixtures/programs/*.so`); doing that with Meteora's would be redistribution, which is exactly what the question to Meteora ruled out. A local chain on Meteora fetches them from devnet when it starts.
- **Devnet alone is not a test bed.** Today is the proof: no faucet paid for a whole evening, and a suite that needs devnet SOL cannot run in CI.

So the choice is the owner's (issue #3): a local chain that clones from devnet at start, which works and which Meteora has neither allowed nor forbidden in writing, or devnet only, which Meteora suggested and which cannot carry a test suite.
The spike's recommendation is the clone, with the question put to Meteora once more in the open ticket, naming CI.

## Costs

The clone runs `solana-test-validator` 2.2.20, which still charges the rent of before the cut: 8,184,960 lamports for 1,048 bytes where devnet and mainnet charge 3,028,200 (both read today), a ratio of 2.70.
Compute units and bytes below are the deployed programs' own; units move by a few thousand from one run to the next, with the search for each new account's address.
The SOL figures are the clone's, so every rent in them is 2.70 times what devnet and mainnet charge; the devnet run will replace them.

| Action | Compute units | Bytes | Paid on the clone |
|---|---|---|---|
| `create_config2` | 30,726 (47,539 taxed) | 670 | 0.00819496 SOL; on devnet and mainnet the rent is 0.0030282 SOL |
| Launch, SPL coin with Metaplex metadata | 115,941 to 120,240 | 760 | 0.02450768 SOL, Metaplex's flat 0.01 SOL metadata fee included |
| Launch, Token-2022 coin (its metadata is in the mint) | 78,578 | 723 | 0.01235008 SOL |
| Curve buy, curve sell | 92,926 and 66,045 | 714 and 682 | the fee |
| `claim_trading_fee` | 49,056 | 838 | the fee, and one coin account the first time |
| `create_locker` | 83,119 | 689 | in the next row |
| `migration_damm_v2` | 165,878 to 180,851 | 1,139 | 0.0226 SOL (0.0276 with the locker) |
| `add_liquidity`, then `permanent_lock_position` | 72,338 and 6,850 | 728 and 367 | the fee |
| `create_position` | 48,157 to 49,657 | 548 | a position's and its NFT's rent |

What Meteora takes, measured: 20% of every curve fee; 0.2% of the graduated liquidity at Graduation; and on a taxed coin the tax rate's share of the raised quote at Graduation.
By the knowledge base, not measured here: 20% of the graduated pool's fees.

## Gotchas

- `pool.poolState.config`, not `pool.config`: every pool field is under `poolState`.
- A Creator Lock released whole at the cliff is refused when written with no period (`InvalidVestingParameters`): write it as the cliff amount less one raw unit, plus one period of one raw unit one second later, as the SDK does.
- `create_config2` through the SDK validates on the client first and throws its own errors; the spike builds the instruction from the IDL to hear the program.
- The DBC SDK needs `getSwapQuoteTransferFees` for a taxed coin's quote; without it the quote ignores the tax.
- DAMM v2's `collect_fee_mode` is numbered differently from DBC's: DBC's QuoteToken (0) becomes DAMM v2's OnlyB (1); Compounding is 2 in both.
- A Compounding pool keeps a little dead liquidity out of the first position: the pool's liquidity is 1,844,674,407,370,955,161,600 above the position's.
- `withdraw_leftover` is permissionless only when the leftover pays no tax.
- A taxed coin's "no authority" reads as the all-zero key, not as an absent one.
- `@solana/web3.js` confirms over a websocket one port above the RPC's: a local validator's gossip port must not sit there, and the scripts confirm by polling.
- The public mainnet RPC answers `getProgramAccounts` on DBC when the filter is a size and one `memcmp`, and 429s a burst of `getTransaction`; the scan paces itself.

## Not established

- **Real devnet transactions.** Everything in sections 1 to 4 that is not marked "simulated on devnet" or "mainnet" ran on the clone. `CLUSTER=devnet ./run.sh` reruns it on devnet once `devnet-airdrop` lands about 1 SOL, and this file then gains the explorer links.
- Whether anybody migrates our pools on devnet, and devnet's own costs: the same run.
- Whether Meteora's mainnet keeper would migrate every Quote Asset stoker offers: its rule names a list, Stock Token pairs worth 750 USD, and Jupiter-verified quotes; an asset outside all three needs our keeper, or the migration in the completing buy.
- Whether a buy and `migration_damm_v2` fit one transaction with a lookup table, or need the larger transaction format; the mainnet launchpad's own transactions were not decoded that far.
- Whether Surfpool, which CI uses in place of `solana-test-validator`, can start from devnet's programs without files in the repository.
- A Quote Asset other than SOL, and a badged Token-2022 one: devnet has no stock tokens and nine DBC badges.
- Meteora's written word on a cloned local chain and on CI.
- DBC 0.2.3, written and not deployed: the badge registry and the circuit breaker it brings were not exercised.

## How to run

```bash
bun install
bun src/q0_devnet_simulated.ts          # real devnet, nothing sent, no SOL
bun src/q4_mainnet_keeper.ts            # mainnet, read-only
./localnet.sh                           # a local clone of devnet's programs, in another terminal
solana -u http://127.0.0.1:8896 airdrop 500 "$(solana-keygen pubkey .keys/admin.json)"
./run.sh                                # the five steps on the clone
devnet-airdrop .keys/admin.json --target 2
CLUSTER=devnet ./run.sh                 # the same five steps on devnet
```

Keys are made on first use in the ignored `.keys/`.
Each step resumes from `out/$CLUSTER/state.json` and appends to `out/$CLUSTER/evidence.md`.
The clone listens on 8896 and 8897 and leaves 8899, stoker's own local chain, alone.

| File | What it does |
|---|---|
| `src/shape.ts` | The launch shape as one exact curve segment |
| `src/config.ts` | A launch type as `create_config2`'s arguments |
| `src/dbc.ts`, `src/damm.ts` | Launch, trade and read on DBC; swap, add and lock on DAMM v2 |
| `src/q0_devnet_simulated.ts` | Devnet's programs and its answer to every config, with nothing sent |
| `src/q1_shape.ts` | Question 1: the shape, a launch, trades, the fee split, a stranger's launch |
| `src/q3_tax_scheduler.ts` | Question 3: the tax and the opening fee, the refusals, the harvest |
| `src/q4_graduate.ts` | Question 4: three Graduations by a keeper of our own |
| `src/q4_mainnet_keeper.ts` | Question 4: who migrates taxed coins on mainnet |
| `src/q2_locked_position.ts` | Question 2: additions to a locked position |
| `src/q5_config.ts` | Question 5: no closing, rent, Meteora's cut at Graduation |
