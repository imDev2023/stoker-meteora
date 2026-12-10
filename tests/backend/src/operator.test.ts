// The operator view, alerts and fee-change announcements (#22): an internal view of every Launch, round, burn and job
// run; alerts when a job fails, a round stalls or a Launch is stuck; and a Platform Fee or Creator Fee change that can
// only be prepared once its announcement's lead time has passed, for the cold admin key to sign.
// Since stoker-meteora #39 also the alert for an Operations Wallet running short, before its jobs start to fail.
import { createServer } from "node:http";
import { describe, expect, it } from "vitest";
import { Keypair, LAMPORTS_PER_SOL, SystemProgram, Transaction } from "@solana/web3.js";
import { launchlabCoder } from "@launchpad/chain";
import { localnetKeys } from "@launchpad/localnet";
import { freePort, GRADUATION_WATCH_CRON, runMigrations, startApi } from "@launchpad/stack";
import { FeeAnnouncementList, JobRun, OperatorAlertList, OperatorOverview, PlatformInfo } from "@launchpad/contract";
import { connection, env, fundedWallet, launchedCoin, trade, SOL } from "./client";
import { ownDatabase } from "./database";

const api = (path: string, init?: RequestInit) => fetch(`${env().apiUrl}${path}`, init);
const operator = () => ({ authorization: `Bearer ${env().operatorToken}`, "content-type": "application/json" });
const alerts = async () => OperatorAlertList.parse(await (await api("/v1/operator/alerts", { headers: operator() })).json()).alerts;

describe("the operator view", () => {
  it("shows every Launch, round, burn and job run at a glance, and answers where a wallet's rewards are", async () => {
    const { mint } = await launchedCoin();
    const trader = await fundedWallet();
    await trade(trader, mint, "buy", SOL(0.01));
    const res = await api("/v1/operator/overview", { headers: operator() });
    expect(res.status).toBe(200);
    const overview = OperatorOverview.parse(await res.json());
    expect(overview.launches.total).toBeGreaterThan(0);
    expect(overview.launches.byStatus.live).toBeGreaterThan(0);
    expect(overview.jobs.map((j) => j.job)).toEqual(expect.arrayContaining(["quote-registry"]));
    // Any wallet's Holder Rewards: the same lookup holders use.
    expect((await api(`/v1/wallets/${trader.publicKey.toBase58()}/rewards`)).status).toBe(200);
    expect((await api("/v1/operator/overview")).status).toBe(401);
  });

  it("raises an alert when a scheduled job fails, and resolves it when the job succeeds again", async () => {
    // A run made to fail on purpose, as the operator would to see the alert path work.
    const failed = await api("/v1/operator/jobs/fee-collector?fail=simulated", { method: "POST", headers: operator() });
    expect(failed.status).toBe(500);
    const open = (await alerts()).find((a) => a.kind === "job_failed" && a.subject === "fee-collector" && a.resolvedAt === null);
    expect(open).toBeDefined();
    expect(open!.message).toMatch(/fee-collector/);
    const ok = await api("/v1/operator/jobs/fee-collector", { method: "POST", headers: operator() });
    expect(ok.status).toBe(200);
    const resolved = (await alerts()).find((a) => a.kind === "job_failed" && a.subject === "fee-collector");
    expect(resolved!.resolvedAt).not.toBeNull();
  });
});

type PostedAlert = { text: string; alert: { kind: string; subject: string; raisedAt: string } };

/** A chat webhook of the test's own: keeps what is posted to it, and holds each answer back for `holdMs`. */
async function startWebhook(holdMs = 0) {
  const received: PostedAlert[] = [];
  let arrived: () => void = () => undefined;
  const firstPost = new Promise<void>((resolve) => (arrived = resolve));
  const server = createServer((req, res) => {
    let body = "";
    req.on("data", (d) => (body += d));
    req.on("end", () => {
      received.push(JSON.parse(body) as PostedAlert);
      arrived();
      setTimeout(() => res.writeHead(204).end(), holdMs);
    });
  });
  const port = await freePort();
  await new Promise<void>((resolve) => server.listen(port, "127.0.0.1", resolve));
  return { url: `http://127.0.0.1:${port}`, received, firstPost, stop: () => new Promise<void>((resolve) => server.close(() => resolve())) };
}

