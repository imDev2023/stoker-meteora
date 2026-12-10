// Quotes for a curve trade, a First Buy, a swap on the graduated pool and a liquidity addition, all in the figures
// that reach and leave the wallet: a taxed coin's transfer fee is already taken off what a buy delivers and off what a
// sell puts into the curve, so a slippage floor set from a quote is the one the program checks (the settled rule).
// The arithmetic is the SDKs'; nothing here reads a chain.
import BN from "bn.js";
import type { Mint } from "@solana/spl-token";
import { getQuoteFromInputAmount, SwapMode, TokenType, type PoolConfig, type VirtualPool } from "@meteora-ag/dynamic-bonding-curve-sdk";
import {
  CollectFeeMode, getAmountAFromLiquidityDelta, getFeeMode, getLiquidityDeltaFromAmountB, getSwapResultFromExactInput, getSwapResultFromExactOutput, isSwapEnabled,
  Rounding, TradeDirection,
  type PoolState,
} from "@meteora-ag/cp-amm-sdk";
import { TOKEN_2022_PROGRAM_ID } from "@solana/spl-token";
import type { PublicKey } from "@solana/web3.js";
import { minAmountOut, type Side } from "../curve";
import { grossForNet, withheldFee, type TransferFee } from "../transferFee";
import type { BuiltConfig } from "./config";
import { curveSwapMode } from "./instructions";
import { dbcClient } from "./programs";

export type CurveQuote = {
  side: Side;
  /**
   * What leaves the trader's account: everything offered, except on the buy that completes the curve, which takes only
   * what the curve has left (a partial fill). Fees are inside it on a buy.
   */
  amountIn: BN;
  /** What reaches the trader's account: coins after the coin's tax on a buy, the Quote Asset after fees on a sell. */
  amountOut: BN;
  /** `amountOut` less the slippage tolerance: the floor the program holds the trade to. */
  minimumAmountOut: BN;
  /** The fee the trade pays, in the Quote Asset, in its three parts: the platform's, Meteora's, and a referrer's. */
  fees: { trading: BN; protocol: BN; referral: BN };
  /**
   * What the two mints' own transfer fees withhold, already inside the two amounts above: on what leaves the wallet (a
   * taxed coin's tax on a sell) and on what is sent to it (the tax on a buy). Zero for a standard coin paired with SOL.
   */
  transferFees: { in: BN; out: BN };
  /** The curve's square-root price after the trade. */
  nextSqrtPrice: BN;
  /** Whether this trade sells the curve out, so that Graduation follows. */
  completes: boolean;
};

export type CurveTrade = {
  side: Side;
  /** The Quote Asset offered for a buy, the coins for a sell, as they leave the wallet. */
  amountIn: BN;
  slippageBps: number;
  /** The chain's time for a config activated by timestamp (every config of ours), its slot otherwise. */
  currentPoint: BN;
  hasReferral?: boolean;
  /** Only for a Token-2022 Quote Asset: its decoded mint and the epoch, for its own transfer fee. */
  quoteMint?: Mint;
  currentEpoch?: number;
};

/**
 * A trade on a curve, as `curveSwapIx` will send it. The coin's tax is the config's own (fixed for good, no cap), so a
 * taxed coin needs nothing more than its config.
 */
export function quoteCurveTrade(curve: VirtualPool, config: PoolConfig, t: CurveTrade): CurveQuote {
  const q = dbcClient().pool.swapQuote2({
    virtualPool: curve,
    config,
    swapBaseForQuote: t.side === "sell",
    swapMode: curveSwapMode(t.side),
    amountIn: t.amountIn,
    slippageBps: t.slippageBps,
    hasReferral: t.hasReferral ?? false,
    currentPoint: t.currentPoint,
    ...(t.quoteMint ? { quoteMint: t.quoteMint, currentEpoch: t.currentEpoch } : {}),
  });
  return curveQuote(t.side, q, config.migrationSqrtPrice);
}

/**
 * A First Buy: the buy a Creator makes in their own launch transaction, quoted against the curve as it will stand the
 * moment the launch creates it, from the config the coin launches on. Like any buy it is a partial fill, so a First Buy
 * of more than the whole curve takes the curve and no more.
 *
 * The config is one on chain, or one `buildConfig` made that is not on chain yet: a config of ours is made on first
 * use, and a Creator is quoted before that. The SDK works the stored config out of the parameters itself, as the
 * program will; `quoteTokenProgram` is the Quote Asset's, which the stored config records (SPL Token when left out).
 */
