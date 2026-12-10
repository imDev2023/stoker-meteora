// The lengths the tests shorten are fixed on mainnet (stoker-meteora #52): a Holding Day of the Holding Weight (ADR
// 0022), an Active Day of the Creator Ladder (ADR 0020) and a Rebate Week of the Volume Rebates (ADR 0021) each decide
// who is paid what, so the API refuses a mainnet configuration that names any other length than the UTC day or week.
// Beside `config.test.ts`, which holds the other mainnet refusals; a file of its own, so no slice's edits meet it.
import { describe, expect, it } from "vitest";
import { freePort, startApi, WEBHOOK_SECRET } from "@launchpad/stack";
import { env } from "./client";

const UTC_DAY = 86_400;
const UTC_WEEK = 7 * UTC_DAY;

/**
 * Runs `check` against an API on a mainnet configuration with everything the API insists on (as `config.test.ts`
 * builds it), plus `extra`. The API is stopped as soon as its check is done: a `wrangler dev` costs a few hundred
 * megabytes.
 */
async function onMainnet(extra: Record<string, string>, check: (url: string) => Promise<void>) {
  const h = env();
  const api = await startApi({
    port: await freePort(),
    databaseUrl: h.databaseUrl,
    vars: {
      CLUSTER: "mainnet",
      // /health never touches the chain, so an https address that isn't a real RPC is enough here.
      RPC_URL: "https://mainnet.helius-rpc.com/?api-key=secret",
      PUBLIC_RPC_URL: "https://rpc.example.com",
      PRICE_SOURCE: "jupiter",
      SOL_ROUTE_SOURCE: "jupiter",
      TREASURY_WALLET: h.treasury,
      PUBLIC_API_URL: "https://api.example.com",
      WEB_ORIGIN: "https://example.com",
      PLATFORM_CONFIG: h.platform.platformConfig,
      PLATFORM_ADMIN: h.platform.admin,
      PLATFORM_LOOKUP_TABLE: h.platform.lookupTable,
      GRADUATION_TARGET_LAMPORTS: h.platform.graduationTargetLamports,
      HELIUS_WEBHOOK_SECRET: WEBHOOK_SECRET,
      MINT_KEY_SECRET: "a-test-secret-that-is-at-least-32-characters",
      ANON_RATE_LIMIT_SALT: "a-test-salt-that-is-at-least-32-characters",
      TURBO_UPLOAD_URL: "https://upload.ardrive.io",
      TURBO_PAYMENT_URL: "https://payment.ardrive.io",
      ARWEAVE_GATEWAY_URL: "https://arweave.net",
      JUPITER_API_URL: "",
      ...extra,
    },
  });
  try {
    await check(api.url);
  } finally {
    await api.stop();
  }
}
const health = (url: string) => fetch(`${url}/health`).then((r) => r.status);

describe("mainnet configuration", () => {
  it("refuses a Holding Day, an Active Day or a Rebate Week of any other length than the UTC one", async () => {
    // The lengths the suite's own stack runs on (`harness.ts`), which is what mainnet must never do.
    const shortened: Record<string, string>[] = [{ HOLDING_DAY_SECONDS: "10" }, { ACTIVE_DAY_SECONDS: "10" }, { REBATE_WEEK_SECONDS: "30" }];
    for (const bad of shortened)
      await onMainnet(bad, async (url) => {
        expect(await health(url), JSON.stringify(bad)).toBe(500);
        expect((await fetch(`${url}/v1/platform`)).status, JSON.stringify(bad)).toBe(500);
      });
    // A longer day is refused like a shorter one: a holder's coins would age slower than the published steps say.
    await onMainnet({ HOLDING_DAY_SECONDS: String(UTC_DAY + 1) }, async (url) => expect(await health(url)).toBe(500));
  }, 300_000);

  it("accepts the three lengths when they are written out as the UTC day and week", async () => {
    await onMainnet({ HOLDING_DAY_SECONDS: String(UTC_DAY), ACTIVE_DAY_SECONDS: String(UTC_DAY), REBATE_WEEK_SECONDS: String(UTC_WEEK) }, async (url) => {
      expect(await health(url)).toBe(200);
      expect(((await (await fetch(`${url}/v1/platform`)).json()) as { cluster: string }).cluster).toBe("mainnet");
    });
  }, 120_000);
});
