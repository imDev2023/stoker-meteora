import { Hono } from "hono";
import type { Chain } from "@launchpad/contract";
import { canonicalAddress } from "../chains/address";
import { HTTPException } from "hono/http-exception";
import { Connection, PublicKey } from "@solana/web3.js";
import BN from "bn.js";
import { and, desc, eq, sql } from "drizzle-orm";
import { minAmountOut, ROUTE_TOLERANCE_BPS, TransactionTooLargeError, transferFeeBps, WSOL_MINT, type PreparedTrade as ChainPreparedTrade } from "@launchpad/chain";
import {
  CandleInterval, CandleQuery, PrepareTradeRequest, TradeListQuery, TradeQuoteQuery, type CandleList, type CurveProgress, type PreparedTrade, type TradeList,
  type TradeQuote,
} from "@launchpad/contract";
import { curves, launches, quoteAssets, trades, type Db } from "@launchpad/db";
import { operationsKey, solRoutes, type AppEnv, type Bindings, type Config } from "../env";
import { isEvmAddress, prepareEvmTrade, quoteEvmTrade } from "../evm/trade";
import { venueOf, type ReferralPlan, type TradeMarket } from "../venues";

/**
 * Trading a Launch's coin: quotes and unsigned trade transactions (ADR 0003), plus the indexed trade history and candles.
 * The same endpoints serve the curve before Graduation and the pool after, on whichever venue the coin launched.
 */
export const tradeRoutes = new Hono<AppEnv>();

/** A quote at the market's current state, for showing what a trade would do before the trader commits. */
tradeRoutes.get("/launches/:mint/quote", async (c) => {
  // A coin on an EVM chain is priced by its own chain's contracts (#253); Solana's coins go on as before.
  if (isEvmAddress(c.req.param("mint"))) return quoteEvmTrade(c, c.req.param("mint"));
  const query = TradeQuoteQuery.safeParse(c.req.query());
  if (!query.success) return c.json({ error: "invalid quote request", details: query.error.issues }, 400);
  const { quote } = await quoteMarket(c.env, c.get("db"), c.get("cfg"), c.req.param("mint"), query.data);
  return c.json(quote);
});

/** The trade transaction for the trader's wallet to sign, with the quote it was built from. */
tradeRoutes.post("/trades/prepare", async (c) => {
  const sent: unknown = await c.req.json().catch(() => null);
  if (isEvmAddress((sent as { mint?: unknown } | null)?.mint)) return prepareEvmTrade(c, sent);
  const body = PrepareTradeRequest.safeParse(sent);
  if (!body.success) return c.json({ error: "invalid trade request", details: body.error.issues }, 400);
  const trader = new PublicKey(body.data.trader);
  const { quote, prepare } = await quoteMarket(c.env, c.get("db"), c.get("cfg"), body.data.mint, body.data, trader);
  const res: PreparedTrade = { ...(await prepare(trader)), quote };
  return c.json(res);
});

/**
 * A coin's indexed trades, newest first, a page at a time (#40): `next` is the cursor of the page after this one, the
 * place of this page's last trade in the list's own order, so a page starts right after it whatever was indexed since.
 */
tradeRoutes.get("/launches/:mint/trades", async (c) => {
  const query = TradeListQuery.safeParse(c.req.query());
  if (!query.success) return c.json({ error: "invalid trades request", details: query.error.issues }, 400);
  const { limit, before } = query.data;
  const [slot, signature, index] = before?.split(".") ?? [];
  // The cursor's transaction is compared as the order compares a row's: by its signature on Solana, not at all on an
  // EVM chain, where the place in the block says it all.
  const earlier = before === undefined
    ? undefined
    : sql`(${trades.slot}, ${sameBlockOrder}, ${trades.eventIndex}) < (${Number(slot)}, (case when ${trades.chain} = 'solana' then ${signature}::text else '' end), ${Number(index)})`;
  const rows = await c
    .get("db")
    .select()
    .from(trades)
    .where(and(eq(trades.mint, canonicalAddress(c.req.param("mint"))), earlier))
    // Within a slot Solana's trades order by transaction as before; within an EVM block by the log's place in the block,
    // which is the order they ran in (#252): every trade there is written with its `Swap` log's index.
    .orderBy(desc(trades.slot), desc(sameBlockOrder), desc(trades.eventIndex))
    // One more than the page, to know whether a page follows it.
    .limit(limit + 1);
  const page = rows.slice(0, limit);
  const last = page.at(-1);
  const res: TradeList = {
    trades: page.map((t) => ({
      chain: t.chain as Chain,
      signature: t.signature,
      venue: t.venue,
      trader: t.trader,
      side: t.side,
      baseAmount: t.baseAmount,
      quoteAmount: t.quoteAmount,
      fees: { raydium: t.protocolFee, platform: t.platformFee, creator: t.creatorFee },
      price: t.priceAfter,
      time: t.blockTime.toISOString(),
      referral: t.referrer ? { referrer: t.referrer, fee: t.shareFee } : null,
    })),
    next: rows.length > limit && last ? `${last.slot}.${last.signature}.${last.eventIndex}` : null,
  };
  return c.json(res);
});

