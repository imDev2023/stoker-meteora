// Starts the local chain for development and keeps it running: `pnpm localnet`.
// It carries Raydium's programs from the fixtures and Meteora's (DBC, DAMM v2, the Locker) from the ignored cache,
// fetched from devnet on the first start and again whenever devnet redeploys one (`./meteora`).
// It quotes mainnet's whole set of Quote Assets from the snapshot (`LOCALNET_QUOTES=cases` for the tests' six), and
// like Raydium's crank on devnet migrates our sold-out curves within seconds (`CRANK=off` leaves them graduating).
import { mkdirSync, writeFileSync } from "node:fs";
import { LAMPORTS_PER_SOL, PublicKey } from "@solana/web3.js";
import BN from "bn.js";
import { bootstrapPlatform, startCrank, startLocalnet, type QuoteSet } from "./index";
import { createMeteoraSolRoutes, createSolRoutes } from "./routes";

const graduationSol = Number(process.env.GRADUATION_TARGET_SOL ?? 85);
const quotes = process.env.LOCALNET_QUOTES ?? "mainnet";
if (quotes !== "mainnet" && quotes !== "cases") throw new Error(`LOCALNET_QUOTES must be "mainnet" or "cases", not "${quotes}"`);
const net = await startLocalnet({ rpcPort: Number(process.env.RPC_PORT ?? 8899), quotes: quotes as QuoteSet });
const platform = await bootstrapPlatform(net.connection, net.rpcUrl, new BN(graduationSol * LAMPORTS_PER_SOL), { quotes: quotes as QuoteSet });
// Pools to route buys paid with SOL through, added to the Platform Lookup Table.
const { ready, ...solRoutes } = await createSolRoutes(net.connection);
// The same on Meteora's DAMM v2, for an API whose `SOL_ROUTE_SOURCE` is "meteora-damm-v2".
const { ready: meteoraReady, ...meteoraSolRoutes } = await createMeteoraSolRoutes(net.connection, ready);
await meteoraReady;
const state = { ...platform, solRoutes, meteoraSolRoutes };
const out = new URL("../.ledger/", import.meta.url);
mkdirSync(out, { recursive: true });
writeFileSync(new URL("state.json", out), JSON.stringify(state, null, 2));
console.log(JSON.stringify(state, null, 2));
const stopCrank =
  process.env.CRANK === "off" ? () => undefined : startCrank(net.connection, new PublicKey(state.platformConfig), { log: console.log });
console.log(`local chain running at ${net.rpcUrl}${process.env.CRANK === "off" ? " without a crank" : " with a migration crank"}; Ctrl+C to stop`);
const stop = async () => {
  stopCrank();
  await net.stop();
  process.exit(0);
};
process.on("SIGINT", stop);
process.on("SIGTERM", stop);
