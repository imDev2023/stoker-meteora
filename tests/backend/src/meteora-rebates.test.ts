// Volume Rebates and referrals on Meteora (stoker-meteora #12, ADR 0031). A rebate is counted from the Platform Fee a
// trade paid on this venue, which is what the platform collects of it: a curve trade's four fifths, a pool trade's part
// that the locked position can claim, a buy and a sell alike, the platform's own wallets left out. A referred curve
// trade pays its referrer through DBC's own referral account, out of Meteora's part of the fee, so the trader pays
// what an unreferred trade pays; after Graduation no referral is paid, and the quote says so.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Keypair, PublicKey } from "@solana/web3.js";
import { getAssociatedTokenAddressSync, NATIVE_MINT } from "@solana/spl-token";
import { decodeMeteoraTransaction, type MeteoraTrade } from "@launchpad/chain/meteora";
import { BudgetsPage, LedgerPage, PreparedTrade, RebatesPage, TradeList, TradeQuote, WalletRebates, type BudgetShares, type JobRun } from "@launchpad/contract";
import { localnetKeys } from "@launchpad/localnet";
import { SOL, connection, deliverWebhook, env, fundedWallet, getLaunch, launch, listQuotes, platformInfo, quote, rawTransaction, signAndSend, solOf, tokenBalance, trade } from "./client";
import { neverLanded, startMeteoraApi, type MeteoraApi } from "./meteora";

const WSOL = NATIVE_MINT.toBase58();
const big = (v: { toString(): string }) => BigInt(v.toString());
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

let api: MeteoraApi;
beforeAll(async () => {
  api = await startMeteoraApi();
});
afterAll(async () => {
  await api?.stop();
});

const call = (path: string, init?: RequestInit) => fetch(`${env().apiUrl}${path}`, init);
const operator = () => ({ authorization: `Bearer ${env().operatorToken}`, "content-type": "application/json" });

async function coin() {
  const { prepared, signature } = await launch(await fundedWallet(10));
  await deliverWebhook([signature]);
  return prepared.mint;
}
async function traded(trader: Keypair, mint: string, side: "buy" | "sell", amount: bigint) {
  const done = await trade(trader, mint, side, amount);
  await deliverWebhook([done.signature]);
  return { ...done, fee: BigInt(done.quote.fees.platform), time: (await rawTransaction(done.signature)).blockTime! * 1000 };
}
async function graduated(trader: Keypair) {
  const mint = await coin();
  expect((await traded(trader, mint, "buy", SOL(3))).quote.completesCurve).toBe(true);
  await api.watchGraduations();
  expect((await getLaunch(mint)).launch!.curve.status).toBe("graduated");
  return mint;
}

