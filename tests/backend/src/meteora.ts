// The stack's second venue (stoker-meteora #10): an API that launches on Meteora, beside the suite's own, which
// launches on LaunchLab until the slice that removes it. `LAUNCH_VENUE` is one value for a deployment, so a file that
// launches on Meteora starts this API for itself and points the helpers of ./client at it with `onMeteora`.
//
// It shares the suite's chain and stand-ins, and has a database and an operations wallet of its own. A database of its
// own, because the suite's jobs take every coin in theirs for one they can collect from, buy and burn: on the shared one
// a Creator Forward would pay a DBC coin's Creator out of LaunchLab's claims (`fees/creatorShares.ts` counts a curve
// trade's fee as collected once any claim of its Quote Asset has landed) and the Flywheel would pick the coin, and the
// files that assert those figures to the lamport would fail by the order they ran in. A wallet of its own, because it
// pays for every config and every Graduation here, with no entry on the suite's Ledger, out of a balance other files
// add up. A treasury of its own, so its sweeps never move the one the suite's files add up either. The Fee Collector,
// the Creator Forward and the rebates tell venues apart since #12, and the Burn and the Flywheel buy a coin where its
// own venue says since #17; the database stays its own for the Quote Registry's rows and the figures other files assert.
import { Connection, Keypair, LAMPORTS_PER_SOL, SystemProgram, Transaction } from "@solana/web3.js";
import postgres from "postgres";
import { JobRun } from "@launchpad/contract";
import { freePort, GRADUATION_WATCH_CRON, newStorage, QUOTE_REGISTRY_CRON, runMigrations, startApi, type StackEnv } from "@launchpad/stack";
import { env, onStack } from "./client";

/** What the API's operations wallet starts with: rent for its configs and for the pools it graduates, with room. */
const OPERATIONS_SOL = 20;

export type MeteoraApi = {
  /** The suite's stack with this API, its database and its operations wallet in place of the suite's own. */
  stack: StackEnv;
  /** Runs `work` with every helper of ./client acting on this API. */
  on: <T>(work: () => Promise<T>) => Promise<T>;
  /** Runs this API's graduation watch once, as its Cron Trigger would. */
  watchGraduations: () => Promise<void>;
  /** Runs this API's Quote Registry refresh once, as its Cron Trigger would, and answers how it went: a run that fails answers so, it does not throw. */
  refreshQuotes: () => Promise<{ ok: boolean; status: number; text: string }>;
  /** This API's database, as its owner. */
  sql: ReturnType<typeof postgres>;
  /** This API's operations wallet: the fee claimer of its configs, the keeper of its Graduations, the payer of its jobs. */
  operations: Keypair;
  /** This API's treasury, where its Fee Collector sweeps; a key of its own, so a test can trade as the treasury. */
  treasury: Keypair;
  /**
   * Runs one of this API's jobs once, through the operator's endpoint, and answers the run as the operator sees it,
   * failed or not: `fee-collector`, `creator-forward` or `rebates`, each of which the Fee Collector's Cron Trigger runs in
   * turn, or `burn`, the Burn and the Flywheel, which has a Cron Trigger of its own.
   */
  job: (name: "fee-collector" | "creator-forward" | "rebates" | "burn", query?: string) => Promise<JobRun>;
  /** What this API has logged so far: after a `redeploy`, what the build in its place has. */
  log: () => string;
  /**
   * Puts another build of the API in this one's place, on the same database, bucket and wallets, as a deploy does: today's
   * code, or the Worker at `entry`. No job runs by itself afterwards, as none does in the minutes after a deploy: `refreshQuotes` is
   * the first one due.
   */
  redeploy: (entry?: string) => Promise<void>;
  stop: () => Promise<void>;
};

/**
 * Starts an API whose new launches go to Meteora, on a fresh database, with its Quote Registry filled as a deploy would.
 * `settings` are this API's own in place of the suite's, as a file needs them (a short day for a Creator Lock's cliff,
 * a price source the file moves by hand, a SOL route source); `entry` is the Worker it starts, by its
 * path (`startApi`), today's unless named.
 */
