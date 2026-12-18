// Where a coin on Meteora trades: its curve, a DBC pool, while the curve sells, and the DAMM v2 pool it graduates into
// after. One module for what a trader is quoted and handed there. Each quote is in the wallet's figures: what leaves
// the trader's account and what reaches it.
import { HTTPException } from "hono/http-exception";
import { ComputeBudgetProgram, PublicKey, type TransactionInstruction } from "@solana/web3.js";
import { createAssociatedTokenAccountIdempotentInstruction, getAssociatedTokenAddressSync, getMint, TOKEN_2022_PROGRAM_ID, TOKEN_PROGRAM_ID } from "@solana/spl-token";
import BN from "bn.js";
import { minAmountOut, rewardTaxFee, routedQuoteAccount, steppedTransaction, tradeAccounts, transferFeeBps, WSOL_MINT, type PreparedTrade } from "@launchpad/chain";
import {
  curveBuyExactOutIx, curveCoinReserve, curveCoinsSold, curveFeeBps, curveSwapIx, graduatedPoolFeeBps, graduatedPoolKeys, graduationStep, meteoraPdas, poolBuyExactOutIx, poolSwapIx, poolTakesSwaps,
  quoteCurveBuyExactOut, quoteCurveTrade, quotePoolBuyExactOut, quotePoolSwap, sqrtPriceToPrice,
  type CurveKeys, type FeeSplit,
} from "@launchpad/chain/meteora";
import type { HolderKind, TradeSide } from "@launchpad/contract";
import { quoteAssets } from "@launchpad/db";
import { eq } from "drizzle-orm";
import type { Config } from "../../env";
import type { SolRoutes } from "../../solRoutes";
import type { CoinRef, ExactBuy, MarketQuote, PlannedSale, ReferralPlan, RoutedBuy, Skipped, SolBuy, TradeMarket, VenueContext } from "../venue";
import { chainTime, loadCurve, loadGraduatedPool, type ConfigAccount } from "./chain";
import { lockHolder } from "./creatorLock";

/**
 * Compute-unit limits. Devnet used 65,017 units for a curve buy, 44,908 for a sell and 34,477 to 43,342 for a swap on a
 * graduated pool (the spike); the Mac's local validator meters a curve buy at 98,926. The limit leaves room for over
 * forty more tries of the one address a trade derives on chain, at 1,500 units a try (`docs/agents/traps/chain.md`).
 */
const TRADE_COMPUTE_UNITS = 200_000;

/**
 * A referral on a curve (ADR 0031): DBC itself pays a referred trade's referrer, out of Meteora's own part of the fee,
 * into the referrer's account of the Quote Asset. The trader pays what an unreferred trade pays and the platform
 * collects the same; the rate is the program's, never a setting of ours (`REFERRAL_SHARE_BPS` is LaunchLab's alone).
 * `rate` is only a mark here that the trade names the referrer's account.
 */
const curveReferral = (fee: FeeSplit) => (referrer: PublicKey): ReferralPlan => ({
  referrer,
  rate: new BN(1),
  referral: { referrer: referrer.toBase58(), applies: true, bps: Math.floor(fee.referral), fee: "0", reason: null },
});

/** After Graduation no referral is paid, as on every venue: the referral is the curve's (`docs/features/referrals.md`). */
const noPoolReferral = (referrer: PublicKey): ReferralPlan => ({
  referrer,
  rate: new BN(0),
  referral: { referrer: referrer.toBase58(), applies: false, bps: 0, fee: "0", reason: "This coin trades in its pool now, which pays no referral fee." },
});

const refers = (referral: ReferralPlan | null) => Boolean(referral && !referral.rate.isZero());

/**
 * The referrer's account of the Quote Asset, which DBC pays the referral into, and what opens it when the referrer has
 * none: the trader does, as on LaunchLab (a referrer paid in SOL gets it wrapped there, theirs to unwrap).
 */
function referralAccount(keys: Pick<CurveKeys, "quoteMint" | "quoteTokenProgram">, trader: PublicKey, referrer: PublicKey) {
  const account = getAssociatedTokenAddressSync(keys.quoteMint, referrer, true, keys.quoteTokenProgram);
  return { account, open: createAssociatedTokenAccountIdempotentInstruction(trader, account, referrer, keys.quoteMint, keys.quoteTokenProgram) };
}

