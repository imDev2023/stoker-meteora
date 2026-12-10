# Spike: Meteora DBC and DAMM v2 in place of Raydium LaunchLab

Issue #2, step 2 of the map (#1).
Run on 2026-12-09, on real devnet.
Built only from Meteora's MIT SDKs, `@meteora-ag/dynamic-bonding-curve-sdk` 2.0.1 and `@meteora-ag/cp-amm-sdk` 1.5.1, and the IDLs they ship (DBC program 0.2.2).
No file of Meteora's program source is in this repository, no key came from stoker's folder, and no paid call was made.

## Status at a glance

| # | Question | Answer | Where the evidence comes from |
|---|---|---|---|
| 1 | Does DBC accept the launch shape, 1 trillion at 6 decimals with 79.31% sold? | **Yes.** `create_config2` accepts it at a 0.2 SOL target and at mainnet's 85 SOL; the coin launched, traded and graduated. | Real devnet |
| 2 | Can liquidity be added to an already locked DAMM v2 position? | **Yes.** `add_liquidity` works on a permanently locked position; the addition arrives unlocked and one `permanent_lock_position` locks it. A new locked position per addition works too. Both on the standard pool and on the taxed coin's Compounding pool. | Real devnet |
| 3 | A config with a transfer fee and a fee scheduler together, created and traded? | **Yes**, on the deployed 0.2.2, not only in 0.2.3. A 3% tax with a 50% to 1% opening fee was created, traded inside and after the window, taxed, harvested and graduated. | Real devnet |
| 4 | Does Meteora's keeper migrate a transfer-fee coin, how fast, and what must our own keeper do? | **On mainnet, yes, within about a second**, an 85 SOL target included. **On devnet nobody does**: three sold-out curves sat for 122 seconds each. A keeper of ours is one to three instructions that any wallet can send, and it cost 0.0084 SOL a Graduation. | Mainnet, read-only; real devnet |
| 5 | Can a config with a stale Graduation Target be closed, and what does a config cost? | **No**: no instruction closes or changes a config. A config costs 0.0030282 SOL of rent, for good, and anyone can launch on it for ever. | The IDL; real devnet |
| 6 | Meteora's terms, and may the program be built from source for the local chain? | **Not from source** (a non-commercial licence). A clone of the deployed devnet programs works end to end and is byte-identical; whether the project's local chain may rest on one is the owner's call, and the binaries can never be committed as stoker commits Raydium's. | The knowledge base's records of Meteora's answers; a local clone |

Three things the spike found that the map did not ask about, each of which the PRD must price in:

- **On a taxed coin Meteora keeps the tax rate's share of the raise at Graduation.** The coins sent to the graduated pool pay the coin's own transfer fee, so the pool takes that much less SOL beside them, and DBC books the SOL left over as its protocol migration fee: 6,388,001 lamports of a 200,000,000 target at a 3% tax, against 400,000 (the flat 0.2%) for a standard coin. At 85 SOL that is about 2.7 SOL at 3% and 4.4 SOL at 5%.
- **The Creator Lock is a property of the config**, not of the launch: its size and its cliff are the same for every coin on a config, so each lock size offered is a config of its own, for each Quote Asset.
  The spike's own locked config left the curve's sale whole and took the lock out of the pool's coins (the pool kept 10.69% of the supply), which is not ADR 0023's rule; #9's config builder takes it out of the sale, and devnet's program accepts that for every lock step (simulated 2026-12-10, `packages/chain/test/fixtures/devnet-simulated/configs.json`).
- **Anyone can launch on our config** by calling DBC themselves, and nothing can stop it or retire the config, so the Indexer decides what is a Stoker coin, never the config.

## Where the evidence comes from

1. **Real devnet** (`CLUSTER=devnet ./run.sh`, `out/devnet/evidence.md`): 47 transactions and 11 expected refusals, every one listed with its explorer link under "The devnet run" below.
   Every faucet refused that evening (see Gotchas), so the admin wallet was funded with 1.5 devnet SOL from the Solana CLI's own default devnet wallet on this machine; the whole run spent 0.287 SOL.
2. **Real devnet, nothing sent** (`src/q0_devnet_simulated.ts`, `out/devnet_simulated.md`): every config of this spike, and the ones the program must refuse, simulated against the deployed DBC with signature checks off. It ran before any SOL was to be had and covers configs the run did not create (a Creator Lock of a fifth, taxes of 1% and 5%).
3. **A local clone of devnet's programs** (`./localnet.sh`, `out/localnet/evidence.md`): the same five steps on a `solana-test-validator` that clones DBC, DAMM v2, the Locker and Metaplex from devnet, unmodified. It is how the scripts were written and it is question 6's evidence. The program bytes were hashed on both sides and are identical:

   | Program | Id | Last deployed (devnet slot) | Upgrade authority | Program bytes (sha256) | The local clone's bytes |
   |---|---|---|---|---|---|
   | DBC | `dbcij3LWUppWqq96dh6gJWwBifmcGfLSB5D4DuSMaqN` | 508712305 | `DHLXnJdACTY83yKwnUkeoDjqi4QBbsYGa1v8tJL76ViX` | `5edf76d972abaf35...` | identical |
   | DAMM v2 | `cpamdpZCGKUy5JxQXB4dcpGPiikHawvSWAd6mEn1sGG` | 503166267 | the same | `82bb9375921bb800...` | identical |
   | Locker (Jupiter Lock) | `LocpQgucEQHbqNABEYvBvwoxCPsSbG91A1QaQhQQqjn` | 366583728 | the same | `157d4c43f30166b1...` | identical |

   Every amount the clone computed (what a config stores, what a trade pays, what Graduation leaves) came out the same on devnet; only rent and compute units differ.
4. **Mainnet, read-only** (`src/q4_mainnet_keeper.ts`, `out/mainnet_keeper.md`): three `getProgramAccounts` reads and a sample of transactions through the public RPC; nothing was sent.

## 1. The launch shape