export async function startMeteoraApi(settings: Record<string, string> = {}, entry?: string): Promise<MeteoraApi> {
  const suite = env();
  const name = `launchpad_meteora_${process.pid}_${Date.now()}`;
  const admin = postgres(suite.databaseAdminUrl, { max: 1, onnotice: () => {} });
  const owner = new URL(suite.databaseUrl).username;
  await admin.unsafe(`create database "${name}" owner ${owner}`);
  const dropDatabase = async () => {
    await admin.unsafe(`drop database if exists "${name}" with (force)`).catch(() => undefined);
    await admin.end();
  };
  try {
    const databaseUrl = withDatabase(suite.databaseUrl, name);
    await runMigrations(databaseUrl);
    const port = await freePort();
    const apiUrl = `http://127.0.0.1:${port}`;
    // Solana alone: the suite's own API indexes the fork of Robinhood Chain, and a second reader of it has no part here.
    const { EVM_DEPLOYMENTS: _evm, ROBINHOOD_RPC_URL: _rpc, ...suiteVars } = suite.apiVars;
    void _evm;
    void _rpc;
    const operations = Keypair.generate();
    const chain = new Connection(suite.rpcUrl, "confirmed");
    const funded = await chain.requestAirdrop(operations.publicKey, OPERATIONS_SOL * LAMPORTS_PER_SOL);
    await chain.confirmTransaction({ signature: funded, ...(await chain.getLatestBlockhash("confirmed")) }, "confirmed");
    const treasuryKey = Keypair.generate();
    // A little SOL of its own, so a test can trade as the treasury before any sweep has reached it.
    const seeded = await chain.requestAirdrop(treasuryKey.publicKey, LAMPORTS_PER_SOL);
    await chain.confirmTransaction({ signature: seeded, ...(await chain.getLatestBlockhash("confirmed")) }, "confirmed");
    const treasury = treasuryKey.publicKey.toBase58();
    const apiVars: Record<string, string> = {
      ...suiteVars, LAUNCH_VENUE: "meteora", PUBLIC_API_URL: apiUrl, OPERATIONS_KEY: JSON.stringify(Array.from(operations.secretKey)), TREASURY_WALLET: treasury, ...settings,
    };
    const storage = newStorage();
    let api = await startApi({ port, databaseUrl, vars: apiVars, entry, storage });
    const stack: StackEnv = {
      ...suite, apiUrl, databaseUrl, databaseAdminUrl: withDatabase(suite.databaseAdminUrl, name), evm: null, apiVars, treasury,
      sweepThresholdLamports: apiVars.SWEEP_THRESHOLD_LAMPORTS!, sweepFloatLamports: apiVars.SWEEP_FLOAT_LAMPORTS!, collectMinLamports: apiVars.COLLECT_MIN_LAMPORTS!,
      creatorForwardMinLamports: apiVars.CREATOR_FORWARD_MIN_LAMPORTS!, graduationFeeLamports: apiVars.GRADUATION_FEE_LAMPORTS!,
      platform: { ...suite.platform, operationsWallet: operations.publicKey.toBase58() },
    };
    const sql = postgres(databaseUrl, { max: 1, onnotice: () => {} });
    const scheduled = async (cron: string) => {
      const res = await fetch(`${stack.apiUrl}/__scheduled?cron=${encodeURIComponent(cron)}`);
      if (!res.ok) throw new Error(`the Meteora API's ${cron} run failed: ${res.status} ${await res.text()}\n${api.log().slice(-4000)}`);
    };
    try {
      const health = await fetch(`${stack.apiUrl}/health`);
      if (!health.ok) throw new Error(`the Meteora API is not healthy: ${health.status} ${await health.text()}\n${api.log().slice(-4000)}`);
      await scheduled(QUOTE_REGISTRY_CRON);
    } catch (e) {
      await sql.end();
      await api.stop();
      throw e;
    }
    return {
      stack,
      on: (work) => onStack(stack, work),
      watchGraduations: () => scheduled(GRADUATION_WATCH_CRON),
      refreshQuotes: async () => {
        const res = await fetch(`${stack.apiUrl}/__scheduled?cron=${encodeURIComponent(QUOTE_REGISTRY_CRON)}`);
        return { ok: res.ok, status: res.status, text: await res.text() };
      },
      sql,
      operations,
      treasury: treasuryKey,
      job: async (job, query = "") => {
        const res = await fetch(`${stack.apiUrl}/v1/operator/jobs/${job}${query}`, { method: "POST", headers: { authorization: `Bearer ${suite.operatorToken}` } });
        // A failed run answers 500 with the run's own record, which a test of a failure reads.
        return JobRun.parse(await res.json());
      },
      log: () => api.log(),
      redeploy: async (next) => {
        await api.stop();
        // A port of its own, so the build before it can be slow to let go of the last one.
        const nextPort = await freePort();
        const url = `http://127.0.0.1:${nextPort}`;
        api = await startApi({ port: nextPort, databaseUrl, vars: { ...apiVars, PUBLIC_API_URL: url }, entry: next, storage });
        stack.apiUrl = url;
        apiVars.PUBLIC_API_URL = url;
      },
      stop: async () => {
        await sql.end();
        await api.stop();
        await dropDatabase();
      },
    };
  } catch (e) {
    await dropDatabase();
    throw e;
  }
}

