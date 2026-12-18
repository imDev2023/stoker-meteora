# 2026-12-18: #20, the devnet rehearsal's own database and accounts

The owner asked for the database and the devnet rehearsal.
The database is Postgres 17 in Docker on the owner's Mac, behind a Cloudflare Tunnel, a Workers VPC service and the Hyperdrive `stoker-meteora-devnet` (`ops/devnet-db`, the owner's Top-pad recipe; `docs/features/devnet-database.md`): the Supabase free plan was full with stoker's two projects, and nothing was bought.
It was migrated as the plain role `stoker_meteora` with the new `tools/mainnet/migrate.ts`: 54 tables, each with Row-Level Security.
The rehearsal's wallets were made in the main checkout's ignored `.keys/devnet/` and funded with the devnet SOL the spike's own wallets still held, since every faucet refused that evening; the Platform Lookup Table is `9KWw5brw6TkZj99nnV7wBca59FnUkGPXhY14Gj7RN5N7`.
The Worker's secrets are set by the owner with `ops/devnet-secrets`.
