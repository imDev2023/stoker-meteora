
## Question 1: the launch shape (devnet, 2026-12-09T20:40:45.346Z)

- OK: q1 standard coin, 1 trillion at 6 decimals, 79.31% sold, flat 1%: create_config2: [tx](https://explorer.solana.com/tx/2HLGzSUTjpMRwftF8oQqkp5jhCCxnEN4F7vc1F2mHYwUAGtWsu2Kzuy7yv3mGmM5Bn9ANwntupwYchzQg4Q1PvxN?cluster=devnet) (30,564 CU, 670 bytes, slot 531306526)
  - config [`9tGKLspZ445dYCpaknL9KpioAy4c2xG8TZUvSxXS8XBR`](https://explorer.solana.com/address/9tGKLspZ445dYCpaknL9KpioAy4c2xG8TZUvSxXS8XBR?cluster=devnet): 1048 bytes, 3038200 lamports in all (rent 3028200, fee 10000)
  - solved: start sqrt price 149619384646298, graduation sqrt price 573527801524263, liquidity 160545227871188576979672049017294
  - stored: swap_base_amount 793098450550981698 (79.309845% of the supply; the shape's is 793100000000000000), migration_base_threshold 206901549449018021, migration_quote_threshold 200000000, migration_sqrt_price 573527801524263
  - leftover 281 raw units of 1000000000000000000; fixed supply 1000000000000000000 before and 1000000000000000000 after
- OK: q1 the same shape at mainnet's 85 SOL target (created only): create_config2: [tx](https://explorer.solana.com/tx/5vZYbpr8MtGE8qiHRyma5pKrsv1NFmbsn2sCtwLD6ttEdm4yt9h46pUa1mc7MiYVRCL3PGsGXm8thSHS9FrKLJBe?cluster=devnet) (30,514 CU, 670 bytes, slot 531306543)
  - config [`8DjNGZfc6vkvCEwUfQD197oC6MjJeJc3YaSAVP4XkpkU`](https://explorer.solana.com/address/8DjNGZfc6vkvCEwUfQD197oC6MjJeJc3YaSAVP4XkpkU?cluster=devnet): 1048 bytes, 3038200 lamports in all (rent 3028200, fee 10000)
  - stored: swap_base_amount 793099924841249110, migration_base_threshold 206900075158750854, migration_sqrt_price 11823578524564102
- The SDK's own `buildCurve` (1,000,000,000,000 supply, 20.69% on migration): accepted in simulation (30407 CU); its threshold came out as 200000000 lamports for 200000000 asked, supply pre 1000000000000000000, post 1000000000000000000, curve points 1
- OK: q1: launch SPK1: [tx](https://explorer.solana.com/tx/3cZWEwpWuyJwaMAMqL3oQaJqd8jEeLaDQto2ttDBzePcGj2hfiP7NMVKGG9MNv6CeUSqReHDLDbvB6XXmLeoENhw?cluster=devnet) (105,977 CU, 760 bytes, slot 531306560)
  - coin [`H3Z7Y6pBztGdJU251hfutUGrBx9xuMDtrYgch5reHiz2`](https://explorer.solana.com/address/H3Z7Y6pBztGdJU251hfutUGrBx9xuMDtrYgch5reHiz2?cluster=devnet), pool [`F71frqQpm5YKNTVMbmrXTMD5KaZuKeRcQLJkFqQcAmzf`](https://explorer.solana.com/address/F71frqQpm5YKNTVMbmrXTMD5KaZuKeRcQLJkFqQcAmzf?cluster=devnet); the launch cost its payer 15373725 lamports (rent for the mint, the pool, its two vaults and the metadata, and the fee)
- OK: q1 trader buys with 0.02 SOL: [tx](https://explorer.solana.com/tx/5wEM1X1L7ckbVyttdot7GZGHkuaJG5ZXNr7JHJK1pUYKjhY8VEQPN8y3tvFtag7khBKRHKaT7TAXLdGHaKCveW9m?cluster=devnet) (65,017 CU, 714 bytes, slot 531306596)
  - quoted 235045683598350892 coins raw, received 235045683598350892; trading fee 160000, protocol fee 40000 lamports
- OK: q1 trader sells half: [tx](https://explorer.solana.com/tx/2f9fxvQ2DXhU7dt9NWM8t4Vt8GUVHxJY3gRyTjpcdUctS1GdWgy6Rb8ZAWLtzf64DgA1vxSu1vr7rAWiJhKa1Kji?cluster=devnet) (44,908 CU, 682 bytes, slot 531306620)
  - quoted 11006483 lamports out; trading fee 88942, protocol fee 22235
  - fees accrued on the pool after both trades: partner 248942, creator 0, protocol (Meteora) 62235 lamports; the buy alone paid 200000
  - Meteora's share of the fee: 19.9999%
- Expected failure: q1 claim_trading_fee by a wallet that is not the fee claimer: Unauthorized (6053): Not permit to do this action
- OK: q1 claim_trading_fee (the fee claimer): [tx](https://explorer.solana.com/tx/4YPyj4xiTK3Zv4EL83ZTLToa1iUqTwnDqoqF1y7Q8BRKGKBGXdJbNFUYKCqD1rUDsHYJbGPJQZEohr8KNznWgwS1?cluster=devnet) (31,668 CU, 838 bytes, slot 531306659)
  - the fee claimer's SOL changed by -505533 lamports before the transaction fee: 248942 claimed, less 754475 of rent for its account for the coin, which the claim opened
- OK: q1 a wallet we do not know launches on our config: launch NOPE: [tx](https://explorer.solana.com/tx/3ue8kWA7vr2KKDMNNn7hTCa4xrmxDcBxwAJ2wB7N1Zd2tB2F7sXKEWdiriCiNUHz1YZJiVNYZ7HBFCdxhHaAbVGm?cluster=devnet) (113,276 CU, 754 bytes, slot 531306682)
  - coin [`FfUf5hbXnrwF4F37DNeohuJo7A7kY6GzM6qodyvPQCuw`](https://explorer.solana.com/address/FfUf5hbXnrwF4F37DNeohuJo7A7kY6GzM6qodyvPQCuw?cluster=devnet), pool [`7jPXb4uzvVxTvPv8dHvqDV7Kp1VHNRd4KgXdJjJp77qq`](https://explorer.solana.com/address/7jPXb4uzvVxTvPv8dHvqDV7Kp1VHNRd4KgXdJjJp77qq?cluster=devnet); the launch cost its payer 15373725 lamports (rent for the mint, the pool, its two vaults and the metadata, and the fee)

Question 1 done on devnet: config [`9tGKLspZ445dYCpaknL9KpioAy4c2xG8TZUvSxXS8XBR`](https://explorer.solana.com/address/9tGKLspZ445dYCpaknL9KpioAy4c2xG8TZUvSxXS8XBR?cluster=devnet), pool [`F71frqQpm5YKNTVMbmrXTMD5KaZuKeRcQLJkFqQcAmzf`](https://explorer.solana.com/address/F71frqQpm5YKNTVMbmrXTMD5KaZuKeRcQLJkFqQcAmzf?cluster=devnet).

## Question 3: a transfer fee and a fee scheduler together (devnet, 2026-12-09T20:41:48.144Z)

- Expected failure: q3 a transfer fee with a Creator Lock (locked vesting of a tenth of the supply): InvalidVestingParameters (6031): Invalid vesting parameters
- Expected failure: q3 a transfer fee with a graduated pool that collects its fee in the quote, not compounding: InvalidMigratedPoolFee (6044): Invalid migrated pool fee params
- Expected failure: q3 a transfer fee of 10.01%: InvalidTransferFeeParameters (6084): Invalid transfer fee parameters
- OK: q3 taxed coin: 3% transfer fee, immutable, with a fee scheduler 50% to 1% over 30 s: create_config2: [tx](https://explorer.solana.com/tx/2sX7JxsiacSTxZ7NEgMZvXGqeTfauJTMXQyKfS8axZLtmFL6VmBWzfoD8W9j74P7jiyC8VPvt5y6HdJpQBvB7f9h?cluster=devnet) (47,377 CU, 674 bytes, slot 531306740)
  - config [`BSpkHbaFu73Y14EnTsQUSvWHxbGWRsDQp93bwXMEn1iX`](https://explorer.solana.com/address/BSpkHbaFu73Y14EnTsQUSvWHxbGWRsDQp93bwXMEn1iX?cluster=devnet): 1048 bytes, 3038200 lamports in all (rent 3028200, fee 10000)
  - stored: token_type 1, transfer_fee_flag 1, transfer_fee_basis_points 300, withheld authority 0, migrated authority option 0, version 1
  - stored base fee: cliff 500000000, periods 10, period length 3 s, reduction 49000000 a period, mode 0; migrated collect fee mode 2, swap_base_amount 793099999999994542, migration_base_threshold 206900000000000471
- OK: q3: launch SPK3: [tx](https://explorer.solana.com/tx/46VQiwPwwbaDVnMp7pwXN5Rajr9ufvmsDS5Yd2y7EQsWfgYE9aPSqhLhuCE3aZFqS1bC3WHzdoLNj8oviX3PPbd3?cluster=devnet) (79,323 CU, 723 bytes, slot 531306764)
  - coin [`Bboto3QN3GpQ2oaLxaZnWT3dtCM1pHDvsTegkPUBY924`](https://explorer.solana.com/address/Bboto3QN3GpQ2oaLxaZnWT3dtCM1pHDvsTegkPUBY924?cluster=devnet), pool [`RSAR2UbzNYJ3U9YHqBU3Cr4JPUkQw14fySU9mEBPeah`](https://explorer.solana.com/address/RSAR2UbzNYJ3U9YHqBU3Cr4JPUkQw14fySU9mEBPeah?cluster=devnet); the launch cost its payer 4575475 lamports (rent for the mint, the pool, its two vaults and the metadata, and the fee)
  - the mint: Token-2022, supply 1000000000000000000, mint authority none, transfer fee 300 bps (maximum 18446744073709551615), fee config authority none, withdraw-withheld authority FAvoMQT2JXoeos64VUpJEHUG1yoJqfn6gsJgADZcDJ7W (the fee claimer is FAvoMQT2JXoeos64VUpJEHUG1yoJqfn6gsJgADZcDJ7W)
- OK: q3 trader buys with 0.01 SOL seconds after the launch: [tx](https://explorer.solana.com/tx/big6ut5qWDSWpzKfkZbQWS1e2PnWz6DRsfuAV7UvyGaXLF1u5hg699tmPvYAWuU9RJN6mtXbWXLjiw2EaxiQM58?cluster=devnet) (72,660 CU, 746 bytes, slot 531306798)
  - the curve's fee on that buy: 3530000 lamports of 10000000, 35.30% (the scheduler); the trader received 87388790932480294 raw coins, the quote said 75107322077004851
  - waiting 27 s for the opening window to end
- OK: q3 trader buys with 0.01 SOL after the window: [tx](https://explorer.solana.com/tx/33sxD2yR7wUDEHa4gyQJBY9cPgPaZzZZx3wA9q8WT1ffiCXfCbAqbHyzSiiMnmmuJVNiksgF9tV6bzAEiG7471yw?cluster=devnet) (52,488 CU, 736 bytes, slot 531306924)
  - the curve's fee on that buy: 100000 lamports of 10000000, 1.00%; received 108545188207398458 raw coins, exactly the quote's 108545188207398458: true

## Question 1: the launch shape (devnet, 2026-12-09T20:43:32.739Z)


Question 1 done on devnet: config [`9tGKLspZ445dYCpaknL9KpioAy4c2xG8TZUvSxXS8XBR`](https://explorer.solana.com/address/9tGKLspZ445dYCpaknL9KpioAy4c2xG8TZUvSxXS8XBR?cluster=devnet), pool [`F71frqQpm5YKNTVMbmrXTMD5KaZuKeRcQLJkFqQcAmzf`](https://explorer.solana.com/address/F71frqQpm5YKNTVMbmrXTMD5KaZuKeRcQLJkFqQcAmzf?cluster=devnet).

## Question 3: a transfer fee and a fee scheduler together (devnet, 2026-12-09T20:43:44.584Z)

- OK: q3 trader buys with 0.01 SOL after the window: [tx](https://explorer.solana.com/tx/4scexGC4eXxHCNNVZ9bo5H5jKkEXr6wjjVMvjqws6PXic9bbzzwsiUtsWxqRGUQ996W2ZAoWK3C331GRBB87so7e?cluster=devnet) (52,480 CU, 736 bytes, slot 531307200)
  - the curve's fee on that buy: 100000 lamports of 10000000, 1.00%; received 96514446247550992 raw coins, exactly the quote's 96514446247550992: true
- OK: q3 trader sells half of that buy: [tx](https://explorer.solana.com/tx/3Na7a9SD58672my2s47Z1ZwgMsmX7t6kr6ELbeCyKXJD5ZN2Vead2jBizMZeH5faxqcmfSkzNGiemGQaSCmR1gi5?cluster=devnet) (50,191 CU, 714 bytes, slot 531307234)
  - sold 48257223123775496 raw coins for 4889812 lamports; the quote said 4889812 and its floor was 4743117
  - tax withheld: 9044796661466901 raw coins on the trader's account (its buys) and 3075894516824242 on the pool's own coin vault (its sell)
- Expected failure: q3 a wallet that is not the withheld authority withdraws the tax: custom (4)
- OK: q3 the fee claimer withdraws the withheld tax from the trader's account and the pool's vault: [tx](https://explorer.solana.com/tx/5BDfvQLJVbkyUNL3gJbVd7JcN1v81devifYYcLGEkMNJULX4K8T5JVVyzkVncjzsJFvyYEAX3eLUDq5F4GJ3G8S9?cluster=devnet) (24,605 CU, 419 bytes, slot 531307258)
  - the fee claimer now holds 12120691178291143 raw coins, of 12120691178291143 withheld; the vault's withheld amount is 0

Question 3 done on devnet: config [`BSpkHbaFu73Y14EnTsQUSvWHxbGWRsDQp93bwXMEn1iX`](https://explorer.solana.com/address/BSpkHbaFu73Y14EnTsQUSvWHxbGWRsDQp93bwXMEn1iX?cluster=devnet), pool [`RSAR2UbzNYJ3U9YHqBU3Cr4JPUkQw14fySU9mEBPeah`](https://explorer.solana.com/address/RSAR2UbzNYJ3U9YHqBU3Cr4JPUkQw14fySU9mEBPeah?cluster=devnet).

## Question 4: Graduation and the keeper (devnet, 2026-12-09T20:44:08.988Z)

- OK: q4 standard coin with a Creator Lock: a tenth of the supply, released seven days after Graduation: create_config2: [tx](https://explorer.solana.com/tx/5WVyXk7PwVf8c5zTmM4q8W4Sg1E1AAGWvqaUikC1sLx1AfgYxmFnppHZDsERynxgvEYaCbWGgV6UJ6qvBKeh37tr?cluster=devnet) (30,578 CU, 670 bytes, slot 531307306)
  - config [`3SiCushZoPwJskXMne4MzhEE6sSHWq7XG33HSzosJcj9`](https://explorer.solana.com/address/3SiCushZoPwJskXMne4MzhEE6sSHWq7XG33HSzosJcj9?cluster=devnet): 1048 bytes, 3038200 lamports in all (rent 3028200, fee 10000)
  - stored lock: cliff_unlock_amount 99999999999999999, cliff 604800 s after Graduation, 1 periods of 1 every 1 s; swap_base_amount 793099424557146284, migration_base_threshold 106900575442849461
- OK: q4 lock: launch SPK4: [tx](https://explorer.solana.com/tx/5oY7Prih36JyzF6j4HWc1WoyrhAkEgvUeiREoYkz38T74AY3ZhWTy9ECLaBfPMcZULcejm9pDw9yduqKWvxkEjb?cluster=devnet) (98,141 CU, 758 bytes, slot 531307332)
  - coin [`724By13SGRuQA4ZkgmT4SHhBN6CefX8haUzqGL3fYkT9`](https://explorer.solana.com/address/724By13SGRuQA4ZkgmT4SHhBN6CefX8haUzqGL3fYkT9?cluster=devnet), pool [`B4FyVVbo6TnsF1Qyo1Fwwk4oxbyuxfdxB1nZMGd2aXUh`](https://explorer.solana.com/address/B4FyVVbo6TnsF1Qyo1Fwwk4oxbyuxfdxB1nZMGd2aXUh?cluster=devnet); the launch cost its payer 15373725 lamports (rent for the mint, the pool, its two vaults and the metadata, and the fee)

### q1: the standard coin [`H3Z7Y6pBztGdJU251hfutUGrBx9xuMDtrYgch5reHiz2`](https://explorer.solana.com/address/H3Z7Y6pBztGdJU251hfutUGrBx9xuMDtrYgch5reHiz2?cluster=devnet)

- OK: q1 trader buys the curve out (a partial fill of up to 0.200893543 SOL for the 0.19131766 left): [tx](https://explorer.solana.com/tx/YSaNHnUeAFXF4xPDK4RPkGtLEYjYN2TqGpZKo3HFyAHdiAeuFWcXp1hD7kSEDdo5uwa7YuPf4jGTNX8hNyZweAY?cluster=devnet) (49,987 CU, 704 bytes, slot 531307369)
  - the curve took 193250163 lamports; quote_reserve 200000001 of 200000000, migration_progress 2, completed at slot 531307369 (2026-12-09T20:44:31.000Z)
- Expected failure: q1 a buy after the curve is complete: PoolIsCompleted (6013): Pool is completed
- q1: nobody migrated the pool in the 122 s after it completed (is_migrated 0), so our own keeper does:
- Expected failure: q1 create_locker on a config with no Creator Lock: NotPermitToDoThisAction (6022): Not permit to do this action
- OK: q1 keeper: migration_damm_v2: [tx](https://explorer.solana.com/tx/2virvTknph1P1kfiCXZK4qzdAboMYy76LWniVu5e16w4mxq1VEfuiABi9XPR2oWNxTSsRg52C2eAgeBhWunQhHsh?cluster=devnet) (153,452 CU, 1139 bytes, slot 531307895)
  - the keeper's wallet paid 8378600 lamports in all (0.0083786 SOL: rent for the pool, its vaults and positions, and fees)
  - DAMM v2 pool [`2CCLQugrjgNKJc5EXqz1Sux2495jKvwnoVxXUBhRkgCV`](https://explorer.solana.com/address/2CCLQugrjgNKJc5EXqz1Sux2495jKvwnoVxXUBhRkgCV?cluster=devnet): liquidity 118426463205884833401887694190222, sqrt price 573527801524263, collect_fee_mode 1, permanent_lock_liquidity 118426463205884833401887694190222
  - position [`3nCRbb6VH8Z9jarYGBPmCtYySecdSQMrtEaUAH6CTADH`](https://explorer.solana.com/address/3nCRbb6VH8Z9jarYGBPmCtYySecdSQMrtEaUAH6CTADH?cluster=devnet) (NFT 2gx5ioNbMPhvbpcGHuuWQWrXEVscLUDaW3YGG1pGyS8y, held by the fee claimer): unlocked 0, vested 0, permanently locked 118426463205884833401887694190222
  - the coin after Graduation: supply 1000000000000000000, mint authority none, freeze authority none
- OK: q1 withdraw_leftover, sent by a wallet that is nobody in particular: [tx](https://explorer.solana.com/tx/4hcgdp6SiZJbwpWyYftHkrEWbYuDhMWX7rbW9ARqctzoTZ4R8FNVWWu26xXejWKRK8ALf4gHjw4oqQbxW7zdLMiU?cluster=devnet) (14,802 CU, 515 bytes, slot 531307922)
  - the leftover receiver holds 1195 raw coins of this coin
- OK: q1 partner_withdraw_surplus: [tx](https://explorer.solana.com/tx/LSdSzvgXK4cLzzbPs5843aTgWrqXdfaL8CnrTgdyfdxZ985odwqZvCktRXJhu6awFPuW7P36HBXgQcjLkfqAbkT?cluster=devnet) (29,542 CU, 564 bytes, slot 531307942)
  - fees still on the DBC pool after Graduation: partner 1546002, creator 0, protocol 448735 lamports (claimable as before)
- OK: q1 trader sells 713788605495882705 raw coins on the graduated pool: [tx](https://explorer.solana.com/tx/2sYGMdkoRVX9EThLUgyQy7YAM4WEee7yHg4p5RDXkrxs2o7G7J57BmYFkFwq4fMmfaRRwarUnV11wcUc2xCv7Uyp?cluster=devnet) (35,958 CU, 658 bytes, slot 531307968)
  - received 152880551 lamports (0.152880551 SOL); the SDK's quote said 152880551, with a fee of 1935197
  - the graduated pool's base fee: cliff numerator 12500000 of 1,000,000,000 (1.25%), 0 periods, mode 0

### q3: the taxed coin [`Bboto3QN3GpQ2oaLxaZnWT3dtCM1pHDvsTegkPUBY924`](https://explorer.solana.com/address/Bboto3QN3GpQ2oaLxaZnWT3dtCM1pHDvsTegkPUBY924?cluster=devnet)

- OK: q3 trader buys the curve out (a partial fill of up to 0.192816727 SOL for the 0.183625455 left): [tx](https://explorer.solana.com/tx/s3AebV3bxtyYZpxwbcmtjKoYFXVMMCEb8ZPdLCBPxcgaD3L5xuwN4sm2umTX6myxMBonK53QribmGMy54YLR348?cluster=devnet) (55,440 CU, 736 bytes, slot 531308005)
  - the curve took 185480260 lamports; quote_reserve 200000002 of 200000000, migration_progress 2, completed at slot 531308005 (2026-12-09T20:47:06.000Z)
- Expected failure: q3 a buy after the curve is complete: PoolIsCompleted (6013): Pool is completed
- q3: nobody migrated the pool in the 122 s after it completed (is_migrated 0), so our own keeper does:
- OK: q3 keeper: migration_damm_v2: [tx](https://explorer.solana.com/tx/42q7QWoebr5GuHH9ro69fpC8KoaHWKMs25xggHnVYHJYfA79MZQFvW7iABwJc9NezVwUEosmHhgNTT39D8ktwBdy?cluster=devnet) (169,156 CU, 1139 bytes, slot 531308536)
  - the keeper's wallet paid 8412075 lamports in all (0.008412075 SOL: rent for the pool, its vaults and positions, and fees)
  - DAMM v2 pool [`JA3GpprMp6jpdYXo1Vuz9WDDEYTqBs64jCBFJXiJv2J1`](https://explorer.solana.com/address/JA3GpprMp6jpdYXo1Vuz9WDDEYTqBs64jCBFJXiJv2J1?cluster=devnet): liquidity 114872808744509240590180819670016, sqrt price 573527800043136, collect_fee_mode 2, permanent_lock_liquidity 114872808742664566182809864508416
  - position [`J6iXpo8HaWo8mzZMYT6Ls8tNVHSQFUFkZj15GuKDCLPC`](https://explorer.solana.com/address/J6iXpo8HaWo8mzZMYT6Ls8tNVHSQFUFkZj15GuKDCLPC?cluster=devnet) (NFT 7J3nn76TPjQvdJ4BbUx2KhBJSnxs6A1sDMxMn2JnRVYw, held by the fee claimer): unlocked 0, vested 0, permanently locked 114872808742664566182809864508416
  - the coin after Graduation: supply 1000000000000000000, mint authority none, freeze authority none
  - withdraw_leftover by a wallet that is nobody in particular was refused: Signature verification failed.
- OK: q3 withdraw_leftover, signed by the leftover receiver: [tx](https://explorer.solana.com/tx/5PkenFheyN5BxoUmSjDq9xicr6MSwaXd5tU4DWcGiA6c3wujLxbySwYtvLn8qCoeCfadkftYNWm4SpsKUPGmb8H1?cluster=devnet) (21,337 CU, 483 bytes, slot 531308576)
  - the leftover receiver holds 12120691178302984 raw coins of this coin
- OK: q3 partner_withdraw_surplus: [tx](https://explorer.solana.com/tx/4HgEd5SJY9BQdWUfhsRZrJ6C4qMLbxdnDDgFdcX99Kg4qu7trhanyH25KKwLQuDbFvx8CHxx8mYQHbQ7c5yqUGhd?cluster=devnet) (29,531 CU, 564 bytes, slot 531308590)
  - fees still on the DBC pool after Graduation: partner 4547009, creator 0, protocol 1136750 lamports (claimable as before)
- OK: q3 trader sells 686922739021659548 raw coins on the graduated pool: [tx](https://explorer.solana.com/tx/5bi8P6GAam7NYn9jGhmDqQdq5966nZBcsFupetYvEjUvJxQQ1AibStGoTrHy3c7PWDL6G52wPU4DBpAXMBQw5rUn?cluster=devnet) (43,342 CU, 690 bytes, slot 531308620)
  - received 147003262 lamports (0.147003262 SOL); the SDK's quote said 147003262, with a fee of 1860801
  - the graduated pool's base fee: cliff numerator 12500000 of 1,000,000,000 (1.25%), 0 periods, mode 0

### q4lock: the standard coin with a Creator Lock [`724By13SGRuQA4ZkgmT4SHhBN6CefX8haUzqGL3fYkT9`](https://explorer.solana.com/address/724By13SGRuQA4ZkgmT4SHhBN6CefX8haUzqGL3fYkT9?cluster=devnet)

- OK: q4lock trader buys the curve out (a partial fill of up to 0.21001 SOL for the 0.2 left): [tx](https://explorer.solana.com/tx/4XSbCN7SgDE38zV1DLt4DGjcnDaanpg4nAz24tmq8dq6EoZzC7CYyTX8CASJutt77vXyfF2kG4LKTWpC8V43EWZp?cluster=devnet) (66,382 CU, 714 bytes, slot 531308674)
  - the curve took 202774678 lamports; quote_reserve 200000000 of 200000000, migration_progress 1, completed at slot 531308674 (2026-12-09T20:49:47.000Z)
- Expected failure: q4lock a buy after the curve is complete: PoolIsCompleted (6013): Pool is completed
- q4lock: nobody migrated the pool in the 122 s after it completed (is_migrated 0), so our own keeper does:
- OK: q4lock keeper: create_locker (the Creator Lock's escrow): [tx](https://explorer.solana.com/tx/DSZ5pYBdf5LCJQTdDTKbnseC8UPTWs4WnAk4oDNFmZBAjGjtw4XPh49fH3DrMDcHZHtc8ZzRPJKogS4NExJwGFY?cluster=devnet) (69,350 CU, 689 bytes, slot 531309204)
- OK: q4lock keeper: migration_damm_v2: [tx](https://explorer.solana.com/tx/3ztywm2V9jPkUpf5RHq5HmWmN1SJmgpFuVneSk93MuzYRq57WNeqkGJLj57hC1VNNiUSRv1dGG8bMyFUpFX9NpDe?cluster=devnet) (142,925 CU, 1139 bytes, slot 531309220)
  - the keeper's wallet paid 10229875 lamports in all (0.010229875 SOL: rent for the pool, its vaults and positions, and fees)
  - DAMM v2 pool [`5o2qw28hTsj897Noe9emT9FskBZgfgj7eVF3NmL3URDn`](https://explorer.solana.com/address/5o2qw28hTsj897Noe9emT9FskBZgfgj7eVF3NmL3URDn?cluster=devnet): liquidity 85124868106465045490518691191993, sqrt price 797895228076797, collect_fee_mode 1, permanent_lock_liquidity 85124868106465045490518691191993
  - position [`C64YiH4qJotX7ppRrvJE1rU6Y5HMVAgaRDogE9DPhN2r`](https://explorer.solana.com/address/C64YiH4qJotX7ppRrvJE1rU6Y5HMVAgaRDogE9DPhN2r?cluster=devnet) (NFT FsnadycBDUUeAmZFFkgnbSP2RFcnyLuoFjbDw9P4ZZE1, held by the fee claimer): unlocked 0, vested 0, permanently locked 85124868106465045490518691191993
  - the coin after Graduation: supply 1000000000000000000, mint authority none, freeze authority none
  - the Creator Lock: escrow [`CPcoDb9YfLf5AizkkHaVcZASqoEKEZKi9SGVMVg3Ayc3`](https://explorer.solana.com/address/CPcoDb9YfLf5AizkkHaVcZASqoEKEZKi9SGVMVg3Ayc3?cluster=devnet) (296 bytes, owned by LocpQgucEQHbqNABEYvBvwoxCPsSbG91A1QaQhQQqjn) holds 100000000000000000 raw coins; the Creator's own wallet holds 0
- OK: q4lock withdraw_leftover, sent by a wallet that is nobody in particular: [tx](https://explorer.solana.com/tx/5sebLM3s18ad3NJGdsKSwQGaoqwzQJZTAcYGs1tHaHKvzqGc9VAhfVsYSprHTV2iZDJV69edHxEFjG6SZKBRQrBG?cluster=devnet) (26,820 CU, 589 bytes, slot 531309251)
  - the leftover receiver holds 4257 raw coins of this coin
- OK: q4lock partner_withdraw_surplus: [tx](https://explorer.solana.com/tx/4NuX3T5Y4NnWtZTVdGwL4SaVWFc5fYvUM9edugyfeJuLwcQaKXRguPuZgxxsjW1o8AWec7WiioyAGA8GHXmXUuow?cluster=devnet) (29,542 CU, 564 bytes, slot 531309264)
  - fees still on the DBC pool after Graduation: partner 1616163, creator 0, protocol 404040 lamports (claimable as before)
- OK: q4lock trader sells 713789482101431654 raw coins on the graduated pool: [tx](https://explorer.solana.com/tx/soZWG4Gmj5durxRCQiejzSiJkud98KmEtCLujn5DHEN5Cgt2BQ4y6ZdeZoMoq37SSLtFQqzcTbo7xAg7pu7Uinz?cluster=devnet) (34,477 CU, 658 bytes, slot 531309284)
  - received 171476299 lamports (0.171476299 SOL); the SDK's quote said 171476299, with a fee of 2170587
  - the graduated pool's base fee: cliff numerator 12500000 of 1,000,000,000 (1.25%), 0 periods, mode 0

Question 4 done on devnet.

## Question 2: liquidity added to a locked position (devnet, 2026-12-09T20:52:19.575Z)


### q1: the standard coin's pool [`2CCLQugrjgNKJc5EXqz1Sux2495jKvwnoVxXUBhRkgCV`](https://explorer.solana.com/address/2CCLQugrjgNKJc5EXqz1Sux2495jKvwnoVxXUBhRkgCV?cluster=devnet)

  - before: position [`3nCRbb6VH8Z9jarYGBPmCtYySecdSQMrtEaUAH6CTADH`](https://explorer.solana.com/address/3nCRbb6VH8Z9jarYGBPmCtYySecdSQMrtEaUAH6CTADH?cluster=devnet): unlocked 0, vested 0, permanently locked 118426463205884833401887694190222; the pool's permanent_lock_liquidity 118426463205884833401887694190222
- OK: q1 the fee claimer buys coins with 0.015 SOL on the graduated pool: [tx](https://explorer.solana.com/tx/M6TJt1JrkVyR93hZizConW63GHEqxYpy3Sy6TAN6g5Bbr4SvXWjmTRD6FT6FKMFCTjcMwzHN7HAxZdKJX6EcrSP?cluster=devnet) (38,417 CU, 680 bytes, slot 531309333)
  - the fee claimer holds 228724742857724997 raw coins
- OK: q1 add_liquidity to the permanently locked position (0.005 SOL and the coins beside it): [tx](https://explorer.solana.com/tx/36rHJ2eBdqdxYn8oADegu1uUwKc4wf7rCNLzAoD8nLnpbhxLXKf8L2M2gj6WF6zcBvUQbR6kiv6vUopA8HVzSWZz?cluster=devnet) (49,965 CU, 728 bytes, slot 531309346)
  - after the addition: unlocked 9935647584594637348883611043171, vested 0, permanently locked 118426463205884833401887694190222 (liquidity added 9935647584594637348883611043171)
- OK: q1 permanent_lock_position on the added liquidity: [tx](https://explorer.solana.com/tx/2aSAeonSWk5yAYdexi1m2YnoemYRJ5FkxMJkcToNEQV65RVQGh8pj1ahp42qm1cks5bp9ikgoSM95EqQtuwC68ZE?cluster=devnet) (6,796 CU, 367 bytes, slot 531309365)
  - after the lock: unlocked 0, vested 0, permanently locked 128362110790479470750771305233393; the pool's permanent_lock_liquidity 128362110790479470750771305233393
- Expected failure: q1 remove_liquidity of what was just locked: InsufficientLiquidity (6023): Insufficient liquidity
- OK: q1 create_position (a new position for one addition): [tx](https://explorer.solana.com/tx/3pf35hg5dpiACmZJ8vczBKE6uu3oZSBfvsyd6wiak9iFWJpNA7F5gdfMAKR357PeF1rDyFpk2G9hyuBjMsaf4YWZ?cluster=devnet) (51,525 CU, 548 bytes, slot 531309395)
  - position [`5k2JbK5hR2fsxwKfY5CQ8zNRw1BRYosxz7hHcMqHJV1a`](https://explorer.solana.com/address/5k2JbK5hR2fsxwKfY5CQ8zNRw1BRYosxz7hHcMqHJV1a?cluster=devnet)
- OK: q1 add_liquidity to the new position: [tx](https://explorer.solana.com/tx/4dHExcJgdU3pF4Uy7t2SuCkagAuFaH67bq17vueGmyju5WchWUYHsagNPHrba7MeJUnpvkL37KRi5K8TYvrWyeJ7?cluster=devnet) (49,032 CU, 728 bytes, slot 531309405)
- OK: q1 permanent_lock_position on the new position: [tx](https://explorer.solana.com/tx/56rgyNzRaaUWpNyWfkfaLWhADXtFkUt2jmj2ZnFwAwMbr5AAPJY3hyQ2cs1qBGTEkGFUeFULfE7ynFsLrtosB5kB?cluster=devnet) (6,800 CU, 367 bytes, slot 531309414)
  - the new position: unlocked 0, vested 0, permanently locked 9935647584594637348883611043171
- OK: q1 claim_position_fee on the locked position: [tx](https://explorer.solana.com/tx/qAuR4wDZ3if6qHjQA8m56Wq9Zd5AQEG3NcgbG5KguRUjxcLKUPsUQR8buF4yGwktEPzbFduFsCVuW3Pqv8uUeMu?cluster=devnet) (42,059 CU, 707 bytes, slot 531309432)
  - the fee claimer's SOL rose by 1698157 lamports before the transaction fee
  - the pool now has 2 positions; the fee claimer holds 2

### q3: the taxed coin's pool (Compounding) [`JA3GpprMp6jpdYXo1Vuz9WDDEYTqBs64jCBFJXiJv2J1`](https://explorer.solana.com/address/JA3GpprMp6jpdYXo1Vuz9WDDEYTqBs64jCBFJXiJv2J1?cluster=devnet)

  - before: position [`J6iXpo8HaWo8mzZMYT6Ls8tNVHSQFUFkZj15GuKDCLPC`](https://explorer.solana.com/address/J6iXpo8HaWo8mzZMYT6Ls8tNVHSQFUFkZj15GuKDCLPC?cluster=devnet): unlocked 0, vested 0, permanently locked 114872808742664566182809864508416; the pool's permanent_lock_liquidity 114872808742664566182809864508416
- OK: q3 the fee claimer buys coins with 0.015 SOL on the graduated pool: [tx](https://explorer.solana.com/tx/4PiytYdrLQnuMBfWtx77WjwLNuqLMRamp7HbZdEnSYFzjUmEh3Bj8FLs9QaLByXkMeZvKxU8w5mZMRByT3Q2Q4PN?cluster=devnet) (49,467 CU, 712 bytes, slot 531309486)
  - the fee claimer holds 221177471296923524 raw coins
- OK: q3 add_liquidity to the permanently locked position (0.005 SOL and the coins beside it): [tx](https://explorer.solana.com/tx/xYCJM6qKUU9rTnM17Yn5UXBtqhVtrT8cJ4nM25iB5HtTMeaomYd8M8Src2r7tnXjJHxMjf7iXioR71pg9cqyGtz?cluster=devnet) (55,331 CU, 760 bytes, slot 531309508)
  - after the addition: unlocked 9643382122363009615156344697511, vested 0, permanently locked 114872808742664566182809864508416 (liquidity added 9643382122363009615156344697511)
- OK: q3 permanent_lock_position on the added liquidity: [tx](https://explorer.solana.com/tx/ZNG7XDmVvoRgmAoHwQiHHCfSFE7M1GMpVzAQ1tUzbA3jYYZao6HJZqVLsUx1XF9fhtuRrcZNQeEsQv8KvwecDCP?cluster=devnet) (6,796 CU, 367 bytes, slot 531309536)
  - after the lock: unlocked 0, vested 0, permanently locked 124516190865027575797966209205927; the pool's permanent_lock_liquidity 124516190865027575797966209205927
- Expected failure: q3 remove_liquidity of what was just locked: InsufficientLiquidity (6023): Insufficient liquidity
- OK: q3 create_position (a new position for one addition): [tx](https://explorer.solana.com/tx/4YB2hNuo9kkkoEhhdHWGndGcieK1arey8HqufMAxpNyn8z6xCQiV3dtKvt4QvSdy9mGmhr5i6HU3Ag4ewFTJ1WYc?cluster=devnet) (51,525 CU, 548 bytes, slot 531309565)
  - position [`AWRXnBTTSvxkQseBmCrmygAgzh1D99RxLyQYZcmonCNH`](https://explorer.solana.com/address/AWRXnBTTSvxkQseBmCrmygAgzh1D99RxLyQYZcmonCNH?cluster=devnet)
- OK: q3 add_liquidity to the new position: [tx](https://explorer.solana.com/tx/3UhxiDdY1scCnedNDhEqTLLQksoxMqH6fTX5sQ923a2iPpqQojnVCzXhXftWbveL5sSbh6erCuYdzXkLYnprTvdo?cluster=devnet) (54,407 CU, 760 bytes, slot 531309580)
- OK: q3 permanent_lock_position on the new position: [tx](https://explorer.solana.com/tx/4SqvvEkbLcY71F2SBb5UBLKXse1rdCMECrmeLWobxx6hJP9szbkbTAnUVis6PdCCmTzK3Rsk3bAx9AGTSZF9rnnZ?cluster=devnet) (6,800 CU, 367 bytes, slot 531309600)
  - the new position: unlocked 0, vested 0, permanently locked 9643382122363009615156344697511
- OK: q3 claim_position_fee on the locked position: [tx](https://explorer.solana.com/tx/5rVEvB2Xmb3SwvtpgjJG7Yu5NfwvuuZPncw1sLzT5G2Q6aVTW6Vvy52H59dSrjANR7UN5BCkgxEZbQbTZC2FNbjv?cluster=devnet) (43,931 CU, 739 bytes, slot 531309617)
  - the fee claimer's SOL rose by 1638640 lamports before the transaction fee
  - the pool now has 2 positions; the fee claimer holds 2

- q3: the graduated pool's coin vault [`9rAccoNT23oZPFku3ffbsXNpyv7D4RF7qvD11iiBj7YR`](https://explorer.solana.com/address/9rAccoNT23oZPFku3ffbsXNpyv7D4RF7qvD11iiBj7YR?cluster=devnet) holds 30183140881482078 raw coins of withheld tax, from the sells and from the two liquidity additions above (a deposit of a taxed coin pays the tax like any transfer).
- OK: q3 the fee claimer withdraws the withheld tax from the graduated pool's vault: [tx](https://explorer.solana.com/tx/5gFXuotaqcG28FLcXBXWNRpu1VsZ14Kk1ErPACDgboEcVQDdJGcFgeVk93fu4pQc3Lbbp4vdfnwPP3FXhszVPdtQ?cluster=devnet) (2,488 CU, 312 bytes, slot 531309647)
  - it received 30183140881482078 raw coins; the vault's withheld amount is now 0

Question 2 done on devnet.

## Question 5: closing a config, and what configs cost (devnet, 2026-12-09T20:53:47.491Z)

- The IDL (program 0.2.2, 35 instructions) has these that close an account: close_claim_protocol_fee_operator, close_operator_account, close_token_badge.
  - None takes a `PoolConfig`: there is no instruction that closes a config, and none that changes one (instructions with "update" or "set" in their name: none).
  - Instructions that take the config as a writable account: create_config, create_config2, create_config_with_transfer_hook (each creates it).
- Config for a standard coin: [`9tGKLspZ445dYCpaknL9KpioAy4c2xG8TZUvSxXS8XBR`](https://explorer.solana.com/address/9tGKLspZ445dYCpaknL9KpioAy4c2xG8TZUvSxXS8XBR?cluster=devnet), 1048 bytes, 3028200 lamports of rent, owned by the DBC program.
- Config for a standard coin at the 85 SOL target: [`8DjNGZfc6vkvCEwUfQD197oC6MjJeJc3YaSAVP4XkpkU`](https://explorer.solana.com/address/8DjNGZfc6vkvCEwUfQD197oC6MjJeJc3YaSAVP4XkpkU?cluster=devnet), 1048 bytes, 3028200 lamports of rent, owned by the DBC program.
- Config for a taxed coin with an opening fee: [`BSpkHbaFu73Y14EnTsQUSvWHxbGWRsDQp93bwXMEn1iX`](https://explorer.solana.com/address/BSpkHbaFu73Y14EnTsQUSvWHxbGWRsDQp93bwXMEn1iX?cluster=devnet), 1048 bytes, 3028200 lamports of rent, owned by the DBC program.
- Config for a standard coin with a Creator Lock: [`3SiCushZoPwJskXMne4MzhEE6sSHWq7XG33HSzosJcj9`](https://explorer.solana.com/address/3SiCushZoPwJskXMne4MzhEE6sSHWq7XG33HSzosJcj9?cluster=devnet), 1048 bytes, 3028200 lamports of rent, owned by the DBC program.
- Rent for a 1,048-byte account on devnet: 3028200 lamports (0.0030282 SOL), never returned, since nothing closes a config. The 4 configs of this run hold 0.0121128 SOL.
- Configs on devnet whose fee claimer is the spike's platform wallet, found by one `getProgramAccounts` on `fee_claimer`: 4.
- q1: at Graduation the protocol kept 400000 lamports and 413803098898036 raw coins (protocol_liquidity_migration_fee_bps 20), of a target of 200000000 and 206901549449018021 coins meant for the pool.
- q3: at Graduation the protocol kept 6388001 lamports and 413800000000000 raw coins (protocol_liquidity_migration_fee_bps 20), of a target of 200000000 and 206900000000000471 coins meant for the pool.
- q4lock: at Graduation the protocol kept 400000 lamports and 213801150885698 raw coins (protocol_liquidity_migration_fee_bps 20), of a target of 200000000 and 106900575442849461 coins meant for the pool.
- What a config pins, so what needs a config of its own: the Quote Asset, the Graduation Target in that asset's raw units, the curve, the fee and its scheduler, SPL or Token-2022, the tax and who withdraws it, the Creator Lock's size and cliff, the graduated pool's fee, and who holds the graduated liquidity.

Question 5 done on devnet.
