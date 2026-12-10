// Creator Earnings on Meteora (stoker-meteora #12, ADR 0031): a Creator's share is a share of what the platform
// collects, which is a fifth less than a trader paid. Half of every curve trade's Platform Fee, the tier's share of
// every collection from the coin's locked position (ADR 0020), the Graduation Fee withheld once (ADR 0015), and a pot
// of its own for every coin whose earnings go to a rule (ADR 0011). Each money path is seen through its faults too: a
// forward that fails or expires, SOL too little for an empty wallet, a buyback left in flight.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Keypair, PublicKey, SystemProgram, Transaction, sendAndConfirmTransaction } from "@solana/web3.js";
import { WSOL_MINT } from "@launchpad/chain";
import { CoinEarnings, CreatorEarnings, CreatorForwardList, CreatorLadderVersion, LedgerPage, type JobRun, type LedgerEntry, type TradeQuote } from "@launchpad/contract";
import { SOL, connection, deliverWebhook, env, fundedWallet, getLaunch, launch, solOf, trade, type LaunchForm } from "./client";
import { failedOnChain, neverLanded, startMeteoraApi, type MeteoraApi } from "./meteora";

const WSOL = WSOL_MINT.toBase58();
const sum = (xs: bigint[]) => xs.reduce((a, b) => a + b, 0n);
const share = (amount: bigint, bps: number) => (amount * BigInt(bps)) / 10_000n;

let api: MeteoraApi;
beforeAll(async () => {
  api = await startMeteoraApi();
});
afterAll(async () => {
  await api?.stop();
});

const call = (path: string, init?: RequestInit) => fetch(`${env().apiUrl}${path}`, init);
const operator = () => ({ authorization: `Bearer ${env().operatorToken}`, "content-type": "application/json" });
const creatorEarnings = async (creator: PublicKey) => CreatorEarnings.parse(await (await call(`/v1/creators/${creator.toBase58()}/earnings`)).json());
const coinEarnings = async (mint: string) => CoinEarnings.parse(await (await call(`/v1/launches/${mint}/earnings`)).json());
const forwards = async (creator: PublicKey) => CreatorForwardList.parse(await (await call(`/v1/creators/${creator.toBase58()}/forwards`)).json()).forwards;

type ForwardSent = { creator: string; mint: string; amount: string; signature: string; outcome: string; error?: string };
type Buyback = { mint: string; kind: string; venue: string; signature: string; outcome: string; spent: string | null; coins: string | null; error?: string };
type ForwardSummary = {
  settled: { signature: string; outcome: string }[]; graduationFees: { mint: string; amount: string; settled: boolean }[]; sent: ForwardSent[]; belowMinimum: number; problems: string[];
  rules: { settled: { signature: string; outcome: string }[]; buybacks: Buyback[]; belowMinimum: number; skipped: { mint: string; reason: string }[]; problems: string[] };
};
const forwardOf = (run: JobRun) => run.summary as ForwardSummary;

async function collect() {
  const run = await api.job("fee-collector");
  if (run.status !== "succeeded") throw new Error(`the Fee Collector failed: ${JSON.stringify(run)}`);
  return run.summary as { tiers: { mint: string; tier: number; activeDays: number }[]; graduationFees: { mint: string; amount: string }[] };
}
async function forward() {
  const run = await api.job("creator-forward");
  if (run.status !== "succeeded") throw new Error(`the Creator Forward failed: ${JSON.stringify(run)}`);
  return forwardOf(run);
}

async function ledger(kind: string): Promise<LedgerEntry[]> {
  const entries: LedgerEntry[] = [];
  for (let before: string | null = ""; before !== null; ) {
    const page: LedgerPage = LedgerPage.parse(await (await call(`/v1/ledger?kind=${kind}&limit=100${before ? `&before=${encodeURIComponent(before)}` : ""}`)).json());
    entries.push(...page.entries);
    before = page.next;
  }
  return entries.reverse();
}

