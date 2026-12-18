// Graduation through the suite's own API: a curve that sells out waits for anybody to graduate it into its DAMM v2 pool,
// and the coin then trades there through the same endpoints. Here the Graduations are somebody else's keeper's
// (`migrateCurve`), sent with nothing of the API's run. The platform's own keeper, the one locked position, the chart
// and the history across the Graduation and the alert for a curve nobody graduates are `meteora-tracer.test.ts` and
// `meteora-indexer.test.ts`; what the pool's trades pay is `meteora-fees.test.ts`.
import { describe, expect, it } from "vitest";
import { ComputeBudgetProgram, Keypair, PublicKey, Transaction, sendAndConfirmTransaction, type TransactionInstruction } from "@solana/web3.js";
import { TOKEN_PROGRAM_ID } from "@solana/spl-token";
import BN from "bn.js";
import { tradeAccounts, WSOL_MINT } from "@launchpad/chain";
import {
  buildConfig, createConfigIx, curveSwapIx, decodeGraduatedPool, graduatedPoolKeys, launchCurveKeys, launchIx, poolSwapIx, type LaunchKeys,
} from "@launchpad/chain/meteora";
import { localnetKeys, migrateCurve } from "@launchpad/localnet";
import { CreatorEarnings, OperatorAlertList } from "@launchpad/contract";
import { GRADUATION_WATCH_CRON } from "@launchpad/stack";
import {
  SOL, chainTimePasses, coinsOf, connection, curveFees, deliverWebhook, env, fundedWallet, getLaunch, launchedCoin, listQuotes, networkFee, platformInfo, prepare, prepared, quote,
  sendLanding, solOf, trade, trades, uniqueTag,
} from "./client";

/** A launched coin whose curve a trader has bought out, with the completing buy indexed. */
async function soldOutCoin() {
  const coin = await launchedCoin();
  const trader = await fundedWallet(10);
  const buyout = await trade(trader, coin.mint, "buy", SOL(2));
  expect(buyout.quote.completesCurve).toBe(true);
  await deliverWebhook([buyout.signature]);
  return { ...coin, trader, buyout };
}

/** A coin somebody else's keeper has graduated into its pool, with the Graduation indexed. */
async function graduatedCoin() {
  const coin = await soldOutCoin();
  const migration = await migrateCurve(connection(), coin.pool);
  await deliverWebhook([migration.signature]);
  return { ...coin, migration };
}

/** Sends instructions as a wallet would with no API in between. */
const send = (payer: Keypair, instructions: TransactionInstruction[], signers: Keypair[] = []) =>
  sendAndConfirmTransaction(connection(), new Transaction().add(...instructions), [payer, ...signers], { commitment: "confirmed" });
const units = (n: number) => ComputeBudgetProgram.setComputeUnitLimit({ units: n });

const runScheduledJobs = async () => {
  const res = await fetch(`${env().apiUrl}/__scheduled?cron=${encodeURIComponent(GRADUATION_WATCH_CRON)}`);
  expect(res.ok).toBe(true);
};

async function alerts(token = env().operatorToken) {
  const res = await fetch(`${env().apiUrl}/v1/operator/alerts`, { headers: { authorization: `Bearer ${token}` } });
  return { status: res.status, alerts: res.ok ? OperatorAlertList.parse(await res.json()).alerts : [] };
}

async function alertsSentFor(mint: string) {
  const sent = (await (await fetch(env().alertSinkUrl)).json()) as { text: string; alert: { subject: string } }[];
  return sent.filter((a) => a.alert.subject === mint);
}

describe("Graduation", () => {
  it("shows a sold-out Launch as graduating, then graduated once anybody's keeper moves it to its pool", async () => {
    const { mint, pool: curve, buyout } = await soldOutCoin();
    const graduating = (await getLaunch(mint)).launch!;
    expect(graduating.curve).toMatchObject({ status: "graduating", completedAt: expect.any(String) });
    expect(graduating.graduation).toBeNull();
    const refused = await quote(mint, { side: "buy", amount: SOL(0.01).toString() });
    expect(refused.status).toBe(409);
    expect(((await refused.json()) as { error: string }).error).toMatch(/moving to its pool/);

    const migration = await migrateCurve(connection(), curve);
    expect(await (await deliverWebhook([migration.signature])).json()).toEqual({ launched: 0, traded: 0, graduated: 1, airdropped: 0 });
    const graduated = (await getLaunch(mint)).launch!;
    expect(graduated.curve).toEqual({ ...graduating.curve, status: "graduated" });
    expect(graduated.graduation).toEqual({
      pool: migration.pool.toBase58(),
      signature: migration.signature,
      graduatedAt: expect.any(String),
      // Who sent it: a wallet that is nobody of ours.
      sender: localnetKeys().keeper.publicKey.toBase58(),
      price: null,
      // The Graduation Fee (ADR 0015) is fixed as the Graduation is indexed, and nothing of it is withheld until the
      // Fee Collector has collected something for the Creator.
      fee: { lamports: env().graduationFeeLamports, withheld: "0", paidLamports: "0", settledAt: null },
      // What Meteora kept of the raise: 0.2% of the Graduation Target for a standard coin (ADR 0031).
      venueKept: ((BigInt(env().platform.graduationTargetLamports) * 20n) / 10_000n).toString(),
      // On the Creator Ladder's first tier, like every coin from its launch, with no Active Day yet (ADR 0020).
      creatorTier: { tier: 1, activeDays: 0, reachedAt: null, next: { tier: 2, activeDays: expect.any(Number) } },
    });
    expect(Date.parse(graduated.graduation!.graduatedAt)).toBeGreaterThanOrEqual(Date.parse(graduating.curve.completedAt!));

    // Replays change nothing.
    expect(await (await deliverWebhook([migration.signature, buyout.signature])).json()).toEqual({ launched: 0, traded: 0, graduated: 0, airdropped: 0 });
    expect((await getLaunch(mint)).launch).toEqual(graduated);
  });
});

