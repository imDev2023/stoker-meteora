
## Question 1: the launch shape (localnet, 2026-12-09T20:35:13.588Z)

- OK: q1 standard coin, 1 trillion at 6 decimals, 79.31% sold, flat 1%: create_config2: `63Q86vFjJRsJ7CPNi9VFgKaZkq6zuzAL84YefxtuswnVzu9wbM9FuW1mtNw2sikK2Urqv41DbCUZLVD5PtBJYHbs` (30,726 CU, 670 bytes, slot 25)
  - config `EhM8gcPoZrfE2j53qUEaQ92f3sTQziJMSKeAocpG265a`: 1048 bytes, 8194960 lamports in all (rent 8184960, fee 10000)
  - solved: start sqrt price 149619384646298, graduation sqrt price 573527801524263, liquidity 160545227871188576979672049017294
  - stored: swap_base_amount 793098450550981698 (79.309845% of the supply; the shape's is 793100000000000000), migration_base_threshold 206901549449018021, migration_quote_threshold 200000000, migration_sqrt_price 573527801524263
  - leftover 281 raw units of 1000000000000000000; fixed supply 1000000000000000000 before and 1000000000000000000 after
- OK: q1 the same shape at mainnet's 85 SOL target (created only): create_config2: `3qAinFcVobfuQ9Px5q3Zvz12qZhJY96vXy8KoTyvAagxkxyE4LQ9kxaAfkGGgWgNMmfwxzUBRxPEShLR9YasiXue` (30,676 CU, 670 bytes, slot 27)
  - config `FJbuGY1sEpjLfNLci2GBVWu3pwea6SBamogoJCH2SPf6`: 1048 bytes, 8194960 lamports in all (rent 8184960, fee 10000)
  - stored: swap_base_amount 793099924841249110, migration_base_threshold 206900075158750854, migration_sqrt_price 11823578524564102
- The SDK's own `buildCurve` (1,000,000,000,000 supply, 20.69% on migration): accepted in simulation (30569 CU); its threshold came out as 200000000 lamports for 200000000 asked, supply pre 1000000000000000000, post 1000000000000000000, curve points 1
- OK: q1: launch SPK1: `3kC9UjAorq5siaJJjhZb1cBpg3a1Lc4GEmRWezxETBbJ3xJ7KZJ6Bqh2ECPPoab5atzUXGBYhQVKK57vJQD9ekTL` (115,941 CU, 760 bytes, slot 29)
  - coin `GbYMQMCypKQx36D8E1qvQsrYThmZTRWeLEjtGhzkoa35`, pool `B9e3Xht2ZRnnYeBYKjJXHsBmEvcWGwvdK5384rdspR56`; the launch cost its payer 24507680 lamports (rent for the mint, the pool, its two vaults and the metadata, and the fee)
- OK: q1 trader buys with 0.02 SOL: `2rQitpqvvgaSPXtibQFtUvE2K9h1WaXqDbk5PpX4kG5Xw9Zki1EHE7kn1DVgWn76ZytTXGm88tesnBZGsPCGKT21` (92,926 CU, 714 bytes, slot 31)
  - quoted 235045683598350892 coins raw, received 235045683598350892; trading fee 160000, protocol fee 40000 lamports
- OK: q1 trader sells half: `3XzwSPFLkJJ3tCNcDKdtmVos7nYiM5Tbo89Egj84X9gAEooRJW4tJtmtmHXgDkGgJBJG6qKFb8tBnEVSmtMJ1U9c` (66,045 CU, 682 bytes, slot 33)
  - quoted 11006483 lamports out; trading fee 88942, protocol fee 22235
  - fees accrued on the pool after both trades: partner 248942, creator 0, protocol (Meteora) 62235 lamports; the buy alone paid 200000
  - Meteora's share of the fee: 19.9999%
- Expected failure: q1 claim_trading_fee by a wallet that is not the fee claimer: Unauthorized (6053): Not permit to do this action
- OK: q1 claim_trading_fee (the fee claimer): `3Jw45hKaTL7YnWrcQwnXuks25WCkp2CxKQ1PZ1wjyFzn3syYsNR5JBHmJ6evwWkhNwVTQCGfZ1Ms83AdxwifaQt` (49,056 CU, 838 bytes, slot 35)
  - the fee claimer's SOL changed by -1790338 lamports before the transaction fee: 248942 claimed, less 2039280 of rent for its account for the coin, which the claim opened
- OK: q1 a wallet we do not know launches on our config: launch NOPE: `27pVGzmAyFMD3Qs7M1DDyJnMgsxC6Cuf3GQ9AhGRFq6KpPK2eHDBZFZuPhHJNfTGmCZSz2HCrivTwf1N66u233vP` (120,240 CU, 754 bytes, slot 36)
  - coin `H43hbbhmKQKHWzpdoVgpMuQTU25J2wHVymDPhdofoV78`, pool `C9MiEqB32HoLi2sR8eLeR7tdhj7Qt7Uv4Tg8cX5HkMhr`; the launch cost its payer 24507680 lamports (rent for the mint, the pool, its two vaults and the metadata, and the fee)

Question 1 done on localnet: config `EhM8gcPoZrfE2j53qUEaQ92f3sTQziJMSKeAocpG265a`, pool `B9e3Xht2ZRnnYeBYKjJXHsBmEvcWGwvdK5384rdspR56`.

## Question 3: a transfer fee and a fee scheduler together (localnet, 2026-12-09T20:35:24.919Z)

- Expected failure: q3 a transfer fee with a Creator Lock (locked vesting of a tenth of the supply): InvalidVestingParameters (6031): Invalid vesting parameters
- Expected failure: q3 a transfer fee with a graduated pool that collects its fee in the quote, not compounding: InvalidMigratedPoolFee (6044): Invalid migrated pool fee params
- Expected failure: q3 a transfer fee of 10.01%: InvalidTransferFeeParameters (6084): Invalid transfer fee parameters
- OK: q3 taxed coin: 3% transfer fee, immutable, with a fee scheduler 50% to 1% over 30 s: create_config2: `E56uMWWPiwxEPWXmgZRcFwDdPnoHiapzYvWTDxxXfiX83pZc5wTzJTu2nSrd2UCydajftiNLHBTPYCu9k5GL8Dt` (47,539 CU, 674 bytes, slot 41)
  - config `GaJcdx6NUNmrCyfJTb8545M26ns3sg5uTRMuipVsY6m5`: 1048 bytes, 8194960 lamports in all (rent 8184960, fee 10000)
  - stored: token_type 1, transfer_fee_flag 1, transfer_fee_basis_points 300, withheld authority 0, migrated authority option 0, version 1
  - stored base fee: cliff 500000000, periods 10, period length 3 s, reduction 49000000 a period, mode 0; migrated collect fee mode 2, swap_base_amount 793099999999994542, migration_base_threshold 206900000000000471
- OK: q3: launch SPK3: `5XZkbc9Wk3BLYnGhz6SuotcX5356spNiNu6rWAqantNXFrxgqJwucnM2TogN7SNCswQivBz1jECxfTdTka1Dbxiu` (78,578 CU, 723 bytes, slot 42)
  - coin `BkzqNqjeQpmmxCiboEibHgJgPEPKFkHZ7ipgWuoNkefh`, pool `6HVTi9wuQSG7jEcivmJGAFCVTvQy9FPQ8VsisedjWs5e`; the launch cost its payer 12350080 lamports (rent for the mint, the pool, its two vaults and the metadata, and the fee)
  - the mint: Token-2022, supply 1000000000000000000, mint authority none, transfer fee 300 bps (maximum 18446744073709551615), fee config authority none, withdraw-withheld authority FAvoMQT2JXoeos64VUpJEHUG1yoJqfn6gsJgADZcDJ7W (the fee claimer is FAvoMQT2JXoeos64VUpJEHUG1yoJqfn6gsJgADZcDJ7W)
- OK: q3 trader buys with 0.01 SOL seconds after the launch: `2LCnbFtPzv7mS6WtfZX4TgSPSC4X4DfcUMe3XBKwqCKYe7vjJ449tx14SMwvaXaWN1KG12Vtp4E2Y6KNo6uXibKg` (89,412 CU, 746 bytes, slot 43)
  - the curve's fee on that buy: 5000000 lamports of 10000000, 50.00% (the scheduler); the trader received 68847169066369064 raw coins, the quote said 68847169066369064
  - waiting 35 s for the opening window to end
- OK: q3 trader buys with 0.01 SOL after the window: `5aL89k4Snu6CTYZXXQgcbAy5BgM2Gqrpz3qJu4Cv82BcGzi2M8dMyDvadLsMLq7CoDsFw4rGEixFEmjh95sS6mB4` (70,140 CU, 736 bytes, slot 110)
  - the curve's fee on that buy: 100000 lamports of 10000000, 1.00%; received 112558786416461042 raw coins, exactly the quote's 112558786416461042: true
- OK: q3 trader sells half of that buy: `3qAfi8LFh8gLZdMBUd9xJtzrK4m6fWjCd4ScCZ1BR2x5HvDFCEnmHmBXwvFKRYvqBbgtPLMY9fxwx339YbKHffx9` (65,054 CU, 714 bytes, slot 111)
  - sold 56279393208230521 raw coins for 4912106 lamports; the quote said 4912106 and its floor was 4764742
  - tax withheld: 5610493468541138 raw coins on the trader's account (its buys) and 1688381796246916 on the pool's own coin vault (its sell)
- Expected failure: q3 a wallet that is not the withheld authority withdraws the tax: custom (4)
- OK: q3 the fee claimer withdraws the withheld tax from the trader's account and the pool's vault: `LFbmJjbwuXUVKCefqisrudZGKCQL1dC54jdUxf19cRSmeGg7CCEHtQD4bXhmGBSok1MssmyEpJbLJ9WrT7s2rzp` (20,207 CU, 419 bytes, slot 112)
  - the fee claimer now holds 7298875264788054 raw coins, of 7298875264788054 withheld; the vault's withheld amount is 0

Question 3 done on localnet: config `GaJcdx6NUNmrCyfJTb8545M26ns3sg5uTRMuipVsY6m5`, pool `6HVTi9wuQSG7jEcivmJGAFCVTvQy9FPQ8VsisedjWs5e`.

## Question 4: Graduation and the keeper (localnet, 2026-12-09T20:36:05.993Z)

- OK: q4 standard coin with a Creator Lock: a tenth of the supply, released seven days after Graduation: create_config2: `2VMRdUCJmyYZh83EctntgRUPnW9HJqiV6nSN1QBsnPj235xaCEwJJdJabEnYhcqNWjMVztxnBitV3waatoSBRqB5` (30,740 CU, 670 bytes, slot 121)
  - config `BToTZW5KiSDgBs26UaUbiSipu7Uzso4udppUQeq64iCa`: 1048 bytes, 8194960 lamports in all (rent 8184960, fee 10000)
  - stored lock: cliff_unlock_amount 99999999999999999, cliff 604800 s after Graduation, 1 periods of 1 every 1 s; swap_base_amount 793099424557146284, migration_base_threshold 106900575442849461
- OK: q4 lock: launch SPK4: `bQaHk1gLzPeC5d9mhxi8xRAorQB6SCjoMURme2teZgC9JeKcgfDmh8F2f7kemWE9FWPZS9W8LXfJz9m4if97ain` (118,605 CU, 758 bytes, slot 123)
  - coin `H6LftNVfEopU5yKkngAdASeXszSehWECrQ4wENxwkB5y`, pool `91riVAboTGiArUPmzesTe7peyhUK69UMFLoEbECisYVY`; the launch cost its payer 24507680 lamports (rent for the mint, the pool, its two vaults and the metadata, and the fee)

### q1: the standard coin `GbYMQMCypKQx36D8E1qvQsrYThmZTRWeLEjtGhzkoa35`

- OK: q1 trader buys the curve out (a partial fill of up to 0.200893543 SOL for the 0.19131766 left): `TkAYhKXTHoZy35y9SVyomjoKHmK1rBJoe6NW8GbTGNZq3DpcJSNLm3gPkjexKrtdpULhiQH3X5dNWwvfDUd35qZ` (74,022 CU, 704 bytes, slot 125)
  - the curve took 193250163 lamports; quote_reserve 200000001 of 200000000, migration_progress 2, completed at slot 125 (2026-12-09T20:36:10.000Z)
- Expected failure: q1 a buy after the curve is complete: PoolIsCompleted (6013): Pool is completed
- q1: nobody migrated the pool in the 0 s after it completed (is_migrated 0), so our own keeper does:
- Expected failure: q1 create_locker on a config with no Creator Lock: NotPermitToDoThisAction (6022): Not permit to do this action
- OK: q1 keeper: migration_damm_v2: `3wjDRS4F9PAGtaGgW4cZutE1huHNDTDVWRfCFD9gV4oUeJEg5QvoXMqswFynxTDy2MPTiwrartB2ZVdLmorD1ubd` (165,878 CU, 1139 bytes, slot 127)
  - the keeper's wallet paid 22621080 lamports in all (0.02262108 SOL: rent for the pool, its vaults and positions, and fees)
  - DAMM v2 pool `3VhAT6uFi9U5E35dbheuRPDr8yx34GUjcDNQ3djhHq5J`: liquidity 118426463205884833401887694190222, sqrt price 573527801524263, collect_fee_mode 1, permanent_lock_liquidity 118426463205884833401887694190222
  - position `4G6i4TuF9XRt3iG1GppBjeQS8cad6u3L6MCrzRCyHPfS` (NFT 83uBuAqxa4dTrD4xEu9uHfbxD6KiK6Bt62bHAywW1p4a, held by the fee claimer): unlocked 0, vested 0, permanently locked 118426463205884833401887694190222
  - the coin after Graduation: supply 1000000000000000000, mint authority none, freeze authority none
- OK: q1 withdraw_leftover, sent by a wallet that is nobody in particular: `3R74pV5uYhFDbEvisypu7v9T7ejkdC7oM9JyigbSGnKYpaWGuxkZTNbuJsbUfRnB2NikirRtqdCbyFNzvH79UCC3` (19,452 CU, 515 bytes, slot 129)
  - the leftover receiver holds 1195 raw coins of this coin
- OK: q1 partner_withdraw_surplus: `3Ke9mdcY3tBDfkW1SetzUBns8F57qkWPC9M1AmkCjy16yKsE4zWtWDqWxjeCprvb64pn84kFHApCrPH44oCDQCFJ` (44,560 CU, 564 bytes, slot 131)
  - fees still on the DBC pool after Graduation: partner 1546002, creator 0, protocol 448735 lamports (claimable as before)
- OK: q1 trader sells 713788605495882705 raw coins on the graduated pool: `5jtjckK7Z94ER2RCFfjWeSF7aWxq6ZHpH2GmQLcpS5Mbv3AREvaTuTUvG7R8cgFZmC71zU4fihTD9FbFrQJ8aKcT` (53,987 CU, 658 bytes, slot 132)
  - received 152880551 lamports (0.152880551 SOL); the SDK's quote said 152880551, with a fee of 1935197
  - the graduated pool's base fee: cliff numerator 12500000 of 1,000,000,000 (1.25%), 0 periods, mode 0

### q3: the taxed coin `BkzqNqjeQpmmxCiboEibHgJgPEPKFkHZ7ipgWuoNkefh`

- OK: q3 trader buys the curve out (a partial fill of up to 0.19957481 SOL for the 0.190061724 left): `3neSmc22toRHdpoCKrGme4ChyavUs1MMAT3XuitLKxf7i1u2dNsg35eXa9q382p5jfLxNXxUavt8gfchB2VETcGP` (73,155 CU, 736 bytes, slot 133)
  - the curve took 191981541 lamports; quote_reserve 200000001 of 200000000, migration_progress 2, completed at slot 133 (2026-12-09T20:36:14.000Z)
- Expected failure: q3 a buy after the curve is complete: PoolIsCompleted (6013): Pool is completed
- q3: nobody migrated the pool in the 0 s after it completed (is_migrated 0), so our own keeper does:
- OK: q3 keeper: migration_damm_v2: `5YtDsCSu9kink2VgsLkMqBsLhpL52xFpHahhe4QZ4aaypydK1sGGzJTviwfbNeDe5TcZPzpATp8UxXZBN6Mp83iq` (173,454 CU, 1139 bytes, slot 134)
  - the keeper's wallet paid 22711560 lamports in all (0.02271156 SOL: rent for the pool, its vaults and positions, and fees)
  - DAMM v2 pool `8VU2j2YWNN5rTkSuLdty9EjbxCcteVZwsxgAYyQ9SDLz`: liquidity 114872808744509240590180819670016, sqrt price 573527800043136, collect_fee_mode 2, permanent_lock_liquidity 114872808742664566182809864508416
  - position `9gRm82tyBzZWx8P774LF4Jjk4FgbmCC7Z8gzdBfQLh3F` (NFT DqKPftYt6xTpeGdPkJVGaqYomVmiBVtVzsRyjYtSom8G, held by the fee claimer): unlocked 0, vested 0, permanently locked 114872808742664566182809864508416
  - the coin after Graduation: supply 1000000000000000000, mint authority none, freeze authority none
  - withdraw_leftover by a wallet that is nobody in particular was refused: Signature verification failed.
- OK: q3 withdraw_leftover, signed by the leftover receiver: `3hKSdqWdcDYmyenBB2vARPH7rWYy5K7fsy9SCH936qPEtB9xVoeR1VjYq46MyLiJ3Aeo8cZYXoUoxQM19kMDvCU` (18,208 CU, 483 bytes, slot 135)
  - the leftover receiver holds 7298875264795980 raw coins of this coin
- OK: q3 partner_withdraw_surplus: `5nfvfANnhWJ2TCmcXRnFKsFcVzvCRn83Tvpv8BqPa2gm7GPYxkyGUH33BrF2nhoZefnANESpPmUUVx7UV3c5H5Fg` (44,560 CU, 564 bytes, slot 136)
  - fees still on the DBC pool after Graduation: partner 5655548, creator 0, protocol 1413886 lamports (claimable as before)
- OK: q3 trader sells 689382799075246671 raw coins on the graduated pool: `wgh4283ZLK6HXh4obCSbyij3ekv54mtugnjGcu5rcjMvCXm5VFYecEnpG8BpgcoxBj39bGqCPnP8Tw5XyXNxeAd` (58,330 CU, 690 bytes, slot 137)
  - received 147124604 lamports (0.147124604 SOL); the SDK's quote said 147124604, with a fee of 1862337
  - the graduated pool's base fee: cliff numerator 12500000 of 1,000,000,000 (1.25%), 0 periods, mode 0

### q4lock: the standard coin with a Creator Lock `H6LftNVfEopU5yKkngAdASeXszSehWECrQ4wENxwkB5y`

- OK: q4lock trader buys the curve out (a partial fill of up to 0.21001 SOL for the 0.2 left): `2UQCMi9TtqnwfFSF8JsmdF34Afa3qpy3HmBgVW3q7LcZX9fpnNH4KWfB8wHNQoQjQhyoNYzq5cNmhLE2u8RVu7t4` (94,345 CU, 714 bytes, slot 139)
  - the curve took 204059483 lamports; quote_reserve 200000000 of 200000000, migration_progress 1, completed at slot 139 (2026-12-09T20:36:17.000Z)
- Expected failure: q4lock a buy after the curve is complete: PoolIsCompleted (6013): Pool is completed
- q4lock: nobody migrated the pool in the 0 s after it completed (is_migrated 0), so our own keeper does:
- OK: q4lock keeper: create_locker (the Creator Lock's escrow): `2QwPu7mR5ccJEUP3iBXiS8efz7rnABbYTwSTAExB7vqrrURcXiyZQbNs9uuBp6uxSBG6KhmX9xtpH9U8FJvR9rJe` (83,119 CU, 689 bytes, slot 140)
- OK: q4lock keeper: migration_damm_v2: `4w3DWgnPHXLYGYPYp2qqiRcJBuZWoZ9TQYwCzJWxuwwGP7LbxzLVYtAqYo7uCp1XCdqeyaqnoM5hVXbx9jupmfXJ` (180,851 CU, 1139 bytes, slot 141)
  - the keeper's wallet paid 27616400 lamports in all (0.0276164 SOL: rent for the pool, its vaults and positions, and fees)
  - DAMM v2 pool `26oM5XdmGQ73RRUK3v43Bs6Ly6LGARuc6oaTNFMJK6LU`: liquidity 85124868106465045490518691191993, sqrt price 797895228076797, collect_fee_mode 1, permanent_lock_liquidity 85124868106465045490518691191993
  - position `7boZquyssQxN5G424VF3zrpK8eUZUg5XvjaKiX3JQpn9` (NFT CXwdn82xsTR5P9Df3EsTYiUZ7wvWFVSMR5wM3eShS13C, held by the fee claimer): unlocked 0, vested 0, permanently locked 85124868106465045490518691191993
  - the coin after Graduation: supply 1000000000000000000, mint authority none, freeze authority none
  - the Creator Lock: escrow `BPwDv3ynrTmAQo2phQBtsmmY7XPCMD5aiwZHB2jExDMD` (296 bytes, owned by LocpQgucEQHbqNABEYvBvwoxCPsSbG91A1QaQhQQqjn) holds 100000000000000000 raw coins; the Creator's own wallet holds 0
- OK: q4lock withdraw_leftover, sent by a wallet that is nobody in particular: `5oJBLwrsrku3wpQbf3s6XPYpnhZG6vXah6Y73VGWKZDqKdSGQb2vgxM8g3izdFWvT9Ki2psTpJS2hJKDZf7PpCss` (39,898 CU, 589 bytes, slot 142)
  - the leftover receiver holds 4257 raw coins of this coin
- OK: q4lock partner_withdraw_surplus: `222WTJKossD17rJf25w7PQEeiCRvPwEG3qFEKDywH7dc3yCTDrvWwHVJfRLGFL9uAELvTaSg7SBr1nGW9wvLWXeR` (44,560 CU, 564 bytes, slot 143)
  - fees still on the DBC pool after Graduation: partner 1616163, creator 0, protocol 404040 lamports (claimable as before)
- OK: q4lock trader sells 713789482101431654 raw coins on the graduated pool: `5SQqiCp2FzfnU8fsYhRVW2hzD7LgUhpUcB8QPgjUCLX4TS6Lc6DgPxXNFx8PvXBQ2Vw9YkAaBoMGXxYg6Z8xrSRN` (52,506 CU, 658 bytes, slot 144)
  - received 171476299 lamports (0.171476299 SOL); the SDK's quote said 171476299, with a fee of 2170587
  - the graduated pool's base fee: cliff numerator 12500000 of 1,000,000,000 (1.25%), 0 periods, mode 0

Question 4 done on localnet.

## Question 2: liquidity added to a locked position (localnet, 2026-12-09T20:36:22.514Z)


### q1: the standard coin's pool `3VhAT6uFi9U5E35dbheuRPDr8yx34GUjcDNQ3djhHq5J`

  - before: position `4G6i4TuF9XRt3iG1GppBjeQS8cad6u3L6MCrzRCyHPfS`: unlocked 0, vested 0, permanently locked 118426463205884833401887694190222; the pool's permanent_lock_liquidity 118426463205884833401887694190222
- OK: q1 the fee claimer buys coins with 0.015 SOL on the graduated pool: `9BQZJrXKddbugaXZHAcDCDbbruvHpJUDjtngtrt6DeRKo7nMWopbCaij8qP3yLYu82pjKzMutqft7cuj9ebNibA` (60,790 CU, 680 bytes, slot 149)
  - the fee claimer holds 228724742857724997 raw coins
- OK: q1 add_liquidity to the permanently locked position (0.005 SOL and the coins beside it): `5Z678GpGMdZh8CEKkHgPapeTHUxcp7ZFpQtHzcPxFXKucQMTNnLsCmi2pHWRRYWfDo2k29P3Ed7eJhj24xmrotpz` (72,338 CU, 728 bytes, slot 151)
  - after the addition: unlocked 9935647584594637348883611043171, vested 0, permanently locked 118426463205884833401887694190222 (liquidity added 9935647584594637348883611043171)
- OK: q1 permanent_lock_position on the added liquidity: `3U1h7WTux753xFzK7ZyJ5xpbFwLRkNmNhfs8YpWYpoAPwKw5hWvaHuWK61Pnj3Ct8MtKRR8L7D6h5FXYDW9sHkEp` (6,850 CU, 367 bytes, slot 153)
  - after the lock: unlocked 0, vested 0, permanently locked 128362110790479470750771305233393; the pool's permanent_lock_liquidity 128362110790479470750771305233393
- Expected failure: q1 remove_liquidity of what was just locked: InsufficientLiquidity (6023): Insufficient liquidity
- OK: q1 create_position (a new position for one addition): `2TExu78Y4WPnZiXiCpM9VvcnWze6MuVtYrHese1vN8b3KzgE1phhS5QNWZqi1LvdtztQ1uREcy4Qc5ahhHfDuu5v` (49,657 CU, 548 bytes, slot 155)
  - position `CFQSzmDubtA9o4T4bjQZpfuyAMiCSanHZasKmiUafyK6`
- OK: q1 add_liquidity to the new position: `5uphhCoSpEadkg5F5Xxh7M9uHxQ3JPYPxECdG1fBEveTUXVFvEEdjLCQzwqQfgMKEVuSvpiL6UySQ5vaHWbtZQ5n` (71,405 CU, 728 bytes, slot 157)
- OK: q1 permanent_lock_position on the new position: `2JNbsTVXYLkbcZ4tTM7s9T3r3SLF7scbzQJQXbQCC4a55sDmtDuRu4DsSVZKXvDihvh7xHtzgY7iRV98RffywCrq` (6,854 CU, 367 bytes, slot 159)
  - the new position: unlocked 0, vested 0, permanently locked 9935647584594637348883611043171
- OK: q1 claim_position_fee on the locked position: `5skahPVNMVZWG8v5oPcpkRSLwqW9Pvf5K4KYL3gsGVNPBFyHorK6t1w3r5qfL1H8wvBdkxQb1STqVzZegCBmgPaZ` (55,492 CU, 707 bytes, slot 161)
  - the fee claimer's SOL rose by 1698157 lamports before the transaction fee
  - the pool now has 2 positions; the fee claimer holds 2

### q3: the taxed coin's pool (Compounding) `8VU2j2YWNN5rTkSuLdty9EjbxCcteVZwsxgAYyQ9SDLz`

  - before: position `9gRm82tyBzZWx8P774LF4Jjk4FgbmCC7Z8gzdBfQLh3F`: unlocked 0, vested 0, permanently locked 114872808742664566182809864508416; the pool's permanent_lock_liquidity 114872808742664566182809864508416
- OK: q3 the fee claimer buys coins with 0.015 SOL on the graduated pool: `gAyoNHmSBAzUF3x2ufEc6Udss8xnVrWYtoLVeJUfwLkGa5yz8hsX7tB7yxkPCJ92EbPNcvNGPN7qhv6DcPDfDmh` (64,111 CU, 712 bytes, slot 163)
  - the fee claimer holds 217364689702661920 raw coins
- OK: q3 add_liquidity to the permanently locked position (0.005 SOL and the coins beside it): `6frkLYFuBYr9B16veVYM9oCkpfLB6HFJz3BnRs5Q3KaVBFeMhyuG3nZeutdHg7icHkNL6NvCEj9CXniSUWPdBhj` (69,961 CU, 760 bytes, slot 165)
  - after the addition: unlocked 9663318330180156508968691115305, vested 0, permanently locked 114872808742664566182809864508416 (liquidity added 9663318330180156508968691115305)
- OK: q3 permanent_lock_position on the added liquidity: `57dfQCVys1YcEaLZfCdJMAemkvRMFRZ9TmBpcnJzJDvfNCqf7qhr24BgogsWjqju6V6iZ3KEmmZQYtpVUomzTBeP` (6,854 CU, 367 bytes, slot 167)
  - after the lock: unlocked 0, vested 0, permanently locked 124536127072844722691778555623721; the pool's permanent_lock_liquidity 124536127072844722691778555623721
- Expected failure: q3 remove_liquidity of what was just locked: InsufficientLiquidity (6023): Insufficient liquidity
- OK: q3 create_position (a new position for one addition): `5DAMxUUHfP4qqTqLYWFfLec4k8xDADYVf6KhQfhBzBnqGvwWDhw3NKEwvMkWgL6t7h3L7NZ63XBgGshth7bGYPBk` (48,157 CU, 548 bytes, slot 169)
  - position `3FwZ5AJn5HPeV61o6TFBYYHuuShjLFJeevzVRRMDkD1z`
- OK: q3 add_liquidity to the new position: `2NFpCd5RWt1sXVizmR8kpwR5tpHH46jNt9g3MTt22ny8q2czifA2EyU2xtPVYQbKcCtBWCJQ6rh7SBFTcyFT1ToF` (69,024 CU, 760 bytes, slot 171)
- OK: q3 permanent_lock_position on the new position: `42PEdfwRMyFiKBdKsDyPHP6T59orFPK7yt4Cf1EgFVhv8B2GiANKDdzZSgEtduzdpQzJZUcM2uUaEqrxktHKB3Hn` (6,854 CU, 367 bytes, slot 172)
  - the new position: unlocked 0, vested 0, permanently locked 9663318330180156508968691115305
- OK: q3 claim_position_fee on the locked position: `2vHih4yBaaFhadeYLSth2ja3x7mrbVNnUD8pyuybdEbCVvVjUZhPLEeiLckxNdsqREu64ZZQ67mwENxG21W9gmWM` (55,895 CU, 739 bytes, slot 173)
  - the fee claimer's SOL rose by 1639869 lamports before the transaction fee
  - the pool now has 2 positions; the fee claimer holds 2

- q3: the graduated pool's coin vault `A6UmTrR7okwYE5HHsvMSCGrGqLEDL3BdCFvYLYLx6PJB` holds 30270936001881420 raw coins of withheld tax, from the sells and from the two liquidity additions above (a deposit of a taxed coin pays the tax like any transfer).
- OK: q3 the fee claimer withdraws the withheld tax from the graduated pool's vault: `vABYJoEaaVZ6bA1mPWAWhCE6DpXgzcJsRm3brk1K3VgJzPegaifNoZ2TuRfzAzVx9EfRPMgCDTZtyns6zSsFA1S` (2,065 CU, 312 bytes, slot 174)
  - it received 30270936001881420 raw coins; the vault's withheld amount is now 0

Question 2 done on localnet.

## Question 5: closing a config, and what configs cost (localnet, 2026-12-09T20:36:38.197Z)

- The IDL (program 0.2.2, 35 instructions) has these that close an account: close_claim_protocol_fee_operator, close_operator_account, close_token_badge.
  - None takes a `PoolConfig`: there is no instruction that closes a config, and none that changes one (instructions with "update" or "set" in their name: none).
  - Instructions that take the config as a writable account: create_config, create_config2, create_config_with_transfer_hook (each creates it).
- Config for a standard coin: `EhM8gcPoZrfE2j53qUEaQ92f3sTQziJMSKeAocpG265a`, 1048 bytes, 8184960 lamports of rent, owned by the DBC program.
- Config for a standard coin at the 85 SOL target: `FJbuGY1sEpjLfNLci2GBVWu3pwea6SBamogoJCH2SPf6`, 1048 bytes, 8184960 lamports of rent, owned by the DBC program.
- Config for a taxed coin with an opening fee: `GaJcdx6NUNmrCyfJTb8545M26ns3sg5uTRMuipVsY6m5`, 1048 bytes, 8184960 lamports of rent, owned by the DBC program.
- Config for a standard coin with a Creator Lock: `BToTZW5KiSDgBs26UaUbiSipu7Uzso4udppUQeq64iCa`, 1048 bytes, 8184960 lamports of rent, owned by the DBC program.
- Rent for a 1,048-byte account on localnet: 8184960 lamports (0.00818496 SOL), never returned, since nothing closes a config. The 4 configs of this run hold 0.03273984 SOL.
- Configs on localnet whose fee claimer is the spike's platform wallet, found by one `getProgramAccounts` on `fee_claimer`: 4.
- q1: at Graduation the protocol kept 400000 lamports and 413803098898036 raw coins (protocol_liquidity_migration_fee_bps 20), of a target of 200000000 and 206901549449018021 coins meant for the pool.
- q3: at Graduation the protocol kept 6388001 lamports and 413800000000000 raw coins (protocol_liquidity_migration_fee_bps 20), of a target of 200000000 and 206900000000000471 coins meant for the pool.
- q4lock: at Graduation the protocol kept 400000 lamports and 213801150885698 raw coins (protocol_liquidity_migration_fee_bps 20), of a target of 200000000 and 106900575442849461 coins meant for the pool.
- What a config pins, so what needs a config of its own: the Quote Asset, the Graduation Target in that asset's raw units, the curve, the fee and its scheduler, SPL or Token-2022, the tax and who withdraws it, the Creator Lock's size and cliff, the graduated pool's fee, and who holds the graduated liquidity.

Question 5 done on localnet.