describe("volume rebates on Meteora", () => {
  const SHARE_BPS = 2000;
  const WITH_REBATES: BudgetShares = { burn: 6000, flywheel: 500, rebates: SHARE_BPS, referrals: 0, integrators: 0, treasury: 1500 };
  const weekMs = () => env().rebateWeekSeconds * 1000;
  const ANCHOR = 4 * 86_400_000;
  const weekOf = (ms: number) => Math.floor((ms - ANCHOR) / weekMs());
  const startOf = (week: number) => new Date(ANCHOR + week * weekMs());
  const chainTime = async () => ((await connection().getBlockTime(await connection().getSlot("confirmed"))) ?? Math.floor(Date.now() / 1000)) * 1000;
  const program = async () => RebatesPage.parse(await (await call("/v1/rebates")).json());
  const walletPage = async (wallet: PublicKey) => WalletRebates.parse(await (await call(`/v1/wallets/${wallet.toBase58()}/rebates`)).json());
  const row = async () => BudgetsPage.parse(await (await call("/v1/budgets")).json()).rows.find((r) => r.row === "rebates")!;
  const payments = async () => LedgerPage.parse(await (await call("/v1/ledger?kind=rebate&limit=100")).json()).entries;
  type Summary = { settled: { signature: string; outcome: string }[]; weeks: { start: string; pot: string; traders: number }[]; paid: { signature: string; wallets: number; lamports: string }[]; inFlight: number; problems: string[] };
  const settle = async () => {
    const run: JobRun = await api.job("rebates");
    expect(run.status, JSON.stringify(run)).toBe("succeeded");
    return run.summary as Summary;
  };

  it("count a curve buy, a curve sell and a pool trade by the Platform Fee each paid, leave the platform's own wallets out, and settle a payment an earlier run left in flight", () =>
    api.on(async () => {
      const [onCurve, seller, inPool, admin] = [await fundedWallet(20), await fundedWallet(20), await fundedWallet(20), localnetKeys().admin];
      const curveCoin = await coin();
      const poolCoin = await graduated(await fundedWallet(20));
      // The seller's coins are bought before the rebates begin, so only the sell earns.
      const held = await traded(seller, curveCoin, "buy", SOL(0.2));

      // The row gets a share on this API's own Budget Table, announced ahead as any version is.
      const from = new Date(Math.max(Date.now(), await chainTime()) + env().feeChangeLeadSeconds * 1000 + 2_000);
      const announced = await call("/v1/operator/budget-table", { method: "POST", headers: operator(), body: JSON.stringify({ shares: WITH_REBATES, effectiveAt: from.toISOString(), note: "volume rebates go live" }) });
      expect(announced.status, await announced.clone().text()).toBe(201);
      while (!(Date.now() > from.getTime() + 1_000 && (await chainTime()) > from.getTime() + 1_000)) await sleep(500);
      // A week that has only just begun by the chain's clock, so the trades fit inside it.
      let week = weekOf(await chainTime());
      while ((await chainTime()) - startOf(week).getTime() > weekMs() / 4) {
        await sleep(500);
        week = weekOf(await chainTime());
      }

      const paid = {
        buy: await traded(onCurve, curveCoin, "buy", SOL(0.3)),
        sell: await traded(seller, curveCoin, "sell", BigInt(held.quote.amountOut)),
        // A pool has no target to stop at: the one trade large enough for its rebate to reach the minimum payout.
        pool: await traded(inPool, poolCoin, "buy", SOL(4)),
        // The platform's own wallets trade too, and earn nothing: the operations wallet, the admin and the treasury.
        admin: await traded(admin, curveCoin, "buy", SOL(0.2)),
        treasury: await traded(api.treasury, curveCoin, "buy", SOL(0.2)),
      };
      expect(Object.values(paid).map((p) => weekOf(p.time))).toEqual([week, week, week, week, week]);
      expect([paid.buy.quote.venue, paid.sell.quote.side, paid.pool.quote.venue]).toEqual(["curve", "sell", "pool"]);
      const fees = paid.buy.fee + paid.sell.fee + paid.pool.fee;
      const during = await program();
      expect(during.program.current).toMatchObject({ start: startOf(week).toISOString(), capBps: SHARE_BPS, feesLamports: fees.toString() });
      for (const own of [admin.publicKey, api.treasury.publicKey, api.operations.publicKey]) expect((await walletPage(own)).current).toMatchObject({ feesLamports: "0", estimateLamports: "0" });

      // The fees are collected, which is what gives the row its budget; then the week ends.
      expect((await api.job("fee-collector")).status).toBe("succeeded");
      const end = startOf(week + 1).getTime();
      while (!(Date.now() > end + 1_000 && (await chainTime()) > end + 1_000)) await sleep(500);
      const budget = BigInt((await row()).availableLamports!) - BigInt((await program()).program.waitingLamports);
      expect(budget).toBeGreaterThan(0n);
      const cap = (fees * BigInt(SHARE_BPS)) / 10_000n;
      const pot = budget < cap ? budget : cap;
      const share = (fee: bigint) => (pot * fee) / fees;
      const min = BigInt((await program()).program.minPayoutLamports);
      expect(share(paid.pool.fee)).toBeGreaterThanOrEqual(min);
      expect(share(paid.buy.fee)).toBeLessThan(min);

      // The week is settled by the fees each wallet paid, whatever the trade: the pool trader's rebate reaches the
      // minimum and is paid, the two curve traders' wait, and the platform's wallets were given nothing.
      const before = await solOf(inPool);
      const run = await settle();
      expect(run.problems).toEqual([]);
      expect((await program()).weeks.find((w) => w.start === startOf(week).toISOString())).toMatchObject({ capBps: SHARE_BPS, feesLamports: fees.toString(), potLamports: pot.toString(), traders: 3 });
      expect(run.paid).toMatchObject([{ wallets: 1, lamports: share(paid.pool.fee).toString() }]);
      expect((await solOf(inPool)) - before).toBe(share(paid.pool.fee));
      const given = async (wallet: PublicKey) => (await walletPage(wallet)).rebates.map((r) => [r.feesLamports, r.amountLamports, r.status]);
      expect(await given(inPool.publicKey)).toEqual([[paid.pool.fee.toString(), share(paid.pool.fee).toString(), "paid"]]);
      expect(await given(onCurve.publicKey)).toEqual([[paid.buy.fee.toString(), share(paid.buy.fee).toString(), "waiting"]]);
      expect(await given(seller.publicKey)).toEqual([[paid.sell.fee.toString(), share(paid.sell.fee).toString(), "waiting"]]);
      for (const own of [admin.publicKey, api.treasury.publicKey, api.operations.publicKey]) expect(await given(own)).toEqual([]);
      const signature = run.paid[0]!.signature;
      expect((await payments()).map((e) => [e.signature, e.destination, e.amount])).toEqual([[signature, inPool.publicKey.toBase58(), share(paid.pool.fee).toString()]]);

      // The same payment as a run that died right after it landed leaves it, its rebate still `sending`; and a second
      // one that was written down and never reached the chain. The next run records the first once and pays nobody
      // twice, and hands the second's rebate back to waiting.
      await api.sql`update rebates set status = 'sending', paid_at = null where signature = ${signature}`;
      const never = neverLanded();
      await api.sql`update rebates set status = 'sending', signature = ${never.signature}, sendable_until = ${never.lastValidBlockHeight} where wallet = ${onCurve.publicKey.toBase58()} and status = 'waiting'`;
      expect((await walletPage(onCurve.publicKey)).rebates.map((r) => r.status)).toEqual(["sending"]);
      const again = await settle();
      expect(again.settled.sort((a, b) => a.outcome.localeCompare(b.outcome))).toEqual([{ signature, outcome: "paid" }, { signature: never.signature, outcome: "returned" }]);
      expect(again.paid).toEqual([]);
      expect(await solOf(inPool)).toBe(before + share(paid.pool.fee));
      expect((await payments()).map((e) => e.signature)).toEqual([signature]);
      expect(await given(inPool.publicKey)).toEqual([[paid.pool.fee.toString(), share(paid.pool.fee).toString(), "paid"]]);
      expect(await given(onCurve.publicKey)).toEqual([[paid.buy.fee.toString(), share(paid.buy.fee).toString(), "waiting"]]);
    }), 420_000);
});