/** A coin's curve in the keys an instruction names, from the curve's own account. */
function curveKeys(pool: PublicKey, configAddress: PublicKey, config: ConfigAccount, baseMint: PublicKey, quoteTokenProgram: PublicKey): CurveKeys {
  return {
    pool, config: configAddress, baseMint, quoteMint: config.quoteMint,
    // DBC's token type 1 is Token-2022, a taxed coin's.
    baseTokenProgram: config.tokenType === 1 ? TOKEN_2022_PROGRAM_ID : TOKEN_PROGRAM_ID,
    quoteTokenProgram,
  };
}

/** A trade as the wallet signs it: the trader's accounts opened, the one swap, and what was opened for it closed. */
async function prepared(
  { connection }: VenueContext, keys: Pick<CurveKeys, "baseMint" | "baseTokenProgram" | "quoteMint" | "quoteTokenProgram">, trader: PublicKey, side: TradeSide,
  amountIn: BN, swap: (accounts: { input: PublicKey; output: PublicKey }) => ReturnType<typeof curveSwapIx>, opens: ReturnType<typeof curveSwapIx>[] = [],
): Promise<PreparedTrade> {
  const accounts = await tradeAccounts(connection, { ...keys, trader, side, amountIn });
  const [input, output] = side === "buy" ? [accounts.quote, accounts.base] : [accounts.base, accounts.quote];
  return steppedTransaction(connection, trader, [
    { step: "setup", instructions: [ComputeBudgetProgram.setComputeUnitLimit({ units: TRADE_COMPUTE_UNITS }), ...accounts.setup, ...opens] },
    { step: "trade", instructions: [swap({ input, output })] },
    { step: "cleanup", instructions: accounts.cleanup },
  ]);
}

/** What opening the trader's coin account and checking the swap's own accounts takes, beside the swap and the trade. */
const ROUTED_ACCOUNTS_COMPUTE_UNITS = 60_000;

/**
 * A buy paid with SOL for a coin paired with another asset, in one transaction: the swap of SOL into the Quote Asset,
 * delivered to the trader's own account for it, then the buy, which spends from that account no more than the least
 * the swap may deliver. Either both happen or nothing does; what the swap delivered beyond its least stays with the
 * trader as the Quote Asset, and Quote Asset they already held is never spent (`apps/api/src/solRoutes.ts`).
 */
async function routedBuy(
  { connection }: VenueContext, keys: Pick<CurveKeys, "baseMint" | "baseTokenProgram" | "quoteMint" | "quoteTokenProgram">, buy: RoutedBuy,
  trade: (accounts: { input: PublicKey; output: PublicKey }) => ReturnType<typeof curveSwapIx>, opens: ReturnType<typeof curveSwapIx>[] = [],
): Promise<PreparedTrade> {
  const coins = getAssociatedTokenAddressSync(keys.baseMint, buy.trader, false, keys.baseTokenProgram);
  const paidFrom = routedQuoteAccount(buy.trader, keys.quoteMint, keys.quoteTokenProgram);
  return steppedTransaction(
    connection,
    buy.trader,
    [
      {
        step: "setup",
        instructions: [
          ComputeBudgetProgram.setComputeUnitLimit({ units: buy.swap.computeUnits + TRADE_COMPUTE_UNITS + ROUTED_ACCOUNTS_COMPUTE_UNITS }),
          createAssociatedTokenAccountIdempotentInstruction(buy.trader, coins, buy.trader, keys.baseMint, keys.baseTokenProgram),
          ...opens,
          ...buy.swap.setup,
        ],
      },
      { step: "route", instructions: buy.swap.swap },
      { step: "trade", instructions: [trade({ input: paidFrom, output: coins })] },
      { step: "cleanup", instructions: buy.swap.cleanup },
    ],
    [...buy.lookupTables, ...buy.swap.lookupTables],
  );
}

/**
 * Where the coin trades now, for a trader, read from the chain rather than the index: its curve while the curve sells,
 * its DAMM v2 pool once it has graduated, and neither in the moment between, while the graduation watch moves it.
 */
