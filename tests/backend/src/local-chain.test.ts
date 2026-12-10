// The local chain's own settings (docs/features/test-bed.md), as #34 found them wrong: the development chain could not
// start on Surfpool, since `pnpm localnet` always names a port and Surfpool refused any; the local PlatformConfig named
// another project's port as the platform's site; and the SOL route pools' reserves restated the stack's prices, so a
// price changed in one place left the pools trading at the old one.
import { readFileSync } from "node:fs";
import { createServer } from "node:net";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { Connection, PublicKey } from "@solana/web3.js";
import { launchlabCoder, programsFor } from "@launchpad/chain";
import { LOCAL_QUOTE_PRICES_USD, LOCAL_QUOTES, startLocalnet } from "@launchpad/localnet";
import { LOCAL_SOL_ROUTES, solRouteQuoteAmount } from "@launchpad/localnet/routes";
import { freePort } from "@launchpad/stack";
import { connection, env } from "./client";

const REPO = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
const SOL = "So11111111111111111111111111111111111111112";

const bindable = (port: number) =>
  new Promise<boolean>((resolve) => {
    const server = createServer().once("error", () => resolve(false));
    server.listen(port, "127.0.0.1", () => server.close(() => resolve(true)));
  });

/** A free port whose neighbour above is free too: a chain answers RPC on one and its websocket on the next. */
async function freePortPair() {
  for (let i = 0; i < 20; i++) {
    const port = await freePort();
    if (await bindable(port + 1)) return port;
  }
  throw new Error("no two free ports side by side");
}

describe("the local chain", () => {
  it("names the development site, on this project's own port, as the platform's site", async () => {
    const account = await connection().getAccountInfo(new PublicKey(env().platform.platformConfig), "confirmed");
    const config = launchlabCoder.accounts.decode("PlatformConfig", account!.data) as { web: number[]; img: number[] };
    const text = (bytes: number[]) => Buffer.from(bytes).toString("utf8").replace(/\0+$/, "");
    // Where the development site answers is the API's own local setting: the origin it lets call it.
    const wrangler = readFileSync(join(REPO, "apps", "api", "wrangler.jsonc"), "utf8").split("\n").filter((line) => !line.trim().startsWith("//")).join("\n");
    const site = (JSON.parse(wrangler) as { vars: { WEB_ORIGIN: string } }).vars.WEB_ORIGIN;
    expect(site).toBe("http://localhost:3100");
    expect(text(config.web)).toBe(site);
    expect(text(config.img)).toBe(`${site}/icon.png`);
  });

  it("starts on a chosen port on Surfpool too, which is what `pnpm localnet` asks of it", async () => {
    const runtime = process.env.LOCALNET_RUNTIME;
    process.env.LOCALNET_RUNTIME = "surfpool";
    try {
      const rpcPort = await freePortPair();
      const chain = await startLocalnet({ rpcPort });
      try {
        expect(chain.rpcUrl).toBe(`http://127.0.0.1:${rpcPort}`);
        const reached = new Connection(`http://127.0.0.1:${rpcPort}`, "confirmed");
        expect(await reached.getSlot()).toBeGreaterThan(0);
        expect((await reached.getAccountInfo(programsFor("localnet").launchlab))?.executable).toBe(true);
        // The port is the chain's own: a second chain asked onto it is refused by name, as the validator refuses.
        await expect(startLocalnet({ rpcPort })).rejects.toThrow(new RegExp(`port ${rpcPort} .* is in use`));
        expect(await reached.getSlot()).toBeGreaterThan(0);
      } finally {
        await chain.stop();
      }
      // Stopped, the port is free again.
      expect(await bindable(rpcPort)).toBe(true);
    } finally {
      if (runtime === undefined) delete process.env.LOCALNET_RUNTIME;
      else process.env.LOCALNET_RUNTIME = runtime;
    }
  }, 120_000);

  it("seeds each SOL route pool at the stack's prices, so a price changed there moves the pool with it", () => {
    // A route names its Quote Asset and how much SOL it holds, never an amount of the asset.
    for (const route of LOCAL_SOL_ROUTES) expect(Object.keys(route).sort()).toEqual(["quote", "sol"]);
    const amount = (quote: PublicKey, quoteDecimals: number, prices: Record<string, string>) =>
      solRouteQuoteAmount({ sol: 1_000, quoteDecimals, solPriceUsd: prices[SOL]!, quotePriceUsd: prices[quote.toBase58()]! });
    // As the stack prices them today: SOL at 150 USD, USDC at 1, JTO at 2.5.
    expect(amount(LOCAL_QUOTES.USDC, 6, LOCAL_QUOTE_PRICES_USD)).toBe(150_000n * 10n ** 6n);
    expect(amount(LOCAL_QUOTES.JTO, 9, LOCAL_QUOTE_PRICES_USD)).toBe(60_000n * 10n ** 9n);
    // Other prices, other reserves: SOL at 200.50 and JTO at 4.01.
    const moved = { ...LOCAL_QUOTE_PRICES_USD, [SOL]: "200.50", [LOCAL_QUOTES.JTO.toBase58()]: "4.01" };
    expect(amount(LOCAL_QUOTES.USDC, 6, moved)).toBe(200_500n * 10n ** 6n);
    expect(amount(LOCAL_QUOTES.JTO, 9, moved)).toBe(50_000n * 10n ** 9n);
    // A price that is not a plain decimal above zero is refused rather than seeding a pool nobody can price.
    for (const bad of ["", "0", "-1", "1e3", "abc"]) {
      expect(() => solRouteQuoteAmount({ sol: 1_000, quoteDecimals: 6, solPriceUsd: "150", quotePriceUsd: bad }), bad).toThrow(/price/);
    }
  });

  it("opened the suite's own route pools with those reserves", async () => {
    // A pool's LP supply is fixed by what it was opened with (the whole root of the two amounts' product, the 100 units
    // CPMM locks included), and no trade changes it: so the pools on this chain say what they were seeded with.
    const { cpmmCoder } = await import("@launchpad/chain");
    for (const route of LOCAL_SOL_ROUTES) {
      const pool = new PublicKey(env().solRoutes.pools[route.quote.toBase58()]!);
      const state = cpmmCoder.accounts.decode("PoolState", (await connection().getAccountInfo(pool, "confirmed"))!.data) as {
        lp_supply: { toString(): string }; token_0_mint: PublicKey; mint_0_decimals: number; mint_1_decimals: number;
      };
      const quoteDecimals = state.token_0_mint.equals(route.quote) ? state.mint_0_decimals : state.mint_1_decimals;
      const quoteRaw = solRouteQuoteAmount({
        sol: route.sol, quoteDecimals, solPriceUsd: LOCAL_QUOTE_PRICES_USD[SOL]!, quotePriceUsd: LOCAL_QUOTE_PRICES_USD[route.quote.toBase58()]!,
      });
      const product = BigInt(route.sol) * 10n ** 9n * quoteRaw;
      let root = BigInt(Math.floor(Math.sqrt(Number(product))));
      while (root * root > product) root--;
      while ((root + 1n) * (root + 1n) <= product) root++;
      expect(BigInt(state.lp_supply.toString()), route.quote.toBase58()).toBe(root);
    }
  });
});