describe("a referred trade on Meteora", () => {
  const referred = async (trader: Keypair, mint: string, side: "buy" | "sell", amount: bigint, referrer: PublicKey) => {
    const res = await call("/v1/trades/prepare", {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ mint, trader: trader.publicKey.toBase58(), side, amount: amount.toString(), slippageBps: 100, referrer: referrer.toBase58() }),
    });
    if (!res.ok) throw new Error(`prepare failed: ${res.status} ${await res.text()}`);
    const prepared = PreparedTrade.parse(await res.json());
    const signature = await signAndSend(prepared, trader);
    await deliverWebhook([signature]);
    return { quote: prepared.quote, signature };
  };
  const quoted = async (mint: string, query: Record<string, string>) => TradeQuote.parse(await (await quote(mint, query)).json());

  it("pays the referrer out of Meteora's part of the fee, on a buy paid with SOL and on a sell: the trader pays what an unreferred trade pays, and the platform collects the same", () =>
    api.on(async () => {
      const mint = await coin();
      const [trader, referrer] = [await fundedWallet(10), Keypair.generate()];
      const p = await platformInfo();
      // The share is the program's own, stated from the chain: no setting of ours names it.
      expect(p.feeModel.referral).toEqual({ bps: (p.feeModel.curve.venueBps * 2000) / 10_000, paidBy: "venue" });
      expect((await listQuotes()).find((q) => q.mint === WSOL)!.referralShare).toEqual({ allowed: true, bps: p.feeModel.referral.bps });

      const plain = await quoted(mint, { side: "buy", amount: SOL(0.5).toString() });
      const shown = await quoted(mint, { side: "buy", amount: SOL(0.5).toString(), referrer: referrer.publicKey.toBase58() });
      expect(shown.referral).toMatchObject({ referrer: referrer.publicKey.toBase58(), applies: true, bps: p.feeModel.referral.bps, reason: null });
      // The same coins for the same SOL, and the same Platform Fee: the referral is inside the venue's part.
      expect([shown.amountOut, shown.fees.platform, shown.fees.raydium]).toEqual([plain.amountOut, plain.fees.platform, plain.fees.raydium]);
      expect(BigInt(shown.referral!.fee)).toBe((BigInt(shown.fees.raydium) * 2000n) / 10_000n);

      const account = getAssociatedTokenAddressSync(NATIVE_MINT, referrer.publicKey);
      const buy = await referred(trader, mint, "buy", SOL(0.5), referrer.publicKey);
      expect(buy.quote.referral).toEqual(shown.referral);
      // SOL arrives wrapped in the referrer's wrapped-SOL account, theirs to unwrap, as on LaunchLab.
      expect(await tokenBalance(account)).toBe(BigInt(buy.quote.referral!.fee));
      const onChain = decodeMeteoraTransaction(await rawTransaction(buy.signature)).find((e): e is MeteoraTrade => e.kind === "meteora_trade")!;
      expect(onChain.referrer?.toBase58()).toBe(referrer.publicKey.toBase58());
      expect([big(onChain.fees.referral), big(onChain.fees.trading), big(onChain.fees.protocol) + big(onChain.fees.referral)]).toEqual([
        BigInt(buy.quote.referral!.fee), BigInt(buy.quote.fees.platform), BigInt(buy.quote.fees.raydium),
      ]);

      // A referred sell pays the same way, out of what the curve pays out.
      const sell = await referred(trader, mint, "sell", BigInt(buy.quote.amountOut) / 2n, referrer.publicKey);
      expect(sell.quote.referral).toMatchObject({ applies: true, bps: p.feeModel.referral.bps });
      expect(BigInt(sell.quote.referral!.fee)).toBeGreaterThan(0n);
      expect(await tokenBalance(account)).toBe(BigInt(buy.quote.referral!.fee) + BigInt(sell.quote.referral!.fee));

      const { trades } = TradeList.parse(await (await call(`/v1/launches/${mint}/trades`)).json());
      expect(trades.map((t) => [t.signature, t.referral])).toEqual([
        [sell.signature, { referrer: referrer.publicKey.toBase58(), fee: sell.quote.referral!.fee }],
        [buy.signature, { referrer: referrer.publicKey.toBase58(), fee: buy.quote.referral!.fee }],
      ]);
    }), 240_000);

  it("is not paid after Graduation, and the quote says why", () =>
    api.on(async () => {
      const trader = await fundedWallet(20);
      const mint = await graduated(trader);
      const referrer = Keypair.generate();
      const shown = await quoted(mint, { side: "buy", amount: SOL(0.1).toString(), referrer: referrer.publicKey.toBase58() });
      expect(shown.venue).toBe("pool");
      expect(shown.referral).toEqual({ referrer: referrer.publicKey.toBase58(), applies: false, bps: 0, fee: "0", reason: expect.stringMatching(/pool now, which pays no referral fee/) });
      const buy = await referred(trader, mint, "buy", SOL(0.1), referrer.publicKey);
      expect(buy.quote.referral!.applies).toBe(false);
      expect(await connection().getAccountInfo(getAssociatedTokenAddressSync(NATIVE_MINT, referrer.publicKey), "confirmed")).toBeNull();
      const { trades } = TradeList.parse(await (await call(`/v1/launches/${mint}/trades`)).json());
      expect(trades.find((t) => t.signature === buy.signature)!.referral).toBeNull();
    }), 240_000);
});