export async function tradeMarket(ctx: VenueContext, coin: CoinRef): Promise<TradeMarket> {
  const { db, connection } = ctx;
  const pool = new PublicKey(coin.pool);
  const loaded = await loadCurve(connection, pool);
  if (!loaded) throw new Error(`launch ${coin.mint} has no curve account at ${coin.pool}`);
  const { curve, config, configAddress } = loaded;
  const baseMint = curve.poolState.baseMint;
  const [asset] = await db.select({ tokenProgram: quoteAssets.tokenProgram, decimals: quoteAssets.decimals }).from(quoteAssets).where(eq(quoteAssets.mint, config.quoteMint.toBase58())).limit(1);
  if (!asset) throw new Error(`launch ${coin.mint} is paired with ${config.quoteMint.toBase58()}, which is not in the Quote Registry`);
  const keys = curveKeys(pool, configAddress, config, baseMint, new PublicKey(asset.tokenProgram));
  const price = (sqrtPrice: BN) => sqrtPriceToPrice(sqrtPrice, config.tokenDecimal, asset.decimals);
  const taxBps = config.transferFeeFlag === 1 ? config.transferFeeBasisPoints : 0;
  const step = graduationStep(curve);
  // A Token-2022 Quote Asset's own mint goes into a curve quote with the epoch, so a transfer fee its issuer starts to
  // charge after the coin launched is allowed for rather than failing the trade's floor.
  const quoteMint = keys.quoteTokenProgram.equals(TOKEN_2022_PROGRAM_ID)
    ? await Promise.all([getMint(connection, keys.quoteMint, "confirmed", TOKEN_2022_PROGRAM_ID), connection.getEpochInfo("confirmed")])
    : null;

  if (step === "locker" || step === "migration")
    throw new HTTPException(409, { message: "This coin's curve has sold out and it is moving to its pool. Trading opens there within a minute." });

  const now = await chainTime(connection);

  if (step === "done") {
    const graduated = graduatedPoolKeys(keys);
    const state = await loadGraduatedPool(connection, graduated.pool);
    if (!state) throw new Error(`launch ${coin.mint} is graduated but has no pool at ${graduated.pool.toBase58()}`);
    if (!poolTakesSwaps(state, now)) throw new HTTPException(409, { message: "This coin's pool is not open for trading right now. Try again in a few seconds." });
    const fee = graduatedPoolFeeBps(config.migratedPoolFeeBps, state.poolFees.protocolFeePercent);
    return {
      quoteMint: keys.quoteMint,
      quoteTokenProgram: keys.quoteTokenProgram,
      referral: noPoolReferral,
      price: (side, amount, referral): MarketQuote => {
        const q = quote(() => quotePoolSwap(state, { side, amountIn: amount, slippageBps: 0, currentPoint: now, baseTransferFee: rewardTaxFee(taxBps) }), "pool");
        if (q.amountOut.isZero()) throw new HTTPException(400, { message: "amount is too small to trade" });
        return {
          priced: {
            venue: "pool",
            side,
            amountIn: q.amountIn.toString(),
            amountOut: q.amountOut.toString(),
            // Under the contract's names of today: `raydium` is the venue's own part of the fee, Meteora's here, and
            // `platform` what the pool's one locked position, the platform's, can claim.
            fees: { raydium: q.fees.protocol.add(q.fees.referral).toString(), platform: q.fees.claiming.add(q.fees.compounding).toString(), creator: "0" },
            feeBps: { raydium: fee.venue, platform: fee.platform, creator: 0 },
            // The coin's tax: withheld on the wallet's account from a buy's coins, on the pool's vault from a sell's.
            transferFees: { quote: "0", base: (side === "buy" ? q.transferFees.out : q.transferFees.in).toString() },
            transferFeeBps: { quote: 0, base: taxBps },
            priceBefore: price(state.sqrtPrice),
            priceAfter: price(q.nextSqrtPrice),
            completesCurve: false,
            referral: referral?.referral ?? null,
          },
          // DAMM v2 holds a swap to the least that must reach the trader's account, the quote's own figure.
          limitFrom: q.amountOut,
          prepare: (trader, amountIn, min) =>
            prepared(ctx, keys, trader, side, amountIn, (a) =>
              poolSwapIx(graduated, { trader, inputTokenAccount: a.input, outputTokenAccount: a.output, amountIn, minimumAmountOut: min })),
        };
      },
      prepareRoutedBuy: (buy) =>
        routedBuy(ctx, keys, buy, (a) =>
          poolSwapIx(graduated, { trader: buy.trader, inputTokenAccount: a.input, outputTokenAccount: a.output, amountIn: buy.quoteAmount, minimumAmountOut: buy.minAmountOut })),
    };
  }

  const fee = curveFeeBps(config.poolFees.baseFee.cliffFeeNumerator);
  return {
    quoteMint: keys.quoteMint,
    quoteTokenProgram: keys.quoteTokenProgram,
    referral: curveReferral(fee),
    price: (side, amount, referral): MarketQuote => {
      const referred = refers(referral);
      const q = quote(
        () =>
          quoteCurveTrade(curve, config, {
            side, amountIn: amount, slippageBps: 0, currentPoint: now, hasReferral: referred,
            ...(quoteMint ? { quoteMint: quoteMint[0], currentEpoch: quoteMint[1].epoch } : {}),
          }),
        "curve",
      );
      if (q.amountOut.isZero()) throw new HTTPException(400, { message: "amount is too small to trade" });
      const [quoteFee, baseFee] = side === "buy" ? [q.transferFees.in, q.transferFees.out] : [q.transferFees.out, q.transferFees.in];
      return {
        priced: {
          venue: "curve",
          side,
          // What the trade takes: all that was offered, except on the buy that completes the curve, which is charged
          // only for the coins the curve has left.
          amountIn: q.amountIn.toString(),
          amountOut: q.amountOut.toString(),
          fees: { raydium: q.fees.protocol.add(q.fees.referral).toString(), platform: q.fees.trading.toString(), creator: "0" },
          feeBps: { raydium: fee.venue, platform: fee.platform, creator: 0 },
          transferFees: { quote: quoteFee.toString(), base: baseFee.toString() },
          transferFeeBps: { quote: 0, base: taxBps },
          priceBefore: price(curve.poolState.sqrtPrice),
          priceAfter: price(q.nextSqrtPrice),
          completesCurve: q.completes,
          // What the referrer is paid is inside `fees.raydium`, the venue's part: it is Meteora's that gives it up.
          referral: referral ? { ...referral.referral, fee: q.fees.referral.toString() } : null,
        },
        // DBC holds a trade to the least that must reach the trader's account, a coin's tax already withheld: the
        // quote's own figure (proven on the local chain, `tests/backend/src/meteora-tracer.test.ts`).
        limitFrom: q.amountOut,
        // A buy is sent with what the trader offered, never with the lesser amount a completing buy is charged: it is
        // a partial fill, which takes only what the curve has left, and an amount cut to the quote could fall a raw
        // unit short of completing the curve. The wrapped SOL it does not use comes back when its account closes.
        prepare: (trader, _charged, min) => {
          const paid = referred ? referralAccount(keys, trader, referral!.referrer) : null;
          return prepared(
            ctx, keys, trader, side, amount,
            (a) => curveSwapIx(keys, { trader, inputTokenAccount: a.input, outputTokenAccount: a.output, side, amountIn: amount, minimumAmountOut: min, referralTokenAccount: paid?.account ?? null }),
            paid ? [paid.open] : [],
          );
        },
      };
    },
    // Like any buy on the curve it is a partial fill, so one that completes the curve takes only what the curve has
    // left; and like any buy on the curve it names its referrer's account, when it has one.
    prepareRoutedBuy: (buy) => {
      const paid = refers(buy.referral) ? referralAccount(keys, buy.trader, buy.referral!.referrer) : null;
      return routedBuy(
        ctx, keys, buy,
        (a) =>
          curveSwapIx(keys, {
            trader: buy.trader, inputTokenAccount: a.input, outputTokenAccount: a.output, side: "buy", amountIn: buy.quoteAmount, minimumAmountOut: buy.minAmountOut,
            referralTokenAccount: paid?.account ?? null,
          }),
        paid ? [paid.open] : [],
      );
    },
  };
}