**Accepted.**
The shape is a fixed supply of 1,000,000,000,000 coins at 6 decimals (10^18 raw units, which fits DBC's `u64` with room), 793,100,000,000 of them sold on the curve and the rest paired with the Graduation Target at Graduation.
On DBC a constant-product curve is a config whose curve has one point: one liquidity from the start price to the graduation price.
`src/shape.ts` solves it in integers: with T the target, M the coins for the pool and B the coins sold, the graduation square-root price is `sqrt(T / M)` and the start is `T / (B x graduation)`, a price multiple of (B / M)^2, 14.69 times.

| Config | Devnet's answer | Compute units | Sold on the curve | Pooled | Leftover (raw units) |
|---|---|---|---|---|---|
| Standard coin, target 0.2 SOL, flat 1% | created | 30,564 | 793,098,450,550.981698 (79.3098%) | 206,901,549,449.018021 | 281 |
| Standard coin, target 85 SOL, flat 1% | created | 30,514 | 793,099,924,841.249110 (79.3100%) | 206,900,075,158.750854 | 36 |
| Standard coin with an opening fee, 50% to 1% over 30 s, target 85 SOL | accepted (simulated) | 30,364 | the same | the same | 36 |
| Taxed coin (3%, immutable) with the opening fee, target 0.2 SOL | created | 47,377 | 793,099,999,999.994542 | 206,900,000,000.000471 | 4,987 |
| The same at 85 SOL | accepted (simulated) | 48,847 | 793,099,999,999.999970 | 206,900,000,000.000024 | 6 |

DBC stored for the 0.2 SOL config `swap_base_amount` 793098450550981698, `migration_base_threshold` 206901549449018021 and `migration_sqrt_price` 573527801524263, exactly what the solver computed.
A Creator launched a coin on it (`initialize_virtual_pool_with_spl_token`, 105,977 CU, 760 bytes), a trader bought with 0.02 SOL and sold half, and every received amount equalled the SDK's quote to the raw unit.

What matters for the build:

- **79.31% is not exact, and cannot be.** DAMM v2's graduated position spans DBC's price range, not zero to infinity, so pairing the target takes a little more than 206.9 billion coins: 75,159 coins more at 85 SOL (0.0000075% of the supply) and 1.55 million more at 0.2 SOL. The curve sells that much less. A taxed coin's pool is Compounding, plain constant product, and comes out exact to 30 raw units at 85 SOL.
- **DBC rounds every step and refuses one raw unit too many** (`InvalidTokenSupply`, 6020), so the curve is solved against DBC's own arithmetic. The SDK's `getMigrationThresholdPrice`, `getBaseTokenForSwap`, `getSwapAmountWithBuffer` and `getMigrationBaseToken` mirror it and agreed with what the chain stored.
- **The SDK's own `buildCurve` also produces an accepted config** for this shape (`percentageSupplyOnMigration: 20.69`, simulated on devnet, 30,407 CU), so the exact solver is a choice, not a need; it is kept because it puts the Graduation price exactly on the curve's last point and leaves a leftover of a few raw units, not a rounding surprise.
- **A few raw units are left over** and go to the config's `leftover_receiver` by `withdraw_leftover` after Graduation (1,195 raw units on the standard coin, about 0.001 of a coin).
- **A buy near the end must be a partial fill.** `swap2` in `PartialFill` mode takes only what the curve has left; the completing buy offered 0.2009 SOL and was charged 0.19325. After it, any buy fails with `PoolIsCompleted` (6013).
- **Meteora's share is 20% of every curve fee**, measured: of 311,177 lamports of fees on two trades the protocol took 62,235 (19.9999%) and the fee claimer 248,942. A flat 1% therefore nets the platform 0.8%.
- **A fee claim opens an account for the coin.** `claim_trading_fee` wants a distinct, valid account in its coin slot even when it claims only SOL, so the first claim on each coin pays one account's rent (754,475 lamports). A wallet that is not the fee claimer is refused (`Unauthorized`, 6053).
- **Anyone can launch on our config.** A wallet that was neither the platform's nor the Creator's created a pool on it with one direct call to DBC.

## 2. Liquidity added to a locked position

**It can.**
After Graduation the whole graduated liquidity sits in one position whose NFT the fee claimer holds, permanently locked (the config asked for 100% to the partner, locked).
On the standard coin's pool and on the taxed coin's Compounding pool (`src/q2_locked_position.ts`, devnet):

| Step | Standard pool | Taxed coin's pool |
|---|---|---|
| Position before | unlocked 0, permanently locked 118426463205884833401887694190222 | unlocked 0, permanently locked 114872808742664566182809864508416 |
| `add_liquidity` of 0.005 SOL and the coins beside it, to that locked position | accepted (49,965 CU): unlocked 9935647584594637348883611043171, locked unchanged | accepted (55,331 CU): unlocked 9643382122363009615156344697511, locked unchanged |
| `permanent_lock_position` on what was added | accepted (6,796 CU): unlocked 0, locked 128362110790479470750771305233393, and the pool's `permanent_lock_liquidity` the same | accepted (6,796 CU): unlocked 0, locked 124516190865027575797966209205927, and the pool's the same |
| `remove_liquidity` of what was just locked | refused, `InsufficientLiquidity` (DAMM v2's 6023) | refused, the same |
| A new position, `add_liquidity`, `permanent_lock_position` | accepted (51,525 + 49,032 + 6,800 CU) | accepted (51,525 + 54,407 + 6,800 CU) |
| `claim_position_fee` on the locked position | paid 1,698,157 lamports | paid 1,638,640 lamports |

What matters for the build:

- **An addition is unlocked until it is locked.** `add_liquidity` puts it in the position's `unlocked_liquidity`; the lock is a second instruction. The two were sent apart here (728 and 367 bytes); a job sends them in one transaction, so nothing of the platform's is ever unlocked between two.
- **One position is enough.** Stoker on Raydium makes a locked position per addition; on DAMM v2 the additions can all go into the position Graduation made, so a coin keeps one position and one fee claim. A position of its own per addition also works and costs a position's rent each time.
- **A locked position still earns**, and its holder claims the fees in SOL.
- **A taxed coin's deposit pays the tax.** Adding liquidity is a transfer, so 3% of the coins deposited were withheld on the pool's vault; the withheld authority took them back from there (30,183,140,881.482078 coins from the vault after the sells and the two additions, one Token-2022 instruction, 2,488 CU). The Stoke Launch and the Reward Liquidity lose nothing to it, but each addition leaves a tax behind to harvest again.
- **The other side must be bought.** A tax arrives in coins, and an addition needs SOL beside them, so part of it is sold on the pool first, paying the pool's fee and the tax on that sell.

## 3. A transfer fee and a fee scheduler together

**Allowed and working on the deployed program** (`src/q3_tax_scheduler.ts`, devnet).
The config: Token-2022, a 3% transfer fee with `migrated_transfer_fee_authority_option` Immutable and the withheld authority the Partner, and a linear fee scheduler from 50% to 1% in ten steps over 30 seconds.
It was created (47,377 CU), launched (`initialize_virtual_pool_with_token2022`, 79,323 CU) and traded.

| Trade | The curve's fee | The tax |
|---|---|---|
| A buy of 0.01 SOL that landed three periods after the launch | 3,530,000 lamports, 35.30% | 3% of the coins bought, withheld on the buyer's account |
| A buy of 0.01 SOL after the window | 100,000 lamports, 1.00% | the same |
| A sell of half of that | 1% | 3% of the coins sold, withheld on the pool's own coin vault |

On the clone, where a transaction lands at once, the first buy paid the full 50.00%.
After the window every amount received equalled the SDK's quote, which already takes the tax off, so a slippage floor is set on the wallet-side figure, as on LaunchLab.

The mint as DBC made it: supply 10^18, no mint authority, a 300 bps transfer fee with no fee config authority (so the tax is fixed for good), and the fee claimer as the withdraw-withheld authority.
The fee claimer withdrew the withheld tax from the trader's account and from the pool's vault in one Token-2022 instruction (24,605 CU), and a wallet that is not the authority was refused (Token-2022's error 4, owner mismatch).

What devnet's program refuses (simulated against it, by both devnet steps):

| Config | Refusal |
|---|---|
| A transfer fee with a Creator Lock (locked vesting of a tenth of the supply, a lock the program accepts on a standard coin) | `InvalidVestingParameters` (6031) |
| A transfer fee with a graduated pool that does not compound | `InvalidMigratedPoolFee` (6044) |
| A transfer fee of 10.01% | `InvalidTransferFeeParameters` (6084) |
| A transfer fee of 1% and of 5% | accepted |

What matters for the build:

- **The one LaunchLab feature with no counterpart is confirmed on the chain**: a taxed coin cannot have a Creator Lock on DBC. Issue #3 decides what replaces it.
- **The opening fee is the platform's revenue, not a tax on the coin.** It is the curve's trading fee, in SOL, 80% to the fee claimer and 20% to Meteora. By the knowledge base, not tested here, it is charged to the Creator's own first buy too unless the config sets `enable_first_swap_with_min_fee`.
- **The fee steps down, it does not slide, and a quote goes stale with each step.** The config stored ten periods of 3 seconds with a reduction of 4.9 points each. The first devnet buy was quoted before the period it landed in and received 87,388,790,932 coins against a quote of 75,107,322,077: inside the window a quote is a floor that moves in the buyer's favour.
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

### On devnet: nobody but us

Three curves were bought out on devnet, the standard coin's, the taxed coin's and one of a standard coin with a Creator Lock, and each was left alone for 122 seconds: `is_migrated` stayed 0 on all three.
Then a wallet that is nobody in particular ran every step a keeper of our own would (`src/q4_graduate.ts`):

1. **Detect.** When the completing buy lands, `quote_reserve` reaches `migration_quote_threshold` and `migration_progress` leaves 0: it reads 1 on a config with a Creator Lock (the locker is owed) and 2 on one without, and 3 with `is_migrated` 1 only after step 3.
2. **`create_locker`**, only when the config holds a Creator Lock (69,350 CU, any payer). On a config with none it is refused (`NotPermitToDoThisAction`, 6022). It moved the locked coins, 100,000,000,000 of them, from the pool into a Jupiter Lock escrow in the Creator's name; the Creator's own wallet held none.
3. **`migration_damm_v2`** (142,925 to 169,156 CU, 1,139 bytes, any payer, signed also by two new keypairs for the position NFTs). It creates the DAMM v2 pool at the curve's last price, deposits both sides, mints the position to the fee claimer and locks it.
4. **`withdraw_leftover`**: any wallet for a standard coin (14,802 CU); for a taxed coin the `leftover_receiver` must sign, since the leftover pays the tax.
5. **`partner_withdraw_surplus`** and the fee claims, the fee claimer's own.

What matters for the build:

- **The keeper pays the graduated pool's rent** and is not paid back: 8,378,600 lamports for a standard coin, 8,412,075 for a taxed one and 10,229,875 with a Creator Lock.
- **Graduation is no longer a wait on somebody else's crank.** Any wallet can send it, so the completing buy can carry it, as the mainnet pools above do; a buy and the migration are 704 and 1,139 bytes, more than one legacy transaction holds.
- **The graduated pool's fee is the config's**: 1.25% here (`cliff_fee_numerator` 12,500,000), free to choose from 0.10% to 10%.
- **Meteora takes 0.2% of the migrated liquidity at Graduation**, both sides: 400,000 lamports of the 200,000,000 target and 413,803,098.898036 coins, on a standard coin.
- **On a taxed coin it takes the tax rate's share of the SOL as well.** DBC booked 6,388,001 lamports as `protocol_migration_quote_fee_amount` on the 3% coin. The clone's migration shows where it comes from: the pool received 193,611,999 lamports of the 200,000,000 raised and 200,291,614,000 coins of the 206,486,200,000 sent, the rest of the coins being the 3% tax withheld on the pool's vault (ours to harvest), and the SOL left unpaired staying with the protocol.
- **The trader sold back on the graduated pool** and received exactly the DAMM v2 SDK's quote, on the standard and on the taxed pool.
- **A local chain must give DBC's pool authority SOL.** `FhVo3mqL8PW5pH5U2CN4XE33DokiyZnUwuGpH2hmHLuM` fronts the graduated pool's rent inside the instruction; on a clone where it held none, `migration_damm_v2` failed inside DAMM v2 with "insufficient lamports 0". It holds 103.5 SOL on devnet and 68.8 on mainnet, and `localnet.sh` clones it.

## 5. Configs: no closing, and what they cost

**A config cannot be closed or changed** (`src/q5_config.ts`).
The IDL of program 0.2.2 has 35 instructions; three close an account (`close_claim_protocol_fee_operator`, `close_operator_account`, `close_token_badge`) and none of them takes a `PoolConfig`; none has "update" or "set" in its name; the only instructions that take a config as writable are the three that create one.

So:

- A Graduation Target is a number of the Quote Asset's raw units, fixed when the config is made. When the asset's price moves, the target's value moves with it, and the remedy is a new config; the old one stays open, and anyone can still launch on it.
- The rent is spent for good: 3,028,200 lamports (0.0030282 SOL) for a config's 1,048 bytes, paid four times on devnet and read on mainnet.
- A config pins the Quote Asset, the target, the curve, the fee and its scheduler, SPL or Token-2022, the tax and who withdraws it, the Creator Lock's size and cliff, the graduated pool's fee, and who holds the graduated liquidity.
- Configs needed, per Quote Asset: one for a standard coin, one for each Creator Lock size offered, and one for each tax rate offered to Reward and Stoke Launches (the tax is the config's too).
  With stoker's 614 Quote Assets, three launch types and nothing else varied, that is about 1,840 configs and 5.6 SOL of rent; each tax step and each lock size multiplies its part.
  A target re-priced once a month for every asset is the same again each month.
- All of a platform's configs are found by one `getProgramAccounts` on `fee_claimer` (byte 40), which devnet's public RPC answered; `migration_quote_threshold` is at byte 264 and `transfer_fee_flag` at 220.

## 6. Meteora's terms, and the local chain

What is on record, from the knowledge base (`raw/findings/2026-10-26-meteora-licences.md`, `2026-10-28-meteora-launchpad-answers.md`, `2026-11-02-meteora-badge-answers.md`), none of it new today:

- The SDKs are MIT; the DBC and DAMM v2 program repositories carry the "Meteora Non-commercial Licence", which ends at once on breach and excludes organisations affiliated with a blockchain project.
- The Terms of Service ask written approval for commercial use (6.2(k)); Meteora's support said on 2026-10-27 that building on Meteora is permissionless and needs no approval, and that a launchpad built on it is not a competing product. That is a moderator's statement in a support ticket, not a signed agreement.
- Asked whether its binaries may run, unmodified and never redistributed, in local and CI tests, support answered on 2026-10-28: "I would suggest to test with the deployed devnet programs." The IDLs in the SDK packages may back clients and CPI bindings in a commercial program ("you can").
- Token-2022 Quote Assets with extensions need a badge that only Meteora grants; it has said it can badge a devnet stand-in.

What the spike adds:

- **From source: no.** The licence does not cover a commercial launchpad, the repository's main branch is the unreleased 0.2.3, and nothing was built or copied from it.
- **A clone of the deployed programs works.** `./localnet.sh` clones four programs and eight accounts from devnet at start, the bytes are identical to devnet's, and the whole of this spike ran on it with the same results as devnet: launch, trades, the tax, Graduation, the lock, the liquidity additions.
- **The binaries can never be committed.** Stoker's local chain keeps Raydium's programs as files in this public repository (`tools/localnet/fixtures/programs/*.so`); doing that with Meteora's would be redistribution, which is exactly what the question to Meteora ruled out. A local chain on Meteora fetches them from devnet when it starts.
- **Devnet alone is not a test bed.** This run is the proof: no faucet paid for a whole evening, the public RPC ended the first attempt with "Connection rate limits exceeded" after 15 transactions, and 47 transactions took twelve minutes at the pace it tolerates.

So the choice is the owner's (issue #3): a local chain that clones from devnet at start, which works and which Meteora has neither allowed nor forbidden in writing, or devnet only, which Meteora suggested and which cannot carry a test suite.
The spike's recommendation is the clone, with the question put to Meteora once more in the open ticket, naming CI.

## Costs

Paid on devnet, whose rent equals mainnet's (3,028,200 lamports for 1,048 bytes on both, read the same day).

| Action | Compute units | Bytes | Paid on devnet |
|---|---|---|---|
| `create_config2` | 30,564 (47,377 taxed) | 670 | 0.0030382 SOL |
| Launch, SPL coin with Metaplex metadata | 98,141 to 113,276 | 760 | 0.015373725 SOL, Metaplex's flat 0.01 SOL metadata fee included |
| Launch, Token-2022 coin (its metadata is in the mint) | 79,323 | 723 | 0.004575475 SOL |
| Curve buy, curve sell | 65,017 and 44,908 | 714 and 682 | the fee |
| `claim_trading_fee` | 31,668 | 838 | the fee, and 0.000754475 SOL for one coin account the first time |
| `create_locker` | 69,350 | 689 | in the next row |
| `migration_damm_v2` | 142,925 to 169,156 | 1,139 | 0.0083786 SOL (0.008412075 taxed, 0.010229875 with the locker) |
| `add_liquidity`, then `permanent_lock_position` | 49,965 and 6,796 | 728 and 367 | the fee |
| `create_position` | 51,525 | 548 | a position's and its NFT's rent |

What Meteora takes, measured: 20% of every curve fee; 0.2% of the graduated liquidity at Graduation; and on a taxed coin the tax rate's share of the raised quote at Graduation.
By the knowledge base, not measured here: 20% of the graduated pool's fees.

The clone runs `solana-test-validator` 2.2.20, which still charges the rent of before the cut (8,184,960 lamports for 1,048 bytes, 2.70 times devnet's) and meters more compute units, so its SOL and CU figures in `out/localnet/evidence.md` are not the real clusters'.

## Gotchas

- `pool.poolState.config`, not `pool.config`: every pool field is under `poolState`.
- A Creator Lock released whole at the cliff is refused when written with no period (`InvalidVestingParameters`): write it as the cliff amount less one raw unit, plus one period of one raw unit one second later, as the SDK does.
- `create_config2` through the SDK validates on the client first and throws its own errors; the spike builds the instruction from the IDL to hear the program.
- The DBC SDK needs `getSwapQuoteTransferFees` for a taxed coin's quote.
- DAMM v2's `collect_fee_mode` is numbered differently from DBC's: DBC's QuoteToken (0) becomes DAMM v2's OnlyB (1); Compounding is 2 in both.
- A Compounding pool keeps a little dead liquidity out of the first position: the pool's liquidity is 1,844,674,407,370,955,161,600 above the position's.
- `withdraw_leftover` is permissionless only when the leftover pays no tax.
- A taxed coin's "no authority" reads as the all-zero key, not as an absent one.
- `@solana/web3.js` confirms over a websocket one port above the RPC's: a local validator's gossip port must not sit there, and the scripts confirm by polling.
- The public devnet RPC answers 429 "Connection rate limits exceeded" to a script's natural pace, and web3.js gives up after a few quick retries: on devnet the scripts send one request at a time, a third of a second apart, and wait a 429 out.
- The public mainnet RPC answers `getProgramAccounts` on DBC when the filter is a size and one `memcmp`, and 429s a burst of `getTransaction`; the scan paces itself.
- Devnet SOL on 2026-12-09, from 19:58 UTC for over forty minutes: Alchemy's devnet `requestAirdrop` answered 429 ("rate-limited due to unusually high global traffic"), Helius's faucet 500, the public RPC faucet 410, and none of the 24 `devnet-pow` faucets can pay a reward of even 0.01 SOL; dRPC, Infura, GetBlock and a second Helius key gave no airdrop either.

## Not established

- Whether Meteora's mainnet keeper would migrate every Quote Asset stoker offers: its rule names a list, Stock Token pairs worth 750 USD, and Jupiter-verified quotes; an asset outside all three needs our keeper, or the migration in the completing buy.
- Whether a buy and `migration_damm_v2` fit one transaction with a lookup table, or need the larger transaction format; the mainnet transactions that carry both were not decoded that far.
- Whether Surfpool, which CI uses in place of `solana-test-validator`, can start from devnet's programs without files in the repository.
- A Quote Asset other than SOL, and a badged Token-2022 one: devnet has no stock tokens and nine DBC badges.
- Meteora's written word on a cloned local chain and on CI.
- The Creator claiming a lock at its cliff: the cliff is seven days after the Graduation of 2026-12-09.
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
CLUSTER=devnet ./run.sh                 # the same five steps on devnet, about twelve minutes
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

## The devnet run

The spike's wallets: admin `DNcvJV6C379GwyCyKRPjeZKqC1fDekeMTe3sbiPQgpW7`, the platform (every config's fee claimer) `FAvoMQT2JXoeos64VUpJEHUG1yoJqfn6gsJgADZcDJ7W`.
The first attempt stopped at the public RPC's rate limit after question 3's first buys and was resumed from its state file, which is why question 3 has two headings in `out/devnet/evidence.md` and two buys "after the window".

### Question 1: the launch shape (devnet, 2026-12-09T20:40:45.346Z)

- OK: q1 standard coin, 1 trillion at 6 decimals, 79.31% sold, flat 1%: create_config2: [tx](https://explorer.solana.com/tx/2HLGzSUTjpMRwftF8oQqkp5jhCCxnEN4F7vc1F2mHYwUAGtWsu2Kzuy7yv3mGmM5Bn9ANwntupwYchzQg4Q1PvxN?cluster=devnet) (30,564 CU, 670 bytes, slot 531306526)
- OK: q1 the same shape at mainnet's 85 SOL target (created only): create_config2: [tx](https://explorer.solana.com/tx/5vZYbpr8MtGE8qiHRyma5pKrsv1NFmbsn2sCtwLD6ttEdm4yt9h46pUa1mc7MiYVRCL3PGsGXm8thSHS9FrKLJBe?cluster=devnet) (30,514 CU, 670 bytes, slot 531306543)
- OK: q1: launch SPK1: [tx](https://explorer.solana.com/tx/3cZWEwpWuyJwaMAMqL3oQaJqd8jEeLaDQto2ttDBzePcGj2hfiP7NMVKGG9MNv6CeUSqReHDLDbvB6XXmLeoENhw?cluster=devnet) (105,977 CU, 760 bytes, slot 531306560)
- OK: q1 trader buys with 0.02 SOL: [tx](https://explorer.solana.com/tx/5wEM1X1L7ckbVyttdot7GZGHkuaJG5ZXNr7JHJK1pUYKjhY8VEQPN8y3tvFtag7khBKRHKaT7TAXLdGHaKCveW9m?cluster=devnet) (65,017 CU, 714 bytes, slot 531306596)
- OK: q1 trader sells half: [tx](https://explorer.solana.com/tx/2f9fxvQ2DXhU7dt9NWM8t4Vt8GUVHxJY3gRyTjpcdUctS1GdWgy6Rb8ZAWLtzf64DgA1vxSu1vr7rAWiJhKa1Kji?cluster=devnet) (44,908 CU, 682 bytes, slot 531306620)
- Expected failure: q1 claim_trading_fee by a wallet that is not the fee claimer: Unauthorized (6053): Not permit to do this action
- OK: q1 claim_trading_fee (the fee claimer): [tx](https://explorer.solana.com/tx/4YPyj4xiTK3Zv4EL83ZTLToa1iUqTwnDqoqF1y7Q8BRKGKBGXdJbNFUYKCqD1rUDsHYJbGPJQZEohr8KNznWgwS1?cluster=devnet) (31,668 CU, 838 bytes, slot 531306659)
- OK: q1 a wallet we do not know launches on our config: launch NOPE: [tx](https://explorer.solana.com/tx/3ue8kWA7vr2KKDMNNn7hTCa4xrmxDcBxwAJ2wB7N1Zd2tB2F7sXKEWdiriCiNUHz1YZJiVNYZ7HBFCdxhHaAbVGm?cluster=devnet) (113,276 CU, 754 bytes, slot 531306682)

### Question 3: a transfer fee and a fee scheduler together (devnet, 2026-12-09T20:41:48.144Z)

- Expected failure: q3 a transfer fee with a Creator Lock (locked vesting of a tenth of the supply): InvalidVestingParameters (6031): Invalid vesting parameters
- Expected failure: q3 a transfer fee with a graduated pool that collects its fee in the quote, not compounding: InvalidMigratedPoolFee (6044): Invalid migrated pool fee params
- Expected failure: q3 a transfer fee of 10.01%: InvalidTransferFeeParameters (6084): Invalid transfer fee parameters
- OK: q3 taxed coin: 3% transfer fee, immutable, with a fee scheduler 50% to 1% over 30 s: create_config2: [tx](https://explorer.solana.com/tx/2sX7JxsiacSTxZ7NEgMZvXGqeTfauJTMXQyKfS8axZLtmFL6VmBWzfoD8W9j74P7jiyC8VPvt5y6HdJpQBvB7f9h?cluster=devnet) (47,377 CU, 674 bytes, slot 531306740)
- OK: q3: launch SPK3: [tx](https://explorer.solana.com/tx/46VQiwPwwbaDVnMp7pwXN5Rajr9ufvmsDS5Yd2y7EQsWfgYE9aPSqhLhuCE3aZFqS1bC3WHzdoLNj8oviX3PPbd3?cluster=devnet) (79,323 CU, 723 bytes, slot 531306764)
- OK: q3 trader buys with 0.01 SOL seconds after the launch: [tx](https://explorer.solana.com/tx/big6ut5qWDSWpzKfkZbQWS1e2PnWz6DRsfuAV7UvyGaXLF1u5hg699tmPvYAWuU9RJN6mtXbWXLjiw2EaxiQM58?cluster=devnet) (72,660 CU, 746 bytes, slot 531306798)
- OK: q3 trader buys with 0.01 SOL after the window: [tx](https://explorer.solana.com/tx/33sxD2yR7wUDEHa4gyQJBY9cPgPaZzZZx3wA9q8WT1ffiCXfCbAqbHyzSiiMnmmuJVNiksgF9tV6bzAEiG7471yw?cluster=devnet) (52,488 CU, 736 bytes, slot 531306924)

### Question 1: the launch shape (devnet, 2026-12-09T20:43:32.739Z)

### Question 3: a transfer fee and a fee scheduler together (devnet, 2026-12-09T20:43:44.584Z)

- OK: q3 trader buys with 0.01 SOL after the window: [tx](https://explorer.solana.com/tx/4scexGC4eXxHCNNVZ9bo5H5jKkEXr6wjjVMvjqws6PXic9bbzzwsiUtsWxqRGUQ996W2ZAoWK3C331GRBB87so7e?cluster=devnet) (52,480 CU, 736 bytes, slot 531307200)
- OK: q3 trader sells half of that buy: [tx](https://explorer.solana.com/tx/3Na7a9SD58672my2s47Z1ZwgMsmX7t6kr6ELbeCyKXJD5ZN2Vead2jBizMZeH5faxqcmfSkzNGiemGQaSCmR1gi5?cluster=devnet) (50,191 CU, 714 bytes, slot 531307234)
- Expected failure: q3 a wallet that is not the withheld authority withdraws the tax: custom (4)
- OK: q3 the fee claimer withdraws the withheld tax from the trader's account and the pool's vault: [tx](https://explorer.solana.com/tx/5BDfvQLJVbkyUNL3gJbVd7JcN1v81devifYYcLGEkMNJULX4K8T5JVVyzkVncjzsJFvyYEAX3eLUDq5F4GJ3G8S9?cluster=devnet) (24,605 CU, 419 bytes, slot 531307258)

### Question 4: Graduation and the keeper (devnet, 2026-12-09T20:44:08.988Z)

- OK: q4 standard coin with a Creator Lock: a tenth of the supply, released seven days after Graduation: create_config2: [tx](https://explorer.solana.com/tx/5WVyXk7PwVf8c5zTmM4q8W4Sg1E1AAGWvqaUikC1sLx1AfgYxmFnppHZDsERynxgvEYaCbWGgV6UJ6qvBKeh37tr?cluster=devnet) (30,578 CU, 670 bytes, slot 531307306)
- OK: q4 lock: launch SPK4: [tx](https://explorer.solana.com/tx/5oY7Prih36JyzF6j4HWc1WoyrhAkEgvUeiREoYkz38T74AY3ZhWTy9ECLaBfPMcZULcejm9pDw9yduqKWvxkEjb?cluster=devnet) (98,141 CU, 758 bytes, slot 531307332)

**q1: the standard coin [`H3Z7Y6pBztGdJU251hfutUGrBx9xuMDtrYgch5reHiz2`](https://explorer.solana.com/address/H3Z7Y6pBztGdJU251hfutUGrBx9xuMDtrYgch5reHiz2?cluster=devnet)**

- OK: q1 trader buys the curve out (a partial fill of up to 0.200893543 SOL for the 0.19131766 left): [tx](https://explorer.solana.com/tx/YSaNHnUeAFXF4xPDK4RPkGtLEYjYN2TqGpZKo3HFyAHdiAeuFWcXp1hD7kSEDdo5uwa7YuPf4jGTNX8hNyZweAY?cluster=devnet) (49,987 CU, 704 bytes, slot 531307369)
- Expected failure: q1 a buy after the curve is complete: PoolIsCompleted (6013): Pool is completed
- q1: nobody migrated the pool in the 122 s after it completed (is_migrated 0), so our own keeper does:
- Expected failure: q1 create_locker on a config with no Creator Lock: NotPermitToDoThisAction (6022): Not permit to do this action
- OK: q1 keeper: migration_damm_v2: [tx](https://explorer.solana.com/tx/2virvTknph1P1kfiCXZK4qzdAboMYy76LWniVu5e16w4mxq1VEfuiABi9XPR2oWNxTSsRg52C2eAgeBhWunQhHsh?cluster=devnet) (153,452 CU, 1139 bytes, slot 531307895)
- OK: q1 withdraw_leftover, sent by a wallet that is nobody in particular: [tx](https://explorer.solana.com/tx/4hcgdp6SiZJbwpWyYftHkrEWbYuDhMWX7rbW9ARqctzoTZ4R8FNVWWu26xXejWKRK8ALf4gHjw4oqQbxW7zdLMiU?cluster=devnet) (14,802 CU, 515 bytes, slot 531307922)
- OK: q1 partner_withdraw_surplus: [tx](https://explorer.solana.com/tx/LSdSzvgXK4cLzzbPs5843aTgWrqXdfaL8CnrTgdyfdxZ985odwqZvCktRXJhu6awFPuW7P36HBXgQcjLkfqAbkT?cluster=devnet) (29,542 CU, 564 bytes, slot 531307942)
- OK: q1 trader sells 713788605495882705 raw coins on the graduated pool: [tx](https://explorer.solana.com/tx/2sYGMdkoRVX9EThLUgyQy7YAM4WEee7yHg4p5RDXkrxs2o7G7J57BmYFkFwq4fMmfaRRwarUnV11wcUc2xCv7Uyp?cluster=devnet) (35,958 CU, 658 bytes, slot 531307968)

**q3: the taxed coin [`Bboto3QN3GpQ2oaLxaZnWT3dtCM1pHDvsTegkPUBY924`](https://explorer.solana.com/address/Bboto3QN3GpQ2oaLxaZnWT3dtCM1pHDvsTegkPUBY924?cluster=devnet)**

- OK: q3 trader buys the curve out (a partial fill of up to 0.192816727 SOL for the 0.183625455 left): [tx](https://explorer.solana.com/tx/s3AebV3bxtyYZpxwbcmtjKoYFXVMMCEb8ZPdLCBPxcgaD3L5xuwN4sm2umTX6myxMBonK53QribmGMy54YLR348?cluster=devnet) (55,440 CU, 736 bytes, slot 531308005)
- Expected failure: q3 a buy after the curve is complete: PoolIsCompleted (6013): Pool is completed
- q3: nobody migrated the pool in the 122 s after it completed (is_migrated 0), so our own keeper does:
- OK: q3 keeper: migration_damm_v2: [tx](https://explorer.solana.com/tx/42q7QWoebr5GuHH9ro69fpC8KoaHWKMs25xggHnVYHJYfA79MZQFvW7iABwJc9NezVwUEosmHhgNTT39D8ktwBdy?cluster=devnet) (169,156 CU, 1139 bytes, slot 531308536)
- OK: q3 withdraw_leftover, signed by the leftover receiver: [tx](https://explorer.solana.com/tx/5PkenFheyN5BxoUmSjDq9xicr6MSwaXd5tU4DWcGiA6c3wujLxbySwYtvLn8qCoeCfadkftYNWm4SpsKUPGmb8H1?cluster=devnet) (21,337 CU, 483 bytes, slot 531308576)
- OK: q3 partner_withdraw_surplus: [tx](https://explorer.solana.com/tx/4HgEd5SJY9BQdWUfhsRZrJ6C4qMLbxdnDDgFdcX99Kg4qu7trhanyH25KKwLQuDbFvx8CHxx8mYQHbQ7c5yqUGhd?cluster=devnet) (29,531 CU, 564 bytes, slot 531308590)
- OK: q3 trader sells 686922739021659548 raw coins on the graduated pool: [tx](https://explorer.solana.com/tx/5bi8P6GAam7NYn9jGhmDqQdq5966nZBcsFupetYvEjUvJxQQ1AibStGoTrHy3c7PWDL6G52wPU4DBpAXMBQw5rUn?cluster=devnet) (43,342 CU, 690 bytes, slot 531308620)

**q4lock: the standard coin with a Creator Lock [`724By13SGRuQA4ZkgmT4SHhBN6CefX8haUzqGL3fYkT9`](https://explorer.solana.com/address/724By13SGRuQA4ZkgmT4SHhBN6CefX8haUzqGL3fYkT9?cluster=devnet)**

- OK: q4lock trader buys the curve out (a partial fill of up to 0.21001 SOL for the 0.2 left): [tx](https://explorer.solana.com/tx/4XSbCN7SgDE38zV1DLt4DGjcnDaanpg4nAz24tmq8dq6EoZzC7CYyTX8CASJutt77vXyfF2kG4LKTWpC8V43EWZp?cluster=devnet) (66,382 CU, 714 bytes, slot 531308674)
- Expected failure: q4lock a buy after the curve is complete: PoolIsCompleted (6013): Pool is completed
- q4lock: nobody migrated the pool in the 122 s after it completed (is_migrated 0), so our own keeper does:
- OK: q4lock keeper: create_locker (the Creator Lock's escrow): [tx](https://explorer.solana.com/tx/DSZ5pYBdf5LCJQTdDTKbnseC8UPTWs4WnAk4oDNFmZBAjGjtw4XPh49fH3DrMDcHZHtc8ZzRPJKogS4NExJwGFY?cluster=devnet) (69,350 CU, 689 bytes, slot 531309204)
- OK: q4lock keeper: migration_damm_v2: [tx](https://explorer.solana.com/tx/3ztywm2V9jPkUpf5RHq5HmWmN1SJmgpFuVneSk93MuzYRq57WNeqkGJLj57hC1VNNiUSRv1dGG8bMyFUpFX9NpDe?cluster=devnet) (142,925 CU, 1139 bytes, slot 531309220)
- OK: q4lock withdraw_leftover, sent by a wallet that is nobody in particular: [tx](https://explorer.solana.com/tx/5sebLM3s18ad3NJGdsKSwQGaoqwzQJZTAcYGs1tHaHKvzqGc9VAhfVsYSprHTV2iZDJV69edHxEFjG6SZKBRQrBG?cluster=devnet) (26,820 CU, 589 bytes, slot 531309251)
- OK: q4lock partner_withdraw_surplus: [tx](https://explorer.solana.com/tx/4NuX3T5Y4NnWtZTVdGwL4SaVWFc5fYvUM9edugyfeJuLwcQaKXRguPuZgxxsjW1o8AWec7WiioyAGA8GHXmXUuow?cluster=devnet) (29,542 CU, 564 bytes, slot 531309264)
- OK: q4lock trader sells 713789482101431654 raw coins on the graduated pool: [tx](https://explorer.solana.com/tx/soZWG4Gmj5durxRCQiejzSiJkud98KmEtCLujn5DHEN5Cgt2BQ4y6ZdeZoMoq37SSLtFQqzcTbo7xAg7pu7Uinz?cluster=devnet) (34,477 CU, 658 bytes, slot 531309284)

### Question 2: liquidity added to a locked position (devnet, 2026-12-09T20:52:19.575Z)

**q1: the standard coin's pool [`2CCLQugrjgNKJc5EXqz1Sux2495jKvwnoVxXUBhRkgCV`](https://explorer.solana.com/address/2CCLQugrjgNKJc5EXqz1Sux2495jKvwnoVxXUBhRkgCV?cluster=devnet)**

- OK: q1 the fee claimer buys coins with 0.015 SOL on the graduated pool: [tx](https://explorer.solana.com/tx/M6TJt1JrkVyR93hZizConW63GHEqxYpy3Sy6TAN6g5Bbr4SvXWjmTRD6FT6FKMFCTjcMwzHN7HAxZdKJX6EcrSP?cluster=devnet) (38,417 CU, 680 bytes, slot 531309333)
- OK: q1 add_liquidity to the permanently locked position (0.005 SOL and the coins beside it): [tx](https://explorer.solana.com/tx/36rHJ2eBdqdxYn8oADegu1uUwKc4wf7rCNLzAoD8nLnpbhxLXKf8L2M2gj6WF6zcBvUQbR6kiv6vUopA8HVzSWZz?cluster=devnet) (49,965 CU, 728 bytes, slot 531309346)
- OK: q1 permanent_lock_position on the added liquidity: [tx](https://explorer.solana.com/tx/2aSAeonSWk5yAYdexi1m2YnoemYRJ5FkxMJkcToNEQV65RVQGh8pj1ahp42qm1cks5bp9ikgoSM95EqQtuwC68ZE?cluster=devnet) (6,796 CU, 367 bytes, slot 531309365)
- Expected failure: q1 remove_liquidity of what was just locked: InsufficientLiquidity (6023): Insufficient liquidity
- OK: q1 create_position (a new position for one addition): [tx](https://explorer.solana.com/tx/3pf35hg5dpiACmZJ8vczBKE6uu3oZSBfvsyd6wiak9iFWJpNA7F5gdfMAKR357PeF1rDyFpk2G9hyuBjMsaf4YWZ?cluster=devnet) (51,525 CU, 548 bytes, slot 531309395)
- OK: q1 add_liquidity to the new position: [tx](https://explorer.solana.com/tx/4dHExcJgdU3pF4Uy7t2SuCkagAuFaH67bq17vueGmyju5WchWUYHsagNPHrba7MeJUnpvkL37KRi5K8TYvrWyeJ7?cluster=devnet) (49,032 CU, 728 bytes, slot 531309405)
- OK: q1 permanent_lock_position on the new position: [tx](https://explorer.solana.com/tx/56rgyNzRaaUWpNyWfkfaLWhADXtFkUt2jmj2ZnFwAwMbr5AAPJY3hyQ2cs1qBGTEkGFUeFULfE7ynFsLrtosB5kB?cluster=devnet) (6,800 CU, 367 bytes, slot 531309414)
- OK: q1 claim_position_fee on the locked position: [tx](https://explorer.solana.com/tx/qAuR4wDZ3if6qHjQA8m56Wq9Zd5AQEG3NcgbG5KguRUjxcLKUPsUQR8buF4yGwktEPzbFduFsCVuW3Pqv8uUeMu?cluster=devnet) (42,059 CU, 707 bytes, slot 531309432)

**q3: the taxed coin's pool (Compounding) [`JA3GpprMp6jpdYXo1Vuz9WDDEYTqBs64jCBFJXiJv2J1`](https://explorer.solana.com/address/JA3GpprMp6jpdYXo1Vuz9WDDEYTqBs64jCBFJXiJv2J1?cluster=devnet)**

- OK: q3 the fee claimer buys coins with 0.015 SOL on the graduated pool: [tx](https://explorer.solana.com/tx/4PiytYdrLQnuMBfWtx77WjwLNuqLMRamp7HbZdEnSYFzjUmEh3Bj8FLs9QaLByXkMeZvKxU8w5mZMRByT3Q2Q4PN?cluster=devnet) (49,467 CU, 712 bytes, slot 531309486)
- OK: q3 add_liquidity to the permanently locked position (0.005 SOL and the coins beside it): [tx](https://explorer.solana.com/tx/xYCJM6qKUU9rTnM17Yn5UXBtqhVtrT8cJ4nM25iB5HtTMeaomYd8M8Src2r7tnXjJHxMjf7iXioR71pg9cqyGtz?cluster=devnet) (55,331 CU, 760 bytes, slot 531309508)
- OK: q3 permanent_lock_position on the added liquidity: [tx](https://explorer.solana.com/tx/ZNG7XDmVvoRgmAoHwQiHHCfSFE7M1GMpVzAQ1tUzbA3jYYZao6HJZqVLsUx1XF9fhtuRrcZNQeEsQv8KvwecDCP?cluster=devnet) (6,796 CU, 367 bytes, slot 531309536)
- Expected failure: q3 remove_liquidity of what was just locked: InsufficientLiquidity (6023): Insufficient liquidity
- OK: q3 create_position (a new position for one addition): [tx](https://explorer.solana.com/tx/4YB2hNuo9kkkoEhhdHWGndGcieK1arey8HqufMAxpNyn8z6xCQiV3dtKvt4QvSdy9mGmhr5i6HU3Ag4ewFTJ1WYc?cluster=devnet) (51,525 CU, 548 bytes, slot 531309565)
- OK: q3 add_liquidity to the new position: [tx](https://explorer.solana.com/tx/3UhxiDdY1scCnedNDhEqTLLQksoxMqH6fTX5sQ923a2iPpqQojnVCzXhXftWbveL5sSbh6erCuYdzXkLYnprTvdo?cluster=devnet) (54,407 CU, 760 bytes, slot 531309580)
- OK: q3 permanent_lock_position on the new position: [tx](https://explorer.solana.com/tx/4SqvvEkbLcY71F2SBb5UBLKXse1rdCMECrmeLWobxx6hJP9szbkbTAnUVis6PdCCmTzK3Rsk3bAx9AGTSZF9rnnZ?cluster=devnet) (6,800 CU, 367 bytes, slot 531309600)
- OK: q3 claim_position_fee on the locked position: [tx](https://explorer.solana.com/tx/5rVEvB2Xmb3SwvtpgjJG7Yu5NfwvuuZPncw1sLzT5G2Q6aVTW6Vvy52H59dSrjANR7UN5BCkgxEZbQbTZC2FNbjv?cluster=devnet) (43,931 CU, 739 bytes, slot 531309617)
- OK: q3 the fee claimer withdraws the withheld tax from the graduated pool's vault: [tx](https://explorer.solana.com/tx/5gFXuotaqcG28FLcXBXWNRpu1VsZ14Kk1ErPACDgboEcVQDdJGcFgeVk93fu4pQc3Lbbp4vdfnwPP3FXhszVPdtQ?cluster=devnet) (2,488 CU, 312 bytes, slot 531309647)

### Question 5: closing a config, and what configs cost (devnet, 2026-12-09T20:53:47.491Z)
