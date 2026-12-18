// An addition to a graduated coin's one locked position (ADR 0031), planned from the pool as it stands: the swap that
// brings in the side the addition lacks, the pool as that swap leaves it, and the deposit of what is then on hand, which
// `permanent_lock_position` locks in the same transaction. Two plans, by what the addition starts from:
// - the Quote Asset (a Creator Earnings Destination of `liquidity`, a budget of the Burn or the Flywheel): it buys the coin;
// - the coin (a Reward Launch's Reward Liquidity, a Stoke Launch's whole tax): it sells part of the coins kept.
// Either way about half goes each way, the swap is held to `LIQUIDITY_BUY_SLIPPAGE_BPS` of its price at planning, and
// the deposit is sized `LIQUIDITY_DEPOSIT_SLACK_BPS` short of what is on hand, so a pool that moved a little since the
// plan does not fail it. The arithmetic is the SDK's, so a plan says to the unit what its transaction does to the pool
// it was made from; nothing here reads a chain. `decodeLockedAddition` reads a landed one back from the program's events.
import BN from "bn.js";
import bs58 from "bs58";
import { PublicKey } from "@solana/web3.js";
import {
  CollectFeeMode, getAmountAFromLiquidityDelta, getAmountBFromLiquidityDelta, getFeeMode, getLiquidityDeltaFromAmountA, getLiquidityDeltaFromAmountB,
  getNextSqrtPriceForCompoundingLiquidity, getSwapResultFromExactInput, getSwapResultFromExactOutput, isSwapEnabled, Rounding, TradeDirection,
  type FeeMode, type PoolState, type SwapResult2,
} from "@meteora-ag/cp-amm-sdk";
import type { RawTransaction } from "../transaction";
import { grossForNet, withheldFee, type TransferFee } from "../transferFee";
import { accountPositions, decodeEvent, decodeIx, EVENT_IX_TAG } from "./decode";
import { dammProgram, METEORA } from "./programs";

/** How much more than its price at planning an addition's swap may cost before the transaction fails, in basis points. */
export const LIQUIDITY_BUY_SLIPPAGE_BPS = 100;

/**
 * The slack a deposit is sized with, in basis points. The pool can move between the plan and the transaction, and a
 * deposit of a fixed amount of liquidity then takes a little more of one side and less of the other. So the deposit is
 * sized to use all but this share of what is on hand. What it leaves stays in the rule's own accounts and goes into the
 * coin's next addition.
 */
export const LIQUIDITY_DEPOSIT_SLACK_BPS = 100;

const BPS = new BN(10_000);
const ZERO = new BN(0);
const ceilDiv = (a: BN, b: BN) => a.add(b).subn(1).div(b);
/** `amount` with `bps` basis points of itself added, rounded up. */
const withAllowance = (amount: BN, bps: number) => amount.add(ceilDiv(amount.muln(bps), BPS));
/** `amount` less `bps` basis points of itself, rounded down. */
const lessAllowance = (amount: BN, bps: number) => amount.muln(10_000 - bps).div(BPS);

/** The SDK's arithmetic refuses an amount a pool cannot take by throwing; a plan treats that as "not this amount". */
function attempt<T>(work: () => T): T | null {
  try {
    return work();
  } catch {
    return null;
  }
}

/**
 * The pool as the next instruction of the same transaction finds it after a swap. A pool of a standard coin is one
 * position over a price range, so the swap moves its price and nothing else a deposit reads. A Compounding pool (a
 * taxed coin's) shares its two reserves in proportion: what arrived, fee apart, joins the one, and what was paid out
 * with every fee beside it leaves the other, except the part of the fee the pool adds to its own liquidity.
 */
export function poolAfterSwap(pool: PoolState, swap: SwapResult2, direction: TradeDirection, feeMode: FeeMode): PoolState {
  if (pool.collectFeeMode !== CollectFeeMode.Compounding) return { ...pool, sqrtPrice: new BN(swap.nextSqrtPrice) };
  const fees = swap.claimingFee.add(swap.compoundingFee).add(swap.protocolFee).add(swap.referralFee);
  const leaves = feeMode.feesOnInput ? swap.outputAmount : swap.outputAmount.add(fees);
  const selling = direction === TradeDirection.AtoB;
  const tokenAAmount = selling ? pool.tokenAAmount.add(swap.excludedFeeInputAmount) : pool.tokenAAmount.sub(leaves);
  const tokenBAmount = (selling ? pool.tokenBAmount.sub(leaves) : pool.tokenBAmount.add(swap.excludedFeeInputAmount)).add(swap.compoundingFee);
  return { ...pool, tokenAAmount, tokenBAmount, sqrtPrice: new BN(getNextSqrtPriceForCompoundingLiquidity(tokenAAmount, tokenBAmount)) };
}

