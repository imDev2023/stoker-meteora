# 2026-12-10: the Indexer in full on DBC and DAMM v2 (#16, lane `infra`)

The tracer (#10) indexed a Meteora coin's transactions when they were delivered to it; this slice makes the Indexer read a coin's whole life however its transactions are sent and however they arrive.

- A poll beside the webhook (`apps/api/src/poll.ts`, table `followed_accounts`, migration `0042`): the graduation watch reads a new pool's history on every run, as before, and then the followed accounts in rotation, each from its own cursor once `INDEXER_POLL_SECONDS` have passed.
  On Meteora those are the registry's configs, which every launch, curve trade and Graduation names, so a coin launched on a config of ours by a call straight to DBC is found with no webhook at all; and every graduated pool once its backfill has closed.
- The operator's replay for Solana (`POST /v1/operator/indexer/replay` with `"chain": "solana"`): a transaction is indexed again and the rows it wrote are set to what the decoder gives now, the Ledger never written.
- Routers and version 1 transactions: of mainnet's 69 newest DBC transactions that day, 27 went through a router and 22 were version 1.
  Nine are unit-test fixtures; the decoder names the wallet behind a routed trade (`walletBehind`), and every fetch asks a node for versions up to 1.
- A Graduation is stored with its sender; the keeper has a switch (`GRADUATION_KEEPER`), one failing Graduation no longer stops the run's others, and the operations wallet under `KEEPER_MIN_LAMPORTS` raises `keeper_low` for `solana`.

Calls made with the owner away, each on the ticket: the poll's interval of a quarter of an hour and its budgets; the replay rewrites what a transaction says and nothing the draft or a setting decided; the keeper's alert reuses the kind `keeper_low` with the chain as its subject, which is the guard #39 asked for; the keeper's floor of a quarter of a SOL; the site's `/api` reference is left to the site's slice.
The records are `docs/features/indexer.md` and `docs/features/graduation.md`; `tests/backend/src/meteora-indexer.test.ts` holds the acceptance criteria with nothing sent through the API.