describe("the delivery of alerts, and the answer of a run made by hand (#34)", () => {
  const job = (url: string, name: string, query = "") => fetch(`${url}/v1/operator/jobs/${name}${query}`, { method: "POST", headers: operator() });

  it("posts an alert raised while no webhook was named as soon as one is", async () => {
    const h = env();
    // An API of the same deployment that was never told where alerts go, as one is before the owner sets the secret.
    const { ALERT_WEBHOOK_URL: sink, ...withoutWebhook } = h.apiVars;
    expect(sink).toBe(h.alertSinkUrl);
    const silent = await startApi({ port: await freePort(), databaseUrl: h.databaseUrl, vars: withoutWebhook });
    const since = Date.now();
    try {
      expect((await job(silent.url, "quote-registry", "?fail=simulated")).status).toBe(500);
      // A second pass with nowhere to post changes nothing: the alert is open and still owed to the webhook.
      expect((await job(silent.url, "metadata-upload")).status).toBe(200);
      const open = (await alerts()).find((a) => a.kind === "job_failed" && a.subject === "quote-registry");
      expect(open).toMatchObject({ resolvedAt: null });
      expect(Date.parse(open!.raisedAt)).toBeGreaterThanOrEqual(since - 1_000);
      const sent = async () =>
        ((await (await fetch(h.alertSinkUrl)).json()) as PostedAlert[]).filter((a) => a.alert.kind === "job_failed" && a.alert.subject === "quote-registry" && a.alert.raisedAt === open!.raisedAt);
      expect(await sent()).toEqual([]);

      // The suite's own API has the webhook, as the deployment does once the variable is set: its next pass posts the
      // alert (the pass after any job; another job's, so the failed one is not resolved first), and posts it once.
      expect((await job(h.apiUrl, "metadata-upload")).status).toBe(200);
      expect(await sent()).toHaveLength(1);
      expect((await sent())[0]!.text).toBe(open!.message);
      expect((await job(h.apiUrl, "metadata-upload")).status).toBe(200);
      expect(await sent()).toHaveLength(1);
    } finally {
      await silent.stop();
      // The job runs again, so its alert is over for every file after this one.
      expect((await job(h.apiUrl, "quote-registry")).status).toBe(200);
    }
    expect((await alerts()).find((a) => a.kind === "job_failed" && a.subject === "quote-registry")!.resolvedAt).not.toBeNull();
  }, 240_000);

  it("answers a run that failed with that run, not with a run of the same job that started after it", async () => {
    const h = env();
    // An API whose webhook is slow to answer, so the failed run's request is still posting its alert while the suite's
    // own API runs the same job: the newest run of the job is then another one, which is what the answer used to be.
    const hook = await startWebhook(3_000);
    const slow = await startApi({ port: await freePort(), databaseUrl: h.databaseUrl, vars: { ...h.apiVars, ALERT_WEBHOOK_URL: hook.url } });
    try {
      const failing = job(slow.url, "metadata-upload", "?fail=simulated");
      await hook.firstPost;
      const meanwhile = await job(h.apiUrl, "metadata-upload");
      expect(meanwhile.status).toBe(200);
      const later = JobRun.parse(await meanwhile.json());
      expect(later.status).toBe("succeeded");

      const answer = await failing;
      expect(answer.status).toBe(500);
      const failed = JobRun.parse(await answer.json());
      expect(failed).toMatchObject({ job: "metadata-upload", status: "failed", error: "failure simulated by the operator" });
      expect(failed.id).not.toBe(later.id);
      expect(Date.parse(failed.startedAt)).toBeLessThanOrEqual(Date.parse(later.startedAt));
      expect(hook.received.filter((a) => a.alert.kind === "job_failed" && a.alert.subject === "metadata-upload")).toHaveLength(1);
      // The later run was a success, so the alert the failed one raised is over.
      expect((await alerts()).find((a) => a.kind === "job_failed" && a.subject === "metadata-upload")!.resolvedAt).not.toBeNull();
    } finally {
      await slow.stop();
      await hook.stop();
    }
  }, 240_000);
});

