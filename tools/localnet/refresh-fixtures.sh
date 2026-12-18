#!/usr/bin/env bash
# Re-dump Metaplex's program from devnet and the mainnet quote mints the local chain loads (see fixtures/README.md).
# Meteora's programs are fetched at start into the ignored .cache and never dumped here (src/meteora.ts; the lint fails
# on one in git).
set -euo pipefail
cd "$(dirname "$0")/fixtures"
solana program dump -u devnet metaqbxxUerdq28cj1RbAWkYQm3ybzjb6a8bt518x1s programs/metaqbxxUerdq28cj1RbAWkYQm3ybzjb6a8bt518x1s.so
# Quote mints cloned from mainnet, with the Metaplex metadata accounts of USDC and JTO.
for a in EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v 5x38Kp4hvdomTCnCrAny4UtMUt5rQBdB6px2K1Ui45Wq Xsc9qvGR1efVDFGLrVsmkzv3qi45LTBjeUKSPmx9qEh jtojtomepa8beP8AuQc6eXt5FriJwfFMwQx2v2f9mCL C39qDAVQiL5scYez3Udj79GQ4vrY1aFXpLKPTaYWZE9q 88SpBWrpbQ6MCdukVbtDBwRYYZAkv4KU4PYdG86ipump; do
  solana account -u mainnet-beta "$a" --output json --output-file "quotes/$a.json" >/dev/null
done
