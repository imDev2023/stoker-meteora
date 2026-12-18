// Quote Assets through the suite's own API: what the Quote Registry lists of each one and at what price, a coin paired with
// one at the Graduation Target worth the deployment's SOL, and its curve traded in the asset's own units. What moves with
// a price (the band, the config a moved target makes, a retry of a launch priced before) and what needs a badge is
// `meteora-quotes.test.ts`, whose API prices through a source the file moves by hand.
import { describe, expect, it } from "vitest";
import { Keypair, PublicKey } from "@solana/web3.js";
import { TOKEN_2022_PROGRAM_ID, TOKEN_PROGRAM_ID, getAssociatedTokenAddressSync } from "@solana/spl-token";
import { LAUNCH_SHAPE, WSOL_MINT } from "@launchpad/chain";
import { decodeCurve, decodeCurveConfig } from "@launchpad/chain/meteora";
import { TradeList, type TradeSide } from "@launchpad/contract";
import { LOCAL_QUOTES, mintLocalQuote } from "@launchpad/localnet";
import { connection, curveFees, deliverWebhook, env, feeRates, fundedWallet, getLaunch, launch, listQuotes, prepare, refreshQuoteRegistry, trade } from "./client";

// The stack prices the local quotes in USD (tools/localnet LOCAL_QUOTE_PRICES_USD): SOL 150, USDC 1, NVDAx 180, JTO 2.5,
// and leaves BULLWHALE unpriced. Its Graduation Target is 1 SOL, so each Quote Asset's target is 150 USD worth of it.
const EXPECTED_TARGETS = [
  { symbol: "USDC", mint: LOCAL_QUOTES.USDC, decimals: 6, tokenProgram: TOKEN_PROGRAM_ID, raw: "150000000" }, // 150 USDC
  { symbol: "NVDAx", mint: LOCAL_QUOTES.NVDAx, decimals: 8, tokenProgram: TOKEN_2022_PROGRAM_ID, raw: "83333333" }, // 0.83333333 NVDAx
  { symbol: "JTO", mint: LOCAL_QUOTES.JTO, decimals: 9, tokenProgram: TOKEN_PROGRAM_ID, raw: "60000000000" }, // 60 JTO
];

/** A coin's curve and the launch config it is on, as the chain has them. */
async function curveOnChain(pool: string) {
  const { poolState } = decodeCurve((await connection().getAccountInfo(new PublicKey(pool), "confirmed"))!.data);
  const config = decodeCurveConfig((await connection().getAccountInfo(poolState.config, "confirmed"))!.data);
  return { poolState, config };
}