/** A Compounding pool's reserves and liquidity, which its deposits are shares of; nothing for a pool that is one position over a range. */
const shares = (pool: PoolState) =>
  pool.collectFeeMode === CollectFeeMode.Compounding
    ? { a: pool.tokenAAmount, b: pool.tokenBAmount, liquidity: pool.liquidity }
    : { a: undefined, b: undefined, liquidity: undefined };

/** The most liquidity a deposit can buy with `coins` leaving an account: the coin's tax never reaches the pool. */
function liquidityBackedByCoins(pool: PoolState, coins: BN, tax: TransferFee | null): BN {
  const arriving = coins.sub(withheldFee(coins, tax));
  if (arriving.lten(0)) return ZERO;
  const s = shares(pool);
  return new BN(getLiquidityDeltaFromAmountA(arriving, pool.sqrtPrice, pool.sqrtMaxPrice, pool.collectFeeMode, s.a, s.liquidity));
}

/** The most liquidity a deposit can buy with `quote` of the Quote Asset. */
function liquidityBackedByQuote(pool: PoolState, quote: BN): BN {
  if (quote.lten(0)) return ZERO;
  const s = shares(pool);
  return new BN(getLiquidityDeltaFromAmountB(quote, pool.sqrtMinPrice, pool.sqrtPrice, pool.collectFeeMode, s.b, s.liquidity));
}

/** One side of an addition's deposit. */
export type DepositSide = {
  /** What the pool gains. */
  added: BN;
  /** What leaves the depositor's account: `added`, plus the coin's tax on top. */
  transfer: BN;
  /** The most the deposit may take from the account before it fails: `add_liquidity`'s threshold. */
  maximum: BN;
};

/** What `add_liquidity` takes for `liquidity` from a pool as it stands: each side rounded up, as the program rounds. */
function depositOf(pool: PoolState, liquidity: BN, tax: TransferFee | null) {
  const s = shares(pool);
  const coins = new BN(getAmountAFromLiquidityDelta(pool.sqrtPrice, pool.sqrtMaxPrice, liquidity, Rounding.Up, pool.collectFeeMode, s.a, s.liquidity));
  const quote = new BN(getAmountBFromLiquidityDelta(pool.sqrtMinPrice, pool.sqrtPrice, liquidity, Rounding.Up, pool.collectFeeMode, s.b, s.liquidity));
  return { coins: { added: coins, transfer: grossForNet(coins, tax) }, quote: { added: quote, transfer: quote } };
}

/**
 * Whether a pool can be planned against at all: it takes swaps now, has liquidity, and its price sits inside its range,
 * so a deposit takes some of both sides.
 */
const plannable = (pool: PoolState, currentPoint: BN) =>
  isSwapEnabled(pool, currentPoint) && !pool.liquidity.isZero() && pool.sqrtPrice.gt(pool.sqrtMinPrice) && pool.sqrtPrice.lt(pool.sqrtMaxPrice);

/** What both plans share: the liquidity the deposit adds and the lock then locks, and the deposit's two sides. */
type Deposit = { liquidity: BN; coins: DepositSide; quote: DepositSide };

/** An addition paid for in the Quote Asset. */
export type AdditionWithQuote = Deposit & {
  /**
   * The buy: exactly `coins` reach the buyer's account for `amountIn` of the Quote Asset at the pool as planned, and
   * for no more than `maxAmountIn`. Null when the coins already on hand need all the Quote Asset there is to pair them.
   */
  buy: { coins: BN; amountIn: BN; maxAmountIn: BN } | null;
  /** The most Quote Asset the transaction can take: the buy's limit plus the deposit's. Never above the amount planned with. */
  budget: BN;
  /** The pool as the deposit finds it. */
  after: PoolState;
};

export type QuoteAdditionRequest = {
  /** The most Quote Asset the addition may use, raw units. */
  amount: BN;
  /** Coins already on hand from earlier additions, in the account the buy delivers into. */
  held: BN;
  /** The chain's time, or its slot for a pool activated by slot. */
  currentPoint: BN;
  /** The coin's tax, for a Reward Launch or a Stoke Launch; null for a standard coin. */
  tax: TransferFee | null;
};

/**
 * Plans an addition that may use at most `amount` of the Quote Asset, with `held` coins on hand. It buys as many coins
 * as leave enough Quote Asset to pair all the coins then on hand, less the slack: about half of the amount each way.
 * Null when the pool cannot be planned against or the amount adds no liquidity at all.
 */
