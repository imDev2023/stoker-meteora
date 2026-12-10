// An addition to a locked position, planned: the pool is put back as it stood on devnet after one of the spike's swaps,
// and each plan is held to the rules a job relies on (it never spends more than it was given, about half goes each way,
// the swap's slippage and the deposit's slack are the two published figures) and, where devnet has the answer, to what
// the program really did: the pool a swap left behind, and an addition that was sent without its lock.
import BN from "bn.js";
import { PublicKey } from "@solana/web3.js";
import { getFeeMode, getSwapResultFromExactInput, TradeDirection, type PoolState } from "@meteora-ag/cp-amm-sdk";
import { beforeAll, describe, expect, it } from "vitest";
import { LIQUIDITY_BUY_SLIPPAGE_BPS, LIQUIDITY_DEPOSIT_SLACK_BPS } from "../../src/liquidity";
import { decodeMeteoraTransaction, type MeteoraGraduation, type MeteoraPoolSwap } from "../../src/meteora/decode";
import { decodeLockedAddition, planAdditionWithCoins, planAdditionWithQuote, poolAfterSwap } from "../../src/meteora/liquidity";
import { quoteDeposit, quotePoolSwap } from "../../src/meteora/quotes";
import { decodeGraduatedPool } from "../../src/meteora/state";
import { withheldFee } from "../../src/transferFee";
import type { DevnetTransaction } from "../fixtures/transactions";
import { devnetTransaction, recordedConnection } from "./helpers";

const connection = recordedConnection("quotes");
const account = async (address: string) => (await connection.getAccountInfo(new PublicKey(address)))!.data;
const event = <T>(name: DevnetTransaction) => decodeMeteoraTransaction(devnetTransaction(name))[0] as T;
const n = (v: { toString(): string }) => BigInt(v.toString());
const at = (name: DevnetTransaction) => new BN(devnetTransaction(name).blockTime!);
const TAX = { bps: 300, maximumFee: new BN("18446744073709551615") };
const STANDARD_POOL = "2CCLQugrjgNKJc5EXqz1Sux2495jKvwnoVxXUBhRkgCV";
const TAXED_POOL = "JA3GpprMp6jpdYXo1Vuz9WDDEYTqBs64jCBFJXiJv2J1";

let standard: PoolState;
let taxed: PoolState;
beforeAll(async () => {
  standard = decodeGraduatedPool(await account(STANDARD_POOL));
  taxed = decodeGraduatedPool(await account(TAXED_POOL));
});

/** A graduated pool as it stood after a swap, or as Graduation left it. */
const poolAt = (p: PoolState, graduation: MeteoraGraduation, after: MeteoraPoolSwap | null): PoolState => ({
  ...p,
  liquidity: graduation.liquidity,
  sqrtPrice: after ? after.nextSqrtPrice : graduation.sqrtPrice,
  tokenAAmount: after ? after.reserves.base : graduation.baseAmount,
  tokenBAmount: after ? after.reserves.quote : graduation.quoteAmount,
});
/** The taxed coin's Compounding pool and the standard coin's, each after the spike's buy on it. */
const taxedPool = () => poolAt(taxed, event<MeteoraGraduation>("taxed-migration"), event<MeteoraPoolSwap>("taxed-pool-buy"));
const standardPool = () => poolAt(standard, event<MeteoraGraduation>("standard-migration"), event<MeteoraPoolSwap>("standard-pool-buy"));
const NOW = () => at("taxed-add-liquidity");

