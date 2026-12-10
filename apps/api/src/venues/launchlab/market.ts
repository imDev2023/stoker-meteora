// Where a LaunchLab coin trades: its curve while it is live, the Raydium CPMM pool once Raydium has migrated it. One
// module for every trade the API prices or builds there: a trader's, and the operations wallet's own (a Destination's
// burn, the Burn's and the Flywheel's buys, a Reward Sale).
import { HTTPException } from "hono/http-exception";
import { PublicKey, type TransactionInstruction } from "@solana/web3.js";
import { getAssociatedTokenAddressSync } from "@solana/spl-token";
import BN from "bn.js";
import {
  buyExactOutInstructions, cpmmPdas, cpmmSolSwap, curvePrice, graduatedPool as cpmmPoolOf, graduationPoolAddress, launchlabPdas, loadCurve, loadPool,
  minAmountOut, poolSides, poolSwap, poolSwapExactOut, poolTradeInstructions, preparePoolTrade, prepareRoutedBuy, prepareTrade, programsFor, quoteBuyExactOut,
  quotePoolTrade, quoteTrade, routedQuoteAccount, swapBaseOutputIx, tradeInstructions, transferFeeBps, WSOL_MINT, type Curve,
} from "@launchpad/chain";
import type { HolderKind } from "@launchpad/contract";
import type { Config } from "../../env";
import type { SolRoutes } from "../../solRoutes";
import type { CoinRef, ExactBuy, PlannedSale, ReferralPlan, Skipped, SolBuy, TradeMarket, VenueContext } from "../venue";
import { bps, rateOf, referralShare } from "./rates";

const feeBps = (fee: { bps: number } | null) => fee?.bps ?? 0;

/** A referral as a quote reports it, and the rate the trade pays, when it applies. */
function referralPlan(cfg: Config, referrer: PublicKey, maxShareFeeRate: BN, reason: string | null): ReferralPlan {
  const share = reason ? { allowed: false, bps: 0 } : referralShare(cfg, maxShareFeeRate.toNumber());
  const rate = new BN(share.allowed ? rateOf(share.bps) : 0);
  return {
    referrer,
    rate,
    referral: { referrer: referrer.toBase58(), applies: share.allowed, bps: share.bps, fee: "0", reason: share.allowed ? null : reason },
  };
}

const paid = (referral: ReferralPlan | null) => (referral && !referral.rate.isZero() ? { referrer: referral.referrer, rate: referral.rate } : null);

/**
 * Where the coin trades now, for a trader: the curve while it is live, the Raydium CPMM pool once Raydium has migrated
 * it. Read from the chain rather than the index so a lagging webhook never sends a trade to the wrong place.
 */
