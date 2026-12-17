import {
  ComputeBudgetProgram, SYSVAR_RENT_PUBKEY, SystemProgram, TransactionInstruction, type AccountMeta, type Connection,
  Keypair, type PublicKey,
} from "@solana/web3.js";
import {
  ASSOCIATED_TOKEN_PROGRAM_ID, TOKEN_PROGRAM_ID, createAssociatedTokenAccountIdempotentInstruction, createSyncNativeInstruction,
  getAssociatedTokenAddressSync, getMint,
} from "@solana/spl-token";
import BN from "bn.js";
import {
  cpmmCoder, cpmmPdas, loadPool, programsFor, sortMints, swapBaseInputIx, temporaryTokenAccount, WSOL_MINT,
} from "@launchpad/chain";
import { meteoraPdas, openRoutePool, poolSwapIx, routePoolAccounts, routePoolAddress } from "@launchpad/chain/meteora";
import { LOCAL_QUOTE_PRICES_USD, LOCAL_QUOTES, METEORA_PROGRAMS, ROUTE_POOL_CONFIG, airdrop, ensureLookupTable, localnetKeys, mintLocalQuote, send } from "./index";

/**
 * The local chain's stand-in for the market a buy paid with SOL routes through. On mainnet the API asks Jupiter; the
 * fork has no market at all, so it gets Raydium CPMM pools of SOL against some Quote Assets, seeded by a local
 * liquidity key at the stack's prices, which the API's "raydium-cpmm" route source trades through. NVDAx is left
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
  /** The pool each Quote Asset is bought through, by quote mint: a Raydium CPMM pool, or a Meteora DAMM v2 pool. */
  pools: Record<string, string>;
};

const meta = (pubkey: PublicKey, isSigner = false, isWritable = false): AccountMeta => ({ pubkey, isSigner, isWritable });

/** CPMM `initialize`: a pool of two SPL mints on the devnet CPMM config, opened with the creator's first liquidity. */
function initializePoolIx(creator: PublicKey, mintA: PublicKey, amountA: BN, mintB: PublicKey, amountB: BN) {
  const { cpmm, cpmmCreatePoolFee } = programsFor("localnet");
  const pdas = cpmmPdas(cpmm);
  const [token0, token1] = sortMints(mintA, mintB);
  const pool = pdas.pool(ROUTE_POOL_CONFIG, token0, token1);
  const lpMint = pdas.lpMint(pool);
  const ata = (mint: PublicKey) => getAssociatedTokenAddressSync(mint, creator);
  const [amount0, amount1] = token0.equals(mintA) ? [amountA, amountB] : [amountB, amountA];
  const instruction = new TransactionInstruction({
    programId: cpmm,
    data: cpmmCoder.instruction.encode("initialize", { init_amount_0: amount0, init_amount_1: amount1, open_time: new BN(0) }),
    keys: [
      meta(creator, true, true),
      meta(ROUTE_POOL_CONFIG),
      meta(pdas.authority),
      meta(pool, false, true),
      meta(token0),
      meta(token1),
      meta(lpMint, false, true),
      meta(ata(token0), false, true),
      meta(ata(token1), false, true),
      meta(ata(lpMint), false, true),
      meta(pdas.vault(pool, token0), false, true),
      meta(pdas.vault(pool, token1), false, true),
      meta(cpmmCreatePoolFee, false, true),
      meta(pdas.observation(pool), false, true),
      meta(TOKEN_PROGRAM_ID),
      meta(TOKEN_PROGRAM_ID),
      meta(TOKEN_PROGRAM_ID),
      meta(ASSOCIATED_TOKEN_PROGRAM_ID),
      meta(SystemProgram.programId),
      meta(SYSVAR_RENT_PUBKEY),
    ],
  });
  return { instruction, pool, lpMint, vaults: [pdas.vault(pool, token0), pdas.vault(pool, token1)], observation: pdas.observation(pool) };
}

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

/** Opens the route pools that don't exist yet, wrapping all the SOL they need in one go. */
async function createPools(connection: Connection, liquidity: Keypair) {
  const pools = await Promise.all(
    LOCAL_SOL_ROUTES.map(async (route) => {
      const quoteRaw = await routeQuoteAmount(connection, route);
      return { route, quoteRaw, ...initializePoolIx(liquidity.publicKey, WSOL_MINT, LAMPORTS_PER_SOL.muln(route.sol), route.quote, new BN(quoteRaw.toString())) };
    }),
  );
  const missing = [];
  for (const p of pools) if (!(await connection.getAccountInfo(p.pool, "confirmed"))) missing.push(p);
  if (!missing.length) return pools;
  const sol = missing.reduce((sum, p) => sum + p.route.sol, 0);
  await airdrop(connection, liquidity.publicKey, sol + 10);
  const wsol = getAssociatedTokenAddressSync(WSOL_MINT, liquidity.publicKey);
  await send(connection, [
    createAssociatedTokenAccountIdempotentInstruction(liquidity.publicKey, wsol, liquidity.publicKey, WSOL_MINT),
    SystemProgram.transfer({ fromPubkey: liquidity.publicKey, toPubkey: wsol, lamports: BigInt(LAMPORTS_PER_SOL.muln(sol).toString()) }),
    createSyncNativeInstruction(wsol),
  ], [liquidity]);
  for (const p of missing) {
    await mintLocalQuote(connection, p.route.quote, liquidity.publicKey, p.quoteRaw);
    await send(connection, [ComputeBudgetProgram.setComputeUnitLimit({ units: 400_000 }), p.instruction], [liquidity]);
  }
  return pools;
}