export function planAdditionWithQuote(pool: PoolState, r: QuoteAdditionRequest): AdditionWithQuote | null {
  if (r.amount.lten(0) || !plannable(pool, r.currentPoint)) return null;
  const direction = TradeDirection.BtoA;
  const feeMode = getFeeMode(pool.collectFeeMode, direction, false);
  const tried = (coins: BN) => {
    // A taxed coin's pool sends that much more, for the tax withheld on the way to the buyer's account.
    const swap = coins.isZero() ? null : attempt(() => getSwapResultFromExactOutput(pool, grossForNet(coins, r.tax), feeMode, direction, r.currentPoint));
    if (!coins.isZero() && !swap) return null;
    const amountIn = swap ? new BN(swap.includedFeeInputAmount) : ZERO;
    const maxAmountIn = withAllowance(amountIn, LIQUIDITY_BUY_SLIPPAGE_BPS);
    if (maxAmountIn.gt(r.amount)) return null;
    const after = swap ? poolAfterSwap(pool, swap, direction, feeMode) : pool;
    const onHand = r.held.add(coins);
    const byCoins = liquidityBackedByCoins(after, lessAllowance(onHand, LIQUIDITY_DEPOSIT_SLACK_BPS), r.tax);
    // The deposit's limit on the Quote Asset is its planned amount with the slack on top, and must fit what the buy leaves.
    const byQuote = liquidityBackedByQuote(after, r.amount.sub(maxAmountIn).mul(BPS).divn(10_000 + LIQUIDITY_DEPOSIT_SLACK_BPS));
    return { amountIn, maxAmountIn, after, onHand, byCoins, byQuote };
  };
  // The more coins the buy takes, the more liquidity they back and the less Quote Asset is left to pair them with, so
  // the most coins that can still be paired is found by bisection, between none and what the whole amount would buy.
  const all = attempt(() => getSwapResultFromExactInput(pool, r.amount, feeMode, direction, r.currentPoint));
  let low = ZERO;
  let high = all ? all.outputAmount.sub(withheldFee(all.outputAmount, r.tax)) : ZERO;
  while (low.lt(high)) {
    const middle = low.add(high).addn(1).divn(2);
    const a = tried(middle);
    if (a && a.byCoins.lte(a.byQuote)) low = middle;
    else high = middle.subn(1);
  }
  const chosen = tried(low);
  if (!chosen) return null;
  const liquidity = BN.min(chosen.byCoins, chosen.byQuote);
  if (liquidity.isZero()) return null;
  const deposit = depositOf(chosen.after, liquidity, r.tax);
  if (deposit.coins.added.isZero() || deposit.quote.added.isZero()) return null;
  const quoteMaximum = withAllowance(deposit.quote.transfer, LIQUIDITY_DEPOSIT_SLACK_BPS);
  return {
    buy: low.isZero() ? null : { coins: low, amountIn: chosen.amountIn, maxAmountIn: chosen.maxAmountIn },
    liquidity,
    // The deposit may take every coin on hand: the slack it was sized with is what a moved pool can use up.
    coins: { ...deposit.coins, maximum: chosen.onHand },
    quote: { ...deposit.quote, maximum: quoteMaximum },
    budget: chosen.maxAmountIn.add(quoteMaximum),
    after: chosen.after,
  };
}

/** An addition of coins kept for the pool: a Reward Liquidity share, or a Stoke Launch's whole tax. */
export type AdditionWithCoins = Deposit & {
  /**
   * The sale: exactly `coins` leave the coin account, the coin's tax among them, for `amountOut` of the Quote Asset at
   * the pool as planned and for at least `minAmountOut`. Null when the Quote Asset on hand already pairs every coin.
   */
  sale: { coins: BN; amountOut: BN; minAmountOut: BN } | null;
  /** The pool as the deposit finds it. */
  after: PoolState;
};

export type CoinAdditionRequest = {
  /** The coins kept, in the account the sale and the deposit both draw on. */
  coins: BN;
  /** Quote Asset already on hand from earlier additions, in the account the sale delivers into. */
  quote: BN;
  currentPoint: BN;
  tax: TransferFee | null;
};

/**
 * Plans an addition from `coins` kept and `quote` an earlier addition left. It sells as many coins as leave enough to
 * pair the Quote Asset then on hand, less the slack: about half each way. The deposit may take everything in the two
 * accounts, which hold nothing but what is kept for the pool; what it leaves (the slack, and a sale that brought in more
 * than its least) stays there for the next addition. Null when the pool cannot be planned against or the coins add no
 * liquidity at all.
 */