export async function tradeMarket({ cfg, connection }: VenueContext, coin: CoinRef, quoteSymbol: string): Promise<TradeMarket> {
  const curve = await loadCurve(connection, new PublicKey(coin.pool));
  if (!curve) throw new Error(`launch ${coin.mint} has no curve account at ${coin.pool}`);

  if (curve.status === "graduating")
    throw new HTTPException(409, {
      message: "This coin's curve has sold out and Raydium is moving it to its pool. Trading opens there in a few seconds.",
    });

  if (curve.status === "graduated") {
    const pool = await loadPool(connection, await graduationPoolAddress(connection, cfg.cpmm, curve));
    if (!pool) throw new Error(`launch ${coin.mint} is migrated but has no pool`);
    if (!pool.swapEnabled) throw new HTTPException(409, { message: "Raydium has paused trading in this coin's pool." });
    if (pool.chainTime < pool.openTime) throw new HTTPException(409, { message: "This coin's pool opens in a moment. Try again in a few seconds." });
    const { quote } = poolSides(pool, curve.baseMint);
    return {
      quoteMint: quote.mint,
      quoteTokenProgram: quote.program,
      referral: (referrer) => referralPlan(cfg, referrer, new BN(0), "This coin trades in its Raydium pool now, which pays no referral fee."),
      price: (side, amount, referral) => {
        const t = quotePoolTrade(pool, curve.baseMint, side, amount);
        if (t.amountOut.isZero()) throw new HTTPException(400, { message: "amount is too small to trade" });
        const { base } = poolSides(pool, curve.baseMint);
        return {
          priced: {
            venue: "pool",
            side,
            amountIn: t.amountIn.toString(),
            amountOut: t.amountOut.toString(),
            fees: { raydium: t.fees.protocol.toString(), platform: t.fees.platform.toString(), creator: t.fees.creator.toString() },
            feeBps: { raydium: bps(pool.rates.trade), platform: bps(pool.rates.creator), creator: 0 },
            transferFees: { quote: t.transferFees.quote.toString(), base: t.transferFees.base.toString() },
            transferFeeBps: { quote: feeBps(quote.transferFee), base: feeBps(base.transferFee) },
            priceBefore: t.priceBefore,
            priceAfter: t.priceAfter,
            completesCurve: false,
            referral: referral?.referral ?? null,
          },
          // cp-swap checks the limit against what the trader receives, transfer fee already withheld.
          limitFrom: t.amountOut,
          prepare: (trader, amountIn, min) =>
            preparePoolTrade(connection, { cpmm: cfg.cpmm, pool, baseMint: curve.baseMint, trader, side, amountIn, minAmountOut: min }),
        };
      },
      prepareRoutedBuy: (buy) =>
        prepareRoutedBuy(connection, {
          trader: buy.trader,
          market: { venue: "pool", cpmm: cfg.cpmm, pool, baseMint: curve.baseMint, baseTokenProgram: curve.baseTokenProgram },
          quoteMint: quote.mint,
          quoteTokenProgram: quote.program,
          quoteAmount: buy.quoteAmount,
          minAmountOut: buy.minAmountOut,
          swap: buy.swap,
          lookupTables: buy.lookupTables,
          referral: paid(buy.referral),
        }),
    };
  }

  return {
    quoteMint: curve.quoteMint,
    quoteTokenProgram: curve.quoteTokenProgram,
    referral: (referrer) =>
      referralPlan(cfg, referrer, curve.maxShareFeeRate, curve.maxShareFeeRate.isZero() ? `${quoteSymbol}'s LaunchLab config allows no referral fee.` : null),
    price: (side, amount, referral) => {
      if (side === "sell" && amount.gt(curve.reserves.realBase)) throw new HTTPException(400, { message: "amount is more than the curve has sold" });
      const rates = { ...curve.rates, share: referral?.rate ?? new BN(0) };
      const t = quoteTrade(curve.reserves, rates, side, amount, { quote: curve.quoteTransferFee, base: curve.baseTransferFee });
      if (t.amountOut.isZero()) throw new HTTPException(400, { message: "amount is too small to trade" });
      return {
        priced: {
          venue: "curve",
          side,
          amountIn: t.amountIn.toString(),
          amountOut: t.amountOut.toString(),
          fees: { raydium: t.fees.protocol.toString(), platform: t.fees.platform.toString(), creator: t.fees.creator.toString() },
          feeBps: { raydium: bps(curve.rates.protocol), platform: bps(curve.rates.platform), creator: bps(curve.rates.creator) },
          transferFees: { quote: t.transferFees.quote.toString(), base: t.transferFees.base.toString() },
          transferFeeBps: { quote: feeBps(curve.quoteTransferFee), base: feeBps(curve.baseTransferFee) },
          priceBefore: curvePrice(curve.reserves, curve.baseDecimals, curve.quoteDecimals),
          priceAfter: curvePrice(t.after, curve.baseDecimals, curve.quoteDecimals),
          completesCurve: t.after.realBase.eq(t.after.totalBaseSell),
          referral: referral ? { ...referral.referral, fee: t.fees.share.toString() } : null,
        },
        // LaunchLab, like cp-swap, checks the limit against what reaches the wallet, the transfer fee already withheld
        // (proven on the fork: a limit set at the pre-fee figure fails with ExceededSlippage).
        limitFrom: t.amountOut,
        prepare: (trader, amountIn, min) =>
          prepareTrade(connection, { program: cfg.launchlab, curve, trader, side, amountIn, minAmountOut: min, referral: paid(referral) }),
      };
    },
    prepareRoutedBuy: (buy) =>
      prepareRoutedBuy(connection, {
        trader: buy.trader,
        market: { venue: "curve", program: cfg.launchlab, curve },
        quoteMint: curve.quoteMint,
        quoteTokenProgram: curve.quoteTokenProgram,
        quoteAmount: buy.quoteAmount,
        minAmountOut: buy.minAmountOut,
        swap: buy.swap,
        lookupTables: buy.lookupTables,
        referral: paid(buy.referral),
      }),
  };
}

