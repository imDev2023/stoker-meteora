// Trading on a coin's curve through the API as a wallet does: who signs, what a trade that would fill worse than the
// trader allowed costs, and what the read API makes of the trades the Indexer stored, however they were delivered. That
// a trade moves exactly what its quote said, its fees included, is `meteora-tracer.test.ts` and `meteora-fees.test.ts`;
// that a curve of somebody else's config is nobody's here is `meteora-indexer.test.ts`.
import { describe, expect, it } from "vitest";
import { Keypair, PublicKey, VersionedTransaction } from "@solana/web3.js";
import { decodeCurve } from "@launchpad/chain/meteora";
import { CandleList } from "@launchpad/contract";
import {
  SOL, coinsOf, connection, deliverWebhook, env, fundedWallet, getLaunch, launchedCoin, networkFee, prepareTrade, prepared, quote, sendLanding, solOf, trade, trades,
} from "./client";

/** What a curve has raised, from its own account, in the Quote Asset's raw units. */
async function raisedOnChain(pool: PublicKey) {
  const account = await connection().getAccountInfo(pool, "confirmed");
  return decodeCurve(account!.data).poolState.quoteReserve.toString();
}

describe("a prepared trade", () => {
  it("needs only the trader's signature", async () => {
    const { mint } = await launchedCoin();
    const trader = Keypair.generate();
    const p = await prepared(trader, mint, "buy", SOL(0.01));
    const tx = VersionedTransaction.deserialize(Buffer.from(p.transaction, "base64"));
    const signers = tx.message.staticAccountKeys.slice(0, tx.message.header.numRequiredSignatures).map((k) => k.toBase58());
    expect(signers).toEqual([trader.publicKey.toBase58()]);
  });
});

describe("slippage protection", () => {
  it("fails a trade that would fill worse than the chosen slippage, costing only the network fee", async () => {
    const { mint } = await launchedCoin();
    const slow = await fundedWallet();
    const fast = await fundedWallet();
    const p = await prepared(slow, mint, "buy", SOL(0.1), 50);

    // Someone else buys first and moves the price well past 0.5%.
    await trade(fast, mint, "buy", SOL(0.3));

    const sol = await solOf(slow);
    const { signature, err } = await sendLanding(p, slow);
    expect(err).toEqual({ InstructionError: [expect.any(Number), { Custom: 6002 }] }); // DBC's ExceededSlippage
    expect(p.steps[err!.InstructionError![0]]).toBe("trade");
    expect(await coinsOf(mint, slow)).toBe(0n);
    expect(sol - (await solOf(slow))).toBe(await networkFee(signature));
  });
});

