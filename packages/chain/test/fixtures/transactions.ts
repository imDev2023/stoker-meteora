// The spike's 47 devnet transactions (`spike/meteora-dbc-devnet/README.md`, "The devnet run", 2026-12-09), each under a
// short name, with the spike's own label above it. `fetch.ts` saved every one once as `devnet/<name>.json`, in the
// RPC's `getTransaction` JSON encoding, which is also what a raw webhook delivers; no test reaches devnet.
// The coins: "standard" is SPK1, "taxed" is SPK3 (a 3% transfer fee, on a config that also carries the spike's opening
// fee), "locked" is SPK4 (a Creator Lock of a tenth of the supply).
// The run was interrupted once and resumed, so "taxed-buy" and "taxed-buy-2" are not consecutive trades: the curve's
// reserve shows a sell of the first attempt between them that the README does not list.
export const DEVNET_TRANSACTIONS = {
  // q1 standard coin, 1 trillion at 6 decimals, 79.31% sold, flat 1%: create_config2
  "standard-config": "2HLGzSUTjpMRwftF8oQqkp5jhCCxnEN4F7vc1F2mHYwUAGtWsu2Kzuy7yv3mGmM5Bn9ANwntupwYchzQg4Q1PvxN",
  // q1 the same shape at mainnet's 85 SOL target (created only): create_config2
  "standard-config-85": "5vZYbpr8MtGE8qiHRyma5pKrsv1NFmbsn2sCtwLD6ttEdm4yt9h46pUa1mc7MiYVRCL3PGsGXm8thSHS9FrKLJBe",
  // q1: launch SPK1
  "standard-launch": "3cZWEwpWuyJwaMAMqL3oQaJqd8jEeLaDQto2ttDBzePcGj2hfiP7NMVKGG9MNv6CeUSqReHDLDbvB6XXmLeoENhw",
  // q1 trader buys with 0.02 SOL
  "standard-buy": "5wEM1X1L7ckbVyttdot7GZGHkuaJG5ZXNr7JHJK1pUYKjhY8VEQPN8y3tvFtag7khBKRHKaT7TAXLdGHaKCveW9m",
  // q1 trader sells half
  "standard-sell": "2f9fxvQ2DXhU7dt9NWM8t4Vt8GUVHxJY3gRyTjpcdUctS1GdWgy6Rb8ZAWLtzf64DgA1vxSu1vr7rAWiJhKa1Kji",
  // q1 claim_trading_fee (the fee claimer)
  "standard-fee-claim": "4YPyj4xiTK3Zv4EL83ZTLToa1iUqTwnDqoqF1y7Q8BRKGKBGXdJbNFUYKCqD1rUDsHYJbGPJQZEohr8KNznWgwS1",
  // q1 a wallet we do not know launches on our config: launch NOPE
  "stranger-launch": "3ue8kWA7vr2KKDMNNn7hTCa4xrmxDcBxwAJ2wB7N1Zd2tB2F7sXKEWdiriCiNUHz1YZJiVNYZ7HBFCdxhHaAbVGm",
  // q3 taxed coin: 3% transfer fee, immutable, with a fee scheduler 50% to 1% over 30 s: create_config2
  "taxed-config": "2sX7JxsiacSTxZ7NEgMZvXGqeTfauJTMXQyKfS8axZLtmFL6VmBWzfoD8W9j74P7jiyC8VPvt5y6HdJpQBvB7f9h",
  // q3: launch SPK3
  "taxed-launch": "46VQiwPwwbaDVnMp7pwXN5Rajr9ufvmsDS5Yd2y7EQsWfgYE9aPSqhLhuCE3aZFqS1bC3WHzdoLNj8oviX3PPbd3",
  // q3 trader buys with 0.01 SOL seconds after the launch
  "taxed-buy-in-window": "big6ut5qWDSWpzKfkZbQWS1e2PnWz6DRsfuAV7UvyGaXLF1u5hg699tmPvYAWuU9RJN6mtXbWXLjiw2EaxiQM58",
  // q3 trader buys with 0.01 SOL after the window
  "taxed-buy": "33sxD2yR7wUDEHa4gyQJBY9cPgPaZzZZx3wA9q8WT1ffiCXfCbAqbHyzSiiMnmmuJVNiksgF9tV6bzAEiG7471yw",
  // q3 trader buys with 0.01 SOL after the window
  "taxed-buy-2": "4scexGC4eXxHCNNVZ9bo5H5jKkEXr6wjjVMvjqws6PXic9bbzzwsiUtsWxqRGUQ996W2ZAoWK3C331GRBB87so7e",
  // q3 trader sells half of that buy
  "taxed-sell": "3Na7a9SD58672my2s47Z1ZwgMsmX7t6kr6ELbeCyKXJD5ZN2Vead2jBizMZeH5faxqcmfSkzNGiemGQaSCmR1gi5",
  // q3 the fee claimer withdraws the withheld tax from the trader's account and the pool's vault
  "taxed-harvest": "5BDfvQLJVbkyUNL3gJbVd7JcN1v81devifYYcLGEkMNJULX4K8T5JVVyzkVncjzsJFvyYEAX3eLUDq5F4GJ3G8S9",
  // q4 standard coin with a Creator Lock: a tenth of the supply, released seven days after Graduation: create_config2
  "locked-config": "5WVyXk7PwVf8c5zTmM4q8W4Sg1E1AAGWvqaUikC1sLx1AfgYxmFnppHZDsERynxgvEYaCbWGgV6UJ6qvBKeh37tr",
  // q4 lock: launch SPK4
  "locked-launch": "5oY7Prih36JyzF6j4HWc1WoyrhAkEgvUeiREoYkz38T74AY3ZhWTy9ECLaBfPMcZULcejm9pDw9yduqKWvxkEjb",
  // q1 trader buys the curve out (a partial fill of up to 0.200893543 SOL for the 0.19131766 left)
  "standard-completing-buy": "YSaNHnUeAFXF4xPDK4RPkGtLEYjYN2TqGpZKo3HFyAHdiAeuFWcXp1hD7kSEDdo5uwa7YuPf4jGTNX8hNyZweAY",
  // q1 keeper: migration_damm_v2
  "standard-migration": "2virvTknph1P1kfiCXZK4qzdAboMYy76LWniVu5e16w4mxq1VEfuiABi9XPR2oWNxTSsRg52C2eAgeBhWunQhHsh",
  // q1 withdraw_leftover, sent by a wallet that is nobody in particular
  "standard-leftover": "4hcgdp6SiZJbwpWyYftHkrEWbYuDhMWX7rbW9ARqctzoTZ4R8FNVWWu26xXejWKRK8ALf4gHjw4oqQbxW7zdLMiU",
  // q1 partner_withdraw_surplus
  "standard-surplus": "LSdSzvgXK4cLzzbPs5843aTgWrqXdfaL8CnrTgdyfdxZ985odwqZvCktRXJhu6awFPuW7P36HBXgQcjLkfqAbkT",
  // q1 trader sells 713788605495882705 raw coins on the graduated pool
  "standard-pool-sell": "2sYGMdkoRVX9EThLUgyQy7YAM4WEee7yHg4p5RDXkrxs2o7G7J57BmYFkFwq4fMmfaRRwarUnV11wcUc2xCv7Uyp",
  // q3 trader buys the curve out (a partial fill of up to 0.192816727 SOL for the 0.183625455 left)
  "taxed-completing-buy": "s3AebV3bxtyYZpxwbcmtjKoYFXVMMCEb8ZPdLCBPxcgaD3L5xuwN4sm2umTX6myxMBonK53QribmGMy54YLR348",
  // q3 keeper: migration_damm_v2
  "taxed-migration": "42q7QWoebr5GuHH9ro69fpC8KoaHWKMs25xggHnVYHJYfA79MZQFvW7iABwJc9NezVwUEosmHhgNTT39D8ktwBdy",
  // q3 withdraw_leftover, signed by the leftover receiver
  "taxed-leftover": "5PkenFheyN5BxoUmSjDq9xicr6MSwaXd5tU4DWcGiA6c3wujLxbySwYtvLn8qCoeCfadkftYNWm4SpsKUPGmb8H1",
  // q3 partner_withdraw_surplus
  "taxed-surplus": "4HgEd5SJY9BQdWUfhsRZrJ6C4qMLbxdnDDgFdcX99Kg4qu7trhanyH25KKwLQuDbFvx8CHxx8mYQHbQ7c5yqUGhd",
  // q3 trader sells 686922739021659548 raw coins on the graduated pool
  "taxed-pool-sell": "5bi8P6GAam7NYn9jGhmDqQdq5966nZBcsFupetYvEjUvJxQQ1AibStGoTrHy3c7PWDL6G52wPU4DBpAXMBQw5rUn",
  // q4lock trader buys the curve out (a partial fill of up to 0.21001 SOL for the 0.2 left)
  "locked-completing-buy": "4XSbCN7SgDE38zV1DLt4DGjcnDaanpg4nAz24tmq8dq6EoZzC7CYyTX8CASJutt77vXyfF2kG4LKTWpC8V43EWZp",
  // q4lock keeper: create_locker (the Creator Lock's escrow)
  "locked-create-locker": "DSZ5pYBdf5LCJQTdDTKbnseC8UPTWs4WnAk4oDNFmZBAjGjtw4XPh49fH3DrMDcHZHtc8ZzRPJKogS4NExJwGFY",
  // q4lock keeper: migration_damm_v2
  "locked-migration": "3ztywm2V9jPkUpf5RHq5HmWmN1SJmgpFuVneSk93MuzYRq57WNeqkGJLj57hC1VNNiUSRv1dGG8bMyFUpFX9NpDe",
  // q4lock withdraw_leftover, sent by a wallet that is nobody in particular
  "locked-leftover": "5sebLM3s18ad3NJGdsKSwQGaoqwzQJZTAcYGs1tHaHKvzqGc9VAhfVsYSprHTV2iZDJV69edHxEFjG6SZKBRQrBG",
  // q4lock partner_withdraw_surplus
  "locked-surplus": "4NuX3T5Y4NnWtZTVdGwL4SaVWFc5fYvUM9edugyfeJuLwcQaKXRguPuZgxxsjW1o8AWec7WiioyAGA8GHXmXUuow",
  // q4lock trader sells 713789482101431654 raw coins on the graduated pool
  "locked-pool-sell": "soZWG4Gmj5durxRCQiejzSiJkud98KmEtCLujn5DHEN5Cgt2BQ4y6ZdeZoMoq37SSLtFQqzcTbo7xAg7pu7Uinz",
  // q1 the fee claimer buys coins with 0.015 SOL on the graduated pool
  "standard-pool-buy": "M6TJt1JrkVyR93hZizConW63GHEqxYpy3Sy6TAN6g5Bbr4SvXWjmTRD6FT6FKMFCTjcMwzHN7HAxZdKJX6EcrSP",
  // q1 add_liquidity to the permanently locked position (0.005 SOL and the coins beside it)
  "standard-add-liquidity": "36rHJ2eBdqdxYn8oADegu1uUwKc4wf7rCNLzAoD8nLnpbhxLXKf8L2M2gj6WF6zcBvUQbR6kiv6vUopA8HVzSWZz",
  // q1 permanent_lock_position on the added liquidity
  "standard-permanent-lock": "2aSAeonSWk5yAYdexi1m2YnoemYRJ5FkxMJkcToNEQV65RVQGh8pj1ahp42qm1cks5bp9ikgoSM95EqQtuwC68ZE",
  // q1 create_position (a new position for one addition)
  "standard-create-position": "3pf35hg5dpiACmZJ8vczBKE6uu3oZSBfvsyd6wiak9iFWJpNA7F5gdfMAKR357PeF1rDyFpk2G9hyuBjMsaf4YWZ",
  // q1 add_liquidity to the new position
  "standard-add-liquidity-new": "4dHExcJgdU3pF4Uy7t2SuCkagAuFaH67bq17vueGmyju5WchWUYHsagNPHrba7MeJUnpvkL37KRi5K8TYvrWyeJ7",
  // q1 permanent_lock_position on the new position
  "standard-permanent-lock-new": "56rgyNzRaaUWpNyWfkfaLWhADXtFkUt2jmj2ZnFwAwMbr5AAPJY3hyQ2cs1qBGTEkGFUeFULfE7ynFsLrtosB5kB",
  // q1 claim_position_fee on the locked position
  "standard-position-fee-claim": "qAuR4wDZ3if6qHjQA8m56Wq9Zd5AQEG3NcgbG5KguRUjxcLKUPsUQR8buF4yGwktEPzbFduFsCVuW3Pqv8uUeMu",
  // q3 the fee claimer buys coins with 0.015 SOL on the graduated pool
  "taxed-pool-buy": "4PiytYdrLQnuMBfWtx77WjwLNuqLMRamp7HbZdEnSYFzjUmEh3Bj8FLs9QaLByXkMeZvKxU8w5mZMRByT3Q2Q4PN",
  // q3 add_liquidity to the permanently locked position (0.005 SOL and the coins beside it)
  "taxed-add-liquidity": "xYCJM6qKUU9rTnM17Yn5UXBtqhVtrT8cJ4nM25iB5HtTMeaomYd8M8Src2r7tnXjJHxMjf7iXioR71pg9cqyGtz",
  // q3 permanent_lock_position on the added liquidity
  "taxed-permanent-lock": "ZNG7XDmVvoRgmAoHwQiHHCfSFE7M1GMpVzAQ1tUzbA3jYYZao6HJZqVLsUx1XF9fhtuRrcZNQeEsQv8KvwecDCP",
  // q3 create_position (a new position for one addition)
  "taxed-create-position": "4YB2hNuo9kkkoEhhdHWGndGcieK1arey8HqufMAxpNyn8z6xCQiV3dtKvt4QvSdy9mGmhr5i6HU3Ag4ewFTJ1WYc",
  // q3 add_liquidity to the new position
  "taxed-add-liquidity-new": "3UhxiDdY1scCnedNDhEqTLLQksoxMqH6fTX5sQ923a2iPpqQojnVCzXhXftWbveL5sSbh6erCuYdzXkLYnprTvdo",
  // q3 permanent_lock_position on the new position
  "taxed-permanent-lock-new": "4SqvvEkbLcY71F2SBb5UBLKXse1rdCMECrmeLWobxx6hJP9szbkbTAnUVis6PdCCmTzK3Rsk3bAx9AGTSZF9rnnZ",
  // q3 claim_position_fee on the locked position
  "taxed-position-fee-claim": "5rVEvB2Xmb3SwvtpgjJG7Yu5NfwvuuZPncw1sLzT5G2Q6aVTW6Vvy52H59dSrjANR7UN5BCkgxEZbQbTZC2FNbjv",
  // q3 the fee claimer withdraws the withheld tax from the graduated pool's vault
  "taxed-pool-harvest": "5gFXuotaqcG28FLcXBXWNRpu1VsZ14Kk1ErPACDgboEcVQDdJGcFgeVk93fu4pQc3Lbbp4vdfnwPP3FXhszVPdtQ",
} as const;