describe("the Quote Registry", () => {
  it("lists SOL and every mint the price source offers, with its metadata and the config a coin paired with it launches on, after a refresh", async () => {
    await refreshQuoteRegistry();
    const quotes = await listQuotes();
    // The stack's price source offers what its token list names: SOL, every local quote, and whatever else the stack adds.
    const offered = Object.keys(JSON.parse(env().apiVars.QUOTE_TOKEN_LIST!) as Record<string, unknown>);
    expect(offered).toEqual(expect.arrayContaining([WSOL_MINT, ...Object.values(LOCAL_QUOTES)].map((m) => m.toBase58())));
    expect(quotes.map((q) => q.mint).sort()).toEqual(offered.sort());
    expect(quotes[0]).toMatchObject({ mint: WSOL_MINT.toBase58(), symbol: "SOL", decimals: 9, tokenProgram: TOKEN_PROGRAM_ID.toBase58() });
    const bySymbol = Object.fromEntries(quotes.map((q) => [q.symbol, q]));
    for (const e of EXPECTED_TARGETS) {
      expect(bySymbol[e.symbol]).toMatchObject({
        mint: e.mint.toBase58(),
        launchConfig: expect.any(String),
        decimals: e.decimals,
        tokenProgram: e.tokenProgram.toBase58(),
      });
    }
    // An asset names a config exactly when a coin can be paired with it, and each one's is its own, since a config pins its Quote Asset.
    const configs = quotes.flatMap((q) => q.launchConfig ?? []);
    expect(quotes.map((q) => q.launchConfig !== null)).toEqual(quotes.map((q) => q.launchable));
    expect(new Set(configs).size).toBe(configs.length);
    expect(bySymbol.NVDAx!.name).toBe("NVIDIA xStock");
    expect(bySymbol.BULLWHALE).toMatchObject({ mint: LOCAL_QUOTES.BULLWHALE.toBase58(), decimals: 6, tokenProgram: TOKEN_2022_PROGRAM_ID.toBase58() });
  });

  it("names the market behind each Quote Asset as TradingView does, from the issuer's ticker or the mint, never a name", async () => {
    const bySymbol = Object.fromEntries((await listQuotes()).map((q) => [q.symbol, q]));
    // The stock NVDAx tracks, known from xStocks' authorities on the mint and the ticker xStocks gave it.
    expect(bySymbol.NVDAx!.market).toEqual({ symbol: "NASDAQ:NVDA", venue: "NASDAQ", ticker: "NVDA" });
    // A coin's own market, by mint: TradingView's index across exchanges.
    expect(bySymbol.SOL!.market).toEqual({ symbol: "CRYPTO:SOLUSD", venue: "CRYPTO", ticker: "SOLUSD" });
    expect(bySymbol.USDC!.market).toEqual({ symbol: "CRYPTO:USDCUSD", venue: "CRYPTO", ticker: "USDCUSD" });
    expect(bySymbol.JTO!.market).toEqual({ symbol: "CRYPTO:JTOUSD", venue: "CRYPTO", ticker: "JTOUSD" });
    // A pump.fun coin and the local taxed quote are no one's record: no market, whatever they are called.
    expect(bySymbol.BULLWHALE!.market).toBeNull();
    expect(bySymbol.TAXQ!.market).toBeNull();
  });

  it("prices each Quote Asset in SOL and USD", async () => {
    const quotes = Object.fromEntries((await listQuotes()).map((q) => [q.symbol, q]));
    expect(quotes.SOL!.price).toMatchObject({ sol: "1", usd: "150" });
    expect(quotes.USDC!.price).toMatchObject({ sol: "0.006666666666666666", usd: "1" });
    expect(quotes.NVDAx!.price).toMatchObject({ sol: "1.2", usd: "180" });
  });

  it("shows a Quote Asset without a reliable price, but refuses to launch against it", async () => {
    const bullwhale = (await listQuotes()).find((q) => q.mint === LOCAL_QUOTES.BULLWHALE.toBase58());
    const reason = "No reliable price for BULLWHALE yet, so its Graduation Target can't be set.";
    expect(bullwhale).toMatchObject({ price: null, graduationTarget: null, launchConfig: null, launchable: false, reason });

    const creator = await fundedWallet();
    const res = await prepare({ creator: creator.publicKey.toBase58(), quoteMint: LOCAL_QUOTES.BULLWHALE.toBase58() });
    expect(res.status).toBe(422);
    expect(await res.json()).toEqual({ error: reason });
  });

  it("refuses a mint that is not a Quote Asset", async () => {
    const res = await prepare({ creator: Keypair.generate().publicKey.toBase58(), quoteMint: Keypair.generate().publicKey.toBase58() });
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: "That mint isn't a Quote Asset. Choose one from the Quote Asset list." });
  });
});

describe("launching against a non-SOL Quote Asset", () => {
  it.each(EXPECTED_TARGETS)(
    "fixes the Graduation Target at the SOL-equivalent in $symbol's raw units ($decimals decimals)",
    async ({ symbol, mint, decimals, raw }) => {
      const listed = (await listQuotes()).find((q) => q.symbol === symbol);
      expect(listed).toMatchObject({ launchable: true, reason: null, graduationTarget: { raw, lamports: env().platform.graduationTargetLamports } });

      const creator = await fundedWallet();
      const { prepared, signature } = await launch(creator, { symbol: "PAIR", quoteMint: mint.toBase58() });
      expect(prepared.graduationTarget).toEqual({ raw, lamports: env().platform.graduationTargetLamports });

      const { poolState, config } = await curveOnChain(prepared.pool);
      expect(poolState.config.toBase58()).toBe(listed!.launchConfig);
      expect(config.quoteMint.toBase58()).toBe(mint.toBase58());
      expect(config.migrationQuoteThreshold.toString()).toBe(raw);
      // The launch shape is the same whatever the target's raw units are: 1T coins at 6 decimals, 793.1B of them sold on
      // the curve, to within what pairing the target in the pool takes.
      expect(config.preMigrationTokenSupply.toString()).toBe("1000000000000000000");
      const unsold = LAUNCH_SHAPE.totalBaseSell.sub(config.swapBaseAmount);
      expect(LAUNCH_SHAPE.totalBaseSell.toString()).toBe("793100000000000000");
      expect(unsold.isNeg()).toBe(false);
      expect(unsold.lt(LAUNCH_SHAPE.totalBaseSell.divn(100_000)), `${unsold.toString()} coins short of the shape's sale`).toBe(true);

      await deliverWebhook([signature]);
      const { launch: summary } = await getLaunch(prepared.mint);
      expect(summary).toMatchObject({ symbol: expect.stringMatching(/^PAIR/), config: listed!.launchConfig, graduationTarget: raw, quote: { mint: mint.toBase58(), symbol, decimals } });
    },
  );

  it("works end to end on a Token-2022 tokenized stock with issuer extensions", async () => {
    const creator = await fundedWallet();
    const { prepared, signature } = await launch(creator, { name: "Stock Pair", symbol: "STK", quoteMint: LOCAL_QUOTES.NVDAx.toBase58() });
    const { poolState, config } = await curveOnChain(prepared.pool);
    expect(config.feeClaimer.toBase58()).toBe(env().platform.operationsWallet);
    // The curve's quote vault is a Token-2022 account of the stock mint.
    const vault = await connection().getAccountInfo(poolState.quoteVault);
    expect(vault!.owner.toBase58()).toBe(TOKEN_2022_PROGRAM_ID.toBase58());

    const res = await fetch(`${env().apiUrl}/v1/transactions/${signature}`, { method: "POST" });
    expect(await res.json()).toEqual({ launched: 1, traded: 0, graduated: 0, airdropped: 0 });
    expect((await getLaunch(prepared.mint)).launch?.quote).toMatchObject({ symbol: "NVDAx", name: "NVIDIA xStock", decimals: 8 });
  });
});

