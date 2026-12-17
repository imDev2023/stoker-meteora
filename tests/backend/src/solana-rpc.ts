// A stand-in for the Solana RPC provider of one API (stoker-meteora #52): a JSON-RPC proxy in front of a stack's local
// chain, so a test can put a second API behind it and have that API meet what a chain does on a bad day and a local
// chain never does by itself: a transaction that passed its simulation and then fails on chain, the market moving
// between a transaction's signing and its landing, a pool its admin has paused, two transactions signed on one
// blockhash, a clock behind the wall clock (#89). Everything it is not told to change goes to the chain untouched. The EVM side's twin is `startRpcStandIn`
// in tools/stack.
import { createServer } from "node:http";
import { VersionedTransaction } from "@solana/web3.js";
import { freePort, startApi, type StackEnv } from "@launchpad/stack";

type Call = { jsonrpc?: string; id: unknown; method: string; params?: unknown[] };
type Answer = { jsonrpc: string; id: unknown; result?: unknown; error?: unknown };
type AccountValue = { data: [string, string] } | null;

export type SolanaRpcStandIn = {
  url: string;
  /**
   * Sends every transaction without the node's preflight. The API sends with it, so a transaction that would fail is
   * refused before it is sent and never lands; a transaction fails on chain when the state it was simulated against
   * changed before it landed, which a test cannot time. Without the preflight a failing transaction lands and fails,
   * as that one does.
   */
  skipPreflight: boolean;
  /**
   * Awaited with every transaction before it goes to the chain: what a test does here (a trade of its own, say) lands
   * between the API's signing and the transaction itself.
   */
  beforeSend: ((tx: VersionedTransaction) => Promise<void>) | null;
  /**
   * While on, every `getLatestBlockhash` is answered with the first answer the chain gave since it was switched on, so
   * every transaction the API signs meanwhile is signed on one blockhash, as two signed within one slot are.
   */
  pinBlockhash: (on: boolean) => void;
  /** Accounts the API reads changed: an address, and what its data is answered as. The chain's own copy is untouched. */
  accounts: Map<string, (data: Buffer) => Buffer>;
  /**
   * The chain's clock, as `getBlockTime` and `getTransaction` date a block: `lagSeconds` earlier than the chain does, as
   * Surfpool's falls behind the wall clock while it runs; and while `silent`, no block time at all, as a node asked for
   * a slot it does not have yet answers. The clock the programs read stays the chain's.
   */
  clock: { lagSeconds: number; silent: boolean };
  /** Every transaction sent through, in order: the signature the chain answered with, and its static account keys. */
  sent: { signature: string | null; accounts: string[] }[];
  stop: () => Promise<void>;
};

/** Starts the stand-in on a free port, in front of the chain at `upstream`. */
export async function startSolanaRpcStandIn(upstream: string): Promise<SolanaRpcStandIn> {
  let pinned: unknown = null;
  let pinning = false;
  const forward = async (call: Call) => {
    const res = await fetch(upstream, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ ...call, jsonrpc: "2.0" }) });
    return (await res.json()) as Answer;
  };
  const changed = (address: string, value: AccountValue): AccountValue => {
    const change = standIn.accounts.get(address);
    if (!change || !value || value.data[1] !== "base64") return value;
    return { ...value, data: [change(Buffer.from(value.data[0], "base64")).toString("base64"), "base64"] };
  };

  async function answer(call: Call): Promise<Answer> {
    if (call.method === "sendTransaction") {
      const [encoded, config = {}] = (call.params ?? []) as [string, { encoding?: string }];
      // web3.js sends base64; anything else goes through unread.
      const tx = config.encoding === "base64" ? VersionedTransaction.deserialize(Buffer.from(encoded, "base64")) : null;
      if (tx && standIn.beforeSend) await standIn.beforeSend(tx);
      const res = await forward(standIn.skipPreflight ? { ...call, params: [encoded, { ...config, skipPreflight: true }] } : call);
      standIn.sent.push({ signature: typeof res.result === "string" ? res.result : null, accounts: tx?.message.staticAccountKeys.map((k) => k.toBase58()) ?? [] });
      return res;
    }
    if (call.method === "getLatestBlockhash" && pinning) {
      if (pinned === null) pinned = (await forward(call)).result;
      return { jsonrpc: "2.0", id: call.id, result: pinned };
    }
    if (call.method === "getBlockTime") {
      const res = await forward(call);
      if (typeof res.result !== "number") return res;
      return { ...res, result: standIn.clock.silent ? null : res.result - standIn.clock.lagSeconds };
    }
    if (call.method === "getTransaction") {
      const res = await forward(call);
      const tx = res.result as { blockTime?: number | null } | null | undefined;
      return typeof tx?.blockTime === "number" ? { ...res, result: { ...tx, blockTime: tx.blockTime - standIn.clock.lagSeconds } } : res;
    }
    const res = await forward(call);
    if (standIn.accounts.size === 0 || !res.result) return res;
    if (call.method === "getAccountInfo") {
      const result = res.result as { value: AccountValue };
      return { ...res, result: { ...result, value: changed(String(call.params?.[0]), result.value) } };
    }
    if (call.method === "getMultipleAccounts") {
      const result = res.result as { value: AccountValue[] };
      const addresses = (call.params?.[0] ?? []) as string[];
      return { ...res, result: { ...result, value: result.value.map((v, i) => changed(addresses[i]!, v)) } };
    }
    return res;
  }

  const server = createServer((req, res) => {
    let raw = "";
    req.on("data", (d) => (raw += d));
    req.on("end", async () => {
      const json = (status: number, body: unknown) => res.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(body));
      try {
        const body = JSON.parse(raw) as Call | Call[];
        const answers: Answer[] = [];
        for (const call of [body].flat()) answers.push(await answer(call));
        json(200, Array.isArray(body) ? answers : answers[0]);
      } catch (e) {
        json(502, { jsonrpc: "2.0", id: null, error: { code: -32000, message: `the Solana RPC stand-in failed: ${(e as Error).message}` } });
      }
    });
  });
  const port = await freePort();
  await new Promise<void>((resolve) => server.listen(port, "127.0.0.1", resolve));
  const standIn: SolanaRpcStandIn = {
    url: `http://127.0.0.1:${port}`,
    skipPreflight: false,
    beforeSend: null,
    pinBlockhash(on) {
      pinning = on;
      pinned = null;
    },
    accounts: new Map(),
    clock: { lagSeconds: 0, silent: false },
    sent: [],
    stop: () =>
      new Promise<void>((resolve) => {
        server.close(() => resolve());
        // An API still holding a connection open must not keep the test file from ending.
        server.closeAllConnections();
      }),
  };
  return standIn;
}

/** A second API on a stack's database and keys whose every read of the chain and every transaction goes through `standIn`. */
export async function startApiBehind(standIn: SolanaRpcStandIn, stack: StackEnv, vars: Record<string, string> = {}) {
  const port = await freePort();
  return startApi({ port, databaseUrl: stack.databaseUrl, vars: { ...stack.apiVars, PUBLIC_API_URL: `http://127.0.0.1:${port}`, RPC_URL: standIn.url, ...vars } });
}
