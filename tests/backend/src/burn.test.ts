// Burn and Flywheel (#18): 60% of revenue buys the Platform Token and burns it, 5% buys the top graduated coins by the
// published rule and burns them, every buy and burn on the Ledger. `meteora-burn.test.ts` follows the budgets to the
// lamport on an API of its own; this file holds what the suite's shared stack can show: the operator's two settings, a
// Reward Launch's coin burned without touching its holders' tax, and the Cron Triggers.
import { describe, expect, it } from "vitest";
import { PublicKey, type Keypair } from "@solana/web3.js";
import { getAssociatedTokenAddressSync, getMint, TOKEN_2022_PROGRAM_ID } from "@solana/spl-token";
import { BudgetsPage, BurnsPage } from "@launchpad/contract";
import { BURN_CRON, FEE_COLLECTOR_CRON } from "@launchpad/stack";
import { migrateCurve } from "@launchpad/localnet";
import { connection, deliverWebhook, env, fundedWallet, launch, launchedCoin, quote, SOL, tokenBalance, trade } from "./client";

const api = (path: string, init?: RequestInit) => fetch(`${env().apiUrl}${path}`, init);
const operator = () => ({ authorization: `Bearer ${env().operatorToken}`, "content-type": "application/json" });
const burns = async () => BurnsPage.parse(await (await api("/v1/burns")).json());