describe("trading on a non-SOL curve", () => {
  const usdc = EXPECTED_TARGETS[0]!;
  const USDC = (n: number) => BigInt(Math.round(n * 1e6));
  const usdcOf = async (owner: Keypair) => {
    const res = await connection().getTokenAccountBalance(getAssociatedTokenAddressSync(usdc.mint, owner.publicKey), "confirmed").catch(() => null);
    return BigInt(res?.value.amount ?? 0);
  };

  /** A trade through the API, indexed, and the quote it was made at. */
  async function traded(trader: Keypair, mint: string, side: TradeSide, amount: bigint) {
    const done = await trade(trader, mint, side, amount);
    await deliverWebhook([done.signature]);
    return done.quote;
  }

  it("buys and sells in USDC's raw units, with every fee paid in USDC, and indexes the trades", async () => {
    const creator = await fundedWallet();
    const { prepared: coin, signature } = await launch(creator, { symbol: "USDP", quoteMint: usdc.mint.toBase58() });
    await deliverWebhook([signature]);
    const trader = await fundedWallet();
    await mintLocalQuote(connection(), usdc.mint, trader.publicKey, USDC(50));

    const buy = await traded(trader, coin.mint, "buy", USDC(10));
    // 1.25% of 10 USDC in fees: 0.025 to Meteora, 0.1 to the platform, and nothing to the Creator on-chain (ADR 0009).
    const fees = curveFees(USDC(10), await feeRates());
    expect([fees.total, fees.venue, fees.platform]).toEqual([USDC(0.125), USDC(0.025), USDC(0.1)]);
    expect(buy.fees).toEqual({ raydium: fees.venue.toString(), platform: fees.platform.toString(), creator: "0" });
    expect(await usdcOf(trader)).toBe(USDC(40));
    const coins = BigInt(buy.amountOut);

    const sell = await traded(trader, coin.mint, "sell", coins);
    expect(await usdcOf(trader)).toBe(USDC(40) + BigInt(sell.amountOut));
    expect(BigInt(sell.amountOut)).toBeGreaterThan(USDC(9.7));

    const { trades } = TradeList.parse(await (await fetch(`${env().apiUrl}/v1/launches/${coin.mint}/trades`)).json());
    expect(trades.map((t) => [t.side, t.quoteAmount, t.baseAmount])).toEqual([
      ["sell", sell.amountOut, coins.toString()],
      ["buy", USDC(10).toString(), coins.toString()],
    ]);
    // The price is in whole USDC per whole coin: a fresh curve raising 150 USDC for 793.1B coins starts near 5e-11.
    expect(trades[1]!.price).toBeGreaterThan(1e-11);
    expect(trades[1]!.price).toBeLessThan(1e-9);
    const { launch: summary } = await getLaunch(coin.mint);
    expect(summary).toMatchObject({ quote: { symbol: "USDC", decimals: 6 }, graduationTarget: usdc.raw, curve: { status: "live" } });
    expect(BigInt(summary!.curve.raised)).toBeLessThan(USDC(0.2));
  });
});
