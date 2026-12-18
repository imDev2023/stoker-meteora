# Trading on the curve

- In one line: Before Graduation anyone with a wallet buys or sells a coin on its curve against its Quote Asset; the API builds every trade and the wallet only signs it.
- Venue: DBC

## What it does

Before Graduation a coin trades on its curve, a pool of Meteora's Dynamic Bonding Curve (DBC), against its Quote Asset, and anyone with a wallet can buy or sell it.
The API builds every trade and the wallet only signs it (ADR 0003): the trader is the transaction's one signer and its fee payer.

A trader, or any client of the API, can rely on this:

- **A quote before anything is signed.**
  `GET /v1/launches/:mint/quote` takes `side`, `amount` (raw units of what is paid: the Quote Asset for a buy, the coin for a sell), `slippageBps`, `payWith` and `referrer`.
  It answers what the trader pays (`amountIn`), what reaches the wallet (`amountOut`), the least the trade may pay out (`minAmountOut`), every fee by name with its rate, the transfer fees of both assets, the price before and after, and whether the buy sells the curve out (`completesCurve`).
  The quote is priced from the curve's account on the chain at that moment, never from the index, so a lagging Indexer cannot send a trade to the wrong place.
- **The fees shown are the fees charged.**
  The curve's arithmetic is the SDK's own, to the raw unit: the total fee is rounded up, a fifth of it is Meteora's (the contract's field for it is still `fees.raydium`) and the rest is the Platform Fee.
  A referred trade pays nothing more: its referrer is paid out of Meteora's part.
  Every fee is taken on the Quote Asset's side: from what is paid on a buy, from the proceeds on a sell.
- **A buy never overshoots the curve.**
  A buy for more than the curve has left takes exactly the coins that are left, costs only what those cost (`amountIn` comes back lower than asked) and starts Graduation.
  While the curve is sold out and waits for its pool, a quote answers 409 in words; once the pool is open the same two endpoints trade there, which `docs/features/graduation.md` covers.