/** Sells a coin's curve out, has somebody else's keeper graduate it, and waits until its pool is open, all indexed. */
async function graduate(coin: { mint: string; pool: PublicKey }, trader: Keypair) {
  const buyout = await trade(trader, coin.mint, "buy", SOL(2));
  expect(buyout.quote.completesCurve).toBe(true);
  const migration = await migrateCurve(connection(), coin.pool);
  await deliverWebhook([buyout.signature, migration.signature]);
  for (let i = 0; i < 40; i++) {
    if ((await quote(coin.mint, { side: "buy", amount: SOL(0.01).toString() })).ok) return;
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error(`the pool of ${coin.mint} never opened`);
}

async function runJob(job: "burn" | "fee-collector" | "reward-rounds") {
  const res = await api(`/v1/operator/jobs/${job}`, { method: "POST", headers: operator() });
  const body = (await res.json()) as { status: string; summary: unknown; error?: string };
  expect(res.status, JSON.stringify(body)).toBe(200);
  return body;
}

describe("Burn and Flywheel", () => {
  it("stays idle until the operator names the Platform Token, and refuses a coin not launched here", async () => {
    const page = await burns();
    expect(page.shares).toEqual({ burnBps: 6000, flywheelBps: 500, flywheelTopN: 3 });
    expect(page.rule).toMatch(/60%/);
    const bad = await api("/v1/operator/platform-token", { method: "PUT", headers: operator(), body: JSON.stringify({ mint: PublicKey.unique().toBase58() }) });
    expect(bad.status).toBe(422);
    expect((await api("/v1/operator/platform-token", { method: "PUT", body: "{}" })).status).toBe(401);
  });

  it("burns a graduated Reward Launch too, and leaves the coin account that holds its harvested Reward Tax open", { timeout: 180_000 }, async () => {
    // Named as the Platform Token here; the Flywheel buys a graduated Reward Launch it picks in the same way.
    const creator = await fundedWallet();
    // Paid out in SOL: the tax harvested for the holders waits in the wallet's account of the coin, sold a slice per run.
    const { prepared, signature } = await launch(creator, { rewardTax: "300", rewardPayout: "quote", symbol: "RWB" });
    await deliverWebhook([signature]);
    const mint = new PublicKey(prepared.mint);
    const trader = await fundedWallet(60);
    await graduate({ mint: prepared.mint, pool: new PublicKey(prepared.pool) }, trader);
    // A standard coin beside it, whose pool trades bring in the revenue the Burn is funded from.
    const busy = await launchedCoin();
    await graduate(busy, trader);
    expect((await api("/v1/operator/platform-token", { method: "PUT", headers: operator(), body: JSON.stringify({ mint: prepared.mint }) })).status).toBe(200);
    const account = getAssociatedTokenAddressSync(mint, new PublicKey(env().platform.operationsWallet), false, TOKEN_2022_PROGRAM_ID);
    const supplyNow = async () => (await getMint(connection(), mint, "confirmed", TOKEN_2022_PROGRAM_ID)).supply;

    /** Revenue enough for one buy: the burn waits until its budget is worth a transaction. */
    const fund = async () => {
      for (let i = 0; i < 6 && BigInt((await burns()).budgets.burn.available) < SOL(0.012); i++) {
        await deliverWebhook([(await trade(trader, busy.mint, "buy", SOL(5))).signature]);
        await runJob("fee-collector");
      }
      const budget = BigInt((await burns()).budgets.burn.available);
      expect(budget).toBeGreaterThanOrEqual(SOL(0.012));
      return budget;
    };
    /** One Burn run: what was bought is gone from the supply, and the Ledger's spend is the buy alone. */
    const burnOnce = async (budget: bigint) => {
      const supply = await supplyNow();
      const run = await runJob("burn");
      const summary = run.summary as {
        burned: { signature: string; lamports: string; amount: string } | null;
        flywheel: { mint: string; amount: string }[];
        problems: string[];
      };
      expect(summary.problems).toEqual([]);
      expect(summary.burned).not.toBeNull();
      // The Flywheel may pick the coin in the same run, as one of the busiest graduated Launches.
      const picked = summary.flywheel.filter((f) => f.mint === prepared.mint).reduce((sum, f) => sum + BigInt(f.amount), 0n);
      expect(supply - (await supplyNow())).toBe(BigInt(summary.burned!.amount) + picked);
      expect(BigInt(summary.burned!.lamports)).toBeLessThanOrEqual(budget);
      expect(BigInt(summary.burned!.lamports)).toBeGreaterThan((budget * 98n) / 100n);
    };

    // The wallet has no account for the coin yet. The burn opens one and can't close it again, since the buy's own
    // Reward Tax is withheld in it: it stays, empty, and its rent is no part of what the buy cost.
    const budget = await fund();
    expect(await connection().getAccountInfo(account, "confirmed")).toBeNull();
    await burnOnce(budget);
    expect(await connection().getAccountInfo(account, "confirmed")).not.toBeNull();
    expect(await tokenBalance(account)).toBe(0n);

    // The holder sells out into the pool, and the sale's own Reward Tax joins what waits to be harvested.
    const holding = await tokenBalance(getAssociatedTokenAddressSync(mint, trader.publicKey, false, TOKEN_2022_PROGRAM_ID));
    await deliverWebhook([(await trade(trader, prepared.mint, "sell", holding)).signature]);
    // The Reward Engine harvests the tax into the account and sells one bounded slice of it; the rest stays there, the
    // holders' coins. Neither the Fee Collector's sweeps nor the next burn take any of them.
    await runJob("reward-rounds");
    const harvested = await tokenBalance(account);
    expect(harvested).toBeGreaterThan(0n);
    await burnOnce(await fund());
    expect(await tokenBalance(account)).toBe(harvested);
  });

  // Where a budget's buys go is the operator's setting (#184); `meteora-burn.test.ts` points both at liquidity and
  // follows each addition into its coin's one locked position.
  it("takes a budget's destination from the operator alone, and refuses one it does not know", async () => {
    const destinations = (body: unknown, headers: Record<string, string> = operator()) =>
      api("/v1/operator/budget-destinations", { method: "PUT", headers, body: JSON.stringify(body) });
    expect((await destinations({ burn: "liquidity" }, { "content-type": "application/json" })).status).toBe(401);
    expect((await destinations({ burn: "lp" })).status).toBe(400);
    expect((await destinations({})).status).toBe(400);
    expect((await destinations({ burn: "liquidity", treasury: "liquidity" })).status).toBe(400);
    expect((await burns()).destinations).toEqual({ burn: "burn", flywheel: "burn" });
  });

  it("runs on its Cron Trigger too, and the Fee Collector's sweep leaves the unspent budgets behind", async () => {
    expect((await api(`/__scheduled?cron=${encodeURIComponent(BURN_CRON)}`)).ok).toBe(true);
    expect((await api(`/__scheduled?cron=${encodeURIComponent(FEE_COLLECTOR_CRON)}`)).ok).toBe(true);
    // Every spending row of the Budget Table (ADR 0019), not the Burn's and the Flywheel's alone.
    const page = BudgetsPage.parse(await (await api("/v1/budgets")).json());
    const reserved = page.rows.reduce((sum, r) => sum + BigInt(r.availableLamports ?? "0"), 0n);
    const balance = BigInt(await connection().getBalance(new PublicKey(env().platform.operationsWallet), "confirmed"));
    expect(balance).toBeGreaterThanOrEqual(reserved);
  });
});