export function planAdditionWithCoins(pool: PoolState, r: CoinAdditionRequest): AdditionWithCoins | null {
  if (r.coins.lten(0) || !plannable(pool, r.currentPoint)) return null;
  const direction = TradeDirection.AtoB;
  const feeMode = getFeeMode(pool.collectFeeMode, direction, false);
  const tried = (sold: BN) => {
    // The coins pay their tax on the way into the pool: it is withheld on the pool's vault and never joins its reserve.
    const arriving = sold.sub(withheldFee(sold, r.tax));
    const swap = sold.isZero() ? null : attempt(() => getSwapResultFromExactInput(pool, arriving, feeMode, direction, r.currentPoint));
    if (!sold.isZero() && (!swap || swap.outputAmount.isZero())) return null;
    const amountOut = swap ? new BN(swap.outputAmount) : ZERO;
    const minAmountOut = lessAllowance(amountOut, LIQUIDITY_BUY_SLIPPAGE_BPS);
    const after = swap ? poolAfterSwap(pool, swap, direction, feeMode) : pool;
    const coinsLeft = r.coins.sub(sold);
    const quoteOnHand = r.quote.add(minAmountOut);
    const byCoins = liquidityBackedByCoins(after, lessAllowance(coinsLeft, LIQUIDITY_DEPOSIT_SLACK_BPS), r.tax);
    const byQuote = liquidityBackedByQuote(after, quoteOnHand.mul(BPS).divn(10_000 + LIQUIDITY_DEPOSIT_SLACK_BPS));
    return { amountOut, minAmountOut, after, coinsLeft, quoteOnHand, byCoins, byQuote };
  };
  // The more coins the sale takes, the more Quote Asset there is to pair and the fewer coins to pair it with, so the
  // most that can still be paired is found by bisection, between selling none and selling them all.
  let low = ZERO;
  let high = r.coins;
  while (low.lt(high)) {
    const middle = low.add(high).addn(1).divn(2);
    const a = tried(middle);
    if (a && a.byQuote.lte(a.byCoins)) low = middle;
    else high = middle.subn(1);
  }
  const chosen = tried(low);
  if (!chosen) return null;
  const liquidity = BN.min(chosen.byCoins, chosen.byQuote);
  if (liquidity.isZero()) return null;
  const deposit = depositOf(chosen.after, liquidity, r.tax);
  if (deposit.coins.added.isZero() || deposit.quote.added.isZero()) return null;
  return {
    sale: low.isZero() ? null : { coins: low, amountOut: chosen.amountOut, minAmountOut: chosen.minAmountOut },
    liquidity,
    coins: { ...deposit.coins, maximum: chosen.coinsLeft },
    quote: { ...deposit.quote, maximum: chosen.quoteOnHand },
    after: chosen.after,
  };
}

/** A landed addition to a locked position, read back from its transaction; raw units. */
export type LockedAddition = {
  pool: PublicKey;
  /** The position the addition joined, and the mint of the NFT it belongs to. */
  position: PublicKey;
  positionNftMint: PublicKey;
  /** The pool's token A, the coin of a pool a curve graduated into, and its token B, the Quote Asset. */
  baseMint: PublicKey;
  quoteMint: PublicKey;
  /** Coins a buy before the deposit delivered to the buyer's account, the coin's tax already off them; zero without a buy. */
  coinsBought: BN;
  /** What that buy took of the Quote Asset. */
  quotePaid: BN;
  /** Coins a sale before the deposit took from the seller's account, the coin's tax among them; zero without a sale. */
  coinsSold: BN;
  /** What that sale brought in of the Quote Asset. */
  quoteFromSale: BN;
  /** What the deposit added to the pool of each side. */
  coinsAdded: BN;
  quoteAdded: BN;
  /** What left the depositor's coin account for it: `coinsAdded` and the coin's tax on top. */
  coinsDeposited: BN;
  /** The liquidity the deposit added, and what the lock that followed it locked for good: the same figure in an addition of ours. */
  liquidity: BN;
  locked: BN;
  /** The position's permanently locked liquidity after the lock. */
  totalLocked: BN;
};

type RawIx = { programIdIndex: number; accounts: number[]; data: string };

/** `EvtLiquidityChange`'s type of an addition. */
const LIQUIDITY_ADDED = 0;

/**
 * Reads an addition to a locked position back from its confirmed transaction: the swap on the pool that came before
 * the deposit, what `add_liquidity` put in and the liquidity it bought, and what `permanent_lock_position` locked, each
 * from the event DAMM v2 wrote for it. Null for a failed transaction and for one with no `add_liquidity` to this pool.
 * It throws when the transaction adds to the position and does not lock exactly that much in the same transaction:
 * no addition of ours leaves anything unlocked.
 */
