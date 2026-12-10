// LaunchLab's and CPMM's events as the Indexer stores them: launches, curve trades and Graduations on our
// PlatformConfig, and every swap in a CPMM pool.
import { PublicKey } from "@solana/web3.js";
import { curvePrice, decodeTransaction, initialCurveReserves, poolPrice, type PoolSwapExecuted, type RawTransaction } from "@launchpad/chain";
import type { Config } from "../../env";
import type { IndexEvent, PoolTradeIndexed } from "../venue";
import { toBps } from "./rates";

/** A CPMM swap as a trade of whichever of its two mints is not the Quote Asset. */
function poolTrade(e: PoolSwapExecuted): PoolTradeIndexed {
  return {
    kind: "pool_trade",
    signature: e.signature,
    slot: e.slot,
    blockTime: e.blockTime,
    index: e.index,
    pool: e.pool,
    trader: e.trader,
    protocolFee: e.tradeFee,
    // Our platform is every graduated pool's creator, so the pool's creator fee is platform revenue (ADR 0001).
    platformFee: e.creatorFee,
    priced: (quoteMint) => {
      const buy = e.inputMint.toBase58() === quoteMint;
      // Prices are Quote Asset per coin at the pool's constant-product position, fees excluded.
      const price = ([input, output]: typeof e.before) =>
        buy ? poolPrice(output, input, e.outputDecimals, e.inputDecimals) : poolPrice(input, output, e.inputDecimals, e.outputDecimals);
      return {
        side: buy ? "buy" : "sell",
        baseAmount: buy ? e.amountOut : e.amountIn,
        quoteAmount: buy ? e.amountIn : e.amountOut,
        priceBefore: price(e.before),
        priceAfter: price(e.after),
      };
    },
  };
}

/**
 * What a confirmed transaction did on LaunchLab and CPMM. Launches, trades and Graduations count only on our
 * PlatformConfig; a pool swap is passed on whatever its pool, for the Indexer to keep when the pool is one of ours.
 */
export function decode({ cfg }: { cfg: Config }, tx: RawTransaction): Promise<IndexEvent[]> {
  return Promise.resolve(decodeOurs(tx, cfg));
}

function decodeOurs(tx: RawTransaction, cfg: Config): IndexEvent[] {
  const events: IndexEvent[] = [];
  for (const e of decodeTransaction(tx, cfg)) {
    if (e.kind === "pool_swap") {
      events.push(poolTrade(e));
      continue;
    }
    if (!e.platformConfig.equals(cfg.platformConfig)) continue;
    const landed = { signature: e.signature, slot: e.slot, blockTime: e.blockTime };
    if (e.kind === "platform_config_updated") {
      if (e.feeRate === null || e.creatorFeeRate === null) continue;
      events.push({ kind: "platform_fees", ...landed, platformFeeBps: toBps(e.feeRate), creatorFeeBps: toBps(e.creatorFeeRate) });
    } else if (e.kind === "launch_created") {
      // A GlobalConfig newer than the last Quote Registry refresh lets such a launch through (ADR 0005), and so does a
      // rule that admits a Creator Lock, which cannot hold the sale and the lock to one sum (ADR 0023): never listed.
      if (!e.standardShape) {
        console.warn("ignoring a launch outside our launch shape", e.signature);
        continue;
      }
      const start = initialCurveReserves({
        supply: e.supply, totalBaseSell: e.totalBaseSell, fundRaising: e.graduationTargetRaw, ...(e.lock ? { lockedAmount: e.lock.lockedAmount } : {}),
      });
      events.push({
        kind: "launch",
        ...landed,
        mint: e.baseMint,
        pool: e.pool,
        creator: e.creator,
        quoteMint: e.quoteMint,
        config: e.globalConfig,
        name: e.name,
        symbol: e.symbol,
        uri: e.uri,
        decimals: e.decimals,
        supply: e.supply,
        totalBaseSell: e.totalBaseSell,
        graduationTarget: e.graduationTargetRaw,
        rewardTaxBps: e.rewardTaxBps,
        // The Creator Lock (ADR 0023) as the launch transaction set it, whoever built it: `standardShape` has already
        // held it to our limits and to the shape, its coins taken out of the sale.
        lock: e.lock,
        openingPrice: curvePrice(start, e.decimals, e.quoteDecimals),
      });
    } else if (e.kind === "trade") {
      events.push({
        kind: "curve_trade",
        ...landed,
        index: e.index,
        mint: e.baseMint,
        trader: e.trader,
        side: e.side,
        baseAmount: e.side === "buy" ? e.amountOut : e.amountIn,
        quoteAmount: e.side === "buy" ? e.amountIn : e.amountOut,
        fees: e.fees,
        referrer: e.referrer,
        priceBefore: curvePrice(e.before, e.baseDecimals, e.quoteDecimals),
        priceAfter: curvePrice(e.after, e.baseDecimals, e.quoteDecimals),
        curve: { realQuote: e.after.realQuote, realBase: e.after.realBase, status: e.status, before: { realQuote: e.before.realQuote, realBase: e.before.realBase } },
      });
    } else {
      // Only Raydium's migrate wallet sends a migration: it is the transaction's fee payer. What its migration takes is
      // not a figure this venue reads back from it.
      events.push({ kind: "graduation", ...landed, mint: e.baseMint, pool: e.pool, sender: new PublicKey(tx.transaction.message.accountKeys[0]!), venueKept: null });
    }
  }
  return events;
}