describe("the pool a swap leaves behind", () => {
  it("a Compounding pool's two reserves and its price after devnet's sell and after its buy, to the raw unit", () => {
    const graduation = event<MeteoraGraduation>("taxed-migration");
    const sell = event<MeteoraPoolSwap>("taxed-pool-sell");
    const before = poolAt(taxed, graduation, null);
    const selling = getFeeMode(before.collectFeeMode, TradeDirection.AtoB, false);
    const arriving = sell.amountIn.sub(withheldFee(sell.amountIn, TAX));
    const afterSell = poolAfterSwap(before, getSwapResultFromExactInput(before, arriving, selling, TradeDirection.AtoB, at("taxed-pool-sell")), TradeDirection.AtoB, selling);
    expect([n(afterSell.tokenAAmount), n(afterSell.tokenBAmount)]).toEqual([n(sell.reserves.base), n(sell.reserves.quote)]);
    expect(n(afterSell.sqrtPrice)).toBe(n(sell.nextSqrtPrice));
    expect(n(afterSell.liquidity)).toBe(n(before.liquidity));

    const buy = event<MeteoraPoolSwap>("taxed-pool-buy");
    const buying = getFeeMode(before.collectFeeMode, TradeDirection.BtoA, false);
    const afterBuy = poolAfterSwap(afterSell, getSwapResultFromExactInput(afterSell, buy.amountIn, buying, TradeDirection.BtoA, at("taxed-pool-buy")), TradeDirection.BtoA, buying);
    expect([n(afterBuy.tokenAAmount), n(afterBuy.tokenBAmount)]).toEqual([n(buy.reserves.base), n(buy.reserves.quote)]);
    expect(n(afterBuy.sqrtPrice)).toBe(n(buy.nextSqrtPrice));
  });

  it("a standard coin's pool, one position over a range: its price, and nothing else a deposit reads", () => {
    const sell = event<MeteoraPoolSwap>("standard-pool-sell");
    const before = poolAt(standard, event<MeteoraGraduation>("standard-migration"), null);
    const mode = getFeeMode(before.collectFeeMode, TradeDirection.AtoB, false);
    const after = poolAfterSwap(before, getSwapResultFromExactInput(before, sell.amountIn, mode, TradeDirection.AtoB, at("standard-pool-sell")), TradeDirection.AtoB, mode);
    expect(n(after.sqrtPrice)).toBe(n(sell.nextSqrtPrice));
    expect(n(after.liquidity)).toBe(n(before.liquidity));
    // The deposit devnet then took is the one quoted from that price.
    expect(n(quoteDeposit({ ...after, sqrtPrice: event<MeteoraPoolSwap>("standard-pool-buy").nextSqrtPrice }, new BN(5_000_000)).liquidity)).toBe(9_935_647_584_594_637_348_883_611_043_171n);
  });
});

