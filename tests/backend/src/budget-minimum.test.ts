// A budget under its minimum waits (stoker-meteora #52, from the findings #45; ADR 0019 and ADR 0006): a spending row
// of the Budget Table is spent only once what it has left is worth a transaction, `BURN_MIN_SPEND_LAMPORTS`. Under it
// the Burn buys nothing, writes nothing and tries nothing, the budget grows with every collection, and the run after it
// passes the minimum spends it. Each row waits on its own: the Flywheel's, still under, goes on waiting.
//
// On a stack of its own: `burn.test.ts` counts every burn there has been on the suite's stack from nothing, so no other
// file may spend the Burn's or the Flywheel's budget there. The suite's minimum is tiny, so that a test's revenue is
// always worth a buy; the API that waits here is a second one on this stack whose minimum is set just above what the
// Burn's row holds.
//
// The same stack holds the Burn to one more thing, found when CI dealt `burn.test.ts` into a share behind
// `earnings-burn.test.ts`: the wallet's account of a coin may already hold some of it (a Creator's share of fees
// collected in the coin, or a unit anyone sent), and the buy then burns what it bought and leaves the rest alone.
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { PublicKey, Transaction, sendAndConfirmTransaction, type Keypair } from "@solana/web3.js";
import {
  createAssociatedTokenAccountIdempotentInstruction, createTransferCheckedInstruction, getAssociatedTokenAddressSync, getMint, TOKEN_PROGRAM_ID,
} from "@solana/spl-token";
import { BudgetsPage, JobRun, LedgerPage } from "@launchpad/contract";
import { migrateCurve } from "@launchpad/localnet";
import { freePort, startApi, startStack } from "@launchpad/stack";
import { coinsOf, connection, deliverWebhook, env, fundedWallet, launchedCoin, onStack, quote, SOL, tokenBalance, trade } from "./client";

type BurnSummary = {
  budgets: { burn: { spent: string; available: string }; flywheel: { spent: string; available: string } };
  burned: { signature: string; lamports: string; amount: string } | null;
  added: unknown;
  flywheel: { mint: string; amount: string }[];
  skipped: { mint: string; reason: string }[];
};

let own: Awaited<ReturnType<typeof startStack>>;
/** The Platform Token of this stack, and the wallet that bought its curve out. */
let token: { mint: string; buyer: Keypair };
const stops: (() => Promise<void>)[] = [];

beforeAll(async () => {
  // Solana alone: nothing here touches an EVM chain, so the stack forks none.
  const evm = process.env.STACK_EVM;
  process.env.STACK_EVM = "off";
  try {
    own = await startStack();
  } finally {
    if (evm === undefined) delete process.env.STACK_EVM;
    else process.env.STACK_EVM = evm;
  }
  // The Platform Token: a coin launched here and graduated, so the Burn has a pool to buy it in.
  await onStack(own.env, async () => {
    const coin = await launchedCoin();
    const buyer = await fundedWallet(10);
    const buyout = await trade(buyer, coin.mint, "buy", SOL(2));
    expect(buyout.quote.completesCurve).toBe(true);
    const migration = await migrateCurve(connection(), coin.pool);
    await deliverWebhook([buyout.signature, migration.signature]);
    for (let i = 0; i < 40 && !(await quote(coin.mint, { side: "buy", amount: SOL(0.01).toString() })).ok; i++) await new Promise((r) => setTimeout(r, 250));
    expect((await api("/v1/operator/platform-token", { method: "PUT", headers: operator(), body: JSON.stringify({ mint: coin.mint }) })).status).toBe(200);
    token = { mint: coin.mint, buyer };
  });
}, 400_000);

afterAll(async () => {
  for (const stop of stops.reverse()) await stop();
  await own?.stop();
}, 120_000);

const api = (path: string, init?: RequestInit) => fetch(`${env().apiUrl}${path}`, init);
const operator = () => ({ authorization: `Bearer ${env().operatorToken}`, "content-type": "application/json" });
const rowOf = async (row: "burn" | "flywheel") => {
  const r = BudgetsPage.parse(await (await api("/v1/budgets")).json()).rows.find((r) => r.row === row)!;
  return { allotted: BigInt(r.allottedLamports), spent: BigInt(r.spentLamports!), available: BigInt(r.availableLamports!) };
};
const burnsOnLedger = async () => LedgerPage.parse(await (await api("/v1/ledger?kind=burn")).json()).entries;
const supplyOf = async (mint: string) => (await getMint(connection(), new PublicKey(mint), "confirmed", TOKEN_PROGRAM_ID)).supply;
const operationsSol = () => connection().getBalance(new PublicKey(env().platform.operationsWallet), "confirmed");

async function collectFees() {
  const res = await api("/v1/operator/jobs/fee-collector", { method: "POST", headers: operator() });
  expect(res.status, await res.clone().text()).toBe(200);
}

/** Revenue on the Ledger: a buy on a new coin's curve, indexed, then claimed by the Fee Collector. */
async function revenue(sol: number) {
  const coin = await launchedCoin();
  await deliverWebhook([(await trade(await fundedWallet(), coin.mint, "buy", SOL(sol))).signature]);
  await collectFees();
}

/** One run of the Burn and Flywheel on the API at `url`. */
async function burnRun(url: string) {
  const res = await fetch(`${url}/v1/operator/jobs/burn`, { method: "POST", headers: operator() });
  const run = JobRun.parse(await res.json());
  expect(res.status, JSON.stringify(run)).toBe(200);
  return run.summary as BurnSummary;
}

