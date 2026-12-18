// The chain's clock and the server's are two clocks (stoker-meteora #89). Every coin, trade and sold-out curve is dated
// by its block, and a chain's block time may be behind the wall clock: by a second or two on a real cluster, by tens of
// seconds on a local chain that has run for an hour. What the API says of such a date it counts on the chain's clock.
//
// The API under test reads its chain through a stand-in (`startSolanaRpcStandIn`) that dates every block a minute late: more
// than the graduation watch's threshold, more than Copy Protection's window and two whole Rebate Weeks of this stack,
// so each test here fails on an API that looks at the wall clock. Its keeper is off, so a sold-out curve waits.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Keypair } from "@solana/web3.js";
import { CopyCheck, LedgerPage, OperatorAlertList, RebatesPage, WalletRebates } from "@launchpad/contract";
import { SOL, chainTime as suiteChainTime, env, fundedWallet, getLaunch, launch, trade, uniqueTag } from "./client";
import { startMeteoraApi, type MeteoraApi } from "./meteora";
import { startSolanaRpcStandIn, type SolanaRpcStandIn } from "./solana-rpc";

const LAG_SECONDS = 60;
const COPY_WINDOW_SECONDS = 45;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

let rpc: SolanaRpcStandIn;
let api: MeteoraApi;
beforeAll(async () => {
  rpc = await startSolanaRpcStandIn(env().rpcUrl);
  rpc.clock.lagSeconds = LAG_SECONDS;
  api = await startMeteoraApi({ RPC_URL: rpc.url, GRADUATION_KEEPER: "off" });
});
afterAll(async () => {
  await api?.stop();
  await rpc?.stop();
});

const call = (path: string, init?: RequestInit) => fetch(`${env().apiUrl}${path}`, init);

/** The chain's clock as this API sees it, in milliseconds. */
const chainTime = async () => (await suiteChainTime()) - LAG_SECONDS * 1000;

/** Has the API index a transaction as the site does: the API reads it from its own RPC, so it is dated by that clock. */
async function indexed(signature: string) {
  const res = await call(`/v1/transactions/${signature}`, { method: "POST" });
  expect(res.status, await res.clone().text()).toBe(200);
}

async function coin(fields: { name?: string; symbol?: string; exact?: boolean } = {}) {
  const { prepared, signature } = await launch(await fundedWallet(10), fields);
  await indexed(signature);
  return prepared.mint;
}

async function bought(trader: Keypair, mint: string, lamports: bigint) {
  const done = await trade(trader, mint, "buy", lamports);
  await indexed(done.signature);
  return done;
}

async function check(fields: Record<string, string>) {
  const body = new FormData();
  for (const [k, v] of Object.entries(fields)) body.set(k, v);
  const res = await call("/v1/launches/check", { method: "POST", body });
  expect(res.status, await res.clone().text()).toBe(200);
  return CopyCheck.parse(await res.json());
}

/** The API has said a line in its log, which reaches the test a moment after the answer it came with. */
const logged = (line: string) => expect.poll(api.log, { timeout: 10_000 }).toContain(line);

/** The chain gives no block time while `work` runs. */
async function withNoBlockTime(work: () => Promise<void>) {
  rpc.clock.silent = true;
  try {
    await work();
  } finally {
    rpc.clock.silent = false;
  }
}