/** A quote from the SDK's arithmetic, with its refusal of an amount the market cannot take turned into a trader's words. */
function quote<T>(work: () => T, where: "curve" | "pool"): T {
  try {
    return work();
  } catch (e) {
    console.warn(`a ${where} quote was refused`, e);
    throw new HTTPException(400, { message: `amount is more than the ${where} can trade` });
  }
}

const units = (n: number) => ComputeBudgetProgram.setComputeUnitLimit({ units: n });
/** What a buy or a sale by a wallet of ours may use, as a trader's: the exact-out swap costs what an exact-in one does. */
const limit = () => units(TRADE_COMPUTE_UNITS);

/** The coin's own market as a wallet of ours buys in it: its curve while the curve sells, its DAMM v2 pool after Graduation. */
type BuyingMarket = {
  venue: "curve" | "pool";
  /** The curve's or the pool's address. */
  market: PublicKey;
  keys: CurveKeys;
  /** The coin's decimals, as the config it launched on gave them. */
  decimals: number;
  /** The coin carries a tax, so a buy leaves a withheld share of it in the account it delivers into. */
  taxed: boolean;
  /**
   * What `budget` of the Quote Asset buys at the price now, less the slippage allowance, as an exact number of coins,
   * and the swap that delivers that number for no more than the budget or fails. A reason when the budget buys none.
   */
  buy: (budget: BN, slippageBps: number) => { coins: BN; swap: (a: { trader: PublicKey; input: PublicKey; output: PublicKey }) => TransactionInstruction } | Skipped;
};

