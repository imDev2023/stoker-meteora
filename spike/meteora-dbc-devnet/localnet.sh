#!/usr/bin/env bash
# Question 6's technical half: a local solana-test-validator that clones Meteora's deployed devnet programs (DBC,
# DAMM v2, the Locker) and Metaplex, plus DAMM v2's seven migration configs, unmodified. Nothing is built from
# Meteora's source and no binary is written into this repository: the ledger lives in the ignored .localnet/.
# Whether the project's local chain may do this for good is the owner's call (README, question 6).
# DBC's pool authority is cloned with its SOL: it pays the rent of every graduated pool, and with none of its own
# `migration_damm_v2` fails inside DAMM v2 with "insufficient lamports 0".
# RPC on 8896 and its websocket on 8897; 8899 is stoker's own local chain and is left alone.
set -euo pipefail
cd "$(dirname "$0")"
mkdir -p .localnet
exec solana-test-validator --reset --quiet --ledger .localnet/ledger --rpc-port "${LOCALNET_PORT:-8896}" \
  --faucet-port "${LOCALNET_FAUCET_PORT:-9896}" --gossip-port 8906 --dynamic-port-range 8910-8940 \
  --url https://api.devnet.solana.com \
  --clone-upgradeable-program dbcij3LWUppWqq96dh6gJWwBifmcGfLSB5D4DuSMaqN \
  --clone-upgradeable-program cpamdpZCGKUy5JxQXB4dcpGPiikHawvSWAd6mEn1sGG \
  --clone-upgradeable-program LocpQgucEQHbqNABEYvBvwoxCPsSbG91A1QaQhQQqjn \
  --clone-upgradeable-program metaqbxxUerdq28cj1RbAWkYQm3ybzjb6a8bt518x1s \
  --maybe-clone FhVo3mqL8PW5pH5U2CN4XE33DokiyZnUwuGpH2hmHLuM \
  --maybe-clone 7F6dnUcRuyM2TwR8myT1dYypFXpPSxqwKNSFNkxyNESd \
  --maybe-clone 2nHK1kju6XjphBLbNxpM5XRGFj7p9U8vvNzyZiha1z6k \
  --maybe-clone Hv8Lmzmnju6m7kcokVKvwqz7QPmdX9XfKjJsXz8RXcjp \
  --maybe-clone 2c4cYd4reUYVRAB9kUUkrq55VPyy2FNQ3FDL4o12JXmq \
  --maybe-clone AkmQWebAwFvWk55wBoCr5D62C6VVDTzi84NJuD9H7cFD \
  --maybe-clone DbCRBj8McvPYHJG1ukj8RE15h2dCNUdTAESG49XpQ44u \
  --maybe-clone A8gMrEPJkacWkcb3DGwtJwTe16HktSEfvwtuDh2MCtck
