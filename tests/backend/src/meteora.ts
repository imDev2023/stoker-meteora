// The stack's second venue (stoker-meteora #10): an API that launches on Meteora, beside the suite's own, which
// launches on LaunchLab until the slice that removes it. `LAUNCH_VENUE` is one value for a deployment, so a file that
// launches on Meteora starts this API for itself and points the helpers of ./client at it with `onMeteora`.
//
// It shares the suite's chain, operations wallet and stand-ins, and has a database of its own. A database of its own,
// because the suite's jobs take every coin in theirs for one they can collect from, buy and burn: on the shared one a
// Creator Forward would pay a DBC coin's Creator out of LaunchLab's claims (`fees/creatorShares.ts` counts a curve
// trade's fee as collected once any claim of its Quote Asset has landed) and the Flywheel would pick the coin, and the
// files that assert those figures to the lamport would fail by the order they ran in. The slices that bring the Fee
// Collector and the Burn to Meteora take this fixture further, or the shared database once their jobs tell venues apart.
import postgres from "postgres";
import { freePort, GRADUATION_WATCH_CRON, QUOTE_REGISTRY_CRON, runMigrations, startApi, type StackEnv } from "@launchpad/stack";
import { env, onStack } from "./client";

export type MeteoraApi = {
  /** The suite's stack with this API and its database in place of the suite's own. */
  stack: StackEnv;
  /** Runs `work` with every helper of ./client acting on this API. */
  on: <T>(work: () => Promise<T>) => Promise<T>;
  /** Runs this API's graduation watch once, as its Cron Trigger would. */
  watchGraduations: () => Promise<void>;
  /** This API's database, as its owner. */
  sql: ReturnType<typeof postgres>;
  stop: () => Promise<void>;
};

/** Starts an API whose new launches go to Meteora, on a fresh database, with its Quote Registry filled as a deploy would. */
export async function startMeteoraApi(): Promise<MeteoraApi> {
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
    const { EVM_DEPLOYMENTS: _evm, ROBINHOOD_RPC_URL: _rpc, ...vars } = suite.apiVars;
    void _evm;
    void _rpc;
    const api = await startApi({ port, databaseUrl, vars: { ...vars, LAUNCH_VENUE: "meteora", PUBLIC_API_URL: apiUrl } });
    const stack: StackEnv = { ...suite, apiUrl, databaseUrl, databaseAdminUrl: withDatabase(suite.databaseAdminUrl, name), evm: null, apiVars: { ...vars, LAUNCH_VENUE: "meteora", PUBLIC_API_URL: apiUrl } };
    const sql = postgres(databaseUrl, { max: 1, onnotice: () => {} });
    const scheduled = async (cron: string) => {
      const res = await fetch(`${apiUrl}/__scheduled?cron=${encodeURIComponent(cron)}`);
      if (!res.ok) throw new Error(`the Meteora API's ${cron} run failed: ${res.status} ${await res.text()}\n${api.log().slice(-4000)}`);
    };
    try {
      const health = await fetch(`${apiUrl}/health`);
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
      sql,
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

function withDatabase(url: string, name: string) {
  const next = new URL(url);
  next.pathname = `/${name}`;
  return next.toString();
}