export function quoteFirstBuy(config: PoolConfig | BuiltConfig, t: Omit<CurveTrade, "side" | "hasReferral">, quoteTokenProgram?: PublicKey): CurveQuote {
  const shared = {
    swapBaseForQuote: false,
    amountIn: t.amountIn,
    slippageBps: t.slippageBps,
    currentPoint: t.currentPoint,
    ...(t.quoteMint ? { quoteMint: t.quoteMint, currentEpoch: t.currentEpoch } : {}),
  };
  if (!("params" in config)) return curveQuote("buy", getQuoteFromInputAmount({ ...shared, swapMode: curveSwapMode("buy"), config }), config.migrationSqrtPrice);
  const q = getQuoteFromInputAmount({
    ...shared,
    swapMode: curveSwapMode("buy"),
    config: config.params,
    quoteTokenFlag: quoteTokenProgram?.equals(TOKEN_2022_PROGRAM_ID) ? TokenType.Token2022 : TokenType.SPLToken,
    ...(config.transferFee ? { baseTransferFeeBasisPoints: config.transferFee.transferFeeBasisPoints } : {}),
  });
  return curveQuote("buy", q, new BN(config.curve.migrationSqrtPrice.toString()));
}

type SdkCurveQuote = ReturnType<typeof getQuoteFromInputAmount>;

function curveQuote(side: Side, q: SdkCurveQuote, migrationSqrtPrice: BN): CurveQuote {
  if (!q.minimumAmountOut) throw new Error("the SDK returned an exact-in quote without its floor");
  return {
    side,
    amountIn: q.includedTransferFeeAmountIn,
    amountOut: q.excludedTransferFeeAmountOut,
    minimumAmountOut: q.minimumAmountOut,
    fees: { trading: q.tradingFee, protocol: q.protocolFee, referral: q.referralFee },
    // The program's own figures are the amounts between its vaults and the mints' transfer fees: what it took in, and what it sent out.
    transferFees: { in: q.includedTransferFeeAmountIn.sub(q.includedFeeInputAmount), out: q.outputAmount.sub(q.excludedTransferFeeAmountOut) },
    nextSqrtPrice: q.nextSqrtPrice,
    completes: side === "buy" && q.nextSqrtPrice.gte(migrationSqrtPrice),
  };
}

/** A buy of an exact number of coins: what reaches the buyer's account, and the Quote Asset it takes, fees inside. */
export type ExactBuyQuote = { amountOut: BN; amountIn: BN };

/**
 * A buy of an exact number of coins on a curve, as `curveBuyExactOutIx` will send it: what a wallet of ours buys when
 * it must know beforehand how many coins arrive (a burn names its amount). Throws when the curve has fewer left.
 */
export function quoteCurveBuyExactOut(curve: VirtualPool, config: PoolConfig, t: { amountOut: BN; currentPoint: BN }): ExactBuyQuote {
  const q = dbcClient().pool.swapQuote2({
    virtualPool: curve, config, swapBaseForQuote: false, swapMode: SwapMode.ExactOut, amountOut: t.amountOut, slippageBps: 0, hasReferral: false, currentPoint: t.currentPoint,
  });
  return { amountOut: q.excludedTransferFeeAmountOut, amountIn: q.includedTransferFeeAmountIn };
}

export type PoolQuote = {
  side: Side;
  amountIn: BN;
  /** What reaches the trader's account, after the pool's fee and the coin's tax. */
  amountOut: BN;
  minimumAmountOut: BN;
  /** The pool's fee on this swap, every part of it; a pool of ours collects it in the Quote Asset. */
  fee: BN;
  /** The same in its parts: what the pool's positions can claim, what it adds to its own liquidity, Meteora's, and a referrer's. */
  fees: { claiming: BN; compounding: BN; protocol: BN; referral: BN };
  /**
   * What the coin's own tax withholds, already inside the two amounts above: on what leaves the wallet (a sell's coins,
   * withheld on the pool's vault) and on what is sent to it (a buy's coins, withheld on the wallet's account). Zero for
   * a standard coin.
   */
  transferFees: { in: BN; out: BN };
  nextSqrtPrice: BN;
};

export type PoolTrade = {
  side: Side;
  amountIn: BN;
  slippageBps: number;
  /** The chain's time, or its slot for a pool activated by slot. */
  currentPoint: BN;
  /** The coin's tax, for a Reward Launch or a Stoke Launch; null or absent for a standard coin. */
  baseTransferFee?: TransferFee | null;
  hasReferral?: boolean;
};