export type DevnetTransaction = keyof typeof DEVNET_TRANSACTIONS;

// Mainnet transactions of 2026-12-10, sampled from the newest of DBC's and of DAMM v2's (public RPC, read-only), for
// what the spike never sent: a trade that reaches the program through a router, and a version 1 transaction. Of 69
// DBC transactions sampled, 30 went through a router and 22 were version 1; of 40 of DAMM v2's, 8 and 5. `fetch.ts`
// saved each as `mainnet/<name>.json`. The coins and pools are strangers': only the shape of the call is ours to read.
export const MAINNET_TRANSACTIONS = {
  // Jupiter (JUP6...) sells a coin on its curve for SOL, version 0, the wallet the swap's payer
  "dbc-jupiter-v0-sell": "5HCbu4rADSWQ2BEKgc5jB1nCjoeWqFDxm6bqQGL7kuaGWdD86KtypC1kxsQG3eUeaNmwTKkaD44NuNcjpY3FzNN7",
  // Jupiter buys a coin paired with USDC, version 0, the network fee paid by another signer
  "dbc-jupiter-v0-buy-relayed": "2F3keqVrxsEVaaqFa9wfcoJtrGuhPyL3dnvnpX2jiMWgPUR79oUXL7QVZ7bV4HsuWTneiqHb2tt3e8ZK2DbNj7sw",
  // Jupiter sells a coin for SOL, version 1: every account key inline, no lookup table
  "dbc-jupiter-v1-sell": "2DP7XFt9c8M3iLU3zFq8oWsu1zocdkDjMqQQzP7To7MBiMXxce4VbL2T9dnFYTNAgBjCByJRFrAHcKabQwBa4JuQ",
  // another router (DF1ow...) sells a coin for SOL, version 0
  "dbc-router-v0-sell": "3SHiaomWjs5AbBGQgBwG48zkeZ82vRgXNgLWRtKHy2MJ4SCo7nCQbfuVmdGG6uo9v7NVCFWizzs6mXYBkSRBGHzi",
  // a router (proVF...) that swaps from an account of its own buys a coin for a wallet that paid in USDC, version 1
  "dbc-router-v1-buy-own-account": "2tyzVhMUMSUuJN71BvJQ2987W6CGPTijihgHVxWdyixBhCYgkNqbYaJPhzrYerLuxCGHfPCMijNFy7qGfZiKvAy5",
  // the same router, the same account of its own, another wallet
  "dbc-router-v1-buy-own-account-2": "39YgbmTW6qw8SLekXwSCRj9PJQP3ZPBghWcXhbh2Bq3Vh1VQ5eKVjWYsNig8Q7HiUC9NQh1BjqFonhPaRc5YG3hf",
  // Jupiter sells a coin on a DAMM v2 pool for SOL, version 0
  "damm-jupiter-v0": "3XDP1x1KmEzFtBKpXN2PgDzikrZWwL8caGheEJDK2zkSeqfqCHFZpmKtST2cnfaQkRCx4MSQje6MRrGaFvwoBGBv",
  // Jupiter buys a coin on a DAMM v2 pool with SOL, version 1
  "damm-jupiter-v1": "4hK8jW4D9NDAH1aw6zWkX12eCEkfatByGU6VYQJHCjoZt1bh7izXwxYLQa2ikqnfKqPSuNmhrEMsQQAGt9DQGDGk",
  // a program of somebody's own (Wwtnr...) buys a coin on one DAMM v2 pool and sells it on another, version 1
  "damm-router-v1": "2grCtSRbC6DaHNn4nWsGdUENjX6CnzgRjGHq4djuHM13e82NENPgEVgy6y5zVNnHvpDg5f24BAWzzG3Bfv37AAGV",
} as const;

export type MainnetTransaction = keyof typeof MAINNET_TRANSACTIONS;