async function coinOf(creator: Keypair, form: Omit<LaunchForm, "creator"> = {}) {
  const { prepared, signature } = await launch(creator, form);
  await deliverWebhook([signature]);
  return prepared.mint;
}
async function traded(trader: Keypair, mint: string, side: "buy" | "sell", amount: bigint) {
  const done = await trade(trader, mint, side, amount);
  await deliverWebhook([done.signature]);
  return done;
}
const platformFee = (q: Pick<TradeQuote, "fees">) => BigInt(q.fees.platform);
/** The `burn` coin of the Destinations test and its landed buyback, which the test after it starts from. */
const ruled = { burn: "", buyback: "", spent: 0n, burnPot: 0n };

/** The chain's clock, which dates a trade and a Ledger entry; it need not agree with the wall clock. */
async function chainTime() {
  const time = await connection().getBlockTime(await connection().getSlot("confirmed"));
  return new Date((time ?? Math.floor(Date.now() / 1000)) * 1000);
}
async function inForce(effectiveAt: Date) {
  for (;;) {
    if (Date.now() > effectiveAt.getTime() + 1_000 && (await chainTime()).getTime() > effectiveAt.getTime() + 1_000) return;
    await new Promise((r) => setTimeout(r, 500));
  }
}

describe("a Creator's share on Meteora", () => {
  it("is half of what the platform collects on the curve, then each tier's share of the locked position's fees, less the Graduation Fee once", () =>
    api.on(async () => {
      const creator = await fundedWallet(10);
      const trader = await fundedWallet(30);
      const mint = await coinOf(creator);
      const buy = await traded(trader, mint, "buy", SOL(0.6));
      const sell = await traded(trader, mint, "sell", BigInt(buy.quote.amountOut) / 3n);
      // Earned as the trades are indexed: half of each trade's Platform Fee, which is four fifths of the fee it paid.
      const onCurve = share(platformFee(buy.quote), 5000) + share(platformFee(sell.quote), 5000);
      let e = await creatorEarnings(creator.publicKey);
      expect(e.assets).toMatchObject([{ quote: { mint: WSOL }, earned: onCurve.toString(), forwarded: "0", pending: onCurve.toString() }]);
      // Owed only once the coin's own curve has been claimed: nothing is forwarded before.
      expect((await forward()).sent).toEqual([]);

      await collect();
      let held = await solOf(creator);
      expect((await forward()).sent).toMatchObject([{ creator: creator.publicKey.toBase58(), mint: WSOL, amount: onCurve.toString(), outcome: "paid" }]);
      expect((await solOf(creator)) - held).toBe(onCurve);

      // A quick ladder of this database's own: the second tier after one Active Day, the top after two, a day on which the pool traded half the Graduation Target.
      const lead = env().feeChangeLeadSeconds * 1000;
      const from = new Date(Math.max(Date.now(), (await chainTime()).getTime()) + lead + 2_000);
      const quick = { secondBps: 6000, secondActiveDays: 1, topBps: 7000, topActiveDays: 2, activeDayFloorBps: 5000 };
      const announced = await call("/v1/operator/creator-ladder", { method: "POST", headers: operator(), body: JSON.stringify({ ...quick, effectiveAt: from.toISOString(), note: "a quick ladder" }) });
      expect(announced.status, await announced.clone().text()).toBe(201);
      CreatorLadderVersion.parse(await announced.json());

      // The rest of the curve, and Graduation by the watch.
      const buyout = await traded(trader, mint, "buy", SOL(3));
      expect(buyout.quote.completesCurve).toBe(true);
      await api.watchGraduations();
      const graduated = (await getLaunch(mint)).launch!;
      expect(graduated.graduation).not.toBeNull();
      await inForce(from);
      const lastOfCurve = share(platformFee(buyout.quote), 5000);

      // A pool trade under the floor is no Active Day: the first collection from the locked position is shared on the
      // first tier, half, and the last of the curve's fees is collected with it.
      const target = BigInt(graduated.graduationTarget);
      const first = await traded(trader, mint, "buy", target / 10n);
      expect((await collect()).tiers.filter((t) => t.mint === mint)).toEqual([]);
      const poolFees = async () => (await ledger("pool_fee")).filter((e) => e.launch?.mint === mint).map((e) => BigInt(e.amount));
      // What the position was paid is what the trade paid it, to the raw unit the pool's fee counter rounds away.
      const [firstFee] = await poolFees();
      expect(platformFee(first.quote) - firstFee!).toBeGreaterThanOrEqual(0n);
      expect(platformFee(first.quote) - firstFee!).toBeLessThanOrEqual(1n);
      // The Graduation Fee comes out of the Creator's share of this coin, once, and the rest is forwarded.
      const fee = BigInt(env().graduationFeeLamports);
      const firstShare = share(firstFee!, 5000);
      held = await solOf(creator);
      const paid = await forward();
      expect(paid.sent).toMatchObject([{ creator: creator.publicKey.toBase58(), amount: (lastOfCurve + firstShare - fee).toString(), outcome: "paid" }]);
      expect((await solOf(creator)) - held).toBe(lastOfCurve + firstShare - fee);
      const withheld = (await ledger("graduation_fee")).filter((g) => g.launch?.mint === mint);
      expect(sum(withheld.map((g) => BigInt(g.amount)))).toBe(fee);

      // A trade above the floor makes the day an Active Day and the coin has reached the second tier: the Fee Collector
      // records it first, then collects at its share.
      await traded(trader, mint, "buy", (target * 6n) / 10n);
      expect((await collect()).tiers.filter((t) => t.mint === mint)).toEqual([{ mint, tier: 2, activeDays: 1 }]);
      const [, secondFee] = await poolFees();
      const secondShare = share(secondFee!, 6000);
      held = await solOf(creator);
      expect((await forward()).sent).toMatchObject([{ amount: secondShare.toString(), outcome: "paid" }]);
      expect((await solOf(creator)) - held).toBe(secondShare);

      // Nothing more is withheld: the fee was paid in full the first time.
      expect(sum((await ledger("graduation_fee")).filter((g) => g.launch?.mint === mint).map((g) => BigInt(g.amount)))).toBe(fee);
      e = await creatorEarnings(creator.publicKey);
      expect(e.launches).toMatchObject([{ mint, curve: (onCurve + lastOfCurve).toString(), pool: (firstShare + secondShare).toString(), tier: { tier: 2, activeDays: 1 } }]);
      expect(e.assets[0]).toMatchObject({ earned: (onCurve + lastOfCurve + firstShare + secondShare).toString(), withheld: fee.toString(), pending: "0" });
      expect(sum((await forwards(creator.publicKey)).map((f) => BigInt(f.amount)))).toBe(onCurve + lastOfCurve + firstShare + secondShare - fee);
    }), 420_000);
});

