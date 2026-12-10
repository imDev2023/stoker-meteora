// Volume Rebates and referrals on Meteora (stoker-meteora #12, ADR 0031). A rebate is counted from the Platform Fee a
// trade paid on this venue, which is what the platform collects of it: a curve trade's four fifths, a pool trade's part
// that the locked position can claim, a buy and a sell alike, the platform's own wallets left out. A referred curve
// trade pays its referrer through DBC's own referral account, out of Meteora's part of the fee, so the trader pays
// what an unreferred trade pays; after Graduation no referral is paid, and the quote says so.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Keypair, PublicKey, SystemProgram, Transaction } from "@solana/web3.js";
import { getAssociatedTokenAddressSync, NATIVE_MINT } from "@solana/spl-token";
import { decodeMeteoraTransaction, type MeteoraTrade } from "@launchpad/chain/meteora";
import { BudgetsPage, LedgerPage, PreparedTrade, RebatesPage, TradeList, TradeQuote, WalletRebates, type BudgetShares, type JobRun } from "@launchpad/contract";
import { localnetKeys } from "@launchpad/localnet";
import { SOL, connection, deliverWebhook, env, fundedWallet, getLaunch, launch, listQuotes, platformInfo, quote, rawTransaction, signAndSend, solOf, tokenBalance, trade } from "./client";
import { startMeteoraApi, type MeteoraApi } from "./meteora";

const WSOL = NATIVE_MINT.toBase58();
const big = (v: { toString(): string }) => BigInt(v.toString());
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

let api: MeteoraApi;
beforeAll(async () => {
  // A wallet's rebates are paid from a tenth of the suite's minimum, so the trades of one small week reach it.
  api = await startMeteoraApi({ REBATE_MIN_LAMPORTS: "100000" });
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
        pool: await traded(inPool, poolCoin, "buy", SOL(0.4)),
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

      // Settled, but nothing paid: one wallet at most a run, and that payment is then made to look like a run that died
      // after sending it. The rebates stay in flight under its signature, and no later run may pay them again.
      const first = await api.job("rebates", "?maxWallets=1");
      expect(first.status, JSON.stringify(first)).toBe("succeeded");
      const settled = (await program()).weeks.find((w) => w.start === startOf(week).toISOString())!;
      expect(settled).toMatchObject({ capBps: SHARE_BPS, feesLamports: fees.toString(), potLamports: pot.toString(), traders: 3 });
      const largest = [paid.pool, paid.buy, paid.sell].sort((a, b) => (a.fee < b.fee ? 1 : -1))[0]!;
      const [firstPaid] = (first.summary as Summary).paid;
      expect(firstPaid).toMatchObject({ wallets: 1, lamports: share(largest.fee).toString() });

      // The curve seller's rebate, paid by hand as the job pays it, with its row left `sending`: the next run finds the
      // payment landed, records it once and pays nobody twice.
      const owed = share(paid.sell.fee);
      const { blockhash, lastValidBlockHeight } = await connection().getLatestBlockhash("confirmed");
      const tx = new Transaction({ feePayer: api.operations.publicKey, blockhash, lastValidBlockHeight }).add(
        SystemProgram.transfer({ fromPubkey: api.operations.publicKey, toPubkey: seller.publicKey, lamports: owed }),
      );
      tx.sign(api.operations);
      const before = await solOf(seller);
      const signature = await connection().sendRawTransaction(tx.serialize());
      await connection().confirmTransaction({ signature, blockhash, lastValidBlockHeight }, "confirmed");
      await api.sql`update rebates set status = 'sending', signature = ${signature}, sendable_until = ${lastValidBlockHeight} where wallet = ${seller.publicKey.toBase58()} and status = 'waiting'`;
      const run = await settle();
      expect(run.settled).toEqual([{ signature, outcome: "paid" }]);
      expect(run.problems).toEqual([]);
      expect((await solOf(seller)) - before).toBe(owed);
      const entries = await payments();
      expect(entries.filter((e) => e.destination === seller.publicKey.toBase58()).map((e) => [e.signature, e.amount])).toEqual([[signature, owed.toString()]]);
      // Every trader of the week has now been paid its part once, and the platform's wallets nothing.
      const byWallet = new Map<string, bigint>();
      for (const e of entries) byWallet.set(e.destination as string, (byWallet.get(e.destination as string) ?? 0n) + BigInt(e.amount));
      expect([...byWallet].sort()).toEqual([
        [onCurve.publicKey.toBase58(), share(paid.buy.fee)], [seller.publicKey.toBase58(), owed], [inPool.publicKey.toBase58(), share(paid.pool.fee)],
      ].sort());
      expect((await settle()).paid).toEqual([]);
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