/**
 * A buy of an exact number of coins in the coin's own market, on the curve before Graduation and in its pool after:
 * what the budget buys at the current price, less the slippage allowance. Skipped, with the reason, when the market
 * cannot take a buy right now.
 */
export async function planExactBuy({ cfg, connection }: VenueContext, coin: CoinRef, buyer: PublicKey, budget: BN, slippageBps: number): Promise<ExactBuy | Skipped> {
  const curve = await loadCurve(connection, new PublicKey(coin.pool));
  if (!curve) throw new Error(`launch ${coin.mint} has no curve account at ${coin.pool}`);
  if (curve.status === "graduating") return { skipped: "the curve sold out and Raydium is moving the coin to its pool" };
  return curve.status === "live" ? planCurveBuy(cfg, connection, buyer, curve, budget, slippageBps) : planPoolBuy(cfg, connection, buyer, curve, budget, slippageBps);
}

/**
 * A buy on the curve: LaunchLab's exact-out buy, with the Platform Fee like any trade. The Quote Asset comes from the
 * wallet's own account of it, SOL through a wrapped-SOL account that lives inside the transaction.
 */
function planCurveBuy(cfg: Config, connection: VenueContext["connection"], ops: PublicKey, curve: Curve, budget: BN, slippageBps: number): ExactBuy | Skipped {
  if (curve.reserves.realBase.gte(curve.reserves.totalBaseSell)) return { skipped: "the curve has no coins left to sell" };
  const fees = { quote: curve.quoteTransferFee, base: curve.baseTransferFee };
  const coins = minAmountOut(quoteTrade(curve.reserves, curve.rates, "buy", budget, fees).amountOut, slippageBps);
  if (coins.isZero()) return { skipped: "the pot buys no coins at the curve's price" };
  const exact = quoteBuyExactOut(curve.reserves, curve.rates, coins, fees);
  if (!exact) return { skipped: "the curve has no coins left to sell" };
  if (exact.amountIn.gt(budget)) return { skipped: "the pot is too small to buy an exact number of coins within it" };
  return {
    venue: "curve",
    market: curve.pool,
    coins,
    decimals: curve.baseDecimals,
    tokenProgram: curve.baseTokenProgram,
    taxed: curve.baseTransferFee !== null,
    instructions: (destination) =>
      buyExactOutInstructions(connection, { program: cfg.launchlab, curve, trader: ops, amountOut: coins, maxAmountIn: budget, baseAccount: destination }),
  };
}

/** A buy in the coin's pool after Graduation: the CPMM's exact-out swap, paid as on the curve. */
async function planPoolBuy(cfg: Config, connection: VenueContext["connection"], ops: PublicKey, curve: Curve, budget: BN, slippageBps: number): Promise<ExactBuy | Skipped> {
  const pool = await loadPool(connection, await graduationPoolAddress(connection, cfg.cpmm, curve));
  if (!pool) throw new Error(`launch ${curve.baseMint.toBase58()} is migrated but has no pool`);
  if (!pool.swapEnabled) return { skipped: "Raydium has paused trading in the pool" };
  if (pool.chainTime < pool.openTime) return { skipped: "the pool has not opened yet" };
  const { base, quote } = poolSides(pool, curve.baseMint);
  const coins = minAmountOut(poolSwap(pool, quote.mint, budget).amountOut, slippageBps);
  if (coins.isZero()) return { skipped: "the pot buys no coins at the pool's price" };
  const exact = poolSwapExactOut(pool, quote.mint, coins);
  if (!exact) return { skipped: "the pool holds too few coins" };
  if (exact.amountIn.gt(budget)) return { skipped: "the pot is too small to buy an exact number of coins within it" };
  return {
    venue: "pool",
    market: pool.address,
    coins,
    decimals: base.decimals,
    tokenProgram: base.program,
    taxed: base.transferFee !== null,
    instructions: async (destination) => {
      if (quote.mint.equals(WSOL_MINT)) {
        const s = await cpmmSolSwap(connection, { cpmm: cfg.cpmm, pool, amountOut: coins, maxAmountIn: budget })(ops, destination);
        return [...s.setup, ...s.swap, ...s.cleanup];
      }
      return [
        swapBaseOutputIx(cfg.cpmm, pool, {
          payer: ops, input: quote, output: base, inputAccount: getAssociatedTokenAddressSync(quote.mint, ops, false, quote.program), outputAccount: destination,
          amountOut: coins, maxAmountIn: budget,
        }),
      ];
    },
  };
}