describe("a coin whose Creator Earnings go to a rule, on Meteora", () => {
  it("accrues a pot of its own from the same figures, for each Destination; the burn buys on the curve and burns what it bought", () =>
    api.on(async () => {
      const creator = await fundedWallet(20);
      const trader = await fundedWallet(30);
      const coins = {
        wallet: await coinOf(creator), holders: await coinOf(creator, { earningsDestination: "holders" }), burn: await coinOf(creator, { earningsDestination: "burn" }),
        liquidity: await coinOf(creator, { earningsDestination: "liquidity" }),
      };
      const earned: Record<string, bigint> = {};
      for (const [destination, mint] of Object.entries(coins)) earned[destination] = share(platformFee((await traded(trader, mint, "buy", SOL(0.4))).quote), 5000);
      const toRule = earned.holders! + earned.burn! + earned.liquidity!;
      expect((await creatorEarnings(creator.publicKey)).assets).toMatchObject([
        { quote: { mint: WSOL }, earned: (earned.wallet! + toRule).toString(), toRule: toRule.toString(), pending: earned.wallet!.toString(), forwarded: "0" },
      ]);

      // Collected coin by coin: each pot is its own coin's share, and none of it is another coin's.
      await collect();
      for (const destination of ["holders", "burn", "liquidity"] as const)
        expect(await coinEarnings(coins[destination]), destination).toMatchObject({ destination, collected: earned[destination]!.toString(), withheld: "0", applied: "0", waiting: earned[destination]!.toString() });
      expect(await coinEarnings(coins.wallet)).toMatchObject({ destination: "wallet", collected: earned.wallet!.toString(), applied: null, waiting: null });

      const supplyBefore = (await connection().getTokenSupply(new PublicKey(coins.burn), "confirmed")).value.amount;
      const held = await solOf(creator);
      const run = await forward();
      // The wallet's coin is forwarded and nothing else reaches the wallet.
      expect(run.sent.filter((s) => s.creator === creator.publicKey.toBase58())).toMatchObject([{ amount: earned.wallet!.toString(), outcome: "paid" }]);
      expect((await solOf(creator)) - held).toBe(earned.wallet!);
      // The burn: an exact number of coins bought on the coin's own curve for no more than the pot, and all of them burned.
      const [buyback] = run.rules.buybacks.filter((b) => b.mint === coins.burn);
      expect(buyback).toMatchObject({ kind: "burn", venue: "curve", outcome: "landed" });
      const [spent, burned] = [BigInt(buyback!.spent!), BigInt(buyback!.coins!)];
      expect(spent).toBeGreaterThan(0n);
      expect(spent).toBeLessThanOrEqual(earned.burn!);
      expect(BigInt(supplyBefore) - BigInt((await connection().getTokenSupply(new PublicKey(coins.burn), "confirmed")).value.amount)).toBe(burned);
      const after = await coinEarnings(coins.burn);
      expect(after).toMatchObject({ applied: spent.toString(), waiting: (earned.burn! - spent).toString(), totals: { spent: spent.toString(), burned: burned.toString(), buybacks: 1 } });
      expect(after.buybacks).toMatchObject([{ signature: buyback!.signature, kind: "burn", venue: "curve", status: "landed", spent: spent.toString(), burned: burned.toString() }]);
      expect((await ledger("creator_burn")).filter((e) => e.signature === buyback!.signature).map((e) => [e.asset.mint, e.amount])).toEqual([[WSOL, spent.toString()], [coins.burn, burned.toString()]]);
      // The buy is a trade of the coin like any other, by the operations wallet, which earns no rebate and pays its fee to the curve.
      // The liquidity rule waits for Graduation, its pot whole.
      expect(await coinEarnings(coins.liquidity)).toMatchObject({ applied: "0", waiting: earned.liquidity!.toString(), waitsForGraduation: true });
      expect(run.rules.problems).toEqual([]);
      Object.assign(ruled, { burn: coins.burn, buyback: buyback!.signature, spent, burnPot: earned.burn! });
    }), 300_000);

  it("settles a buyback a run that died left `sending`, without spending its share twice, and frees the budget of one that failed or expired", () =>
    api.on(async () => {
      // The landed buyback again as a run that died between its two writes leaves it: on the Ledger, its row still `sending`.
      await api.sql`update creator_buybacks set status = 'sending', spent = null, coins = null, burned = null, settled_at = null where signature = ${ruled.buyback}`;
      // While it may still land it is counted at its whole budget, never less.
      const row = (await api.sql<{ budget: string }[]>`select budget::text from creator_buybacks where signature = ${ruled.buyback}`)[0]!;
      expect((await coinEarnings(ruled.burn)).applied).toBe(row.budget);
      // Two more that never did anything: one whose transaction failed on the chain, one that never landed.
      const failed = await failedOnChain();
      const never = neverLanded();
      for (const t of [failed, never])
        await api.sql`insert into creator_buybacks (signature, mint, kind, venue, market, quote_mint, quote_decimals, coin_decimals, budget, last_valid_block_height)
          values (${t.signature}, ${ruled.burn}, 'burn', 'curve', ${ruled.burn}, ${WSOL}, 9, 6, 1000, ${t.lastValidBlockHeight})`;
      expect(BigInt((await coinEarnings(ruled.burn)).applied!)).toBe(BigInt(row.budget) + 2000n);

      const entriesBefore = (await ledger("creator_burn")).length;
      const run = await api.job("creator-forward");
      const rules = forwardOf(run).rules;
      expect(rules.settled).toEqual(expect.arrayContaining([
        { signature: ruled.buyback, outcome: "landed" }, { signature: failed.signature, outcome: "failed" }, { signature: never.signature, outcome: "expired" },
      ]));
      // Recorded once, spent once: the same two entries, and the pot is what it was after the buyback landed.
      expect((await ledger("creator_burn")).length - entriesBefore).toBe(rules.buybacks.filter((b) => b.outcome === "landed").length * 2);
      const after = await coinEarnings(ruled.burn);
      const spentSince = rules.buybacks.filter((b) => b.mint === ruled.burn && b.outcome === "landed").reduce((s, b) => s + BigInt(b.spent!), 0n);
      expect(BigInt(after.applied!)).toBe(ruled.spent + spentSince);
      expect(after.buybacks.map((b) => b.status)).not.toContain("sending");
    }), 300_000);
});