/**
 * Someone else trading in a route pool: swaps `lamports` of SOL for the Quote Asset, which makes it dearer in SOL for
 * the next buyer. Tests use it to move a route's price between a quote and a signature.
 */
export async function swapThroughSolRoute(connection: Connection, trader: Keypair, quoteMint: PublicKey, lamports: bigint) {
  const { cpmm } = programsFor("localnet");
  const pool = await loadPool(connection, cpmmPdas(cpmm).pool(ROUTE_POOL_CONFIG, WSOL_MINT, quoteMint));
  if (!pool) throw new Error(`no SOL route pool for ${quoteMint.toBase58()}`);
  const amountIn = new BN(lamports.toString());
  const wsol = await temporaryTokenAccount(connection, { owner: trader.publicKey, mint: WSOL_MINT, tokenProgram: TOKEN_PROGRAM_ID, lamports: amountIn });
  const out = getAssociatedTokenAddressSync(quoteMint, trader.publicKey);
  const [input, output] = pool.tokens[0].mint.equals(WSOL_MINT) ? pool.tokens : [pool.tokens[1], pool.tokens[0]];
  await send(connection, [
    ComputeBudgetProgram.setComputeUnitLimit({ units: 200_000 }),
    ...wsol.open,
    createAssociatedTokenAccountIdempotentInstruction(trader.publicKey, out, trader.publicKey, quoteMint),
    swapBaseInputIx(cpmm, pool, {
      payer: trader.publicKey, input, output, inputAccount: wsol.address, outputAccount: out, amountIn, minAmountOut: new BN(0),
    }),
    wsol.close,
  ], [trader]);
}

/**
 * Seeds the SOL route pools and adds their accounts to the Platform Lookup Table, which already holds the LaunchLab
 * accounts a routed buy names. Resolves once the pools trade; `ready` resolves once the table's new entries are usable,
 * about 15 s later on the local validator (see docs/agents/traps/chain.md), so a caller can start other work in between.
 */
export async function createSolRoutes(connection: Connection): Promise<SolRoutes & { ready: Promise<unknown> }> {
  const { liquidity, operations } = localnetKeys();
  const { cpmm } = programsFor("localnet");
  const created = await createPools(connection, liquidity);
  const addresses = [
    cpmm, ROUTE_POOL_CONFIG, cpmmPdas(cpmm).authority, ...created.flatMap((c) => [c.pool, ...c.vaults, c.observation]),
  ];
  return {
    pools: Object.fromEntries(created.map((c) => [c.route.quote.toBase58(), c.pool.toBase58()])),
    ready: ensureLookupTable(connection, operations, addresses),
  };
}

/**
 * The same on Meteora (stoker-meteora #18): someone else swaps `lamports` of SOL for the Quote Asset in the DAMM v2
 * route pool of the pair, which makes the asset dearer in SOL for the next buyer of a coin that launched on Meteora.
 */
export async function swapThroughMeteoraSolRoute(connection: Connection, trader: Keypair, quoteMint: PublicKey, lamports: bigint) {
  const pool = routePoolAddress(quoteMint);
  if (!(await connection.getAccountInfo(pool, "confirmed"))) throw new Error(`no Meteora SOL route pool for ${quoteMint.toBase58()}`);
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

/** The DAMM v2 route pools' fee, 0.25%: what a real route through a deep pool costs, as the CPMM pools above charge. */
const METEORA_ROUTE_FEE_BPS = 25;

/**
 * The same market on Meteora (stoker-meteora #11): a DAMM v2 pool of SOL against each of the same Quote Assets at the
 * same prices, which the API's "meteora-damm-v2" route source trades through, for coins that launched on Meteora. The
 * Raydium pools above stay until the slice that removes LaunchLab. Their accounts, and the ones every launch and trade
 * on Meteora names, go into the Platform Lookup Table, or a routed buy would not fit one transaction. Resolves once the
 * pools trade; `ready` once the table's new entries are usable.
 */
// The pool each Quote Asset is bought through is DAMM v2's own address for the pair, the same on every chain.
export async function createMeteoraSolRoutes(connection: Connection, after: Promise<unknown> = Promise.resolve()): Promise<SolRoutes & { ready: Promise<unknown> }> {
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
      quoteAmount: new BN(quoteRaw.toString()), lamports: LAMPORTS_PER_SOL.muln(route.sol), feeBps: METEORA_ROUTE_FEE_BPS,
    });
    await send(connection, [ComputeBudgetProgram.setComputeUnitLimit({ units: 400_000 }), ...opened.instructions], [liquidity, positionNft]);
  }
  const shared = [METEORA_PROGRAMS.dbc, meteoraPdas.dbc.poolAuthority, meteoraPdas.dbc.eventAuthority];
  // After whatever else is extending the table (`after`), so two extensions never read it at the same moment.
  return { pools, ready: after.then(() => ensureLookupTable(connection, operations, [...shared, ...LOCAL_SOL_ROUTES.flatMap((r) => routePoolAccounts(r.quote))])) };
}