describe("an addition of coins kept for the pool", () => {
  /** A hundredth of the coins the taxed pool holds: an addition of a size the pool notices. */
  const kept = () => taxedPool().tokenAAmount.divn(100);

  it("sells about half, at most the published slippage under its quote, and deposits what is left beside what the sale brings", () => {
    const pool = taxedPool();
    const coins = kept();
    const plan = planAdditionWithCoins(pool, { coins, quote: new BN(0), currentPoint: NOW(), tax: TAX })!;
    expect(plan).not.toBeNull();
    const sale = plan.sale!;
    // The sale is the swap a trader would be quoted for those coins, and its floor is the published share under it.
    const quoted = quotePoolSwap(pool, { side: "sell", amountIn: sale.coins, slippageBps: LIQUIDITY_BUY_SLIPPAGE_BPS, currentPoint: NOW(), baseTransferFee: TAX });
    expect(n(sale.amountOut)).toBe(n(quoted.amountOut));
    expect(n(sale.minAmountOut)).toBe(n(quoted.minimumAmountOut));
    expect(n(sale.minAmountOut)).toBe((n(sale.amountOut) * BigInt(10_000 - LIQUIDITY_BUY_SLIPPAGE_BPS)) / 10_000n);
    // Never more than is kept: the sale and the most the deposit may take are all of it, and the deposit as planned leaves the slack.
    expect(n(sale.coins) + n(plan.coins.maximum)).toBe(n(coins));
    expect(n(plan.coins.transfer)).toBeLessThanOrEqual(n(plan.coins.maximum));
    expect(n(plan.coins.transfer)).toBeGreaterThan((n(plan.coins.maximum) * BigInt(10_000 - 2 * LIQUIDITY_DEPOSIT_SLACK_BPS)) / 10_000n);
    // The coin's tax is on top of what the pool gains.
    expect(n(plan.coins.transfer) - n(plan.coins.added)).toBe(n(withheldFee(plan.coins.transfer, TAX)));
    // The Quote Asset the deposit takes is no more than the least the sale may bring.
    expect(n(plan.quote.maximum)).toBe(n(sale.minAmountOut));
    expect(n(plan.quote.transfer)).toBeLessThanOrEqual(n(plan.quote.maximum));
    expect(n(plan.quote.transfer)).toBeGreaterThan((n(plan.quote.maximum) * BigInt(10_000 - 2 * LIQUIDITY_DEPOSIT_SLACK_BPS)) / 10_000n);
    // Half and half: the coins sold and the coins deposited are within a twentieth of each other (the sale pays the pool's fee, and the slack is held back).
    const [sold, deposited] = [n(sale.coins), n(plan.coins.transfer)];
    expect(sold * 100n).toBeGreaterThan(deposited * 95n);
    expect(sold * 100n).toBeLessThan(deposited * 105n);
    // The deposit is the program's own at the pool the sale leaves: the liquidity that Quote Asset buys there, and the coins beside it.
    const deposit = quoteDeposit(plan.after, plan.quote.added, TAX);
    expect(n(deposit.base)).toBeLessThanOrEqual(n(plan.coins.transfer));
    expect(n(deposit.liquidity)).toBeLessThanOrEqual(n(plan.liquidity));
    expect(n(plan.liquidity) - n(deposit.liquidity)).toBeLessThan(n(plan.liquidity) / 1_000_000n);
  });

  it("sells less when an earlier addition left Quote Asset, and nothing when that pairs every coin", () => {
    const pool = taxedPool();
    const coins = kept();
    const none = planAdditionWithCoins(pool, { coins, quote: new BN(0), currentPoint: NOW(), tax: TAX })!;
    const some = planAdditionWithCoins(pool, { coins, quote: none.quote.added.divn(2), currentPoint: NOW(), tax: TAX })!;
    expect(n(some.sale!.coins)).toBeLessThan(n(none.sale!.coins));
    expect(n(some.liquidity)).toBeGreaterThan(n(none.liquidity));
    // With Quote Asset to pair every coin there is nothing to sell: the deposit is sized by the coins.
    const plenty = planAdditionWithCoins(pool, { coins, quote: pool.tokenBAmount, currentPoint: NOW(), tax: TAX })!;
    expect(plenty.sale).toBeNull();
    expect(n(plenty.coins.maximum)).toBe(n(coins));
    expect(n(plenty.coins.transfer)).toBeGreaterThan((n(coins) * BigInt(10_000 - 2 * LIQUIDITY_DEPOSIT_SLACK_BPS)) / 10_000n);
  });

  it("plans on a standard coin's pool too, and plans nothing from nothing or before the pool takes swaps", () => {
    const pool = standardPool();
    const coins = new BN("1000000000000000");
    const plan = planAdditionWithCoins(pool, { coins, quote: new BN(0), currentPoint: NOW(), tax: null })!;
    expect(n(plan.sale!.coins) + n(plan.coins.maximum)).toBe(n(coins));
    expect(n(plan.coins.transfer)).toBe(n(plan.coins.added));
    expect(planAdditionWithCoins(pool, { coins: new BN(0), quote: new BN(0), currentPoint: NOW(), tax: null })).toBeNull();
    // One raw unit buys no liquidity.
    expect(planAdditionWithCoins(taxedPool(), { coins: new BN(1), quote: new BN(0), currentPoint: NOW(), tax: TAX })).toBeNull();
    // A pool is planned against only once it takes swaps.
    expect(planAdditionWithCoins(pool, { coins, quote: new BN(0), currentPoint: pool.activationPoint.subn(1), tax: null })).toBeNull();
  });
});

