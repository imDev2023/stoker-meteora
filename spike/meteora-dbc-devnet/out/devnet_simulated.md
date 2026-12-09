# Real devnet, nothing sent (2026-12-09T20:36:38.612Z)

| Program | Id | Last deployed (devnet slot) | Upgrade authority | Program bytes (sha256) | The local clone's bytes |
|---|---|---|---|---|---|
| DBC | `dbcij3LWUppWqq96dh6gJWwBifmcGfLSB5D4DuSMaqN` | 508712305 | `DHLXnJdACTY83yKwnUkeoDjqi4QBbsYGa1v8tJL76ViX` | `5edf76d972abaf35...` | identical |
| DAMM v2 | `cpamdpZCGKUy5JxQXB4dcpGPiikHawvSWAd6mEn1sGG` | 503166267 | `DHLXnJdACTY83yKwnUkeoDjqi4QBbsYGa1v8tJL76ViX` | `82bb9375921bb800...` | identical |
| Locker (Jupiter Lock) | `LocpQgucEQHbqNABEYvBvwoxCPsSbG91A1QaQhQQqjn` | 366583728 | `DHLXnJdACTY83yKwnUkeoDjqi4QBbsYGa1v8tJL76ViX` | `157d4c43f30166b1...` | identical |

- DBC's pool authority `FhVo3mqL8PW5pH5U2CN4XE33DokiyZnUwuGpH2hmHLuM` holds 103.526635387 SOL on devnet: it pays the rent of every graduated pool.

| Config | Devnet's answer | Compute units | What it would store |
|---|---|---|---|
| Standard coin, the launch shape, target 0.2 SOL, flat 1% | accepted | 30414 | sold on the curve 793098450550981698 (79.3098%), pooled 206901549449018021, leftover 281 |
| Standard coin, the launch shape, target 85 SOL (mainnet's), flat 1% | accepted | 30364 | sold on the curve 793099924841249110 (79.3100%), pooled 206900075158750854, leftover 36 |
| Standard coin with a Creator Lock of a tenth of the supply, seven days | accepted | 30446 | sold on the curve 793099972087086731 (79.3100%), pooled 106900027912913126, leftover 143 |
| Standard coin with a Creator Lock of a fifth of the supply, seven days | accepted | 30443 | sold on the curve 793099999542271951 (79.3100%), pooled 6900000457727656, leftover 393 |
| Standard coin with an opening fee, 50% to 1% over 30 s | accepted | 30364 | sold on the curve 793099924841249110 (79.3100%), pooled 206900075158750854, leftover 36 |
| Taxed coin (3%, immutable) with the opening fee, target 85 SOL | accepted | 48847 | sold on the curve 793099999999999970 (79.3100%), pooled 206900000000000024, leftover 6 |
| Taxed coin at 5%, flat 1% curve fee | accepted | 49572 | sold on the curve 793099999999999970 (79.3100%), pooled 206900000000000024, leftover 6 |
| Taxed coin at 1%, flat 1% curve fee | accepted | 49215 | sold on the curve 793099999999999970 (79.3100%), pooled 206900000000000024, leftover 6 |
| Taxed coin with a Creator Lock | refused: InvalidVestingParameters (6031): Invalid vesting parameters | 39216 | sold on the curve 793099999999999852 (79.3100%), pooled 106900000000000002, leftover 146 |
| Taxed coin whose graduated pool does not compound | refused: InvalidMigratedPoolFee (6044): Invalid migrated pool fee params | 20941 | sold on the curve 793099924841249110 (79.3100%), pooled 206900075158750854, leftover 36 |
| Taxed coin at 10.01% | refused: InvalidTransferFeeParameters (6084): Invalid transfer fee parameters | 10092 | sold on the curve 793099999999999970 (79.3100%), pooled 206900000000000024, leftover 6 |

- Rent for a config's 1,048 bytes: 3028200 lamports on devnet and 3028200 on mainnet (one read, nothing sent); the local validator, an older release, still charges 8184960.
