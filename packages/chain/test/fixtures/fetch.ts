// Saves the transactions the venue's tests read as fixtures: `pnpm --filter @launchpad/chain fixtures`.
// The spike's devnet transactions were saved on 2026-12-10 from the public devnet RPC, and the mainnet ones (routers
// and version 1 transactions, stoker-meteora #16) the same day from the public mainnet RPC: both free and read-only,
// no key. A file already saved is left alone, so a rerun only fetches what is missing. The public RPCs answer 429 to
// a script's natural pace, so one request at a time.
// A version 1 transaction is only served to a caller that asks for it (`maxSupportedTransactionVersion: 1`); the
// same request serves a legacy and a version 0 transaction as before.
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { DEVNET_TRANSACTIONS, MAINNET_TRANSACTIONS } from "./transactions";

const HERE = dirname(fileURLToPath(import.meta.url));
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function save(folder: string, rpc: string, transactions: Record<string, string>) {
  const dir = resolve(HERE, folder);
  mkdirSync(dir, { recursive: true });
  for (const [name, signature] of Object.entries(transactions)) {
    const file = resolve(dir, `${name}.json`);
    if (existsSync(file)) continue;
    for (let attempt = 0; ; attempt++) {
      const res = await fetch(rpc, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "getTransaction", params: [signature, { encoding: "json", commitment: "finalized", maxSupportedTransactionVersion: 1 }] }),
      });
      if (res.status === 429 && attempt < 10) {
        await sleep(2000 * (attempt + 1));
        continue;
      }
      const body = (await res.json()) as { result?: unknown; error?: unknown };
      if (!body.result) throw new Error(`${name} (${signature}): ${JSON.stringify(body.error ?? "no such transaction")}`);
      writeFileSync(file, JSON.stringify(body.result) + "\n");
      console.log(`saved ${folder}/${name}`);
      break;
    }
    await sleep(400);
  }
}

await save("devnet", process.env.DEVNET_RPC_URL ?? "https://api.devnet.solana.com", DEVNET_TRANSACTIONS);
await save("mainnet", process.env.MAINNET_RPC_URL ?? "https://api.mainnet-beta.solana.com", MAINNET_TRANSACTIONS);