describe("the Operations Wallet's balance (stoker-meteora #39)", () => {
  const FLOOR = LAMPORTS_PER_SOL / 2;

  /**
   * An API with an Operations Wallet, a chat webhook and a database of its own, on the suite's chain: the suite's own
   * wallet is other files' to add up, and on the suite's database every other API's graduation watch would resolve
   * this one's alert, since their wallet is not short.
   */
  async function ownApi(vars: Record<string, string>) {
    const h = env();
    const database = await ownDatabase("operations");
    const hook = await startWebhook();
    try {
      await runMigrations(database.url);
      const port = await freePort();
      // Solana alone: the fork of Robinhood Chain is the suite's own API's to index.
      const { EVM_DEPLOYMENTS: _evm, ROBINHOOD_RPC_URL: _rpc, ...solana } = h.apiVars;
      void _evm;
      void _rpc;
      const api = await startApi({ port, databaseUrl: database.url, vars: { ...solana, PUBLIC_API_URL: `http://127.0.0.1:${port}`, ALERT_WEBHOOK_URL: hook.url, ...vars } });
      return { ...api, hook, stop: async () => void (await api.stop(), await hook.stop(), await database.drop()) };
    } catch (e) {
      await hook.stop();
      await database.drop();
      throw e;
    }
  }

  it("raises one alert while the wallet is under its floor, posts it once, and resolves it once the wallet is funded", async () => {
    const chain = connection();
    const operations = Keypair.generate();
    const elsewhere = Keypair.generate().publicKey;
    const airdrop = async (lamports: number) => {
      const signature = await chain.requestAirdrop(operations.publicKey, lamports);
      await chain.confirmTransaction({ signature, ...(await chain.getLatestBlockhash("confirmed")) }, "confirmed");
    };
    /** Sends SOL out of the wallet until it holds `lamports` less than its floor, whatever the transfer's own fee. */
    const drainTo = async (under: number) => {
      const latest = await chain.getLatestBlockhash("confirmed");
      const send = (amount: number) => new Transaction({ feePayer: operations.publicKey, ...latest }).add(SystemProgram.transfer({ fromPubkey: operations.publicKey, toPubkey: elsewhere, lamports: amount }));
      const fee = (await chain.getFeeForMessage(send(1).compileMessage(), "confirmed")).value!;
      const tx = send((await chain.getBalance(operations.publicKey, "confirmed")) - fee - (FLOOR - under));
      tx.sign(operations);
      const signature = await chain.sendRawTransaction(tx.serialize());
      await chain.confirmTransaction({ signature, ...latest }, "confirmed");
      expect(await chain.getBalance(operations.publicKey, "confirmed")).toBe(FLOOR - under);
    };
    const sol = (lamports: number) => `${Math.floor(lamports / LAMPORTS_PER_SOL)}.${String(lamports % LAMPORTS_PER_SOL).padStart(9, "0")} SOL`;

    await airdrop(LAMPORTS_PER_SOL);
    const own = await ownApi({ OPERATIONS_KEY: JSON.stringify(Array.from(operations.secretKey)), OPERATIONS_FLOOR_LAMPORTS: String(FLOOR) });
    try {
      /** The graduation watch as its Cron Trigger runs it, and what its run says of the wallet. */
      const watch = async () => {
        const fired = await fetch(`${own.url}/__scheduled?cron=${encodeURIComponent(GRADUATION_WATCH_CRON)}`);
        expect(fired.status, own.log().slice(-2000)).toBe(200);
        const runs = (await (await fetch(`${own.url}/v1/operator/jobs?job=graduation-watch`, { headers: operator() })).json()) as { runs: { status: string; summary: { operationsWallet: unknown } }[] };
        expect(runs.runs[0]!.status).toBe("succeeded");
        return runs.runs[0]!.summary.operationsWallet;
      };
      const wallet = operations.publicKey.toBase58();
      const alert = async () =>
        OperatorAlertList.parse(await (await fetch(`${own.url}/v1/operator/alerts`, { headers: operator() })).json()).alerts.filter((a) => a.kind === "operations_low");
      const posted = () => own.hook.received.filter((a) => a.alert.kind === "operations_low");

      // Above the floor nothing is raised, and the run says what the wallet holds.
      expect(await watch()).toEqual({ wallet, lamports: String(LAMPORTS_PER_SOL), floorLamports: String(FLOOR), low: false });
      expect(await alert()).toEqual([]);

      // One lamport short is short: the alert names the wallet, what it holds and the floor, and reaches the webhook.
      await drainTo(1);
      expect(await watch()).toEqual({ wallet, lamports: String(FLOOR - 1), floorLamports: String(FLOOR), low: true });
      const [raised, ...others] = await alert();
      expect(others).toEqual([]);
      expect(raised).toMatchObject({ kind: "operations_low", subject: "solana", resolvedAt: null });
      expect(raised!.message).toBe(
        `The Operations Wallet ${wallet} holds ${sol(FLOOR - 1)}, under its floor of ${sol(FLOOR)}: it pays for every Graduation and every job's transactions, which fail once it runs out. Send it SOL.`,
      );
      expect(posted()).toHaveLength(1);
      expect(posted()[0]).toMatchObject({ text: raised!.message, alert: { subject: "solana", raisedAt: raised!.raisedAt } });

      // While it stays short it is the same alert: its message follows the balance, and it is not posted again.
      await drainTo(40_000_000);
      expect(await watch()).toMatchObject({ lamports: String(FLOOR - 40_000_000), low: true });
      const [still, ...more] = await alert();
      expect(more).toEqual([]);
      expect(still).toMatchObject({ raisedAt: raised!.raisedAt, resolvedAt: null });
      expect(still!.message).toContain(`holds ${sol(FLOOR - 40_000_000)}, under its floor of ${sol(FLOOR)}`);
      expect(posted()).toHaveLength(1);

      // Funded back to the floor exactly, it is no longer short, and the run that finds it so resolves the alert.
      await airdrop(40_000_000);
      expect(await watch()).toEqual({ wallet, lamports: String(FLOOR), floorLamports: String(FLOOR), low: false });
      const [resolved] = await alert();
      expect(resolved!.resolvedAt).not.toBeNull();
      expect(resolved!.raisedAt).toBe(raised!.raisedAt);
      expect(posted()).toHaveLength(1);

      // Short a second time, it is raised anew and the operator hears of it again.
      await drainTo(5_000_000);
      expect(await watch()).toMatchObject({ low: true });
      const [again, ...rest] = await alert();
      expect(rest).toEqual([]);
      expect(again!.resolvedAt).toBeNull();
      expect(Date.parse(again!.raisedAt)).toBeGreaterThan(Date.parse(raised!.raisedAt));
      expect(posted()).toHaveLength(2);
      expect(posted()[1]!.alert.raisedAt).toBe(again!.raisedAt);
    } finally {
      await own.stop();
    }
  }, 240_000);

  it("refuses a floor that is not under the sweep's float, which every sweep would leave the wallet short of", async () => {
    const h = env();
    const api = await startApi({ port: await freePort(), databaseUrl: h.databaseUrl, vars: { ...h.apiVars, OPERATIONS_FLOOR_LAMPORTS: h.sweepFloatLamports } });
    try {
      expect((await fetch(`${api.url}/health`)).status).toBe(500);
      await expect.poll(() => api.log(), { timeout: 10_000 }).toContain(`OPERATIONS_FLOOR_LAMPORTS (${h.sweepFloatLamports}) must be below SWEEP_FLOAT_LAMPORTS (${h.sweepFloatLamports})`);
    } finally {
      await api.stop();
    }
  }, 120_000);
});