- **Slippage protection on every trade.**
  `minAmountOut` is `amountOut` less `slippageBps`, rounded down.
  The program checks it against what reaches the wallet, so a trade that would fill worse fails on the chain (DBC's `ExceededSlippage`, 6002), nothing moves and the trader pays the network fee alone.
- **A coin's tax is allowed for.**
  A coin with a tax loses it on the way into the curve on a sell and on the way to the wallet on a buy.
  The quote takes it out first, shows it (`transferFees`, `transferFeeBps`) and names the wallet's figure as `amountOut`, so the limit holds at any slippage, zero included.
- **One unsigned transaction.**
  `POST /v1/trades/prepare` takes the quote's fields with `mint` and `trader` and answers a base64 v0 transaction, its `lastValidBlockHeight`, the quote it was built from and `steps`, one word per instruction (`setup`, `route`, `trade`, `cleanup`), so a client can say which step failed.
  SOL is paid and received as plain SOL: a temporary wrapped-SOL account is opened and closed inside the transaction, and wrapped SOL the trader already holds is never touched.
  The transaction opens the wallet's account for the coin on a buy, and for the Quote Asset on a sell, when it is missing.
- **Paying with SOL for a coin paired with another asset.**
  With `payWith=sol` a buy's `amount` is lamports, and one transaction swaps exactly that SOL for the Quote Asset and then buys the coin.
  The swap promises the least Quote Asset it will deliver, the trade spends exactly that minimum, and whatever the swap delivers beyond it stays in the trader's wallet as the Quote Asset (`route.kept`).
  So the SOL paid and the Quote Asset spent are both exact, the trader's whole `slippageBps` belongs to the trade, and Quote Asset the trader already held is never spent.
  If either step fails the whole transaction fails and only the network fee is paid.
  When the SOL would buy more than the rest of the curve costs, the swap is asked again for the SOL that much costs, so little is left over.
  On a coin paired with SOL, `payWith=sol` is the ordinary buy and `route` is null.
  A sell is always paid out in the Quote Asset.
- **A sent trade shows up at once.**
  `POST /v1/transactions/:signature` hands a confirmed signature to the Indexer, so the trade is in the coin's history without waiting for the webhook.
- **The trade panel** on a coin's page is a client of these endpoints: a quote while the trader types, a review of the simulated transaction, one signature, then the result as the chain recorded it.

What the API refuses, each in words:

- 404 for a coin it does not know.
- 400 for an amount that is zero or not a whole number, a slippage over the maximum, an address that is no address, a sell of more coins than the curve has sold, an amount too small to buy or sell anything, a trader named as their own referrer, and a sell with `payWith=sol`.
- 409 while the curve is sold out and the coin is moving to its pool.
- 422 when SOL cannot pay: the deployment offers no SOL route, the route source has no route to that Quote Asset, the Quote Asset charges a transfer fee, or the routed buy does not fit one transaction; each says "Pay in" the Quote Asset instead.
- 503 when the route source itself failed.

Not part of this record:

- Referrals have their own record: `docs/features/referrals.md`.
- The fee model and the Platform Fee have their own record.
- Volume rebates have their own record.
- The Reward Tax has its own record.
- The trade history and the candles belong to `docs/features/indexer.md`.
- Trading after Graduation belongs to `docs/features/graduation.md`.
- A coin on an EVM chain is handed to `apps/api/src/evm/trade.ts` before any of this code runs; the EVM chain family has its own record.

## The rule it follows

- ADR 0003 (`docs/adr/0003-server-built-transactions.md`): the server builds every transaction and the browser only signs.
- The v1 PRD (stoker#5), stories 23 to 26: buy and sell paying with the coin's Quote Asset, pay with SOL whatever the Quote Asset, the full fee breakdown before trading, slippage protection on every trade.
- The settled rule on slippage: the program checks a trade's floor against what reaches the wallet, a coin's tax already withheld, so limits are quoted from the wallet-side figure. It is proven for DBC on the local chain (`tests/backend/src/meteora-tracer.test.ts`, "is what reaches the wallet, a coin's tax already withheld: a floor one raw unit above it fails, and the figure itself lands").
- ADR 0031 (owner, 2026-12-09, and 2026-12-17 for the rate): a trader pays 1.25% on the curve, a fifth of it Meteora's, with no higher fee on a coin's first trades.
- Paying with SOL (stoker#19, 2026-09-28; stoker#64, 2026-10-04): Jupiter's Swap API v2 has no exact-out, so every route source swaps an exact amount of SOL and promises the least it delivers.
  The fixed 0.3% allowance of that swap is the owner's choice (`docs/agents/traps/chain.md`).
- Fee figures (owner, 2026-10-30): the trade panel shows what the fees come to, never a rate; `/fees` is the only page with a percentage.
- Agent's calls, none of them the owner's verdicts: the default slippage of 1% and its maximum of 50%, the panel's four slippage choices and its presets, the compute-unit limits (sized by the method stoker#282 fixed), the 0.1% of room when a routed buy is rescaled, Jupiter's account cap of 36, and that a buy is sent with what the trader offered, never with the lesser amount a completing buy is charged, so that a buy cut to its quote cannot fall a raw unit short of completing the curve.

## Settings

| Setting | Its one home | Today | Who may change it |
|---|---|---|---|
| Default slippage | the `default` of `slippageBps` in `TradeQuoteQuery`, `packages/contract/src/trades.ts` | 100 bps | a code change |
| Maximum slippage | `SLIPPAGE_MAX_BPS`, `packages/contract/src/trades.ts` | 5,000 bps | a code change |
| The curve's fee rate and its split | on chain: the config the coin launched on, read on every quote by `curveFeeBps` in `packages/chain/src/meteora/fees.ts` | 1.25%: 0.25% Meteora's, 1.00% the Platform Fee | nobody, for a coin already launched; the owner, for coins launched after a change (`docs/features/fee-model.md`) |
| A coin's tax | on chain: the coin's config, whose `transferFeeBasisPoints` the venue's `tradeMarket` reads | per coin | nobody |
| Compute-unit limit of a trade, on the curve and in the pool | `TRADE_COMPUTE_UNITS` in `apps/api/src/venues/meteora/market.ts` | 200,000 | a code change |
| Compute-unit price | none: no transaction of ours sets one (`docs/agents/traps/chain.md`) | not set | a code change |
| The swap's allowance when paying with SOL | `ROUTE_TOLERANCE_BPS`, `packages/chain/src/route.ts`; shown as `solRouteToleranceBps` on `GET /v1/platform` | 30 bps | the owner's choice; a code change |
| Compute units of a routed buy | the swap's own figure plus `TRADE_COMPUTE_UNITS` plus `ROUTED_ACCOUNTS_COMPUTE_UNITS` in `apps/api/src/venues/meteora/market.ts` | swap + 200,000 + 60,000 | a code change |
| Compute units of a DAMM v2 route's swap | `ROUTE_COMPUTE_UNITS` in `apps/api/src/venues/meteora/solRoute.ts` | 100,000 | a code change |
| Compute units of Jupiter's swap | Jupiter's own limit from its answer, else `JUPITER_COMPUTE_UNITS` in `packages/chain/src/jupiter.ts` | 400,000 as the fallback | a code change |
| Accounts Jupiter's route may use | `JUPITER_MAX_ACCOUNTS`, `packages/chain/src/jupiter.ts` | 36 | a code change |
| Jupiter's host | `JUPITER_API`, `packages/chain/src/jupiter.ts`; `JUPITER_API_URL` overrides it for the local stand-in and is refused on mainnet | `https://api.jup.ag` | a code change; the variable only locally |
| Jupiter's key | the secret `JUPITER_API_KEY`, declared in `apps/api/src/env.ts`; optional | not set in this project | the owner |
| The SOL route source | `SOL_ROUTE_SOURCE`, declared in `apps/api/src/env.ts`, set in `apps/api/wrangler.jsonc`: `jupiter`, `meteora-damm-v2` (DAMM v2 pools of SOL against Quote Assets, named by the deployment) or `none` | `meteora-damm-v2` for the local chain, `none` for devnet; unset means `none` | the operator, by a deploy; `meteora-damm-v2` is refused on mainnet |
| The local route's pools | `SOL_ROUTE_POOLS`, a JSON object of pool by Quote Asset, in `apps/api/wrangler.jsonc`; a stack writes its own in `tools/stack/src/index.ts` | SOL against USDC and against JTO on the local chain | the operator; refused on mainnet |
| Room when a routed buy is rescaled to the rest of the curve | `RESCALE_ROOM_BPS`, `apps/api/src/routes/trades.ts` | 10 bps | a code change |
| The Platform Lookup Table | `PLATFORM_LOOKUP_TABLE`, declared in `apps/api/src/env.ts`; the table is owned by the operations wallet | empty in `apps/api/wrangler.jsonc`; a stack creates one and passes its address | the operator |
| How long a prepared trade can be sent | the blockhash's own life, returned as `lastValidBlockHeight` by `unsignedTransaction` in `packages/chain/src/wallet.ts` | the chain's figure, no setting of ours | nobody |
| The panel's slippage choices | `SLIPPAGE_BPS`, `apps/web/src/components/TradePanel.tsx` | 50, 100, 200, 500 bps | a code change |
| The panel's buy presets | `BUY_PRESETS_SOL`, same file; for another Quote Asset their worth at the price the coin's Graduation Target was fixed at | 0.1, 0.5, 1 SOL | a code change |
| The panel's sell presets | `SELL_PRESETS`, same file | 25, 50, 100 percent | a code change |
| The panel's wait before asking for a quote | `QUOTE_DEBOUNCE_MS`, same file | 250 ms | a code change |
| The panel's reads after a trade | `BALANCE_READS` and `BALANCE_RETRY_MS`, `RESULT_READS` and `RESULT_RETRY_MS`, same file | 20 reads 500 ms apart; 8 reads 400 ms apart | a code change |

The API keeps no quote: every quote and every prepare reads the chain again, and nothing is cached between them.
The limit of prepare requests a minute for a caller without a key belongs to the record of API keys and rate limits.

## Where the code lives

Where a coin trades, and how a trade there is priced and built, is behind the venue seam (`docs/features/venue-seam.md`): `Venue.tradeMarket` in `apps/api/src/venues/venue.ts` answers a `TradeMarket` able to price a trade and build it, built by `tradeMarket` in `apps/api/src/venues/meteora/market.ts`.
In front of it sits `quoteMarket` in `apps/api/src/routes/trades.ts`: it asks the coin's venue (`venueOf(launch.venue)`) for that market, puts the slippage limit on, and hands back the quote with a `prepare` function.
Both endpoints call it and nothing else.

The API:

- `apps/api/src/routes/trades.ts` - `GET /v1/launches/:mint/quote` and `POST /v1/trades/prepare`; `quoteMarket`; `routedMarket` for a buy paid with SOL; the refusals that belong to no venue (a sell paid with SOL, no route).
  The same file holds the trade history and the candles, which are the Indexer's.
- `apps/api/src/venues/meteora/market.ts` - `tradeMarket` for the curve and the pool, with the 409 refusals while a coin cannot trade, the referral's rate and the routed buy's transaction; the same file prices and builds the operations wallet's own trades (`planExactBuy`, `planSolBuy`, `planSale`).
- `apps/api/src/solRoutes.ts` - the route source behind one interface, `SolRoutes.swapIn`, and `jupiterSolRoutes`; pools named by a deployment are a venue's own (`Venue.solRoutes`, DAMM v2 pools in `apps/api/src/venues/meteora/solRoute.ts`).
- `apps/api/src/env.ts` - `solRoutes(env, cfg, connection)` picks the source for a request; `refuseLocalOnlySettingsOnMainnet` refuses the local source and the stand-in's host on mainnet.
- `apps/api/src/index.ts` - `POST /v1/transactions/:signature`, the fast path into the Indexer; `solRoute` and `solRouteToleranceBps` on `GET /v1/platform`.
- `apps/api/src/evm/trade.ts` - the same two endpoints for a coin on an EVM chain.

The chain package (`packages/chain`, server-only):

- `packages/chain/src/meteora/quotes.ts` - the curve's arithmetic, over the SDK: `quoteCurveTrade`, `quoteCurveBuyExactOut`.
- `packages/chain/src/meteora/instructions.ts` - `curveSwapIx` and `curveBuyExactOutIx`.
- `packages/chain/src/transferFee.ts` - `withheldFee`, `grossForNet`, `transferFeeOf`, `rewardTaxFee`.
- `packages/chain/src/trade.ts` - `minAmountOut`, the slippage limit.
- `packages/chain/src/wallet.ts` - `tradeAccounts` (the wallet's accounts, the temporary wrapped-SOL account), `unsignedTransaction`, `steppedTransaction`, `TransactionTooLargeError`.
- `packages/chain/src/route.ts` - `ROUTE_TOLERANCE_BPS`, `transferFeeBps`, `routedQuoteAccount` and the shape of a route's swap.
- `packages/chain/src/jupiter.ts` - `jupiterSwapIn`, Jupiter's `GET /swap/v2/build` as instructions.
- `packages/chain/src/lookup.ts` - `loadLookupTable`, the Platform Lookup Table as the chain has it.

The contract: `packages/contract/src/trades.ts` (`TradeQuoteQuery`, `PrepareTradeRequest`, `TradeQuote`, `SolRoute`, `PreparedTrade`, `TradeStep`).

The site, a pure client:

- `apps/web/src/components/TradePanel.tsx` - the panel: the live quote, the review from a simulation, the signature, the confirmation, the result read from the transaction, and every error in words by the step that failed.
- `apps/web/src/lib/api.ts` - `getQuote`, `prepareTrade`, `reportTransaction`.
- `apps/web/src/lib/coinTax.ts` - what reaches a wallet after a coin's own tax, for the panel's figures.
- `apps/web/src/components/CoinMarket.tsx` - mounts the panel and refreshes the page after a trade.

The tools:

- `tools/localnet/src/routes.ts` - seeds the local chain's SOL route pools and adds their accounts to the Platform Lookup Table.
- `tools/mainnet/jupiter-route.ts` - simulates Jupiter's real swap on mainnet, by hand, before a deployment switches to `jupiter`.

No table belongs to this feature: a trade is written by the Indexer once it is on the chain.

## What guards it

Backend, black box over HTTP and the local chain:

- `tests/backend/src/meteora-tracer.test.ts`:
  "buys and sells on the curve at the quote, and reads from the board, the coin, the trades and the candles": the prepare's quote equals the quote shown, the wallet's SOL and coins move by exactly the quote, and the fee is 1.25% rounded up;
  "fills the buy that completes the curve only as far as the curve goes, and stops trading until it has graduated": an overshooting buy costs less than asked and the next quote answers 409.
- `tests/backend/src/trade.test.ts`:
  "needs only the trader's signature";
  "fails a trade that would fill worse than the chosen slippage, costing only the network fee" (6002, on the `trade` step);
  "refuses unknown coins, zero amounts, too much slippage and selling more than the curve sold", a slippage of 5,001 included.
- `tests/backend/src/quotes.test.ts`, "buys and sells in USDC's raw units, with every fee paid in USDC, and indexes the trades".
- `tests/backend/src/meteora-reward.test.ts`, "launches at %i bps on a config made on first use, and trades at the quote with the step's share withheld": a coin at each tax step buys and sells with the wallet's figures as quoted.
- `packages/chain/test/meteora/quotes.test.ts`: every quote against what a devnet trade really paid.
- `tests/backend/src/pay-with-sol.test.ts`:
  the platform says which route source it has;
  the swap takes exactly the SOL, the trade spends the least the swap may deliver, the rest stays in the wallet, and the fees land where the quote said;
  Quote Asset already held is not spent;
  the trade keeps the whole slippage at 0, 50, 100, 300 and 5,000 bps;
  `steps` names the swap's and the trade's instructions, the transaction goes through the Platform Lookup Table and stays within 1,232 bytes;
  a route that moved fails on the `route` step and a coin that moved on the `trade` step, both with 6002, each costing the network fee alone;
  an overshooting SOL amount is rescaled and starts Graduation;
  the same buy works in a graduated coin's pool;
  422 with its sentence for a Quote Asset without a route, 400 for a sell, and the ordinary buy on a coin paired with SOL.
- `tests/backend/src/config.test.ts`: a mainnet configuration with `SOL_ROUTE_SOURCE` `jupiter` starts, and one with `meteora-damm-v2` or `JUPITER_API_URL` is refused.
- `tests/backend/src/rate-limits.test.ts`: a caller without a key is refused sooner on prepare requests.
- `tests/backend/src/units.ts` measures what every kind of transaction used of its compute-unit limit when a run sets `UNITS_REPORT`; it asserts nothing.

The site, in a browser with a test wallet:

- `tests/ui/src/trading.spec.ts`: a buy and a sell of half through the panel with both in the history, an overshooting buy that closes trading, a price that moved past the slippage before signing, a declined signature, and an amount over the balance refused before any review.
- `tests/ui/src/pay-with-sol.spec.ts`: a wallet holding only SOL buys a coin paired with JTO and keeps the JTO left over, a declined signature, the swap or the coin moving before signing, a wallet that holds the Quote Asset paying with it until SOL is picked, and a Quote Asset with no route.
- `tests/ui/src/pairing.spec.ts`: a buy and a sell of a coin paired with USDC, in USDC.
- `tests/ui/src/taxedCoins.spec.ts`: a sell preset pressed as a trade's result shows reads the balance after the trade.

Not tested:

- The Jupiter route source end to end: the local chain has no Jupiter and the stand-in answers prices only, so `jupiterSolRoutes` and `jupiterSwapIn` run in no suite; `tools/mainnet/jupiter-route.ts` is the check, by hand.
- The 422 for a routed buy that does not fit one transaction, the 422 of a deployment with no route source, and the 503 when the source fails.
- A Quote Asset that starts to charge a transfer fee after a coin was paired with it: none can be paired with one that does (`docs/features/quote-assets.md`), a curve quote allows for the fee and a buy paid with SOL is refused, and no test sets one up.
- A routed buy that completes the curve and names a referrer at once.
- "amount is too small to trade" for a Solana coin (the EVM branch's is tested).
- The fast path for a trade, by a test of its own: `POST /v1/transactions/:signature` is held for a launch by `tests/backend/src/quotes.test.ts` and reached by the panel inside the UI flows.
- Any compute-unit limit as an assertion: the figures in `docs/agents/traps/chain.md` are measurements (on the Mac's local validator, a curve trade 50,000 to 72,000 of its 200,000).
- `packages/chain/src/transferFee.ts` has no unit test: its arithmetic is held through the chain's own balances above.

## How to change it

The default or the maximum slippage:

1. Change the `default` or `SLIPPAGE_MAX_BPS` in `packages/contract/src/trades.ts`.
2. Hazard, repeated figures: the panel starts from its own 100 (`useState<number>(100)` in `apps/web/src/components/TradePanel.tsx`), the EVM query repeats both figures as literals (`.max(5_000).default(100)` in `packages/contract/src/evm.ts`), and the test helpers default to 100 (`tests/backend/src/client.ts`, `tests/ui/src/fixtures.ts`).
3. `tests/backend/src/trade.test.ts` holds the maximum by refusing 5,001.

The panel's slippage choices or presets: the constants at the top of `apps/web/src/components/TradePanel.tsx`; the UI flows press "0.5%" and "0.1 SOL" by name, and the pixel baselines show the chips.

A compute-unit limit:

1. Measure first: `UNITS_REPORT=<file> pnpm test:backend`, then size it by the method in `docs/agents/traps/chain.md` (the costliest case at lucky addresses plus room for at least 40 more tries).
2. The launch's First Buy has a limit of its own, `FIRST_BUY_COMPUTE_UNITS` in `apps/api/src/venues/meteora/launch.ts`, today the same 200,000.

The swap's allowance when paying with SOL: `ROUTE_TOLERANCE_BPS` in `packages/chain/src/route.ts`, the owner's choice.
The site reads it from `GET /v1/platform`, and the tests import the constant.
Hazard, repeated figure: "0.3%" is written in words in `docs/agents/traps/chain.md` and in the comments of both pay-with-SOL test files, and `tests/ui/src/pay-with-sol.spec.ts` expects amounts that follow from it.

Switching paying with SOL off: set `SOL_ROUTE_SOURCE` to `none` (or leave it unset) and deploy.
`GET /v1/platform` then answers `solRoute: null`, the panel offers no SOL choice on other pairs, and a request with `payWith=sol` answers 422.
The Burn and the Flywheel take their routes from the same `solRoutes`, so they lose theirs too.

Switching the source to Jupiter: set `SOL_ROUTE_SOURCE` to `jupiter`, drop `SOL_ROUTE_POOLS`, and first run `tools/mainnet/jupiter-route.ts` against mainnet (`docs/runbooks/mainnet.md`).
Hazard, repeated figure: Jupiter's host is `JUPITER_API` in `packages/chain/src/jupiter.ts` and is written again in `apps/api/src/quotes/pricing.ts` and `tools/localnet/src/snapshot.ts`, which also pick the free host when there is no key while the swap never does.

A new local route pool: add its Quote Asset and the SOL it holds to `LOCAL_SOL_ROUTES` in `tools/localnet/src/routes.ts`; the asset needs a price in `LOCAL_QUOTE_PRICES_USD`, which the pool's other reserve is worked out from, and its accounts must be in the Platform Lookup Table or the routed buy will not fit a transaction.

A new refusal or a changed sentence: `apps/api/src/routes/trades.ts`; `tests/backend/src/pay-with-sol.test.ts` and `tests/ui/src/pay-with-sol.spec.ts` hold two of the sentences word for word.

The error codes the panel reads: `slippageCodes` in `apps/web/src/lib/venue.ts` repeats the venue's own (6002 for DBC and for DAMM v2), and `ROUTE_SLIPPAGE_CODES` in `apps/web/src/components/TradePanel.tsx` a SOL route's (DAMM v2's 6002 and Jupiter's 6001), since the site may not import the chain package (ADR 0003); a new venue's code goes into its entry of `VENUES`.

What depends on this feature:

- The First Buy of a Launch is priced by the same arithmetic, on a config that need not exist yet (`docs/features/launch.md`).
- The jobs that trade on a curve price with the same arithmetic: a Creator Earnings Destination's buyback (`apps/api/src/fees/rules/burn.ts`) and a Reward Sale (`apps/api/src/rewards/sales.ts`).
  The Burn and the Flywheel take their SOL routes from the same `solRoutes` of `apps/api/src/env.ts`.
- The Indexer decodes what these transactions emit (`docs/features/indexer.md`), and the chart's marks read those trades (`docs/features/chart-marks.md`).
- A referral rides in the same instruction: the venue's `tradeMarket` resolves it and opens the referrer's account of the Quote Asset.

What cannot be changed from here:

- The curve's formula, its rounding and the order its fees are taken in are DBC's.
- Which figure the slippage limit is checked against is the program's; `limitFrom` in the venue's `tradeMarket` names it, and today it is the wallet's figure on the curve and in the pool, so `walletSide` in the same file changes nothing.
- A coin's fee rate is its config's, for good, and Meteora's share of it is the program's.
- A coin's tax is its config's and nobody's to change.
- A transaction's 1,232 bytes and 64 account locks are Solana's.

## History

- The feature ran on another venue before #19.
- 2026-09-27, stoker#9: trading on the curve built: the builders, the quote and prepare endpoints, the panel on the coin's page; the same day trading took any Quote Asset and its decimals, and the pool after Graduation came behind the same endpoints.
- 2026-09-28, stoker#19: paying with SOL, through a pluggable route source and the Platform Lookup Table.
- 2026-09-28, stoker#29: quotes allow for a Quote Asset's transfer fee, and the slippage limit is taken from the wallet-side figure.
- 2026-10-04, stoker#64 (PR stoker#68): Jupiter's Swap API v2 has no exact-out, so a buy paid with SOL swaps an exact amount in and the trade spends the swap's promised minimum.
- 2026-10-08, stoker#85 (PR stoker#87): the fee split a quote shows became a 1.00% Platform Fee and a 0% Creator Fee on chain (ADR 0009).
- 2026-10-30, owner: no fee rate anywhere but `/fees`; the panel shows the fees as one amount with a link there.
- 2026-11-02, stoker#134 (PR stoker#164): the coin page reworked, the trade panel docked beside the chart.
- 2026-11-17, stoker#221 (PR stoker#225): a trade's result names the coins that reached the wallet on a coin with a tax, and a sell preset reads the balance after the trade.
- 2026-11-27, stoker#282: every compute-unit limit measured against unlucky addresses; a curve trade's 200,000 stood.
- 2026-11-28, stoker#253 (PR stoker#288): the two endpoints hand a coin on an EVM chain to its own code.
- 2026-12-10, #22: this record written.
- 2026-12-10, #21: where a coin trades moved behind the venue seam (`Venue.tradeMarket`); nothing a trader sees changed.
- 2026-12-10, #10: trading on a DBC curve through the same two endpoints, the slippage rule proven for it.
- 2026-12-10, #11: paying with SOL on Meteora, and the `meteora-damm-v2` route source.
- 2026-12-17, #84: a curve trade pays 1.25%.
- 2026-12-17, #18: the trade panel takes its venue's words and facts from `apps/web/src/lib/venue.ts`: the fee line's name, the pool's name, the paused sentence and the slippage codes; a referral the venue pays is not named as one of the trader's fees.
