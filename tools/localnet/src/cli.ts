// Starts the local chain for development and keeps it running: `pnpm localnet`.
// It carries Meteora's programs (DBC, DAMM v2, the Locker) from the ignored cache, fetched from devnet on the first start
// and again whenever devnet redeploys one (`./meteora`), and Metaplex's from the fixtures.
// It quotes mainnet's whole set of Quote Assets from the snapshot (`LOCALNET_QUOTES=cases` for the tests' six). A
// sold-out curve is graduated by the API's graduation watch, its every-minute Cron Trigger (docs/agents/run-and-test.md).
import { mkdirSync, writeFileSync } from "node:fs";
import { LAMPORTS_PER_SOL } from "@solana/web3.js";
import BN from "bn.js";
import { bootstrapPlatform, startLocalnet, type QuoteSet } from "./index";
import { createSolRoutes } from "./routes";

const graduationSol = Number(process.env.GRADUATION_TARGET_SOL ?? 85);
const quotes = process.env.LOCALNET_QUOTES ?? "mainnet";
if (quotes !== "mainnet" && quotes !== "cases") throw new Error(`LOCALNET_QUOTES must be "mainnet" or "cases", not "${quotes}"`);
const net = await startLocalnet({ rpcPort: Number(process.env.RPC_PORT ?? 8899), quotes: quotes as QuoteSet });
const platform = await bootstrapPlatform(net.connection, net.rpcUrl, new BN(graduationSol * LAMPORTS_PER_SOL), { quotes: quotes as QuoteSet });
// Pools to route buys paid with SOL through, added to the Platform Lookup Table.
const { ready, ...solRoutes } = await createSolRoutes(net.connection);
await ready;
const state = { ...platform, solRoutes };
const out = new URL("../.ledger/", import.meta.url);
mkdirSync(out, { recursive: true });
writeFileSync(new URL("state.json", out), JSON.stringify(state, null, 2));
console.log(JSON.stringify(state, null, 2));
console.log(`local chain running at ${net.rpcUrl}; Ctrl+C to stop`);
const stop = async () => {
  await net.stop();
  process.exit(0);
};
process.on("SIGINT", stop);
process.on("SIGTERM", stop);