const BASE58 = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";

/**
 * A signature no transaction has: 64 bytes of chance, in base58 as the chain writes one, where each leading zero byte
 * is a "1" of its own. Dropping those makes one signature in 256 a byte short, which a node refuses as invalid.
 */
export function unknownSignature() {
  const bytes = crypto.getRandomValues(new Uint8Array(64));
  let out = "";
  for (let n = BigInt(`0x${Buffer.from(bytes).toString("hex")}`); n > 0n; n /= 58n) out = BASE58[Number(n % 58n)] + out;
  return "1".repeat(bytes.findIndex((b) => b !== 0)) + out;
}

/** A transaction that never was, as a job wrote it down before a send that never reached the chain: a signature nothing has, long past its last block. */
export const neverLanded = () => ({ signature: unknownSignature(), lastValidBlockHeight: 1 });

/** A transaction that landed and failed on the chain: a transfer of more SOL than its fresh payer holds, sent without a preflight. */
export async function failedOnChain() {
  const chain = new Connection(env().rpcUrl, "confirmed");
  const payer = Keypair.generate();
  const funded = await chain.requestAirdrop(payer.publicKey, LAMPORTS_PER_SOL / 100);
  await chain.confirmTransaction({ signature: funded, ...(await chain.getLatestBlockhash("confirmed")) }, "confirmed");
  const { blockhash, lastValidBlockHeight } = await chain.getLatestBlockhash("confirmed");
  const tx = new Transaction({ feePayer: payer.publicKey, blockhash, lastValidBlockHeight }).add(
    SystemProgram.transfer({ fromPubkey: payer.publicKey, toPubkey: Keypair.generate().publicKey, lamports: LAMPORTS_PER_SOL }),
  );
  tx.sign(payer);
  const signature = await chain.sendRawTransaction(tx.serialize(), { skipPreflight: true });
  for (;;) {
    const { value: [status] } = await chain.getSignatureStatuses([signature]);
    if (status?.err) return { signature, lastValidBlockHeight };
    if (status?.confirmationStatus === "confirmed" || status?.confirmationStatus === "finalized") throw new Error(`the transaction meant to fail landed: ${signature}`);
    await new Promise((r) => setTimeout(r, 300));
  }
}

function withDatabase(url: string, name: string) {
  const next = new URL(url);
  next.pathname = `/${name}`;
  return next.toString();
}