describe("curve progress, trade history and candles", () => {
  it("follow the indexed trades", async () => {
    const { mint, pool } = await launchedCoin();
    expect((await getLaunch(mint)).launch?.curve).toEqual({ status: "live", raised: "0", price: null, completedAt: null });

    const trader = await fundedWallet();
    const buy = await trade(trader, mint, "buy", SOL(0.25));
    expect(await (await deliverWebhook([buy.signature])).json()).toEqual({ launched: 0, traded: 1, graduated: 0, airdropped: 0 });
    let curve = (await getLaunch(mint)).launch!.curve;
    expect(curve).toEqual({ status: "live", raised: await raisedOnChain(pool), price: buy.quote.priceAfter, completedAt: null });

    const sell = await trade(trader, mint, "sell", (await coinsOf(mint, trader)) / 4n);
    // The fast path the web app uses after a trade confirms indexes it the same way.
    const fast = await fetch(`${env().apiUrl}/v1/transactions/${sell.signature}`, { method: "POST" });
    expect(await fast.json()).toEqual({ launched: 0, traded: 1, graduated: 0, airdropped: 0 });
    curve = (await getLaunch(mint)).launch!.curve;
    expect(curve.raised).toBe(await raisedOnChain(pool));
    expect(curve.price).toBe(sell.quote.priceAfter);
    expect(curve.price!).toBeLessThan(buy.quote.priceAfter);

    const history = await trades(mint);
    expect(history).toMatchObject([
      {
        signature: sell.signature, venue: "curve", trader: trader.publicKey.toBase58(), side: "sell", baseAmount: sell.quote.amountIn,
        quoteAmount: sell.quote.amountOut, fees: sell.quote.fees, price: sell.quote.priceAfter,
      },
      {
        signature: buy.signature, venue: "curve", trader: trader.publicKey.toBase58(), side: "buy", baseAmount: buy.quote.amountOut,
        quoteAmount: buy.quote.amountIn, fees: buy.quote.fees, price: buy.quote.priceAfter,
      },
    ]);

    const { candles } = CandleList.parse(await (await fetch(`${env().apiUrl}/v1/launches/${mint}/candles?interval=1d`)).json());
    expect(candles).toEqual([
      {
        time: expect.any(Number),
        open: buy.quote.priceBefore,
        high: buy.quote.priceAfter,
        low: buy.quote.priceBefore,
        close: sell.quote.priceAfter,
        volume: (BigInt(buy.quote.amountIn) + BigInt(sell.quote.amountOut)).toString(),
      },
    ]);

    // A chart pages back with `before` (#126): a candle is answered whole when it starts before it, and not at all from
    // its own start on, so a page never repeats the one after it.
    const candlesOf = async (query: string) => {
      const res = await fetch(`${env().apiUrl}/v1/launches/${mint}/candles?${query}`);
      expect(res.status).toBe(200);
      return CandleList.parse(await res.json()).candles;
    };
    const day = candles[0]!.time;
    expect(await candlesOf(`interval=1d&before=${day + 1}`)).toEqual(candles);
    expect(await candlesOf(`interval=1d&before=${day}`)).toEqual([]);
    // Both trades landed within the last minutes, so the latest minute is the sell's, and `limit` keeps only it.
    const minutes = await candlesOf("interval=1m");
    expect(minutes.at(-1)!.close).toBe(sell.quote.priceAfter);
    expect(await candlesOf("interval=1m&limit=1")).toEqual(minutes.slice(-1));
    expect(await candlesOf(`interval=1m&before=${minutes.at(-1)!.time}`)).toEqual(minutes.slice(0, -1));
    for (const bad of ["interval=1m&limit=0", "interval=1m&limit=501", "interval=1m&before=soon"]) {
      expect((await fetch(`${env().apiUrl}/v1/launches/${mint}/candles?${bad}`)).status).toBe(400);
    }
  });

  it("stay the same however often and in whatever order trades are delivered", async () => {
    const { mint } = await launchedCoin();
    const trader = await fundedWallet();
    const buy = await trade(trader, mint, "buy", SOL(0.1));
    const sell = await trade(trader, mint, "sell", (await coinsOf(mint, trader)) / 2n);
    expect(await (await deliverWebhook([sell.signature, buy.signature])).json()).toEqual({ launched: 0, traded: 2, graduated: 0, airdropped: 0 });
    const latest = (await getLaunch(mint)).launch!.curve;
    expect(latest.price).toBe(sell.quote.priceAfter);

    expect(await (await deliverWebhook([buy.signature, sell.signature, buy.signature])).json()).toEqual({ launched: 0, traded: 0, graduated: 0, airdropped: 0 });
    expect(await trades(mint)).toHaveLength(2);
    expect((await getLaunch(mint)).launch!.curve).toEqual(latest);
  });
});

describe("trade validation", () => {
  it("refuses unknown coins, zero amounts, too much slippage and selling more than the curve sold", async () => {
    const { mint } = await launchedCoin();
    expect((await quote(Keypair.generate().publicKey.toBase58(), { side: "buy", amount: "1000" })).status).toBe(404);
    expect((await quote(mint, { side: "buy", amount: "0" })).status).toBe(400);
    expect((await quote(mint, { side: "buy", amount: "1.5" })).status).toBe(400);
    expect((await quote(mint, { side: "buy", amount: "1000000", slippageBps: "5001" })).status).toBe(400);
    // Nobody has bought, so the curve has no coins to take back: a thousand raw units or a million coins.
    expect((await quote(mint, { side: "sell", amount: "1000" })).status).toBe(400);
    const oversold = await quote(mint, { side: "sell", amount: (1_000_000n * 1_000_000n).toString() });
    expect(oversold.status).toBe(400);
    expect(await oversold.json()).toEqual({ error: "amount is more than the curve can trade" });
    const bad = await prepareTrade({ mint, trader: "not-an-address", side: "buy", amount: "1000000" });
    expect(bad.status).toBe(400);
  });
});
