// DBC's and DAMM v2's events as the Indexer stores them: launches, curve trades and Graduations on a config of the
// registry, and every swap in a DAMM v2 pool. The registry is what makes a coin the platform's: anyone can launch on a
// config of ours by calling DBC themselves, and such a coin is a Stoker coin like any other (ADR 0031), while a coin
// on any other config, whoever its fee claimer is, is not.
import BN from "bn.js";
import { LAUNCH_SHAPE, type RawTransaction } from "@launchpad/chain";
import { curveSqrtPriceAt, decodeMeteoraTransaction, graduatedPoolPrices, sqrtPriceToPrice, type MeteoraPoolSwap } from "@launchpad/chain/meteora";
import type { IndexEvent, PoolTradeIndexed, VenueContext } from "../venue";
import { lockOf, registeredConfig } from "./configs";

const bn = (v: bigint) => new BN(v.toString());

/** A DAMM v2 swap as a trade of the pool's coin: a pool a curve graduated into has the coin as its first token. */
function poolTrade(e: MeteoraPoolSwap): PoolTradeIndexed {
  return {
    kind: "pool_trade",
    signature: e.signature,
    slot: e.slot,
    blockTime: e.blockTime,
    index: e.index,
    pool: e.pool,
    trader: e.trader,
    // Meteora's part of the fee, and what the pool's positions can claim: on a pool of ours, the platform's one position.
    protocolFee: e.fees.protocol,
    platformFee: e.fees.claiming.add(e.fees.compounding),
    priced: (quoteMint) => {
      const prices = graduatedPoolPrices(e);
      const asDecoded = {
        side: e.side,
        baseAmount: e.side === "buy" ? e.amountOut : e.amountIn,
        quoteAmount: e.side === "buy" ? e.amountIn : e.amountOut,
        priceBefore: prices.before,
        priceAfter: prices.after,
      };
      if (e.quoteMint.toBase58() === quoteMint) return asDecoded;
      // A pool whose first token is the Quote Asset is none a curve of ours graduated into; read the other way round all the same.
      return {
        side: e.side === "buy" ? ("sell" as const) : ("buy" as const),
        baseAmount: asDecoded.quoteAmount,
        quoteAmount: asDecoded.baseAmount,
        priceBefore: 1 / prices.before,
        priceAfter: 1 / prices.after,
      };
    },
  };
}

/**
 * What a confirmed transaction did on DBC and DAMM v2. A launch, a curve trade and a Graduation count only on a config
 * of the registry; a pool swap is passed on whatever its pool, for the Indexer to keep when the pool is one of ours.
 */
export async function decode({ db, cfg }: Pick<VenueContext, "db" | "cfg">, tx: RawTransaction): Promise<IndexEvent[]> {
  const events: IndexEvent[] = [];
  for (const e of decodeMeteoraTransaction(tx)) {
    if (e.kind === "meteora_pool_swap") {
      events.push(poolTrade(e));
      continue;
    }
    const config = await registeredConfig(db, e.config.toBase58());
    if (!config) continue;
    const landed = { signature: e.signature, slot: e.slot, blockTime: e.blockTime };
    if (e.kind === "meteora_launch") {
      const lock = lockOf(cfg, config.options);
      events.push({
        kind: "launch",
        ...landed,
        mint: e.baseMint,
        pool: e.pool,
        creator: e.creator,
        quoteMint: e.quoteMint,
        config: e.config,
        name: e.name,
        symbol: e.symbol,
        uri: e.uri,
        decimals: e.decimals,
        // The launch shape, as the config fixes it: the whole supply, and the coins its curve sells, which is the
        // shape's sale to within DBC's rounding (ADR 0031), less a Creator Lock.
        supply: LAUNCH_SHAPE.supply,
        totalBaseSell: bn(config.sold),
        graduationTarget: bn(config.target),
        rewardTaxBps: config.options.taxBps ?? null,
        lock: lock && { lockedAmount: new BN(lock.lockedAmount), cliffSeconds: lock.cliffSeconds, unlockSeconds: lock.unlockSeconds },
        openingPrice: sqrtPriceToPrice(bn(config.curve.sqrtStartPrice), e.decimals, e.quoteDecimals),
      });
    } else if (e.kind === "meteora_trade") {
      const buy = e.side === "buy";
      const sold = (vault: BN) => LAUNCH_SHAPE.supply.sub(vault);
      events.push({
        kind: "curve_trade",
        ...landed,
        index: e.index,
        mint: e.baseMint,
        trader: e.trader,
        side: e.side,
        baseAmount: buy ? e.amountOut : e.amountIn,
        quoteAmount: buy ? e.amountIn : e.amountOut,
        // Meteora's part of the fee, what the platform collects, nothing to the Creator on chain (ADR 0009), a referrer's.
        fees: { protocol: e.fees.protocol, platform: e.fees.trading, creator: new BN(0), share: e.fees.referral },
        referrer: e.referrer,
        // The event carries the price a trade left, not the one it found: that follows from what the curve had raised.
        priceBefore: sqrtPriceToPrice(curveSqrtPriceAt(config.curve, e.quoteReserveBefore), e.baseDecimals, e.quoteDecimals),
        priceAfter: sqrtPriceToPrice(e.nextSqrtPrice, e.baseDecimals, e.quoteDecimals),
        curve: {
          realQuote: e.quoteReserve,
          realBase: sold(e.baseVault.after),
          status: e.status,
          before: { realQuote: e.quoteReserveBefore, realBase: sold(e.baseVault.before) },
        },
      });
    } else {
      // What Meteora kept of the raise (ADR 0031): the Graduation Target the config pins, less what left the curve for
      // the pool. That is its 0.2% of the graduated liquidity and, on a coin with a tax, the tax rate's share of the
      // rest, since the pool's coins pay the coin's own tax on the way in and take that much less beside them. DBC
      // books the same figure on the curve (`protocol_migration_quote_fee_amount`).
      events.push({ kind: "graduation", ...landed, mint: e.baseMint, pool: e.pool, sender: e.sender, venueKept: bn(config.target).sub(e.curveSent.quote) });
    }
  }
  return events;
}