describe("a budget under its minimum", () => {
  test("waits and grows, is spent by the run after it passes the minimum, and each row waits on its own", () => onStack(own.env, async () => {
    await collectFees();
    const start = await rowOf("burn");
    expect(start).toMatchObject({ spent: 0n });
    expect(start.available).toBeGreaterThan(0n);

    // The API that waits: the same stack, database and keys, with a minimum 0.002 SOL above what the Burn's row holds.
    const step = SOL(0.002);
    const minimum = start.available + step;
    const port = await freePort();
    const waiting = await startApi({
      port, databaseUrl: own.env.databaseUrl, vars: { ...own.env.apiVars, PUBLIC_API_URL: `http://127.0.0.1:${port}`, BURN_MIN_SPEND_LAMPORTS: minimum.toString() },
    });
    stops.push(waiting.stop);
    const supply = await supplyOf(token.mint);
    const sol = await operationsSol();

    /** A run that must spend nothing of either row: no buy, no entry, no transaction, and nothing it calls skipped. */
    const idle = async () => {
      const before = { burn: await rowOf("burn"), flywheel: await rowOf("flywheel") };
      const run = await burnRun(waiting.url);
      expect(run).toMatchObject({ burned: null, added: null, flywheel: [], skipped: [] });
      expect(run.budgets.burn).toEqual({ shareBps: expect.any(Number), spent: "0", available: before.burn.available.toString() });
      expect({ burn: await rowOf("burn"), flywheel: await rowOf("flywheel") }).toEqual(before);
      expect(await burnsOnLedger()).toEqual([]);
      expect(await supplyOf(token.mint)).toBe(supply);
    };

    // Under the minimum: the budget is there, and waits.
    await idle();
    expect(await operationsSol()).toBe(sol);

    // A collection adds to it without bringing it to the minimum: it has grown, and still waits.
    await revenue(0.1);
    const grown = await rowOf("burn");
    expect(grown.available).toBeGreaterThan(start.available);
    expect(grown.available).toBeLessThan(minimum);
    await idle();

    // Collections bring it past the minimum, and the next run spends it: the Platform Token is bought and burned.
    for (let i = 0; i < 6 && (await rowOf("burn")).available < minimum; i++) await revenue(0.5);
    const ready = await rowOf("burn");
    expect(ready.available).toBeGreaterThanOrEqual(minimum);
    const flywheel = await rowOf("flywheel");
    expect(flywheel.available).toBeGreaterThan(0n);
    expect(flywheel.available).toBeLessThan(minimum);
    const run = await burnRun(waiting.url);
    expect(run.burned).not.toBeNull();
    const spent = BigInt(run.burned!.lamports);
    // All of the budget but the slippage allowance, and never more than it.
    expect(spent).toBeLessThanOrEqual(ready.available);
    expect(spent).toBeGreaterThan((ready.available * 98n) / 100n);
    expect(supply - (await supplyOf(token.mint))).toBe(BigInt(run.burned!.amount));
    expect(await rowOf("burn")).toEqual({ allotted: ready.allotted, spent, available: ready.available - spent });
    expect((await burnsOnLedger()).map((e) => e.signature)).toEqual([run.burned!.signature, run.burned!.signature]);

    // The Flywheel's row is under the same minimum still: the run that spent the Burn's left it alone.
    expect(run).toMatchObject({ flywheel: [], skipped: [] });
    expect(await rowOf("flywheel")).toEqual(flywheel);
  }), 300_000);
});

describe("the Burn's buy", () => {
  test("burns what it bought and leaves alone what the operations wallet already held of the coin", () => onStack(own.env, async () => {
    // Anyone can send the operations wallet a coin, and it holds a Creator's share of fees collected in a coin until
    // that is forwarded: here a holder sends it a thousand units of the Platform Token.
    const mint = new PublicKey(token.mint);
    const operations = new PublicKey(env().platform.operationsWallet);
    const account = getAssociatedTokenAddressSync(mint, operations);
    const sent = 1_000n;
    expect(await coinsOf(token.mint, token.buyer)).toBeGreaterThan(sent);
    const before = await tokenBalance(account);
    await sendAndConfirmTransaction(connection(), new Transaction().add(
      createAssociatedTokenAccountIdempotentInstruction(token.buyer.publicKey, account, operations, mint),
      createTransferCheckedInstruction(getAssociatedTokenAddressSync(mint, token.buyer.publicKey), mint, account, token.buyer.publicKey, sent, 6),
    ), [token.buyer], { commitment: "confirmed" });
    expect(await tokenBalance(account)).toBe(before + sent);

    // A budget worth a buy on the stack's own API, whose minimum is tiny; the Flywheel's picks are this coin alone.
    await revenue(0.5);
    const budget = await rowOf("burn");
    const supply = await supplyOf(token.mint);
    const run = await burnRun(env().apiUrl);
    expect(run.burned).not.toBeNull();
    expect(BigInt(run.burned!.lamports)).toBeLessThanOrEqual(budget.available);
    expect(run.skipped).toEqual([]);
    // Everything bought was burned, by the Burn and by the Flywheel, and the units the wallet held are still there.
    const bought = BigInt(run.burned!.amount) + run.flywheel.reduce((sum, f) => sum + BigInt(f.amount), 0n);
    expect(run.flywheel.every((f) => f.mint === token.mint)).toBe(true);
    expect(supply - (await supplyOf(token.mint))).toBe(bought);
    expect(await tokenBalance(account)).toBe(before + sent);
  }), 300_000);
});
