// The local chain's own settings (docs/features/test-bed.md), as #34 found them wrong: the development chain could not
// start on Surfpool, since `pnpm localnet` always names a port and Surfpool refused any; the local PlatformConfig named
// another project's port as the platform's site; and the SOL route pools' reserves restated the stack's prices, so a
// price changed in one place left the pools trading at the old one. And #61: Surfpool takes its own two ports by
// finding them free, letting them go and binding them later, so now and then something else has one by then and the
// chain's start failed with "Address already in use", in CI on sources that had just passed. The stack's API met the
// same in CI on 2026-12-17 (#89).
import { readFileSync } from "node:fs";
import { createServer } from "node:net";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it, vi } from "vitest";
import { Connection, PublicKey } from "@solana/web3.js";
import { launchlabCoder, programsFor } from "@launchpad/chain";
import {
  LOCAL_QUOTE_PRICES_USD, LOCAL_QUOTES, retryPortTaken, startLocalnet, SURFPOOL_START_PAUSE_MS, SURFPOOL_START_TRIES,
} from "@launchpad/localnet";
import { LOCAL_SOL_ROUTES, solRouteQuoteAmount } from "@launchpad/localnet/routes";
import { freePort, startApi } from "@launchpad/stack";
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

/** Runs `run` with Surfpool as the local chain's runtime, whatever the suite's own is, and puts the choice back. */
async function onSurfpool<T>(run: () => Promise<T>): Promise<T> {
  const runtime = process.env.LOCALNET_RUNTIME;
  process.env.LOCALNET_RUNTIME = "surfpool";
  try {
    return await run();
  } finally {
    if (runtime === undefined) delete process.env.LOCALNET_RUNTIME;
    else process.env.LOCALNET_RUNTIME = runtime;
  }
}

/** Surfpool's failure as CI printed it (run 48512095852, `share (4)`); macOS gives the same words with code 48. */
const portTaken = () =>
  new Error('surfnet aborted: Failed to start WebSocket RPC server: Io(Os { code: 98, kind: AddrInUse, message: "Address already in use" })');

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
    await onSurfpool(async () => {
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
    });
  }, 120_000);

  it("starts on Surfpool though Surfpool lost a port on its first two tries", async () => {
    await onSurfpool(async () => {
      let tries = 0;
      const said: string[] = [];
      // The start as CI met it, twice running, then Surfpool's own.
      const chain = await startLocalnet({
        surfpool: {
          start: (start) => {
            if (++tries <= 2) throw portTaken();
            return start();
          },
          log: (line) => said.push(line),
        },
      });
      try {
        expect(tries).toBe(3);
        expect(said).toHaveLength(2);
        expect(await chain.connection.getSlot()).toBeGreaterThan(0);
        expect((await chain.connection.getAccountInfo(programsFor("localnet").launchlab))?.executable).toBe(true);
      } finally {
        await chain.stop();
      }
    });
  }, 120_000);

  it("tries Surfpool's start again when a port was taken, after a pause, and says so", async () => {
    const said: string[] = [];
    let tries = 0;
    const began = Date.now();
    const started = await retryPortTaken(() => {
      if (++tries <= 2) throw portTaken();
      return "a chain";
    }, (line) => said.push(line));
    expect(started).toBe("a chain");
    expect(tries).toBe(3);
    // Two pauses, less the few milliseconds a timer may fire early by.
    expect(Date.now() - began).toBeGreaterThanOrEqual(2 * SURFPOOL_START_PAUSE_MS - 20);
    expect(said).toHaveLength(2);
    expect(said[0]).toMatch(/Surfpool.*Address already in use.*try 1 of \d+/);
  });

  it("starts the API again when its port was taken between being found free and being bound", async () => {
    const port = await freePort();
    const squatter = createServer((socket) => socket.destroy());
    await new Promise<void>((resolve) => squatter.listen(port, "127.0.0.1", resolve));
    const h = env();
    const warned = vi.spyOn(console, "warn").mockImplementation(() => squatter.close());
    try {
      const api = await startApi({ port, databaseUrl: h.databaseUrl, vars: { ...h.apiVars, PUBLIC_API_URL: `http://127.0.0.1:${port}` } });
      try {
        expect(warned).toHaveBeenCalledWith(expect.stringMatching(new RegExp(`the API on port ${port} lost a port .*try 1 of`)));
        expect((await fetch(`${api.url}/health`)).status).toBe(200);
      } finally {
        await api.stop();
      }
    } finally {
      warned.mockRestore();
      squatter.close();
    }
  }, 120_000);

  it("gives the first error back when every try of Surfpool's start loses its port", async () => {
    const thrown: Error[] = [];
    const starting = retryPortTaken(() => {
      thrown.push(portTaken());
      throw thrown.at(-1)!;
    }, () => undefined);
    await expect(starting).rejects.toThrow(/Address already in use/);
    expect(SURFPOOL_START_TRIES).toBeGreaterThanOrEqual(3);
    expect(thrown).toHaveLength(SURFPOOL_START_TRIES);
    expect(await starting.catch((e: unknown) => e)).toBe(thrown[0]);
  });

  it("does not try Surfpool's start again after any other failure", async () => {
    let tries = 0;
    const other = new Error("surfnet aborted: failed to initialize Surfnet SVM: out of memory");
    const starting = retryPortTaken(() => {
      tries++;
      throw other;
    }, () => undefined);
    expect(await starting.catch((e: unknown) => e)).toBe(other);
    expect(tries).toBe(1);
  });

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
