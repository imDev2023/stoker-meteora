// Saves the spike's devnet transactions as fixtures: `pnpm --filter @launchpad/chain fixtures`.
// Run once, on 2026-12-10, against the public devnet RPC (free, read-only); a file already saved is left alone, so a
// rerun only fetches what is missing. The public RPC answers 429 to a script's natural pace, so one request at a time.
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { DEVNET_TRANSACTIONS } from "./transactions";

const DIR = resolve(dirname(fileURLToPath(import.meta.url)), "devnet");
const RPC = process.env.DEVNET_RPC_URL ?? "https://api.devnet.solana.com";
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

mkdirSync(DIR, { recursive: true });
for (const [name, signature] of Object.entries(DEVNET_TRANSACTIONS)) {
  const file = resolve(DIR, `${name}.json`);
  if (existsSync(file)) continue;
  for (let attempt = 0; ; attempt++) {
    const res = await fetch(RPC, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "getTransaction", params: [signature, { encoding: "json", commitment: "finalized", maxSupportedTransactionVersion: 0 }] }),
    });
    if (res.status === 429 && attempt < 10) {
      await sleep(2000 * (attempt + 1));
      continue;
    }
    const body = (await res.json()) as { result?: unknown; error?: unknown };
    if (!body.result) throw new Error(`${name} (${signature}): ${JSON.stringify(body.error ?? "no such transaction")}`);
    writeFileSync(file, JSON.stringify(body.result) + "\n");
    console.log(`saved ${name}`);
    break;
  }
  await sleep(400);
}