/** Whether a graduated pool takes swaps at this point of the chain's time: it is enabled, and past its activation. */
export const poolTakesSwaps = (pool: PoolState, currentPoint: BN) => isSwapEnabled(pool, currentPoint);

/** An exact-in swap on a graduated pool, as `poolSwapIx` will send it: the coin is token A, the Quote Asset token B. */
export function quotePoolSwap(pool: PoolState, t: PoolTrade): PoolQuote {
  if (t.amountIn.lten(0)) throw new Error("a swap needs an amount");
  if (!isSwapEnabled(pool, t.currentPoint)) throw new Error("the pool is not open for swaps");
  const tax = t.baseTransferFee ?? null;
  const selling = t.side === "sell";
  const direction = selling ? TradeDirection.AtoB : TradeDirection.BtoA;
  // A sell's coins pay the tax on their way into the pool; a buy's on their way out of it.
  const none = new BN(0);
  const withheldIn = selling ? withheldFee(t.amountIn, tax) : none;
  const r = getSwapResultFromExactInput(pool, t.amountIn.sub(withheldIn), getFeeMode(pool.collectFeeMode, direction, t.hasReferral ?? false), direction, t.currentPoint);
  const withheldOut = selling ? none : withheldFee(r.outputAmount, tax);
  const amountOut = r.outputAmount.sub(withheldOut);
  return {
    side: t.side,
    amountIn: t.amountIn,
    amountOut,
    minimumAmountOut: minAmountOut(amountOut, t.slippageBps),
    fee: r.claimingFee.add(r.compoundingFee).add(r.protocolFee).add(r.referralFee),
    fees: { claiming: r.claimingFee, compounding: r.compoundingFee, protocol: r.protocolFee, referral: r.referralFee },
    transferFees: { in: withheldIn, out: withheldOut },
    nextSqrtPrice: r.nextSqrtPrice,
  };
}

/**
 * A buy of an exact number of coins on a graduated pool, as `poolBuyExactOutIx` will send it. `amountOut` is what
 * reaches the buyer's account: a taxed coin's pool sends that much more, for the tax withheld on the way.
 */
export function quotePoolBuyExactOut(pool: PoolState, t: { amountOut: BN; currentPoint: BN; baseTransferFee?: TransferFee | null }): ExactBuyQuote {
  if (t.amountOut.lten(0)) throw new Error("a swap needs an amount");
  if (!isSwapEnabled(pool, t.currentPoint)) throw new Error("the pool is not open for swaps");
  const leavesPool = grossForNet(t.amountOut, t.baseTransferFee ?? null);
  const r = getSwapResultFromExactOutput(pool, leavesPool, getFeeMode(pool.collectFeeMode, TradeDirection.BtoA, false), TradeDirection.BtoA, t.currentPoint);
  return { amountOut: t.amountOut, amountIn: r.includedFeeInputAmount };
}

export type DepositQuote = {
  /** The liquidity the deposit buys: `add_liquidity`'s `liquidity_delta`, and what `permanent_lock_position` then locks. */
  liquidity: BN;
  /** The Quote Asset the addition takes. */
  quote: BN;
  /** The coins that must leave the wallet beside it, the coin's tax included. */
  base: BN;
};

/**
 * What an addition of `quoteAmount` of the Quote Asset to a graduated pool is at the pool's price: the liquidity, and
 * the coins it needs beside it. A Compounding pool (a taxed coin's) shares its reserves in proportion; any other pool
 * of ours is one position over the curve's price range.
 */
export function quoteDeposit(pool: PoolState, quoteAmount: BN, baseTransferFee: TransferFee | null = null): DepositQuote {
  if (pool.sqrtPrice.lte(pool.sqrtMinPrice)) throw new Error("the pool's price is at its lower bound: it takes no Quote Asset");
  const compounding = pool.collectFeeMode === CollectFeeMode.Compounding;
  const reserves = compounding ? ([pool.tokenAAmount, pool.tokenBAmount, pool.liquidity] as const) : ([undefined, undefined, undefined] as const);
  const liquidity = getLiquidityDeltaFromAmountB(quoteAmount, pool.sqrtMinPrice, pool.sqrtPrice, pool.collectFeeMode, reserves[1], reserves[2]);
  const coins = getAmountAFromLiquidityDelta(pool.sqrtPrice, pool.sqrtMaxPrice, liquidity, Rounding.Up, pool.collectFeeMode, reserves[0], reserves[2]);
  return { liquidity, quote: quoteAmount, base: grossForNet(new BN(coins), baseTransferFee) };
}