/** The tie-break inside one slot or block: the signature on Solana, as before; nothing on an EVM chain, whose log index orders it. */
const sameBlockOrder = sql`(case when ${trades.chain} = 'solana' then ${trades.signature} else '' end)`;

export const BUCKET: Record<CandleInterval, string> = {
  "1m": "1 minute", "5m": "5 minutes", "15m": "15 minutes", "1h": "1 hour", "4h": "4 hours", "1d": "1 day",
};

/**
 * Price candles built from indexed trades. Each opens at the price before its first trade, so candles join up. The latest
 * `limit`, or with `before` the latest that start before it, which is how a chart pages back through history (#126).
 */
tradeRoutes.get("/launches/:mint/candles", async (c) => {
  const interval = CandleInterval.safeParse(c.req.query("interval") ?? "5m");
  if (!interval.success) return c.json({ error: "interval must be one of 1m, 5m, 15m, 1h, 4h, 1d" }, 400);
  const query = CandleQuery.safeParse(c.req.query());
  if (!query.success) return c.json({ error: "invalid candles request", details: query.error.issues }, 400);
  const { before, limit } = query.data;
  // The bucket width comes from the fixed map above, never from the request, so it is safe to inline.
  const bucket = sql.raw(`date_bin(interval '${BUCKET[interval.data]}', block_time, timestamptz '1970-01-01 00:00:00+00')`);
  // `before` is compared with where a candle starts, so a candle is answered whole or not at all.
  const earlier = before === undefined ? sql`` : sql`and ${bucket} < to_timestamp(${before}::double precision)`;
  const rows = await c.get("db").execute<{ time: string; open: number; close: number; max: number; min: number; volume: string }>(sql`
    select extract(epoch from ${bucket})::bigint as time,
      (array_agg(price_before order by slot, ${sameBlockOrder}, event_index))[1] as open,
      (array_agg(price_after order by slot desc, ${sameBlockOrder} desc, event_index desc))[1] as close,
      max(price_after) as max,
      min(price_after) as min,
      sum(quote_amount)::text as volume
    from ${trades}
    where mint = ${canonicalAddress(c.req.param("mint"))} ${earlier}
    group by ${bucket}
    order by ${bucket} desc
    limit ${limit}`);
  const res: CandleList = {
    interval: interval.data,
    candles: [...rows].reverse().map((r) => ({
      time: Number(r.time),
      open: r.open,
      high: Math.max(r.open, r.max),
      low: Math.min(r.open, r.min),
      close: r.close,
      volume: r.volume,
    })),
  };
  return c.json(res);
});

/**
 * Curve progress for a Launch summary. A Launch nobody has traded yet has raised nothing and has no traded price; one
 * that has moved into its pool is graduated whatever the last indexed curve trade said.
 */
export function curveProgress(row: typeof curves.$inferSelect | null, graduated: boolean): CurveProgress {
  const status = graduated ? "graduated" : (row?.status ?? "live");
  return {
    status,
    raised: row?.realQuote ?? "0",
    price: row?.price ?? null,
    completedAt: status === "live" ? null : (row?.completedAt?.toISOString() ?? null),
  };
}

/** A program-side limit as the wallet would see it: scaled by what the quote's full amount lost to its transfer fee. */
function walletSide(limit: BN, programAmount: BN, walletAmount: BN) {
  return programAmount.isZero() || programAmount.eq(walletAmount) ? limit : limit.mul(walletAmount).div(programAmount);
}

type Market = { quote: TradeQuote; prepare: (trader: PublicKey) => Promise<ChainPreparedTrade> };

/**
 * Prices a trade where the coin trades now, as its venue reads it from the chain rather than the index, so a lagging
 * webhook never sends a trade to the wrong place: the curve while it is live, the pool once the coin has graduated. A
 * buy paid with SOL on a Launch paired with anything else goes through the SOL route first.
 */
async function quoteMarket(env: Bindings, db: Db, cfg: Config, mint: string, r: TradeQuoteQuery, trader: PublicKey | null = null): Promise<Market> {
  const [launch] = await db
    .select({ pool: launches.pool, venue: launches.venue, quoteSymbol: quoteAssets.symbol })
    .from(launches)
    .leftJoin(quoteAssets, eq(quoteAssets.mint, launches.quoteMint))
    .where(eq(launches.mint, mint))
    .limit(1);
  if (!launch) throw new HTTPException(404, { message: "launch not found" });
  const connection = new Connection(cfg.rpcUrl, "confirmed");
  const symbol = launch.quoteSymbol ?? `${launch.pool.slice(0, 4)}...`;
  const market = await venueOf(launch.venue).tradeMarket({ db, cfg, connection }, { mint, pool: launch.pool }, symbol);
  const amount = new BN(r.amount);
  const referral = r.referrer ? market.referral(new PublicKey(r.referrer)) : null;

  if (r.payWith === "sol" && r.side === "sell")
    throw new HTTPException(400, { message: "Only a buy can be paid with SOL; a sell pays out the coin's Quote Asset." });
  if (r.payWith === "sol" && !market.quoteMint.equals(WSOL_MINT)) return routedMarket(connection, env, cfg, market, symbol, amount, r.slippageBps, referral, trader);

  const { priced, limitFrom, prepare } = market.price(r.side, amount, referral);
  const limit = minAmountOut(limitFrom, r.slippageBps);
  const quote: TradeQuote = {
    ...priced,
    // Shown as what reaches the wallet at that limit, which is the limit itself less any transfer fee on it.
    minAmountOut: walletSide(limit, limitFrom, new BN(priced.amountOut)).toString(),
    slippageBps: r.slippageBps,
    route: null,
  };
  return { quote, prepare: (trader) => prepare(trader, new BN(quote.amountIn), limit) };
}