describe("a chain whose clock is behind the wall clock", () => {
  it("alerts a sold-out curve once it has waited the threshold by the chain's clock, not before, and not while the chain gives no time", () =>
    api.on(async () => {
      const threshold = env().graduationAlertAfterSeconds * 1000;
      const alerts = async () =>
        OperatorAlertList.parse(await (await call("/v1/operator/alerts", { headers: { authorization: `Bearer ${env().operatorToken}` } })).json()).alerts;
      const mint = await coin();
      expect((await bought(await fundedWallet(20), mint, SOL(3))).quote.completesCurve).toBe(true);
      const { curve } = (await getLaunch(mint)).launch!;
      expect(curve.status).toBe("graduating");
      const completedAt = Date.parse(curve.completedAt!);
      // By the wall clock the curve has waited far past the threshold the moment it sold out.
      expect(Date.now() - completedAt).toBeGreaterThan(threshold);

      await api.watchGraduations();
      expect((await chainTime()) - completedAt, "the watch must run before the curve has waited").toBeLessThan(threshold);
      expect((await alerts()).filter((a) => a.subject === mint)).toEqual([]);

      while ((await chainTime()) <= completedAt + threshold) await sleep(250);
      await withNoBlockTime(() => api.watchGraduations());
      expect((await alerts()).filter((a) => a.subject === mint)).toEqual([]);
      await logged("the graduation watch raises no alert for a sold-out curve on this run");

      await api.watchGraduations();
      expect((await alerts()).filter((a) => a.subject === mint)).toMatchObject([
        { kind: "graduation_stuck", message: expect.stringContaining("sold out its curve 1 min ago"), resolvedAt: null },
      ]);
    }), 120_000);

  it("protects a coin's name and ticker from its launch, though its window is over by the wall clock", () =>
    api.on(async () => {
      const tag = uniqueTag();
      const [name, symbol] = [`Slow Heron ${tag}`, `SLO${tag.slice(0, 3)}X`];
      const mint = await coin({ name, symbol, exact: true });
      expect(Date.parse((await getLaunch(mint)).launch!.protection.until)).toBeLessThan(Date.now());
      const verdict = await check({ name, symbol });
      expect(verdict).toMatchObject({ protectionSeconds: COPY_WINDOW_SECONDS, name: { status: "taken", of: { mint } }, symbol: { status: "taken", of: { mint } } });
      // With no time from the chain the check still answers, by the wall clock, and the log says which clock it was.
      await withNoBlockTime(async () => void (await check({ name, symbol })));
      await logged("Copy Protection counts on the wall clock");
    }), 120_000);

  it("shows the Rebate Week being traded as the one the chain is in, and settles no week while the chain gives no time", () =>
    api.on(async () => {
      // This API's own first Budget Table, given a share for rebates an hour ago: no wait for an announced version.
      await api.sql`update budget_tables set rebates_bps = 2000, treasury_bps = 1500, effective_at = now() - interval '1 hour' where version = 1`;
      const weekMs = env().rebateWeekSeconds * 1000;
      const ANCHOR = 4 * 86_400_000;
      const into = (ms: number) => (ms - ANCHOR) % weekMs;
      const [mint, trader] = [await coin(), await fundedWallet()];
      while (into(await chainTime()) > weekMs / 4) await sleep(500);
      const now = await chainTime();
      const { quote } = await bought(trader, mint, SOL(0.2));
      const { program } = RebatesPage.parse(await (await call("/v1/rebates")).json());
      expect(program.current).toMatchObject({ start: new Date(now - into(now)).toISOString() });
      expect(BigInt(program.current!.feesLamports)).toBeGreaterThanOrEqual(BigInt(quote.fees.platform));
      const mine = WalletRebates.parse(await (await call(`/v1/wallets/${trader.publicKey.toBase58()}/rebates`)).json());
      expect(mine.current).toMatchObject({ feesLamports: quote.fees.platform });

      // The share is as old as the first table, so weeks of it are due: they wait for a run in which the chain says the time.
      const settled = async () => {
        const run = await api.job("rebates");
        expect(run.status, JSON.stringify(run)).toBe("succeeded");
        return (run.summary as { weeks: unknown[] }).weeks.length;
      };
      await withNoBlockTime(async () => expect(await settled()).toBe(0));
      await logged("the rebates job settles no week on this run");
      expect(await settled()).toBeGreaterThan(0);
    }), 120_000);

  it("dates a Graduation Fee on the Ledger by the chain, so it counts under the same Budget Table version as the collection it came out of", async () => {
    // An API of its own, whose keeper graduates the coin.
    const keeper = await startMeteoraApi({ RPC_URL: rpc.url });
    try {
      await keeper.on(async () => {
        const mint = await coin();
        await bought(await fundedWallet(20), mint, SOL(3));
        await keeper.watchGraduations();
        expect((await getLaunch(mint)).launch!.curve.status).toBe("graduated");
        const run = await keeper.job("fee-collector");
        expect(run.status, JSON.stringify(run)).toBe("succeeded");
        const { entries } = LedgerPage.parse(await (await call("/v1/ledger?kind=graduation_fee&limit=100")).json());
        expect(entries).toMatchObject([{ launch: { mint }, amount: env().graduationFeeLamports }]);
        expect(Date.parse(entries[0]!.time)).toBeLessThanOrEqual(await chainTime());
      });
    } finally {
      await keeper.stop();
    }
  }, 180_000);
});