/**
 * Where a wallet of ours buys an exact number of coins, read from the chain: on the curve before Graduation and in the
 * pool after. Both programs have an exact-out swap, which takes no more than the budget and delivers that number of
 * coins or fails. Skipped, with the reason, when the market cannot take a buy right now.
 */
async function buyingMarket({ db, connection }: VenueContext, coin: CoinRef): Promise<BuyingMarket | Skipped> {
  const pool = new PublicKey(coin.pool);
  const loaded = await loadCurve(connection, pool);
  if (!loaded) throw new Error(`launch ${coin.mint} has no curve account at ${coin.pool}`);
  const { curve, config, configAddress } = loaded;
  const step = graduationStep(curve);
  if (step === "locker" || step === "migration") return { skipped: "the curve sold out and the coin is moving to its pool" };
  const [asset] = await db.select({ tokenProgram: quoteAssets.tokenProgram }).from(quoteAssets).where(eq(quoteAssets.mint, config.quoteMint.toBase58())).limit(1);
  if (!asset) throw new Error(`launch ${coin.mint} is paired with ${config.quoteMint.toBase58()}, which is not in the Quote Registry`);
  const keys = curveKeys(pool, configAddress, config, curve.poolState.baseMint, new PublicKey(asset.tokenProgram));
  const taxBps = config.transferFeeFlag === 1 ? config.transferFeeBasisPoints : 0;
  const now = await chainTime(connection);
  const priced = <T>(work: () => T): T | null => {
    try {
      return work();
    } catch {
      return null;
    }
  };

  if (step === "selling") {
    return {
      venue: "curve", market: pool, keys, decimals: config.tokenDecimal, taxed: taxBps > 0,
      buy: (budget, slippageBps) => {
        const forBudget = priced(() => quoteCurveTrade(curve, config, { side: "buy", amountIn: budget, slippageBps: 0, currentPoint: now }));
        const coins = forBudget ? minAmountOut(forBudget.amountOut, slippageBps) : null;
        if (!coins || coins.isZero()) return { skipped: "the pot buys no coins at the curve's price" };
        const exact = priced(() => quoteCurveBuyExactOut(curve, config, { amountOut: coins, currentPoint: now }));
        if (!exact) return { skipped: "the curve has no coins left to sell" };
        if (exact.amountIn.gt(budget)) return { skipped: "the pot is too small to buy an exact number of coins within it" };
        return { coins, swap: (a) => curveBuyExactOutIx(keys, { trader: a.trader, inputTokenAccount: a.input, outputTokenAccount: a.output, amountOut: coins, maximumAmountIn: budget }) };
      },
    };
  }

  const graduated = graduatedPoolKeys(keys);
  const state = await loadGraduatedPool(connection, graduated.pool);
  if (!state) throw new Error(`launch ${coin.mint} is graduated but has no pool at ${graduated.pool.toBase58()}`);
  if (!poolTakesSwaps(state, now)) return { skipped: "the pool is not open for trading right now" };
  const tax = rewardTaxFee(taxBps);
  return {
    venue: "pool", market: graduated.pool, keys, decimals: config.tokenDecimal, taxed: taxBps > 0,
    buy: (budget, slippageBps) => {
      const forBudget = priced(() => quotePoolSwap(state, { side: "buy", amountIn: budget, slippageBps: 0, currentPoint: now, baseTransferFee: tax }));
      const coins = forBudget ? minAmountOut(forBudget.amountOut, slippageBps) : null;
      if (!coins || coins.isZero()) return { skipped: "the pot buys no coins at the pool's price" };
      const exact = priced(() => quotePoolBuyExactOut(state, { amountOut: coins, currentPoint: now, baseTransferFee: tax }));
      if (!exact) return { skipped: "the pool holds too few coins" };
      if (exact.amountIn.gt(budget)) return { skipped: "the pot is too small to buy an exact number of coins within it" };
      return { coins, swap: (a) => poolBuyExactOutIx(graduated, { trader: a.trader, inputTokenAccount: a.input, outputTokenAccount: a.output, amountOut: coins, maximumAmountIn: budget }) };
    },
  };
}