const BPS = 10_000;
/** Room on top of the SOL a smaller swap is worked out to need, so its guaranteed minimum still covers the trade. */
const RESCALE_ROOM_BPS = 10;

/**
 * A buy paid with `lamports` of SOL. The route swaps exactly that SOL and promises the least Quote Asset it will
 * deliver; the trade spends that minimum (less, when the buy takes the rest of the curve), so the SOL paid and the
 * Quote Asset spent are both exact and the trader's slippage is all the trade's. What the swap delivers beyond the
 * minimum stays in the trader's wallet. `trader` is who the swap is built for: a quote without one is priced for a
 * stand-in and can't be prepared.
 */
async function routedMarket(
  connection: Connection, env: Bindings, cfg: Config, market: TradeMarket, symbol: string, lamports: BN, slippageBps: number, referral: ReferralPlan | null,
  trader: PublicKey | null,
): Promise<Market> {
  const routes = solRoutes(env, cfg, connection);
  if (!routes) throw new HTTPException(422, { message: `Paying with SOL isn't available here. Pay in ${symbol} instead.` });
  if ((await transferFeeBps(connection, market.quoteMint, market.quoteTokenProgram)) > 0)
    throw new HTTPException(422, {
      message: `${symbol} charges a fee on every transfer, so it can't be bought with SOL in the same transaction yet. Pay in ${symbol} instead.`,
    });
  const noRoute = () => new HTTPException(422, { message: `There's no SOL route to ${symbol} right now. Pay in ${symbol} instead.` });
  const unavailable = (e: unknown) => {
    console.error("SOL route source failed", e);
    return new HTTPException(503, { message: "The SOL route is unavailable right now. Try again in a minute." });
  };
  // Nobody in particular asks for a quote alone, and a route is worked out for a wallet: the platform's own stands in.
  const taker = trader ?? operationsKey(env).publicKey;
  const swapIn = (amount: BN) =>
    routes.swapIn({ mint: market.quoteMint, tokenProgram: market.quoteTokenProgram }, amount, taker).catch((e: unknown) => Promise.reject(unavailable(e)));
  let plan = await swapIn(lamports);
  if (!plan) throw noRoute();
  if (plan.minOut.isZero()) throw new HTTPException(400, { message: "amount is too small to trade" });
  const { priced, limitFrom } = market.price("buy", plan.minOut, referral);
  const quoteAmount = new BN(priced.amountIn);
  // The buy takes the rest of the curve for less than the SOL buys: the swap is asked again for the SOL that much
  // costs, with a little room, so the trader isn't left holding the difference. If that falls short, the first stands.
  if (quoteAmount.lt(plan.minOut)) {
    const needed = lamports.mul(quoteAmount).div(plan.minOut).muln(BPS + RESCALE_ROOM_BPS).divn(BPS).addn(1);
    const smaller = needed.lt(lamports) ? await swapIn(needed) : null;
    if (smaller && smaller.minOut.gte(quoteAmount)) plan = smaller;
  }
  const minCoins = minAmountOut(limitFrom, slippageBps);
  const route = plan;
  const quote: TradeQuote = {
    ...priced,
    minAmountOut: walletSide(minCoins, limitFrom, new BN(priced.amountOut)).toString(),
    slippageBps,
    route: {
      source: route.source,
      via: route.via,
      solIn: route.solIn.toString(),
      maxSolIn: route.solIn.toString(),
      quoteOut: quoteAmount.toString(),
      kept: route.expectedOut.sub(quoteAmount).toString(),
      fee: route.fee?.toString() ?? null,
      feeBps: route.feeBps,
      slippageBps: { route: ROUTE_TOLERANCE_BPS, trade: slippageBps },
    },
  };
  return {
    quote,
    prepare: async (signer) => {
      if (!trader || !signer.equals(trader)) throw new Error("a routed buy is prepared for the trader its swap was built for");
      return market.prepareRoutedBuy({
        trader,
        quoteAmount,
        minAmountOut: minCoins,
        swap: await route.swap(),
        // Our own shared accounts are in the Platform Lookup Table; the swap brings any tables its route needs.
        lookupTables: [cfg.lookupTable],
        referral,
      }).catch((e: unknown) => {
        if (e instanceof TransactionTooLargeError)
          throw new HTTPException(422, { message: `This SOL route doesn't fit in one transaction. Pay in ${symbol} instead.` });
        throw e;
      });
    },
  };
}