describe("trading after Graduation", () => {
  it("fails a pool trade that would fill worse than the chosen slippage, costing only the network fee", async () => {
    const { mint } = await graduatedCoin();
    const slow = await fundedWallet();
    const fast = await fundedWallet();
    const p = await prepared(slow, mint, "buy", SOL(0.1), 50);
    expect(p.quote.venue).toBe("pool");
    await trade(fast, mint, "buy", SOL(0.3));

    const sol = await solOf(slow);
    const { signature, err } = await sendLanding(p, slow);
    expect(err).toEqual({ InstructionError: [expect.any(Number), { Custom: 6002 }] }); // DAMM v2's ExceededSlippage
    expect(p.steps[err!.InstructionError![0]]).toBe("trade");
    expect(await coinsOf(mint, slow)).toBe(0n);
    expect(sol - (await solOf(slow))).toBe(await networkFee(signature));
  });

  it("works the same for a coin whose mint sorts before SOL, which turns round the two mints a pool's address is derived from", async () => {
    // Anyone can launch on a config of ours without our API, with a mint of their choosing; about 1 in 40 sorts first.
    // The config is there once anybody has prepared a launch paired with SOL; nothing more of that draft is used.
    expect((await prepare({ creator: (await fundedWallet(1)).publicKey.toBase58() })).ok).toBe(true);
    const config = new PublicKey((await listQuotes()).find((q) => q.mint === WSOL_MINT.toBase58())!.launchConfig!);
    let mint = Keypair.generate();
    while (Buffer.compare(mint.publicKey.toBuffer(), WSOL_MINT.toBuffer()) >= 0) mint = Keypair.generate();
    const creator = await fundedWallet();
    const keys: LaunchKeys = {
      config, creator: creator.publicKey, payer: creator.publicKey, baseMint: mint.publicKey, quoteMint: WSOL_MINT, quoteTokenProgram: TOKEN_PROGRAM_ID, token2022: false,
    };
    const tag = uniqueTag();
    const launched = await send(creator, [units(600_000), launchIx(keys, { name: `First ${tag}`, symbol: `FST${tag}`, uri: "https://example.invalid/first.json" })], [mint]);
    expect(await (await deliverWebhook([launched])).json()).toEqual({ launched: 1, traded: 0, graduated: 0, airdropped: 0 });
    const coin = mint.publicKey.toBase58();
    const trader = await fundedWallet(10);
    const buyout = await trade(trader, coin, "buy", SOL(2));
    const migration = await migrateCurve(connection(), launchCurveKeys(keys).pool);
    // The coin is the pool's token A all the same, as every graduated coin is.
    const pool = decodeGraduatedPool((await connection().getAccountInfo(migration.pool, "confirmed"))!.data);
    expect([pool.tokenAMint.toBase58(), pool.tokenBMint.toBase58()]).toEqual([coin, WSOL_MINT.toBase58()]);

    const sol = await solOf(trader);
    const buy = await trade(trader, coin, "buy", SOL(0.1));
    const rates = (await platformInfo()).feeModel.pool;
    const fees = curveFees(SOL(0.1), { trader: rates.traderBps, venue: rates.venueBps });
    expect(buy.quote).toMatchObject({ venue: "pool", fees: { raydium: fees.venue.toString(), platform: fees.platform.toString(), creator: "0" } });
    const sell = await trade(trader, coin, "sell", (await coinsOf(coin, trader)) / 2n);
    expect((await solOf(trader)) - sol).toBe(
      BigInt(sell.quote.amountOut) - BigInt(buy.quote.amountIn) - (await networkFee(buy.signature)) - (await networkFee(sell.signature)),
    );

    const signatures = [buyout.signature, migration.signature, buy.signature, sell.signature];
    expect(await (await deliverWebhook(signatures)).json()).toEqual({ launched: 0, traded: 3, graduated: 1, airdropped: 0 });
    expect((await getLaunch(coin)).launch!.graduation!.pool).toBe(migration.pool.toBase58());
    expect((await trades(coin)).map((t) => [t.venue, t.side, t.price])).toEqual([
      ["pool", "sell", sell.quote.priceAfter],
      ["pool", "buy", buy.quote.priceAfter],
      ["curve", "buy", buyout.quote.priceAfter],
    ]);
  });

  it("pays the Creator nothing on-chain, on the curve or in the pool: their share is the platform's to forward", async () => {
    const { creator, mint, trader, buyout } = await graduatedCoin();
    const earnings = async () => CreatorEarnings.parse(await (await fetch(`${env().apiUrl}/v1/creators/${creator.publicKey.toBase58()}/earnings`)).json());
    // The curve's share is half of the buyout's Platform Fee (ADR 0009); the chain itself paid the Creator nothing.
    expect(buyout.quote.fees.creator).toBe("0");
    const curveShare = (BigInt(buyout.quote.fees.platform) / 2n).toString();
    const before = await earnings();
    expect(before.launches).toEqual([expect.objectContaining({ mint, status: "graduated", curve: curveShare, pool: "0" })]);

    const held = await solOf(creator);
    const buy = await trade(trader, mint, "buy", SOL(0.2));
    const sell = await trade(trader, mint, "sell", (await coinsOf(mint, trader)) / 3n);
    expect(buy.quote.fees.creator).toBe("0");
    expect(sell.quote.fees.creator).toBe("0");
    await deliverWebhook([buy.signature, sell.signature]);
    expect(await solOf(creator)).toBe(held);

    // What the pool's trades pay is the platform's to collect from its position; the Creator's half of it counts once
    // the Fee Collector has (meteora-earnings.test.ts), so indexing the trades alone changes nothing on the creator page.
    const after = await earnings();
    expect(after.launches).toEqual(before.launches);
    expect(after.assets).toEqual(before.assets);
  });

  it("ignores the Graduations and pool trades of coins on somebody else's config", async () => {
    const other = await fundedWallet(20);
    const config = Keypair.generate();
    const built = buildConfig({ target: SOL(1) });
    await send(
      other, [createConfigIx(built, { config: config.publicKey, feeClaimer: other.publicKey, leftoverReceiver: other.publicKey, quoteMint: WSOL_MINT, payer: other.publicKey })], [config],
    );
    const mint = Keypair.generate();
    const keys: LaunchKeys = {
      config: config.publicKey, creator: other.publicKey, payer: other.publicKey, baseMint: mint.publicKey, quoteMint: WSOL_MINT, quoteTokenProgram: TOKEN_PROGRAM_ID, token2022: false,
    };
    const launched = await send(other, [units(600_000), launchIx(keys, { name: "Elsewhere", symbol: "ELSE", uri: "https://example.invalid/else.json" })], [mint]);
    const curve = launchCurveKeys(keys);
    /** A buy straight from the program that trades the coin, for whatever it gives. */
    const buy = async (amount: bigint, venue: "curve" | "pool") => {
      const amountIn = new BN(amount.toString());
      const accounts = await tradeAccounts(connection(), { ...curve, trader: other.publicKey, side: "buy", amountIn });
      const swap = { trader: other.publicKey, inputTokenAccount: accounts.quote, outputTokenAccount: accounts.base, amountIn, minimumAmountOut: new BN(0) };
      const ix = venue === "curve" ? curveSwapIx(curve, { ...swap, side: "buy" }) : poolSwapIx(graduatedPoolKeys(curve), swap);
      return send(other, [units(300_000), ...accounts.setup, ix, ...accounts.cleanup]);
    };
    const buyout = await buy(SOL(2), "curve");
    const migration = await migrateCurve(connection(), curve.pool);
    const swap = await buy(SOL(0.01), "pool");
    expect(await (await deliverWebhook([launched, buyout, migration.signature, swap])).json()).toEqual({ launched: 0, traded: 0, graduated: 0, airdropped: 0 });
    expect((await getLaunch(mint.publicKey.toBase58())).status).toBe(404);
    expect(await trades(mint.publicKey.toBase58())).toEqual([]);
  });
});

describe("the graduation watch", () => {
  it("indexes a Graduation the webhook missed instead of alerting", async () => {
    const { mint, pool: curve } = await soldOutCoin();
    const migration = await migrateCurve(connection(), curve);
    // Past the watch's threshold, on the chain's clock, which the watch reads (stoker-meteora #89).
    await chainTimePasses(Date.parse((await getLaunch(mint)).launch!.curve.completedAt!) + env().graduationAlertAfterSeconds * 1000);
    await runScheduledJobs();
    const launch = (await getLaunch(mint)).launch!;
    expect(launch.curve.status).toBe("graduated");
    expect(launch.graduation?.signature).toBe(migration.signature);
    expect((await alerts()).alerts.filter((a) => a.subject === mint)).toEqual([]);
    expect(await alertsSentFor(mint)).toEqual([]);
  });

  it("keeps operator alerts behind the operator token", async () => {
    expect((await alerts("wrong-token")).status).toBe(401);
    expect((await fetch(`${env().apiUrl}/v1/operator/alerts`)).status).toBe(401);
  });
});