describe("an addition paid for in the Quote Asset", () => {
  const AMOUNT = new BN(5_000_000);

  for (const [name, pool, tax] of [["a standard coin's pool", standardPool, null], ["a taxed coin's Compounding pool", taxedPool, TAX]] as const) {
    it(`${name}: buys with about half, never spends more than it was given, and pairs every coin it then holds`, () => {
      const plan = planAdditionWithQuote(pool(), { amount: AMOUNT, held: new BN(0), currentPoint: NOW(), tax })!;
      expect(plan).not.toBeNull();
      const buy = plan.buy!;
      // The buy may cost the published share more than its price at planning, and the deposit that much more Quote Asset.
      expect(n(buy.maxAmountIn)).toBe(n(buy.amountIn) + (n(buy.amountIn) * BigInt(LIQUIDITY_BUY_SLIPPAGE_BPS) + 9_999n) / 10_000n);
      expect(n(plan.quote.maximum)).toBe(n(plan.quote.transfer) + (n(plan.quote.transfer) * BigInt(LIQUIDITY_DEPOSIT_SLACK_BPS) + 9_999n) / 10_000n);
      expect(n(plan.budget)).toBe(n(buy.maxAmountIn) + n(plan.quote.maximum));
      expect(n(plan.budget)).toBeLessThanOrEqual(n(AMOUNT));
      // Nearly all of it is put to work: what the limits hold back is a few hundredths.
      expect(n(buy.amountIn) + n(plan.quote.transfer)).toBeGreaterThan((n(AMOUNT) * 96n) / 100n);
      // About half each way.
      expect(n(buy.amountIn) * 100n).toBeGreaterThan(n(AMOUNT) * 45n);
      expect(n(buy.amountIn) * 100n).toBeLessThan(n(AMOUNT) * 52n);
      // The deposit may take every coin the buy delivered, and as planned leaves the slack.
      expect(n(plan.coins.maximum)).toBe(n(buy.coins));
      expect(n(plan.coins.transfer)).toBeLessThanOrEqual(n(buy.coins));
      expect(n(plan.coins.transfer)).toBeGreaterThan((n(buy.coins) * BigInt(10_000 - 2 * LIQUIDITY_DEPOSIT_SLACK_BPS)) / 10_000n);
      expect(n(plan.coins.transfer) - n(plan.coins.added)).toBe(n(withheldFee(plan.coins.transfer, tax)));
    });
  }

  it("buys less when coins are already on hand, and plans nothing from an amount that buys no liquidity", () => {
    const pool = taxedPool();
    const fresh = planAdditionWithQuote(pool, { amount: AMOUNT, held: new BN(0), currentPoint: NOW(), tax: TAX })!;
    const withCoins = planAdditionWithQuote(pool, { amount: AMOUNT, held: fresh.buy!.coins.divn(2), currentPoint: NOW(), tax: TAX })!;
    expect(n(withCoins.buy!.coins)).toBeLessThan(n(fresh.buy!.coins));
    expect(n(withCoins.liquidity)).toBeGreaterThan(n(fresh.liquidity));
    expect(n(withCoins.budget)).toBeLessThanOrEqual(n(AMOUNT));
    expect(planAdditionWithQuote(pool, { amount: new BN(0), held: new BN(0), currentPoint: NOW(), tax: TAX })).toBeNull();
    expect(planAdditionWithQuote(pool, { amount: new BN(1), held: new BN(0), currentPoint: NOW(), tax: TAX })).toBeNull();
  });
});

describe("a landed addition, read back", () => {
  it("refuses devnet's addition that was sent without its lock: an addition locks what it adds in its own transaction", () => {
    for (const [name, pool] of [["standard-add-liquidity", STANDARD_POOL], ["taxed-add-liquidity", TAXED_POOL]] as const)
      expect(() => decodeLockedAddition(devnetTransaction(name), new PublicKey(pool))).toThrow(/locks exactly what it adds/);
  });

  it("is none for a lock alone, for a swap, and for an addition to another pool", () => {
    expect(decodeLockedAddition(devnetTransaction("standard-permanent-lock"), new PublicKey(STANDARD_POOL))).toBeNull();
    expect(decodeLockedAddition(devnetTransaction("standard-pool-buy"), new PublicKey(STANDARD_POOL))).toBeNull();
    expect(decodeLockedAddition(devnetTransaction("standard-add-liquidity"), new PublicKey(TAXED_POOL))).toBeNull();
  });
});