/**
 * How to buy the coin with SOL, always in the coin's own graduated pool, for an exact number of coins so a burn knows
 * what to burn. A coin paired with SOL is bought there directly. A coin paired with another Quote Asset takes two steps
 * in the one transaction: the route source (Jupiter on mainnet) swaps the budget into the Quote Asset, in the wallet's
 * own account for it, and the pool then sells the coins for no more than the least the route delivers. The route
 * never buys a coin itself, so no coin is left unburned; the Quote Asset the swap delivers beyond what the pool took
 * stays in the wallet, outside the Ledger's revenue, and no sweep takes it. Null when there is no such way.
 */
export async function planSolBuy(
  { cfg, connection }: VenueContext, routes: SolRoutes | null, coin: CoinRef, ops: PublicKey, lamports: bigint, slippageBps: number,
): Promise<SolBuy | null> {
  const mint = new PublicKey(coin.mint);
  const budget = new BN(lamports.toString());
  const curve = await loadCurve(connection, new PublicKey(coin.pool));
  if (!curve || curve.status !== "graduated") return null;
  const market = await loadPool(connection, await graduationPoolAddress(connection, cfg.cpmm, curve));
  if (!market || !market.swapEnabled || market.chainTime < market.openTime) return null;
  const { base, quote } = poolSides(market, mint);
  const least = (coins: BN) => coins.muln(10_000 - slippageBps).divn(10_000);
  if (quote.mint.equals(WSOL_MINT)) {
    const bought = poolSwap(market, WSOL_MINT, budget).amountOut;
    if (bought.isZero()) return null;
    const amount = least(bought);
    const exact = poolSwapExactOut(market, WSOL_MINT, amount);
    if (!exact || exact.amountIn.gt(budget)) return null;
    return {
      amount,
      decimals: base.decimals,
      tokenProgram: base.program,
      build: cpmmSolSwap(connection, { cpmm: cfg.cpmm, pool: market, amountOut: amount, maxAmountIn: budget }),
    };
  }
  if (!routes || (await transferFeeBps(connection, quote.mint, quote.program)) > 0) return null;
  const route = await routes.swapIn({ mint: quote.mint, tokenProgram: quote.program }, budget, ops).catch(() => null);
  if (!route || route.minOut.isZero()) return null;
  const bought = poolSwap(market, quote.mint, route.minOut).amountOut;
  if (bought.isZero()) return null;
  const amount = least(bought);
  const exact = poolSwapExactOut(market, quote.mint, amount);
  if (!exact || exact.amountIn.gt(route.minOut)) return null;
  return {
    amount,
    decimals: base.decimals,
    tokenProgram: base.program,
    build: async (trader, destination) => {
      const s = await route.swap();
      const buy = swapBaseOutputIx(cfg.cpmm, market, {
        payer: trader, input: quote, output: base, inputAccount: routedQuoteAccount(trader, quote.mint, quote.program), outputAccount: destination,
        amountOut: amount, maxAmountIn: route.minOut,
      });
      return { ...s, swap: [...s.swap, buy], lookupTables: [cfg.lookupTable, ...s.lookupTables] };
    },
  };
}