/**
 * A buy of an exact number of coins in the coin's own market, by a wallet of ours: what `budget` of the Quote Asset
 * buys at the current price, less the slippage allowance, on the curve before Graduation and in the pool after.
 * Skipped, with the reason, when the market cannot take a buy right now.
 */
export async function planExactBuy(ctx: VenueContext, coin: CoinRef, buyer: PublicKey, budget: BN, slippageBps: number): Promise<ExactBuy | Skipped> {
  const market = await buyingMarket(ctx, coin);
  if ("skipped" in market) return market;
  const bought = market.buy(budget, slippageBps);
  if ("skipped" in bought) return bought;
  return {
    venue: market.venue, market: market.market, coins: bought.coins, decimals: market.decimals, tokenProgram: market.keys.baseTokenProgram, taxed: market.taxed,
    instructions: async (destination) => {
      // The Quote Asset comes from the wallet's own account of it, SOL through a wrapped-SOL account that lives inside
      // the transaction and is funded with the whole budget: closing it hands back what the buy did not take.
      const a = await tradeAccounts(ctx.connection, { ...market.keys, trader: buyer, side: "buy", amountIn: budget, baseAccount: destination });
      return [limit(), ...a.setup, bought.swap({ trader: buyer, input: a.quote, output: destination }), ...a.cleanup];
    },
  };
}

/** What a buy with SOL does beside its route's swap and its own: the coin account it delivers into, and what its caller does with the coins. */
const SOL_BUY_ACCOUNTS_COMPUTE_UNITS = 60_000;

/**
 * How the Burn and the Flywheel buy a coin with SOL (stoker-meteora #17): in the coin's own market, its curve before
 * Graduation and its DAMM v2 pool after, for an exact number of coins, so a burn knows what to burn. A coin paired with
 * SOL is bought there directly, the SOL through a wrapped-SOL account that lives inside the transaction. A coin paired
 * with another Quote Asset takes two steps in the one transaction: the route source (Jupiter on mainnet, the named DAMM
 * v2 pools on a local chain) swaps the whole budget into the Quote Asset, in the wallet's own account of it, and the
 * coin's market then sells the coins for no more than the least the route delivers. The route never buys a coin itself;
 * the Quote Asset it delivers beyond what the buy took stays in the wallet, outside the Ledger, and no sweep takes it.
 * A reason in words when there is no such way right now.
 */
