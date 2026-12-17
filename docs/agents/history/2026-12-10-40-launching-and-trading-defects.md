# 2026-12-10: launching and trading's inherited defects mended (#40, lane `api`)

The findings of the launching and trading records (#37) that were the API's, each reproduced by a failing test or run first.
A copy's label names the original, the oldest earlier coin it copies, where it named the newest; a draft prepared again (`POST /v1/launches/:mint/prepare`) is held to Copy Protection as its first prepare was; and the check asks the `launches` table's indexes for the coins that match in place of reading the newest 20,000 launches, so no number of launches hides an original.
The trade list pages by a cursor (`next`, `before`) and takes its `limit` through the contract, so a `limit` outside 1 to 100 answers 400 where it was clamped.
Small things: the dead `sameAs` and `MIN_CORE`, the comment on how a buy paid with SOL spends its slippage, `QUOTE_RULE_WRITES_MAX` and `FLYWHEEL_TOP_N` refused as counts and not as seconds, the devnet block's own USDC pinned as a stablecoin, the marks test's one-day part running at any hour, and three doc figures (what proves the Jupiter retry, and a curve rule account's rent, worked out once in `docs/agents/traps/chain.md`).
Looked at and left: `launch_metadata.image_key` and `image_content_type` (a note nothing reads, said so in the record) and the `chain` columns of the marks tables (every row's default is true).