describe("fee-change announcements", () => {
  it("can't be prepared before the announced time, and after it builds the admin's transaction which changes the fees", async () => {
    const original = PlatformInfo.parse(await (await api("/v1/platform")).json());
    const soon = new Date(Date.now() + 1_000).toISOString();
    const tooSoon = await api("/v1/operator/fees/announce", {
      method: "POST", headers: operator(), body: JSON.stringify({ platformFeeBps: 60, creatorFeeBps: 40, effectiveAt: soon, note: "too soon" }),
    });
    expect(tooSoon.status).toBe(422);

    const effectiveAt = new Date(Date.now() + env().feeChangeLeadSeconds * 1000 + 1_500).toISOString();
    const announced = await api("/v1/operator/fees/announce", {
      method: "POST", headers: operator(), body: JSON.stringify({ platformFeeBps: 60, creatorFeeBps: 40, effectiveAt, note: "rebalance" }),
    });
    expect(announced.status).toBe(201);
    const { id } = (await announced.json()) as { id: string };
    // Public, so everyone sees it coming.
    const list = FeeAnnouncementList.parse(await (await api("/v1/announcements")).json());
    expect(list.announcements.find((a) => a.id === id)).toMatchObject({ platformFeeBps: 60, creatorFeeBps: 40, effectiveAt, appliedSignature: null });

    const early = await api("/v1/operator/fees/prepare", { method: "POST", headers: operator(), body: JSON.stringify({ id }) });
    expect(early.status).toBe(422);
    await new Promise((r) => setTimeout(r, env().feeChangeLeadSeconds * 1000 + 2_000));
    const ready = await api("/v1/operator/fees/prepare", { method: "POST", headers: operator(), body: JSON.stringify({ id }) });
    expect(ready.status).toBe(200);
    const { transaction, admin, lastValidBlockHeight } = (await ready.json()) as { transaction: string; admin: string; lastValidBlockHeight: number };
    expect(admin).toBe(env().platform.admin);

    // The cold admin key signs it (here the local chain's admin) and the PlatformConfig changes on-chain.
    const tx = Transaction.from(Buffer.from(transaction, "base64"));
    const { admin: adminKey } = localnetKeys();
    tx.sign(adminKey);
    const signature = await connection().sendRawTransaction(tx.serialize());
    await connection().confirmTransaction({ signature, blockhash: tx.recentBlockhash!, lastValidBlockHeight }, "confirmed");
    const account = await connection().getAccountInfo(new (await import("@solana/web3.js")).PublicKey(env().platform.platformConfig));
    const config = launchlabCoder.accounts.decode("PlatformConfig", account!.data) as { fee_rate: { toString(): string }; creator_fee_rate: { toString(): string } };
    expect([config.fee_rate.toString(), config.creator_fee_rate.toString()]).toEqual(["6000", "4000"]);
    // Once the Indexer sees the change land, the platform facts follow it and the announcement records it.
    expect((await api(`/v1/transactions/${signature}`, { method: "POST" })).status).toBe(200);
    const platform = PlatformInfo.parse(await (await api("/v1/platform")).json());
    expect([platform.platformFeeBps, platform.creatorFeeBps]).toEqual([60, 40]);
    const applied = FeeAnnouncementList.parse(await (await api("/v1/announcements")).json()).announcements.find((a) => a.id === id)!;
    expect(applied.appliedSignature).toBe(signature);

    // Back to the rates the platform started with, for the other tests, the same way.
    const back = await api("/v1/operator/fees/announce", {
      method: "POST", headers: operator(),
      body: JSON.stringify({ platformFeeBps: original.platformFeeBps, creatorFeeBps: original.creatorFeeBps, effectiveAt: new Date(Date.now() + env().feeChangeLeadSeconds * 1000 + 1_500).toISOString() }),
    });
    const { id: backId } = (await back.json()) as { id: string };
    await new Promise((r) => setTimeout(r, env().feeChangeLeadSeconds * 1000 + 2_000));
    const restore = (await (await api("/v1/operator/fees/prepare", { method: "POST", headers: operator(), body: JSON.stringify({ id: backId }) })).json()) as {
      transaction: string; lastValidBlockHeight: number;
    };
    const rtx = Transaction.from(Buffer.from(restore.transaction, "base64"));
    rtx.sign(adminKey);
    const rsig = await connection().sendRawTransaction(rtx.serialize());
    await connection().confirmTransaction({ signature: rsig, blockhash: rtx.recentBlockhash!, lastValidBlockHeight: restore.lastValidBlockHeight }, "confirmed");
    expect((await api(`/v1/transactions/${rsig}`, { method: "POST" })).status).toBe(200);
    const restored = PlatformInfo.parse(await (await api("/v1/platform")).json());
    expect([restored.platformFeeBps, restored.creatorFeeBps]).toEqual([original.platformFeeBps, original.creatorFeeBps]);
  }, 120_000);
});