export async function planSolBuy(ctx: VenueContext, routes: SolRoutes | null, coin: CoinRef, buyer: PublicKey, lamports: bigint, slippageBps: number): Promise<SolBuy | Skipped> {
  const { cfg, connection } = ctx;
  const market = await buyingMarket(ctx, coin);
  if ("skipped" in market) return market;
  const { keys } = market;
  const budget = new BN(lamports.toString());
  const sized = { decimals: market.decimals, tokenProgram: keys.baseTokenProgram };
  if (keys.quoteMint.equals(WSOL_MINT)) {
    const bought = market.buy(budget, slippageBps);
    if ("skipped" in bought) return bought;
    return {
      amount: bought.coins, ...sized,
      build: async (trader, destination) => {
        const a = await tradeAccounts(connection, { ...keys, trader, side: "buy", amountIn: budget, baseAccount: destination });
        return {
          setup: [units(TRADE_COMPUTE_UNITS + SOL_BUY_ACCOUNTS_COMPUTE_UNITS), ...a.setup], swap: [bought.swap({ trader, input: a.quote, output: destination })], cleanup: a.cleanup,
          lookupTables: [], computeUnits: TRADE_COMPUTE_UNITS,
        };
      },
    };
  }
  if (!routes) return { skipped: "it is paired with another Quote Asset, and this deployment has no SOL route source" };
  if ((await transferFeeBps(connection, keys.quoteMint, keys.quoteTokenProgram)) > 0)
    return { skipped: "its Quote Asset charges a fee on every transfer, so a SOL route cannot pay for the buy" };
  const route = await routes.swapIn({ mint: keys.quoteMint, tokenProgram: keys.quoteTokenProgram }, budget, buyer).catch((e: unknown) => {
    console.error("SOL route source failed", e);
    return null;
  });
  if (!route || route.minOut.isZero()) return { skipped: "there is no SOL route to its Quote Asset right now" };
  // The buy spends no more than the least the route may deliver, so it never waits on what the route might add.
  const bought = market.buy(route.minOut, slippageBps);
  if ("skipped" in bought) return bought;
  return {
    amount: bought.coins, ...sized,
    build: async (trader, destination) => {
      const s = await route.swap();
      const buy = bought.swap({ trader, input: routedQuoteAccount(trader, keys.quoteMint, keys.quoteTokenProgram), output: destination });
      return {
        ...s, setup: [units(s.computeUnits + TRADE_COMPUTE_UNITS + SOL_BUY_ACCOUNTS_COMPUTE_UNITS), ...s.setup], swap: [...s.swap, buy],
        // Our own shared accounts are in the Platform Lookup Table; the swap brings any tables its route needs.
        lookupTables: [cfg.lookupTable, ...s.lookupTables], computeUnits: s.computeUnits + TRADE_COMPUTE_UNITS,
      };
    },
  };
}

const big = (v: BN) => BigInt(v.toString());

/**
 * A sale of one slice of the coins `seller` holds, a wallet of ours (a Reward Sale): on the coin's curve while it
 * sells, in its DAMM v2 pool once it has graduated. The slice is bounded to `maxReserveBps` of the coins the market
 * holds against the Quote Asset: the coin side of the curve's constant product at its price (`curveCoinReserve`), which
 * is what the same bound measured on LaunchLab's curve, and the pool's own coin reserve after Graduation. A curve also
 * takes back no more than it has sold. The limit is `slippageBps` under the quote, on what reaches the wallet. Nothing
 * is sold between the curve's last buy and the pool's opening, or when the slice would sell for nothing.
 */
