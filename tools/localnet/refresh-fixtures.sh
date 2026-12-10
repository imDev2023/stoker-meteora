#!/usr/bin/env bash
# Re-dump the devnet programs and accounts, and the mainnet quote mints, the local chain loads (see fixtures/README.md).
# Raydium's and Metaplex's only: Meteora's programs are fetched at start into the ignored .cache and never dumped here
# (src/meteora.ts; the lint fails on one in git).
set -euo pipefail
cd "$(dirname "$0")/fixtures"
for p in DRay6fNdQ5J82H7xV6uq2aV3mNrUZ1J4PgSKsWgptcm6 DRaycpLY18LhpbydsBWbVJtxpNv9oXPgjRSfpF2bWpYb DRay25Usp3YJAi7beckgpGUC7mGJ2cR1AVPxhYfwVCUX metaqbxxUerdq28cj1RbAWkYQm3ybzjb6a8bt518x1s; do
  solana program dump -u devnet "$p" "programs/$p.so"
done
for a in 7ZR4zD7PYfY2XxoG1Gxcy2EgEeGYrpxrwzPuwdUBssEt 5MxLgy9oPdTC3YgkiePHqr3EoCRD9uLVYRQS2ANAs7wy 3oE58BKVt8KuYkGxx8zBojugnymWmBiyafWgMrnb6eYy 7BCZCNvf2TnXavEAtrf7JRAZyLGJ3mJsqQhyLkuqC1Tb; do
  solana account -u devnet "$a" --output json --output-file "accounts/$a.json" >/dev/null
done
# Quote mints cloned from mainnet, with the Metaplex metadata accounts of USDC and JTO.
for a in EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v 5x38Kp4hvdomTCnCrAny4UtMUt5rQBdB6px2K1Ui45Wq Xsc9qvGR1efVDFGLrVsmkzv3qi45LTBjeUKSPmx9qEh jtojtomepa8beP8AuQc6eXt5FriJwfFMwQx2v2f9mCL C39qDAVQiL5scYez3Udj79GQ4vrY1aFXpLKPTaYWZE9q 88SpBWrpbQ6MCdukVbtDBwRYYZAkv4KU4PYdG86ipump; do
  solana account -u mainnet-beta "$a" --output json --output-file "quotes/$a.json" >/dev/null
done