export function decodeLockedAddition(raw: RawTransaction, pool: PublicKey): LockedAddition | null {
  const meta = raw.meta;
  if (!meta || meta.err) return null;
  const keys = [...raw.transaction.message.accountKeys, ...(meta.loadedAddresses?.writable ?? []), ...(meta.loadedAddresses?.readonly ?? [])];
  const dammId = METEORA.dammV2.toBase58();
  if (!keys.includes(dammId)) return null;
  const damm = dammProgram();
  const signature = raw.transaction.signatures[0]!;
  const zero = () => new BN(0);
  let added: Pick<LockedAddition, "position" | "positionNftMint" | "baseMint" | "quoteMint"> | null = null;
  const sums = { coinsBought: zero(), quotePaid: zero(), coinsSold: zero(), quoteFromSale: zero(), coinsAdded: zero(), quoteAdded: zero(), coinsDeposited: zero(), liquidity: zero(), locked: zero() };
  let totalLocked = zero();
  raw.transaction.message.instructions.forEach((top, topIndex) => {
    const group: RawIx[] = [top, ...(meta.innerInstructions?.find((g) => g.index === topIndex)?.instructions ?? [])];
    for (const ix of group) {
      if (keys[ix.programIdIndex] !== dammId) continue;
      const bytes = Buffer.from(bs58.decode(ix.data));
      if (!bytes.subarray(0, 8).equals(EVENT_IX_TAG)) {
        const decoded = decodeIx(damm, bytes);
        if (decoded?.name !== "addLiquidity") continue;
        const account = (field: string) => new PublicKey(keys[ix.accounts[accountPositions(damm, "addLiquidity").get(field)!]!]!);
        if (!account("pool").equals(pool)) continue;
        const positionNftAccount = account("positionNftAccount");
        const nft = [...(meta.postTokenBalances ?? []), ...(meta.preTokenBalances ?? [])].find((b) => b.accountIndex !== undefined && keys[b.accountIndex] === positionNftAccount.toBase58());
        if (!nft) throw new Error(`transaction ${signature} adds to a position whose NFT account has no balance entry`);
        added = { position: account("position"), positionNftMint: new PublicKey(nft.mint), baseMint: account("tokenAMint"), quoteMint: account("tokenBMint") };
        continue;
      }
      const event = decodeEvent(damm, bytes.subarray(8));
      const e = event?.data;
      if (!event || !e || !(e.pool as PublicKey | undefined)?.equals(pool)) continue;
      if (event.name === "evtSwap2") {
        // DAMM v2's trade direction: 0 swaps token A, the coin, for token B.
        if ((e.tradeDirection as number) === 0) {
          sums.coinsSold = sums.coinsSold.add(e.includedTransferFeeAmountIn as BN);
          sums.quoteFromSale = sums.quoteFromSale.add(e.excludedTransferFeeAmountOut as BN);
        } else {
          sums.quotePaid = sums.quotePaid.add(e.includedTransferFeeAmountIn as BN);
          sums.coinsBought = sums.coinsBought.add(e.excludedTransferFeeAmountOut as BN);
        }
      } else if (event.name === "evtLiquidityChange" && (e.changeType as number) === LIQUIDITY_ADDED) {
        sums.coinsAdded = sums.coinsAdded.add(e.tokenAAmount as BN);
        sums.quoteAdded = sums.quoteAdded.add(e.tokenBAmount as BN);
        sums.coinsDeposited = sums.coinsDeposited.add(e.transferFeeIncludedTokenAAmount as BN);
        sums.liquidity = sums.liquidity.add(e.liquidityDelta as BN);
      } else if (event.name === "evtPermanentLockPosition") {
        sums.locked = sums.locked.add(e.lockLiquidityAmount as BN);
        totalLocked = e.totalPermanentLockedLiquidity as BN;
      }
    }
  });
  if (!added) return null;
  if (sums.liquidity.isZero()) throw new Error(`transaction ${signature} adds liquidity to pool ${pool.toBase58()} but emitted no event for it`);
  if (!sums.locked.eq(sums.liquidity))
    throw new Error(`transaction ${signature} added ${sums.liquidity.toString()} of liquidity to pool ${pool.toBase58()} and locked ${sums.locked.toString()}: an addition locks exactly what it adds`);
  return { pool, ...(added as Pick<LockedAddition, "position" | "positionNftMint" | "baseMint" | "quoteMint">), ...sums, totalLocked };
}
