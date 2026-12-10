// The tracer bullet on Meteora (stoker-meteora #10, ADR 0031): through an API whose new launches go to Meteora, a
// Creator launches a standard coin paired with SOL on a DBC config the platform makes on first use, traders buy and
// sell it, the curve sells out, the graduation watch graduates it into a DAMM v2 pool as the keeper, and trading goes
// on there. Every amount is the API's quote, and the coin reads from the board, the coin endpoint, the trades and the
// candles like any other. The file ends on the chain alone, proving which figure DBC holds a trade's floor to.
import { appendFileSync, writeFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { ComputeBudgetProgram, Keypair, PublicKey, SYSVAR_CLOCK_PUBKEY, Transaction, sendAndConfirmTransaction, type TransactionInstruction } from "@solana/web3.js";
import { ACCOUNT_SIZE, TOKEN_2022_PROGRAM_ID, TOKEN_PROGRAM_ID, getAccount, getAssociatedTokenAddressSync, getMint } from "@solana/spl-token";
import BN from "bn.js";
import { LAUNCH_SHAPE, tradeAccounts, WSOL_MINT } from "@launchpad/chain";
import {
  buildConfig, createConfigIx, curveSwapIx, decodeCurve, decodeCurveConfig, decodeGraduatedPool, decodeMeteoraTransaction, decodePosition, graduationStep,
  launchCurve, launchIx, meteoraPdas, quoteCurveTrade, readLaunchConfig, type MeteoraGraduation,
} from "@launchpad/chain/meteora";
import { CandleList, FirstBuyQuote, PreparedLaunch, TradeQuote, type LaunchSummary } from "@launchpad/contract";
import {
  SOL, coinsOf, confirmOutcome, connection, deliverWebhook, env, fundedWallet, getLaunch, launch, listLaunches, listQuotes, networkFee, platformInfo, prepare, quote,
  rawTransaction, signAndSend, solOf, tokenBalance, trade, trades, uniqueTag,
} from "./client";
import { startMeteoraApi, type MeteoraApi } from "./meteora";

const WSOL = WSOL_MINT.toBase58();
const big = (v: { toString(): string }) => BigInt(v.toString());

let api: MeteoraApi;
beforeAll(async () => {
  api = await startMeteoraApi();
});
afterAll(async () => {
  await api?.stop();
});

/** A DBC curve and its config as the chain has them now. */
async function curveOnChain(pool: PublicKey) {
  const account = await connection().getAccountInfo(pool, "confirmed");
  const curve = decodeCurve(account!.data);
  const config = decodeCurveConfig((await connection().getAccountInfo(curve.poolState.config, "confirmed"))!.data);
  return { curve, config };
}

async function chainTime() {
  const clock = await connection().getAccountInfo(SYSVAR_CLOCK_PUBKEY, "confirmed");
  return new BN(clock!.data.subarray(32, 40), "le");
}

const candles = async (mint: string) => CandleList.parse(await (await fetch(`${env().apiUrl}/v1/launches/${mint}/candles?interval=1m`)).json()).candles;
const onBoard = async (mint: string) => (await listLaunches()).find((l) => l.mint === mint);
type ConfigRow = { config: string; venue: string; quote_mint: string; options: string; graduation_target: string; created_signature: string | null };
const registry = async (): Promise<ConfigRow[]> =>
  [...(await api.sql<(ConfigRow & { created_at: Date })[]>`select * from launch_configs`)].map(({ created_at: _made, ...row }) => (void _made, row));
const quoted = async (mint: string, side: "buy" | "sell", amount: bigint) => {
  const res = await quote(mint, { side, amount: amount.toString(), slippageBps: "100" });
  if (!res.ok) throw new Error(`quote failed: ${res.status} ${await res.text()}`);
  return TradeQuote.parse(await res.json());
};
const tokenAccountRent = () => connection().getMinimumBalanceForRentExemption(ACCOUNT_SIZE, "confirmed").then(BigInt);

/** A trade through the API with what it moved in the trader's wallet, network fee apart. */
async function traded(trader: Keypair, mint: string, side: "buy" | "sell", amount: bigint) {
  const before = { sol: await solOf(trader), coins: await coinsOf(mint, trader) };
  const asked = await quoted(mint, side, amount);
  const done = await trade(trader, mint, side, amount);
  const fee = await networkFee(done.signature);
  const after = { sol: await solOf(trader), coins: await coinsOf(mint, trader) };
  return { ...done, asked, sol: after.sol - before.sol + fee, coins: after.coins - before.coins };
}

describe("a standard coin on Meteora, through the API", () => {
  // One coin's whole life, in order: each test starts where the one before left it.
  const coin = { mint: "", pool: new PublicKey(WSOL), config: "", creator: null as unknown as Keypair, firstBuy: null as unknown as TradeQuote, launched: "" };
  let trader: Keypair;
  let graduated: LaunchSummary;

  it("offers SOL to launch against, first of all, and states the fees a trader pays as the configs carry them", () =>
    api.on(async () => {
      // What else it offers, and at which Graduation Target, is `meteora-quotes.test.ts`.
      const quotes = await listQuotes();
      expect(quotes[0]).toMatchObject({ mint: WSOL, launchable: true, graduationTarget: { raw: env().platform.graduationTargetLamports } });
      const p = await platformInfo();
      // A trader pays 1.00% on the curve and 1.25% after Graduation, a fifth of each Meteora's (ADR 0031).
      expect(p.platformFeeBps).toBe(80);
      expect(p.creatorFeeBps).toBe(0);
      expect(p.poolCreatorFeeBps).toBe(100);
      expect(p.raydiumFee).toMatchObject({ curveBps: 20, poolBps: 25 });
    }));

  it("launches with a First Buy on a config made on first use: the launch shape, and every amount the quote's", () =>
    api.on(async () => {
      expect(await registry()).toEqual([]);
      const creator = await fundedWallet(10);
      const firstBuy = SOL(0.05);
      const asked = FirstBuyQuote.parse(await (await fetch(`${env().apiUrl}/v1/launch-quote?${new URLSearchParams({ quoteMint: WSOL, firstBuy: firstBuy.toString() })}`)).json()).firstBuy;
      // The longest name and ticker the form allows, so the transaction is as large as a launch with a First Buy gets.
      const tag = uniqueTag();
      const res = await prepare({ creator: creator.publicKey.toBase58(), name: `Meteora tracer bullet coin ${tag}`.slice(0, 32).padEnd(32, "x"), symbol: `MTR${tag}X`.slice(0, 10), exact: true, firstBuy: firstBuy.toString() });
      if (!res.ok) throw new Error(`prepare failed: ${res.status} ${await res.text()}`);
      const p = PreparedLaunch.parse(await res.json());
      // Solana's limit for a transaction is 1,232 bytes; `TRACER_REPORT=<file>` writes what this one took.
      const bytes = Buffer.from(p.transaction, "base64").length;
      expect(bytes).toBeLessThanOrEqual(1232);
      if (process.env.TRACER_REPORT) writeFileSync(process.env.TRACER_REPORT, JSON.stringify({ launchWithFirstBuyBytes: bytes }));
      expect(p.firstBuy).toEqual(asked);
      expect(asked).toMatchObject({ venue: "curve", side: "buy", amountIn: firstBuy.toString(), completesCurve: false, feeBps: { raydium: 20, platform: 80, creator: 0 } });

      // The config was made by the platform's wallet for this launch, and is the launch shape at the stack's target.
      const [row] = await registry();
      expect(row).toMatchObject({ venue: "meteora", quote_mint: WSOL, options: "standard", graduation_target: env().platform.graduationTargetLamports });
      expect(row!.created_signature).toEqual(expect.any(String));
      const config = decodeCurveConfig((await connection().getAccountInfo(new PublicKey(row!.config), "confirmed"))!.data);
      expect(readLaunchConfig(config)).toEqual({ target: BigInt(env().platform.graduationTargetLamports), options: {} });
      expect(config.feeClaimer.toBase58()).toBe(env().platform.operationsWallet);
      expect(config.leftoverReceiver.toBase58()).toBe(env().platform.operationsWallet);
      const shape = launchCurve(BigInt(env().platform.graduationTargetLamports));
      expect(big(config.swapBaseAmount)).toBe(shape.swapBaseAmount);
      // 79.31% of the supply is sold, to within what pairing the target in a DAMM v2 pool takes (ADR 0031).
      const sale = big(LAUNCH_SHAPE.totalBaseSell);
      expect(sale - shape.swapBaseAmount).toBeGreaterThanOrEqual(0n);
      expect(sale - shape.swapBaseAmount).toBeLessThan(sale / 100_000n);

      const signature = await signAndSend(p, creator);
      expect(await (await deliverWebhook([signature])).json()).toEqual({ launched: 1, traded: 1, graduated: 0, airdropped: 0 });
      Object.assign(coin, { mint: p.mint, pool: new PublicKey(p.pool), config: row!.config, creator, firstBuy: asked, launched: signature });

      // The coin: 1 trillion at 6 decimals, nobody able to mint more, all of it in the curve but the First Buy's coins.
      const mint = await getMint(connection(), new PublicKey(p.mint), "confirmed");
      expect(mint.supply).toBe(big(LAUNCH_SHAPE.supply));
      expect(mint.decimals).toBe(LAUNCH_SHAPE.decimals);
      expect(mint.mintAuthority).toBeNull();
      expect(p.pool).toBe(meteoraPdas.dbc.pool(new PublicKey(row!.config), new PublicKey(p.mint), WSOL_MINT).toBase58());
      expect(await coinsOf(p.mint, creator)).toBe(BigInt(asked.amountOut));
      expect(await tokenBalance(meteoraPdas.dbc.vault(new PublicKey(p.pool), new PublicKey(p.mint)))).toBe(big(LAUNCH_SHAPE.supply) - BigInt(asked.amountOut));
      // What the curve raised is the First Buy less its fee, which stays out of the reserve.
      const { curve } = await curveOnChain(new PublicKey(p.pool));
      expect(big(curve.poolState.quoteReserve)).toBe(firstBuy - BigInt(asked.fees.raydium) - BigInt(asked.fees.platform));

      const l = (await getLaunch(p.mint)).launch!;
      expect(l).toMatchObject({
        chain: "solana", venue: "meteora", config: row!.config, pool: p.pool, creator: creator.publicKey.toBase58(), supply: LAUNCH_SHAPE.supply.toString(),
        graduationTarget: env().platform.graduationTargetLamports, rewardTax: null, creatorLock: null, graduation: null,
      });
      expect(l.curve).toEqual({ status: "live", raised: curve.poolState.quoteReserve.toString(), price: asked.priceAfter, completedAt: null });
      expect(l.market.price).toBe(asked.priceAfter);
    }), 180_000);

  it("is not the suite's own API's coin: a venue takes a launch for the platform's only on a config of its registry", async () => {
    // The suite's API runs the same decoders over the same transaction, and its registry does not hold the config.
    expect(await (await deliverWebhook([coin.launched])).json()).toEqual({ launched: 0, traded: 0, graduated: 0, airdropped: 0 });
    expect((await getLaunch(coin.mint)).status).toBe(404);
  });

  it("launches a second coin on the same config, which nobody pays for twice", () =>
    api.on(async () => {
      const second = await launch(await fundedWallet());
      await deliverWebhook([second.signature]);
      expect((await getLaunch(second.prepared.mint)).launch).toMatchObject({ venue: "meteora", config: coin.config });
      expect((await registry()).map((r) => r.config)).toEqual([coin.config]);
      // A coin with no trade yet stands at the launch shape's opening price, as the config's curve starts.
      const { curve } = await curveOnChain(new PublicKey(second.prepared.pool));
      expect(big(curve.poolState.quoteReserve)).toBe(0n);
      expect((await getLaunch(second.prepared.mint)).launch!.curve).toEqual({ status: "live", raised: "0", price: null, completedAt: null });
    }));

  it("refuses what this venue does not launch yet, in words for the Creator, before anything is made", async () => {
    // A mint that is on nobody's list.
    const otherAsset = Keypair.generate().publicKey.toBase58();
    await api.on(async () => {
      const creator = (await fundedWallet(1)).publicKey.toBase58();
      // A Stoke Launch waits for the slice that adds its tax to the coin's locked position (a Reward Launch launches:
      // `meteora-reward.test.ts`).
      const stoke = await prepare({ creator, liquidityTax: "300" });
      expect(stoke.status).toBe(422);
      expect(((await stoke.json()) as { error: string }).error).toMatch(/aren't open for new coins yet/);
      // A launch pairs with what the Quote Registry lists, and with nothing else.
      const paired = await prepare({ creator, quoteMint: otherAsset });
      expect(paired.status).toBe(400);
      expect(((await paired.json()) as { error: string }).error).toMatch(/isn't a Quote Asset/);
      expect(await registry()).toHaveLength(1);
    });
  });

  it("buys and sells on the curve at the quote, and reads from the board, the coin, the trades and the candles", () =>
    api.on(async () => {
      trader = await fundedWallet(10);
      const buy = await traded(trader, coin.mint, "buy", SOL(0.1));
      expect(buy.quote).toEqual(buy.asked);
      expect(buy.quote).toMatchObject({ venue: "curve", amountIn: SOL(0.1).toString(), completesCurve: false, priceBefore: coin.firstBuy.priceAfter });
      expect(buy.coins).toBe(BigInt(buy.quote.amountOut));
      // The wallet paid what was quoted, and the rent of its new coin account.
      expect(-buy.sol).toBe(SOL(0.1) + (await tokenAccountRent()));

      const sell = await traded(trader, coin.mint, "sell", buy.coins / 2n);
      expect(sell.quote).toEqual(sell.asked);
      expect(-sell.coins).toBe(buy.coins / 2n);
      expect(sell.sol).toBe(BigInt(sell.quote.amountOut));
      // 1% of what the curve paid out, a fifth of it Meteora's.
      const paidOut = BigInt(sell.quote.amountOut) + BigInt(sell.quote.fees.raydium) + BigInt(sell.quote.fees.platform);
      expect(BigInt(sell.quote.fees.raydium) + BigInt(sell.quote.fees.platform)).toBe((paidOut + 99n) / 100n);
      expect(await (await deliverWebhook([buy.signature, sell.signature])).json()).toEqual({ launched: 0, traded: 2, graduated: 0, airdropped: 0 });
      // A replay writes nothing.
      expect(await (await deliverWebhook([coin.launched, buy.signature, sell.signature])).json()).toEqual({ launched: 0, traded: 0, graduated: 0, airdropped: 0 });

      const { curve } = await curveOnChain(coin.pool);
      const l = (await getLaunch(coin.mint)).launch!;
      expect(l.curve).toEqual({ status: "live", raised: curve.poolState.quoteReserve.toString(), price: sell.quote.priceAfter, completedAt: null });
      expect(l.market.price).toBe(sell.quote.priceAfter);
      expect(await onBoard(coin.mint)).toMatchObject({ venue: "meteora", config: coin.config, curve: l.curve });

      const listed = await trades(coin.mint);
      expect(listed.map((t) => ({ venue: t.venue, side: t.side, trader: t.trader, baseAmount: t.baseAmount, quoteAmount: t.quoteAmount, price: t.price, fees: t.fees }))).toEqual([
        { venue: "curve", side: "sell", trader: trader.publicKey.toBase58(), baseAmount: sell.quote.amountIn, quoteAmount: sell.quote.amountOut, price: sell.quote.priceAfter, fees: sell.quote.fees },
        { venue: "curve", side: "buy", trader: trader.publicKey.toBase58(), baseAmount: buy.quote.amountOut, quoteAmount: buy.quote.amountIn, price: buy.quote.priceAfter, fees: buy.quote.fees },
        { venue: "curve", side: "buy", trader: coin.creator.publicKey.toBase58(), baseAmount: coin.firstBuy.amountOut, quoteAmount: coin.firstBuy.amountIn, price: coin.firstBuy.priceAfter, fees: coin.firstBuy.fees },
      ]);

      // The candles open at the launch shape's opening price and close where the last trade left the curve.
      const bars = await candles(coin.mint);
      expect(bars.length).toBeGreaterThan(0);
      expect(bars[0]!.open).toBe(coin.firstBuy.priceBefore);
      expect(bars.at(-1)!.close).toBe(sell.quote.priceAfter);
      expect(bars.reduce((sum, b) => sum + BigInt(b.volume), 0n)).toBe(BigInt(coin.firstBuy.amountIn) + BigInt(buy.quote.amountIn) + BigInt(sell.quote.amountOut));
    }), 180_000);

  it("fills the buy that completes the curve only as far as the curve goes, and stops trading until it has graduated", () =>
    api.on(async () => {
      const offered = SOL(2);
      const buyout = await traded(trader, coin.mint, "buy", offered);
      expect(buyout.quote).toEqual(buyout.asked);
      expect(buyout.quote.completesCurve).toBe(true);
      // A partial fill: charged for the coins the curve had left, not for what was offered.
      expect(BigInt(buyout.quote.amountIn)).toBeLessThan(offered);
      expect(-buyout.sol).toBe(BigInt(buyout.quote.amountIn));
      expect(buyout.coins).toBe(BigInt(buyout.quote.amountOut));
      await deliverWebhook([buyout.signature]);

      const { curve, config } = await curveOnChain(coin.pool);
      expect(graduationStep(curve)).toBe("migration");
      expect(big(curve.poolState.quoteReserve)).toBeGreaterThanOrEqual(big(config.migrationQuoteThreshold));
      const l = (await getLaunch(coin.mint)).launch!;
      expect(l.curve).toMatchObject({ status: "graduating", raised: curve.poolState.quoteReserve.toString(), price: buyout.quote.priceAfter, completedAt: expect.any(String) });
      expect(l.graduation).toBeNull();
      // Every coin the curve sells is sold, to the few raw units DBC's rounding keeps.
      const sold = big(LAUNCH_SHAPE.supply) - (await tokenBalance(meteoraPdas.dbc.vault(coin.pool, new PublicKey(coin.mint))));
      expect(big(config.swapBaseAmount) - sold).toBeGreaterThanOrEqual(0n);
      expect(big(config.swapBaseAmount) - sold).toBeLessThan(10_000n);

      const refused = await quote(coin.mint, { side: "buy", amount: SOL(0.01).toString() });
      expect(refused.status).toBe(409);
      expect(((await refused.json()) as { error: string }).error).toMatch(/moving to its pool/);
    }), 180_000);

  it("is graduated by one run of the graduation watch, into one locked position the platform's wallet holds", () =>
    api.on(async () => {
      const operations = new PublicKey(env().platform.operationsWallet);
      const paidBefore = BigInt(await connection().getBalance(operations, "confirmed"));
      await api.watchGraduations();
      const l = (await getLaunch(coin.mint)).launch!;
      graduated = l;
      const pool = meteoraPdas.damm.pool(new PublicKey(coin.mint), WSOL_MINT);
      expect(l.curve.status).toBe("graduated");
      // The keeper is the operations wallet: the Graduation is stored as sent by it.
      expect(l.graduation).toMatchObject({ pool: pool.toBase58(), signature: expect.any(String), price: null, sender: operations.toBase58() });
      // What Meteora kept of the raise is on the coin's Graduation as the curve's own account books it: 0.2% of the
      // Graduation Target for a standard coin (ADR 0031).
      const kept = big((await curveOnChain(coin.pool)).curve.poolState.protocolMigrationQuoteFeeAmount);
      expect(kept).toBe((BigInt(env().platform.graduationTargetLamports) * 20n) / 10_000n);
      expect(l.graduation!.venueKept).toBe(kept.toString());
      expect(await onBoard(coin.mint)).toMatchObject({ curve: { status: "graduated" }, graduation: { pool: pool.toBase58() } });
      // And it paid: the new pool's rent, its vaults', the position's and its NFT's, and two transactions' fees. The
      // keeper's floor (`KEEPER_MIN_DEFAULT_LAMPORTS` in the API, a quarter of a SOL) is sized from this figure: the
      // alert leaves room for at least five more Graduations. `TRACER_REPORT=<file>` appends what this one cost.
      const paid = paidBefore - BigInt(await connection().getBalance(operations, "confirmed"));
      expect(paid).toBeGreaterThan(0n);
      expect(paid * 5n).toBeLessThan(SOL(0.25));
      if (process.env.TRACER_REPORT) appendFileSync(process.env.TRACER_REPORT, `\n${JSON.stringify({ graduationLamports: paid.toString() })}`);

      const { curve } = await curveOnChain(coin.pool);
      expect(graduationStep(curve)).toBe("done");
      // The few raw units the curve neither sold nor pooled went to the platform.
      expect(curve.poolState.isWithdrawLeftover).toBe(1);

      // The whole graduated liquidity is one position, permanently locked, whose NFT the platform's wallet holds.
      const migration = decodeMeteoraTransaction(await rawTransaction(l.graduation!.signature)).find((e): e is MeteoraGraduation => e.kind === "meteora_graduated")!;
      expect(migration.pool.equals(pool)).toBe(true);
      expect(migration.positionOwner!.equals(operations)).toBe(true);
      const state = decodeGraduatedPool((await connection().getAccountInfo(pool, "confirmed"))!.data);
      const position = decodePosition((await connection().getAccountInfo(migration.position, "confirmed"))!.data);
      expect(position.pool.equals(pool)).toBe(true);
      expect(big(position.permanentLockedLiquidity)).toBe(big(state.liquidity));
      expect(big(position.unlockedLiquidity)).toBe(0n);
      expect(big(position.vestedLiquidity)).toBe(0n);
      expect(big(state.permanentLockLiquidity)).toBe(big(state.liquidity));
      expect(big(state.liquidity)).toBeGreaterThan(0n);
      const nft = await getAccount(connection(), meteoraPdas.damm.positionNftAccount(migration.positionNftMint), "confirmed", TOKEN_2022_PROGRAM_ID);
      expect(nft.owner.equals(operations)).toBe(true);
      expect(nft.amount).toBe(1n);
      // The pool opened at the price the curve ended on, with the coins the curve kept for it.
      expect(big(state.sqrtPrice)).toBe(big(curve.poolState.sqrtPrice));
      expect(state.tokenAMint.toBase58()).toBe(coin.mint);
      expect(state.tokenBMint.equals(WSOL_MINT)).toBe(true);
    }), 180_000);

  it("trades on in its DAMM v2 pool at the quote, and reads on from the same endpoints", () =>
    api.on(async () => {
      const before = await trades(coin.mint);
      const buy = await traded(trader, coin.mint, "buy", SOL(0.05));
      expect(buy.quote).toEqual(buy.asked);
      expect(buy.quote).toMatchObject({ venue: "pool", amountIn: SOL(0.05).toString(), completesCurve: false, feeBps: { raydium: 25, platform: 100, creator: 0 } });
      expect(buy.coins).toBe(BigInt(buy.quote.amountOut));
      expect(-buy.sol).toBe(SOL(0.05));
      // 1.25% of what was paid, a fifth of it Meteora's.
      expect(BigInt(buy.quote.fees.raydium) + BigInt(buy.quote.fees.platform)).toBe((SOL(0.05) * 125n) / 10_000n);

      const sell = await traded(trader, coin.mint, "sell", buy.coins / 2n);
      expect(sell.quote).toEqual(sell.asked);
      expect(-sell.coins).toBe(buy.coins / 2n);
      expect(sell.sol).toBe(BigInt(sell.quote.amountOut));
      await deliverWebhook([buy.signature, sell.signature]);

      const listed = await trades(coin.mint);
      expect(listed).toHaveLength(before.length + 2);
      expect(listed.slice(0, 2).map((t) => ({ venue: t.venue, side: t.side, baseAmount: t.baseAmount, quoteAmount: t.quoteAmount, price: t.price, fees: t.fees }))).toEqual([
        { venue: "pool", side: "sell", baseAmount: sell.quote.amountIn, quoteAmount: sell.quote.amountOut, price: sell.quote.priceAfter, fees: sell.quote.fees },
        { venue: "pool", side: "buy", baseAmount: buy.quote.amountOut, quoteAmount: buy.quote.amountIn, price: buy.quote.priceAfter, fees: buy.quote.fees },
      ]);
      const l = (await getLaunch(coin.mint)).launch!;
      expect(l.graduation).toMatchObject({ pool: graduated.graduation!.pool, price: sell.quote.priceAfter });
      expect(l.market.price).toBe(sell.quote.priceAfter);
      expect(l.curve).toEqual(graduated.curve);
      expect(await onBoard(coin.mint)).toMatchObject({ market: { price: sell.quote.priceAfter }, graduation: { price: sell.quote.priceAfter } });

      const bars = await candles(coin.mint);
      expect(bars.at(-1)!.close).toBe(sell.quote.priceAfter);
      // The pool's first trade found the price the curve graduated at: its candle joins the curve's.
      const first = listed.at(-(before.length + 1))!;
      expect(first.venue).toBe("pool");
      expect(Math.abs(buy.quote.priceBefore - before[0]!.price) / before[0]!.price).toBeLessThan(1e-6);
    }), 180_000);

  it("reads a LaunchLab coin beside it: one API reaches each coin through the venue it launched on", async () => {
    // A coin launched through the suite's own API, on LaunchLab, whose launch this API's Indexer is then handed.
    const { prepared: onLaunchLab, signature } = await launch(await fundedWallet());
    await deliverWebhook([signature]);
    const asTheSuitePricesIt = await quoted(onLaunchLab.mint, "buy", SOL(0.01));
    await api.on(async () => {
      expect(await (await deliverWebhook([signature])).json()).toEqual({ launched: 1, traded: 0, graduated: 0, airdropped: 0 });
      expect((await getLaunch(onLaunchLab.mint)).launch).toMatchObject({ venue: "launchlab", config: env().platform.solGlobalConfig, pool: onLaunchLab.pool });
      const there = await quoted(onLaunchLab.mint, "buy", SOL(0.01));
      const here = await quoted(coin.mint, "buy", SOL(0.01));
      // LaunchLab's curve, priced to the unit as the suite's own API prices it, and the graduated coin's DAMM v2 pool.
      expect(there).toEqual(asTheSuitePricesIt);
      expect(there.venue).toBe("curve");
      expect(here).toMatchObject({ venue: "pool", feeBps: { raydium: 25, platform: 100, creator: 0 } });
      // And it trades there: the trade is LaunchLab's own transaction, built by the venue the coin launched on.
      const buyer = await fundedWallet();
      const bought = await trade(buyer, onLaunchLab.mint, "buy", SOL(0.01));
      expect(await coinsOf(onLaunchLab.mint, buyer)).toBe(BigInt(bought.quote.amountOut));
    });
  }, 180_000);
});

describe("the figure DBC holds a trade's floor to", () => {
  // A taxed coin is the one case where what the curve sends and what reaches the wallet differ, so it is the one that
  // tells which of the two `minimum_amount_out` is checked against. The proof is the chain's alone, so this coin is made
  // on it directly, on a config of the test's own; a Reward Launch through the API is `meteora-reward.test.ts`.
  const send = async (payer: Keypair, instructions: TransactionInstruction[], signers: Keypair[] = []) =>
    sendAndConfirmTransaction(connection(), new Transaction().add(...instructions), [payer, ...signers], { commitment: "confirmed" });

  it("is what reaches the wallet, a coin's tax already withheld: a floor one raw unit above it fails, and the figure itself lands", async () => {
    const wallet = await fundedWallet(10);
    const config = Keypair.generate();
    const mint = Keypair.generate();
    const built = buildConfig({ target: SOL(1), taxBps: 300 });
    await send(wallet, [createConfigIx(built, { config: config.publicKey, feeClaimer: wallet.publicKey, leftoverReceiver: wallet.publicKey, quoteMint: WSOL_MINT, payer: wallet.publicKey })], [config]);
    await send(
      wallet,
      [
        ComputeBudgetProgram.setComputeUnitLimit({ units: 400_000 }),
        launchIx(
          { config: config.publicKey, creator: wallet.publicKey, payer: wallet.publicKey, baseMint: mint.publicKey, quoteMint: WSOL_MINT, quoteTokenProgram: TOKEN_PROGRAM_ID, token2022: true },
          { name: "Floor proof", symbol: "FLOOR", uri: "https://example.invalid/floor.json" },
        ),
      ],
      [mint],
    );
    const pool = meteoraPdas.dbc.pool(config.publicKey, mint.publicKey, WSOL_MINT);
    const keys = { pool, config: config.publicKey, baseMint: mint.publicKey, quoteMint: WSOL_MINT, baseTokenProgram: TOKEN_2022_PROGRAM_ID, quoteTokenProgram: TOKEN_PROGRAM_ID };
    const amountIn = new BN(SOL(0.1).toString());
    const state = await curveOnChain(pool);
    const q = quoteCurveTrade(state.curve, state.config, { side: "buy", amountIn, slippageBps: 0, currentPoint: await chainTime() });
    // 3% of what the curve sends is withheld on its way to the wallet.
    const sent = big(q.amountOut) + big(q.transferFees.out);
    expect(big(q.transferFees.out)).toBe((sent * 300n + 9_999n) / 10_000n);

    const buy = async (minimumAmountOut: BN) => {
      const accounts = await tradeAccounts(connection(), { ...keys, trader: wallet.publicKey, side: "buy", amountIn });
      const conn = connection();
      const { blockhash, lastValidBlockHeight } = await conn.getLatestBlockhash("confirmed");
      const tx = new Transaction({ feePayer: wallet.publicKey, blockhash, lastValidBlockHeight }).add(
        ComputeBudgetProgram.setComputeUnitLimit({ units: 300_000 }),
        ...accounts.setup,
        curveSwapIx(keys, { trader: wallet.publicKey, inputTokenAccount: accounts.quote, outputTokenAccount: accounts.base, side: "buy", amountIn, minimumAmountOut }),
        ...accounts.cleanup,
      );
      tx.sign(wallet);
      return confirmOutcome(conn, await conn.sendRawTransaction(tx.serialize(), { skipPreflight: true }), blockhash, lastValidBlockHeight);
    };
    const account = getAssociatedTokenAddressSync(mint.publicKey, wallet.publicKey, false, TOKEN_2022_PROGRAM_ID);

    // A floor one raw unit above what reaches the wallet is refused, though the curve sends far more than that before
    // the tax: DBC's ExceededSlippage, 6002. Were the floor held to what the curve sends, this buy would have landed.
    const above = await buy(q.amountOut.addn(1));
    expect(above.err).toMatchObject({ InstructionError: [expect.any(Number), { Custom: 6002 }] });
    expect(await tokenBalance(account)).toBe(0n);

    // The wallet-side figure itself is met exactly: the quote is what arrives.
    const exact = await buy(q.amountOut);
    expect(exact.err).toBeNull();
    expect(await tokenBalance(account)).toBe(big(q.amountOut));
    expect((await getAccount(connection(), account, "confirmed", TOKEN_2022_PROGRAM_ID)).amount).toBe(big(q.amountOut));
  }, 180_000);
});
