import { ComputeBudgetProgram, Keypair, type Connection, type PublicKey } from "@solana/web3.js";
import { TOKEN_PROGRAM_ID, createAssociatedTokenAccountIdempotentInstruction, getAssociatedTokenAddressSync, getMint } from "@solana/spl-token";
import BN from "bn.js";
import { temporaryTokenAccount, WSOL_MINT } from "@launchpad/chain";
import { openRoutePool, poolSwapIx, routePoolAccounts, routePoolAddress } from "@launchpad/chain/meteora";
import { LOCAL_QUOTE_PRICES_USD, LOCAL_QUOTES, airdrop, ensureLookupTable, localnetKeys, mintLocalQuote, send } from "./index";

/**
 * The local chain's stand-in for the market a buy paid with SOL routes through. On mainnet the API asks Jupiter; the
 * fork has no market at all, so it gets Meteora DAMM v2 pools of SOL against some Quote Assets, seeded by a
 * local liquidity key at the stack's prices, which the API's "meteora-damm-v2" route source trades through. NVDAx is left
 * without one, so a Quote Asset with no route can be tested too (Jupiter has no exact-out route for xStocks either).
 * A route names its Quote Asset and the SOL it holds; what it holds of the asset follows from the stack's prices
 * (`LOCAL_QUOTE_PRICES_USD`, the one home of them) when the pool is opened: at SOL 150 USD, USDC 1 and JTO 2.5, that
 * is 150,000 USDC and 60,000 JTO. Until stoker-meteora #34 the amounts were written here, so a price changed there
 * alone left the pools trading at the old one.
 */
export const LOCAL_SOL_ROUTES = [
  { quote: LOCAL_QUOTES.USDC, sol: 1_000 },
  { quote: LOCAL_QUOTES.JTO, sol: 1_000 },
] as const;

/** A price above zero written as a plain decimal ("150", "2.5"), as a whole number and how many decimal places it had. */
function decimalPrice(price: string, whose: string) {
  if (!/^\d+(\.\d+)?$/.test(price) || /^0+(\.0+)?$/.test(price)) throw new Error(`${whose} price must be a plain decimal above zero, not "${price}"`);
  const [whole, fraction = ""] = price.split(".");
  return { units: BigInt(whole + fraction), places: BigInt(fraction.length) };
}

/**
 * How much of a Quote Asset, in its raw units, is worth `sol` SOL at the two USD prices, rounded down: what a route
 * pool is opened with against its SOL, so it trades at the price the stack quotes.
 */
export function solRouteQuoteAmount(o: { sol: number; quoteDecimals: number; solPriceUsd: string; quotePriceUsd: string }): bigint {
  const sol = decimalPrice(o.solPriceUsd, "SOL's");
  const quote = decimalPrice(o.quotePriceUsd, "the Quote Asset's");
  return (BigInt(o.sol) * sol.units * 10n ** (BigInt(o.quoteDecimals) + quote.places)) / (quote.units * 10n ** sol.places);
}

export type SolRoutes = {
  /** The DAMM v2 pool each Quote Asset is bought through, by quote mint. */
  pools: Record<string, string>;
};

const LAMPORTS_PER_SOL = new BN(1_000_000_000);

/** What a route pool is opened with of its Quote Asset against its SOL, at the stack's prices, raw units. */
async function routeQuoteAmount(connection: Connection, route: (typeof LOCAL_SOL_ROUTES)[number]) {
  const priceOf = (mint: PublicKey) => {
    const price = LOCAL_QUOTE_PRICES_USD[mint.toBase58()];
    if (price === undefined) throw new Error(`the stack prices no ${mint.toBase58()}, so its SOL route pool cannot be opened at a price`);
    return price;
  };
  return solRouteQuoteAmount({
    sol: route.sol, quoteDecimals: (await getMint(connection, route.quote, "confirmed")).decimals, solPriceUsd: priceOf(WSOL_MINT), quotePriceUsd: priceOf(route.quote),
  });
}

/**
 * Someone else trading in a route pool: swaps `lamports` of SOL for the Quote Asset, which makes it dearer in SOL for
 * the next buyer. Tests use it to move a route's price between a quote and a signature.
 */
export async function swapThroughSolRoute(connection: Connection, trader: Keypair, quoteMint: PublicKey, lamports: bigint) {
  const pool = routePoolAddress(quoteMint);
  if (!(await connection.getAccountInfo(pool, "confirmed"))) throw new Error(`no SOL route pool for ${quoteMint.toBase58()}`);
  const amountIn = new BN(lamports.toString());
  const wsol = await temporaryTokenAccount(connection, { owner: trader.publicKey, mint: WSOL_MINT, tokenProgram: TOKEN_PROGRAM_ID, lamports: amountIn });
  const out = getAssociatedTokenAddressSync(quoteMint, trader.publicKey);
  await send(connection, [
    ComputeBudgetProgram.setComputeUnitLimit({ units: 200_000 }),
    ...wsol.open,
    createAssociatedTokenAccountIdempotentInstruction(trader.publicKey, out, trader.publicKey, quoteMint),
    // The pool's token A is the Quote Asset and its token B is SOL (`openRoutePool`).
    poolSwapIx(
      { pool, baseMint: quoteMint, quoteMint: WSOL_MINT, baseTokenProgram: TOKEN_PROGRAM_ID, quoteTokenProgram: TOKEN_PROGRAM_ID },
      { trader: trader.publicKey, inputTokenAccount: wsol.address, outputTokenAccount: out, amountIn, minimumAmountOut: new BN(0) },
    ),
    wsol.close,
  ], [trader]);
}

/** The route pools' fee, 0.25%: what a real route through a deep pool costs. */
const ROUTE_FEE_BPS = 25;

/**
 * Seeds the SOL route pools and adds their accounts to the Platform Lookup Table, or a routed buy would not fit one
 * transaction. A pool is at DAMM v2's own address for its pair, the same on every chain. Resolves once the pools trade;
 * `ready` resolves once the table's new entries are usable, about 15 s later on the local validator (see
 * docs/agents/traps/chain.md), so a caller can start other work in between.
 */
export async function createSolRoutes(connection: Connection): Promise<SolRoutes & { ready: Promise<unknown> }> {
  const { liquidity, operations } = localnetKeys();
  const pools: Record<string, string> = {};
  for (const route of LOCAL_SOL_ROUTES) {
    const pool = routePoolAddress(route.quote);
    pools[route.quote.toBase58()] = pool.toBase58();
    if (await connection.getAccountInfo(pool, "confirmed")) continue;
    await airdrop(connection, liquidity.publicKey, route.sol + 10);
    const quoteRaw = await routeQuoteAmount(connection, route);
    await mintLocalQuote(connection, route.quote, liquidity.publicKey, quoteRaw);
    const positionNft = Keypair.generate();
    const opened = await openRoutePool(connection, {
      creator: liquidity.publicKey, positionNft: positionNft.publicKey, quoteMint: route.quote, quoteTokenProgram: TOKEN_PROGRAM_ID,
      quoteAmount: new BN(quoteRaw.toString()), lamports: LAMPORTS_PER_SOL.muln(route.sol), feeBps: ROUTE_FEE_BPS,
    });
    await send(connection, [ComputeBudgetProgram.setComputeUnitLimit({ units: 400_000 }), ...opened.instructions], [liquidity, positionNft]);
  }
  return { pools, ready: ensureLookupTable(connection, operations, LOCAL_SOL_ROUTES.flatMap((r) => routePoolAccounts(r.quote))) };
}