describe("a Creator Forward on Meteora that does not go through", () => {
  it("is sent again after it failed or expired, and waits while the SOL is too little for an empty wallet to hold", () =>
    api.on(async () => {
      const [failing, expiring, empty] = [await fundedWallet(10), await fundedWallet(10), await fundedWallet(10)];
      const trader = await fundedWallet(30);
      const owed: bigint[] = [];
      for (const [creator, amount] of [[failing, SOL(0.5)], [expiring, SOL(0.6)], [empty, SOL(0.06)]] as const)
        owed.push(share(platformFee((await traded(trader, await coinOf(creator), "buy", amount)).quote), 5000));
      await collect();
      // An earlier run's forward to each of the first two, written down and never paid: one failed on the chain, one never landed.
      const failed = await failedOnChain();
      const never = neverLanded();
      for (const [t, creator, amount] of [[failed, failing, owed[0]!], [never, expiring, owed[1]!]] as const)
        await api.sql`insert into creator_forwards (signature, creator, asset_mint, asset_decimals, amount, last_valid_block_height)
          values (${t.signature}, ${creator.publicKey.toBase58()}, ${WSOL}, 9, ${amount.toString()}, ${t.lastValidBlockHeight})`;
      // While either may still land it counts as paid: the Creator is shown nothing pending.
      expect((await creatorEarnings(failing.publicKey)).assets[0]).toMatchObject({ pending: "0" });

      // The third Creator's wallet holds nothing, and what it is owed is less than an account must hold to exist.
      const rent = BigInt(await connection().getMinimumBalanceForRentExemption(0, "confirmed"));
      expect(owed[2]!).toBeLessThan(rent);
      expect(owed[2]!).toBeGreaterThanOrEqual(BigInt(env().creatorForwardMinLamports));
      const balance = await solOf(empty);
      const drain = new Transaction().add(SystemProgram.transfer({ fromPubkey: empty.publicKey, toPubkey: trader.publicKey, lamports: balance - 5_000n }));
      await sendAndConfirmTransaction(connection(), drain, [empty], { commitment: "confirmed" });
      expect(await solOf(empty)).toBe(0n);

      const [heldFailing, heldExpiring] = [await solOf(failing), await solOf(expiring)];
      const run = await forward();
      expect(run.settled).toEqual(expect.arrayContaining([{ signature: failed.signature, outcome: "failed" }, { signature: never.signature, outcome: "expired" }]));
      // Both are paid by this same run, once, and the empty wallet's share waits.
      expect(run.sent.filter((s) => [failing, expiring, empty].some((c) => c.publicKey.toBase58() === s.creator)).map((s) => [s.creator, s.amount, s.outcome]).sort()).toEqual(
        [[failing.publicKey.toBase58(), owed[0]!.toString(), "paid"], [expiring.publicKey.toBase58(), owed[1]!.toString(), "paid"]].sort(),
      );
      expect([(await solOf(failing)) - heldFailing, (await solOf(expiring)) - heldExpiring, await solOf(empty)]).toEqual([owed[0]!, owed[1]!, 0n]);
      expect(run.belowMinimum).toBeGreaterThanOrEqual(1);
      expect((await forwards(failing.publicKey)).map((f) => [f.amount, f.status])).toEqual([[owed[0]!.toString(), "paid"]]);

      // Once the wallet holds SOL of its own, the next run pays it.
      const funded = new Transaction().add(SystemProgram.transfer({ fromPubkey: trader.publicKey, toPubkey: empty.publicKey, lamports: SOL(0.01) }));
      await sendAndConfirmTransaction(connection(), funded, [trader], { commitment: "confirmed" });
      expect((await forward()).sent.filter((s) => s.creator === empty.publicKey.toBase58())).toMatchObject([{ amount: owed[2]!.toString(), outcome: "paid" }]);
      expect(await solOf(empty)).toBe(SOL(0.01) + owed[2]!);
    }), 300_000);
});