/**
 * A sale of one slice of the coins `seller` holds, bounded to `maxReserveBps` of the coins the market holds against the
 * Quote Asset, with `slippageBps` under its quote as the limit. Nothing is sold while Raydium is moving the coin to its
 * pool, while the pool is paused or not open yet, or when the slice would sell for nothing.
 */
export async function planSale(
  { cfg, connection }: VenueContext, coin: CoinRef, seller: PublicKey, held: BN, limits: { maxReserveBps: number; slippageBps: number },
): Promise<PlannedSale | Skipped> {
  const mint = new PublicKey(coin.mint);
  const curve = await loadCurve(connection, new PublicKey(coin.pool));
  if (!curve) throw new Error(`launch ${coin.mint} has no curve account at ${coin.pool}`);
  const cap = (reserve: BN) => BN.min(held, reserve.muln(limits.maxReserveBps).divn(10_000));
  if (curve.status === "graduating") return { skipped: "the curve sold out and Raydium is moving the coin to its pool" };
  if (curve.status === "live") {
    const coins = BN.min(cap(curve.reserves.virtualBase.sub(curve.reserves.realBase)), curve.reserves.realBase);
    if (coins.isZero()) return { skipped: "the curve has sold nothing yet" };
    const t = quoteTrade(curve.reserves, curve.rates, "sell", coins, { quote: curve.quoteTransferFee, base: curve.baseTransferFee });
    if (t.amountOut.isZero()) return { skipped: "the slice would sell for nothing" };
    const instructions: TransactionInstruction[] = await tradeInstructions(connection, {
      program: cfg.launchlab, curve, trader: seller, side: "sell", amountIn: coins, minAmountOut: minAmountOut(t.amountOut, limits.slippageBps),
    });
    return { venue: "curve", market: curve.pool, coins, quoteOut: t.amountOut, quoteDecimals: curve.quoteDecimals, instructions };
  }
  const pool = await loadPool(connection, await graduationPoolAddress(connection, cfg.cpmm, curve));
  if (!pool) throw new Error(`launch ${coin.mint} is migrated but has no pool`);
  if (!pool.swapEnabled) return { skipped: "Raydium has paused trading in the pool" };
  if (pool.chainTime < pool.openTime) return { skipped: "the pool has not opened yet" };
  const { base, quote } = poolSides(pool, mint);
  const coins = cap(base.reserve);
  if (coins.isZero()) return { skipped: "the pool holds no coins" };
  const t = quotePoolTrade(pool, mint, "sell", coins);
  if (t.amountOut.isZero()) return { skipped: "the slice would sell for nothing" };
  const instructions = await poolTradeInstructions(connection, {
    cpmm: cfg.cpmm, pool, baseMint: mint, trader: seller, side: "sell", amountIn: coins, minAmountOut: minAmountOut(t.amountOut, limits.slippageBps),
  });
  return { venue: "pool", market: pool.address, coins, quoteOut: t.amountOut, quoteDecimals: quote.decimals, instructions };
}

/**
 * The program authorities that hold a coin: LaunchLab's owns the curve's vault, which after Graduation holds only a
 * Creator Lock's unclaimed coins, and CPMM's owns every pool's vaults.
 */
export function holderKinds(cfg: Config, coin: { pool: string; locked: boolean; graduated: boolean }): [string, HolderKind][] {
  return [
    [launchlabPdas(cfg.launchlab).authority.toBase58(), coin.locked && coin.graduated ? "lock" : "curve"],
    [cpmmPdas(programsFor(cfg.cluster).cpmm).authority.toBase58(), "pool"],
  ];
}

/** The coin's CPMM pool once Raydium has migrated its curve there; null while it still trades on the curve or waits. */
export function graduatedPool({ cfg, connection }: VenueContext, coin: CoinRef) {
  return cpmmPoolOf(connection, cfg, new PublicKey(coin.pool));
}

/** Whether Raydium has migrated the coin's curve, and what the operator is told while it has not. */
export async function graduate({ connection }: VenueContext, coin: CoinRef) {
  const curve = await loadCurve(connection, new PublicKey(coin.pool));
  return { graduated: curve?.status === "graduated", stuck: "Raydium has not migrated it. Only Raydium's crank can; contact Raydium." };
}
