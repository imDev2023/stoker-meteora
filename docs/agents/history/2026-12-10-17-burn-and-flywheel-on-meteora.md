# 2026-12-10: the Burn and the Flywheel buy on Meteora, and write every transaction down before sending it (#17 with #31, lane `fees`)

On an API whose `LAUNCH_VENUE` is `meteora` the Burn buys the Platform Token on its DBC curve before Graduation and in its DAMM v2 pool after, and the Flywheel buys the top graduated coins there, each by the venue's own exact-out swap, with the burn in the same transaction.
A coin paired with another Quote Asset is bought behind the SOL route, the local chain's DAMM v2 pools standing where Jupiter does on mainnet.
The buy is `planSolBuy` in `apps/api/src/venues/meteora/market.ts`; it shares one reader of the coin's market, `buyingMarket`, with a Creator Earnings Destination's exact buy.
A Meteora coin that cannot be bought is skipped with its venue's reason, where LaunchLab's skip says "no SOL route" for everything.

Buying on a curve is the ticket's own criterion, where ADR 0006 said "always in the coin's own graduated pool"; a dated note under that ADR records it.
The Flywheel's rule, graduated coins alone, was left as published.

The gap #31 named is closed on both venues: `buyAndBurn` and `addLiquidity` sent, waited and only then wrote the Ledger, so a run that died in between left a spend unrecorded and the next run spent it again.
Every transaction of the job is now a pending row of `job_transactions` first (`apps/api/src/burn/sent.ts`), a run settles what an earlier one left before it reads a budget, and a budget with a transaction that may still land waits for the run.
A liquidity addition's pool and position are written with its row, in a new column, `job_transactions.detail` (migration `0045`).
The test kills a real run: a second API on the same database sends the buy through the Solana RPC stand-in and is stopped once the buy has landed; on `main`'s engine the same test found the spend on chain, nothing on the Ledger and nothing to settle from.

A budget the operator points at `liquidity` adds to a Meteora coin's one locked position and locks the addition in the same transaction, through the addition #15 built (`planLiquidityAdd` of the venue); the Burn's own code did not change for it, and its fees are the pool's own, of which the coin's Creator has a share, where LaunchLab's separate position paid the platform alone.

Two endpoints got their first tests on Meteora: the Platform Token's launch with a mint key the operator chose, and `POST /v1/operator/burn-carries`, which runs only where the stack forks Robinhood Chain.
Found on the way: a stack process that a signal had ended was waited on for good by a second `stop` (`run` in `tools/stack/src/index.ts`).
The record is `docs/features/burn-and-flywheel.md`.
