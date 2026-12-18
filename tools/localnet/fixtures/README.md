# Local chain fixtures

What the local chain loads from git, so tests never depend on mainnet being reachable.
Dumped on 2026-09-27 with `solana program dump` and `solana account --output json`.

- `programs/`: Metaplex Token Metadata `metaqb...`, which DBC calls for a standard coin's name and picture.
- `quotes/`: quote mints cloned from mainnet on 2026-09-27, one per case the Quote Registry must handle: USDC (SPL Token, 6 decimals), NVDAx (a Token-2022 xStock, 8 decimals, with every issuer extension a tokenized stock carries), JTO (SPL Token, 9 decimals) and BULLWHALE (a Token-2022 pump.fun coin, 6 decimals, left unpriced), plus the Metaplex metadata accounts of USDC and JTO.

- `mainnet/`: a snapshot of mainnet's Quote Assets, `quotes.json` with each mint's account and its Metaplex metadata account where it has one, and `market.json` with Jupiter's price, logo, verified flag, liquidity and tags for each, in the shapes of its Price API v3 and Tokens API v2.
  The files were taken on 2026-10-10 of the 605 mints stoker could quote then, and the 605 are still what they hold.
  `pnpm --filter @launchpad/localnet snapshot` (a mainnet `RPC_URL`, and `JUPITER_API_KEY` for the keyed host) retakes them of what this code would list: Jupiter's verified mints, the deepest 1,000 markets.

The tests' chain runs the cases in `quotes/`; adding a quote mint there is all it takes to make it a Quote Asset in the tests.
The backend suite's chain also plants a Quote Asset that is no fixture, the unlucky one (#282, `unluckyQuoteMint` in `src/index.ts`): its mint depends on the checkout's own operations key, so the chain searches for it at start and writes its mint and its Metaplex metadata beside the generated accounts.
The development chain (`pnpm localnet`) runs mainnet's whole set from `mainnet/` beside the cases, so the site quotes what mainnet quotes, and the Jupiter stand-in in `tools/stack` (`pnpm stand-ins`) serves `market.json` to the API as Jupiter would.
The local chain makes the local admin key the mint authority of the cases' mints, so tests can hand wallets USDC or a stock to trade with (`mintLocalQuote`); mainnet's other mints keep their real authorities, which the Quote Registry reads an asset's kind from (ADR 0010).
The lookup table lists the cases and the snapshot's forty deepest markets, as mainnet's Platform Lookup Table will list SOL and the busiest Quote Assets.
Retake the snapshot when there are Quote Assets worth seeing locally that it lacks; prices are the day's and only ever serve the local chain.

Refresh `programs/` and `quotes/` with `pnpm --filter @launchpad/localnet refresh-fixtures`.

## Not here: Meteora's programs

DBC, DAMM v2 and the Locker are never fixtures (ADR 0031): Meteora's binaries may not be redistributed and this repository is public.
The local chain fetches them from devnet when it starts, into the ignored `.cache/meteora` beside this folder, with DAMM v2's customizable migration config; `../meteora.json` lists what is fetched and `../src/meteora.ts` does it.
`pnpm lint` fails when git holds one of them, or any program file but the one in `programs/` (`scripts/meteora-binaries.mjs`); nothing is to be added to `programs/`.
`docs/features/local-chain-meteora-programs.md` is the record, and `docs/agents/run-and-test.md` says what happens when devnet redeploys.