export async function planSale(
  { db, connection }: VenueContext, coin: CoinRef, seller: PublicKey, held: BN, limits: { maxReserveBps: number; slippageBps: number },
): Promise<PlannedSale | Skipped> {
  const pool = new PublicKey(coin.pool);
  const loaded = await loadCurve(connection, pool);
  if (!loaded) throw new Error(`launch ${coin.mint} has no curve account at ${coin.pool}`);
  const { curve, config, configAddress } = loaded;
  const [asset] = await db.select({ tokenProgram: quoteAssets.tokenProgram, decimals: quoteAssets.decimals }).from(quoteAssets).where(eq(quoteAssets.mint, config.quoteMint.toBase58())).limit(1);
  if (!asset) throw new Error(`launch ${coin.mint} is paired with ${config.quoteMint.toBase58()}, which is not in the Quote Registry`);
  const keys = curveKeys(pool, configAddress, config, curve.poolState.baseMint, new PublicKey(asset.tokenProgram));
  const taxBps = config.transferFeeFlag === 1 ? config.transferFeeBasisPoints : 0;
  const cap = (reserve: BN) => BN.min(held, reserve.muln(limits.maxReserveBps).divn(10_000));
  const step = graduationStep(curve);
  if (step === "locker" || step === "migration") return { skipped: "the curve sold out and the coin is moving to its pool" };
  const now = await chainTime(connection);
  /** The sale as the wallet sends it: its accounts opened, the one swap, and what was opened for it closed. */
  const built = async (coins: BN, swap: (accounts: { input: PublicKey; output: PublicKey }) => TransactionInstruction) => {
    const accounts = await tradeAccounts(connection, { ...keys, trader: seller, side: "sell", amountIn: coins });
    return [limit(), ...accounts.setup, swap({ input: accounts.base, output: accounts.quote }), ...accounts.cleanup];
  };

  if (step === "done") {
    const graduated = graduatedPoolKeys(keys);
    const state = await loadGraduatedPool(connection, graduated.pool);
    if (!state) throw new Error(`launch ${coin.mint} is graduated but has no pool at ${graduated.pool.toBase58()}`);
    if (!poolTakesSwaps(state, now)) return { skipped: "the pool is not open for trading" };
    // The pool's own count of its coins: a taxed coin's vault also holds withheld tax, which is no reserve.
    const coins = cap(state.tokenAAmount);
    if (coins.isZero()) return { skipped: "the pool holds no coins" };
    const q = quotePoolSwap(state, { side: "sell", amountIn: coins, slippageBps: limits.slippageBps, currentPoint: now, baseTransferFee: rewardTaxFee(taxBps) });
    if (q.amountOut.isZero()) return { skipped: "the slice would sell for nothing" };
    const instructions = await built(coins, (a) =>
      poolSwapIx(graduated, { trader: seller, inputTokenAccount: a.input, outputTokenAccount: a.output, amountIn: coins, minimumAmountOut: q.minimumAmountOut }));
    return { venue: "pool", market: graduated.pool, coins, quoteOut: q.amountOut, quoteDecimals: asset.decimals, instructions };
  }

  // A config of ours is one liquidity from its start price up (`readLaunchConfig` holds every registered config to it).
  const shape = { sqrtStartPrice: big(config.sqrtStartPrice), liquidity: big(config.curve[0]!.liquidity) };
  const sqrtPrice = curve.poolState.sqrtPrice;
  const coins = BN.min(cap(curveCoinReserve(shape, sqrtPrice)), curveCoinsSold(shape, sqrtPrice));
  if (coins.isZero()) return { skipped: "the curve has sold nothing yet" };
  const q = quoteCurveTrade(curve, config, { side: "sell", amountIn: coins, slippageBps: limits.slippageBps, currentPoint: now });
  if (q.amountOut.isZero()) return { skipped: "the slice would sell for nothing" };
  const instructions = await built(coins, (a) =>
    curveSwapIx(keys, { trader: seller, inputTokenAccount: a.input, outputTokenAccount: a.output, side: "sell", amountIn: coins, minimumAmountOut: q.minimumAmountOut }));
  return { venue: "curve", market: pool, coins, quoteOut: q.amountOut, quoteDecimals: asset.decimals, instructions };
}

/**
 * The program authorities that hold a coin: DBC's owns every curve's vault, where a Creator Lock's coins wait with the
 * rest until Graduation, and DAMM v2's every graduated pool's. At Graduation a lock's coins leave the curve for the
 * coin's own escrow in the Locker.
 */
export function holderKinds(_cfg: Config, coin: { pool: string; locked: boolean }): [string, HolderKind][] {
  return [
    [meteoraPdas.dbc.poolAuthority.toBase58(), "curve"],
    [meteoraPdas.damm.poolAuthority.toBase58(), "pool"],
    ...(coin.locked ? [[lockHolder(coin), "lock"] as [string, HolderKind]] : []),
  ];
}

/** The coin's DAMM v2 pool once it has graduated; null while it still trades on its curve or waits to be moved. */
export async function graduatedPool({ connection }: VenueContext, coin: CoinRef): Promise<PublicKey | null> {
  const loaded = await loadCurve(connection, new PublicKey(coin.pool));
  if (!loaded || graduationStep(loaded.curve) !== "done") return null;
  return meteoraPdas.damm.pool(loaded.curve.poolState.baseMint, loaded.config.quoteMint);
}
