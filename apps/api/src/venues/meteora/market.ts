// Where a coin on Meteora trades: its curve, a DBC pool, while the curve sells, and the DAMM v2 pool it graduates into
// after. One module for what a trader is quoted and handed there. Each quote is in the wallet's figures: what leaves
// the trader's account and what reaches it.
import { HTTPException } from "hono/http-exception";
import { ComputeBudgetProgram, PublicKey } from "@solana/web3.js";
import { createAssociatedTokenAccountIdempotentInstruction, getAssociatedTokenAddressSync, getMint, TOKEN_2022_PROGRAM_ID, TOKEN_PROGRAM_ID } from "@solana/spl-token";
import BN from "bn.js";
import { LAUNCH_SHAPE, rewardTaxFee, routedQuoteAccount, steppedTransaction, tradeAccounts, type PreparedTrade } from "@launchpad/chain";
import {
  curveFeeBps, curveSwapIx, graduatedPoolFeeBps, graduatedPoolKeys, graduationStep, meteoraPdas, poolSwapIx, poolTakesSwaps, quoteCurveTrade, quotePoolSwap,
  sqrtPriceToPrice,
  type CurveKeys,
} from "@launchpad/chain/meteora";
import type { HolderKind, TradeSide } from "@launchpad/contract";
import { quoteAssets } from "@launchpad/db";
import { eq } from "drizzle-orm";
import type { CoinRef, MarketQuote, ReferralPlan, RoutedBuy, TradeMarket, VenueContext } from "../venue";
import { chainTime, loadCurve, loadGraduatedPool, type ConfigAccount } from "./chain";

/**
 * Compute-unit limits. Devnet used 65,017 units for a curve buy, 44,908 for a sell and 34,477 to 43,342 for a swap on a
 * graduated pool (the spike); the Mac's local validator meters a curve buy at 98,926. The limit leaves room for over
 * forty more tries of the one address a trade derives on chain, at 1,500 units a try (`docs/agents/traps/chain.md`).
 */
const TRADE_COMPUTE_UNITS = 200_000;

/** A referral here pays nothing yet: the fees slice brings DBC's own referral account (ADR 0031). */
const noReferral = (referrer: PublicKey): ReferralPlan => ({
  referrer,
  rate: new BN(0),
  referral: { referrer: referrer.toBase58(), applies: false, bps: 0, fee: "0", reason: "This coin pays no referral fee yet." },
});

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
  amountIn: BN, swap: (accounts: { input: PublicKey; output: PublicKey }) => ReturnType<typeof curveSwapIx>,
): Promise<PreparedTrade> {
  const accounts = await tradeAccounts(connection, { ...keys, trader, side, amountIn });
  const [input, output] = side === "buy" ? [accounts.quote, accounts.base] : [accounts.base, accounts.quote];
  return steppedTransaction(connection, trader, [
    { step: "setup", instructions: [ComputeBudgetProgram.setComputeUnitLimit({ units: TRADE_COMPUTE_UNITS }), ...accounts.setup] },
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
  trade: (accounts: { input: PublicKey; output: PublicKey }) => ReturnType<typeof curveSwapIx>,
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
  const price = (sqrtPrice: BN) => sqrtPriceToPrice(sqrtPrice, LAUNCH_SHAPE.decimals, asset.decimals);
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
      referral: noReferral,
      price: (side, amount): MarketQuote => {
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
            transferFees: { quote: "0", base: "0" },
            transferFeeBps: { quote: 0, base: taxBps },
            priceBefore: price(state.sqrtPrice),
            priceAfter: price(q.nextSqrtPrice),
            completesCurve: false,
            referral: null,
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
    referral: noReferral,
    price: (side, amount): MarketQuote => {
      const q = quote(
        () => quoteCurveTrade(curve, config, { side, amountIn: amount, slippageBps: 0, currentPoint: now, ...(quoteMint ? { quoteMint: quoteMint[0], currentEpoch: quoteMint[1].epoch } : {}) }),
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
          referral: null,
        },
        // DBC holds a trade to the least that must reach the trader's account, a coin's tax already withheld: the
        // quote's own figure (proven on the local chain, `tests/backend/src/meteora-tracer.test.ts`).
        limitFrom: q.amountOut,
        // A buy is sent with what the trader offered, never with the lesser amount a completing buy is charged: it is
        // a partial fill, which takes only what the curve has left, and an amount cut to the quote could fall a raw
        // unit short of completing the curve. The wrapped SOL it does not use comes back when its account closes.
        prepare: (trader, _charged, min) =>
          prepared(ctx, keys, trader, side, amount, (a) =>
            curveSwapIx(keys, { trader, inputTokenAccount: a.input, outputTokenAccount: a.output, side, amountIn: amount, minimumAmountOut: min })),
      };
    },
    // Like any buy on the curve it is a partial fill, so one that completes the curve takes only what the curve has left.
    prepareRoutedBuy: (buy) =>
      routedBuy(ctx, keys, buy, (a) =>
        curveSwapIx(keys, { trader: buy.trader, inputTokenAccount: a.input, outputTokenAccount: a.output, side: "buy", amountIn: buy.quoteAmount, minimumAmountOut: buy.minAmountOut })),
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

/**
 * The program authorities that hold a coin: DBC's owns every curve's vault, and DAMM v2's every graduated pool's. A
 * Creator Lock's coins leave the curve for their own escrow at Graduation, which the lock's slice names.
 */
export function holderKinds(): [string, HolderKind][] {
  return [
    [meteoraPdas.dbc.poolAuthority.toBase58(), "curve"],
    [meteoraPdas.damm.poolAuthority.toBase58(), "pool"],
  ];
}

/** The coin's DAMM v2 pool once it has graduated; null while it still trades on its curve or waits to be moved. */
export async function graduatedPool({ connection }: VenueContext, coin: CoinRef): Promise<PublicKey | null> {
  const loaded = await loadCurve(connection, new PublicKey(coin.pool));
  if (!loaded || graduationStep(loaded.curve) !== "done") return null;
  return meteoraPdas.damm.pool(loaded.curve.poolState.baseMint, loaded.config.quoteMint);
}
