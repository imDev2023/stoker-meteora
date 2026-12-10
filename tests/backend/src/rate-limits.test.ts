// A caller without an API key is bounded per IP (#45): any requests, and more tightly the prepare requests that make
// the API build a transaction. Every test in this suite calls from one address, so the shared API's limits are out of
// reach; this file starts a second API on the same database with limits small enough to meet.
// The caller's address is kept only as a hash keyed with a secret salt, and there is no limiter without one
// (stoker-meteora #39).
import { createHash, createHmac } from "node:crypto";
import postgres from "postgres";
import { describe, expect, it } from "vitest";
import { freePort, startApi, WEBHOOK_SECRET } from "@launchpad/stack";
import { API_KEY_HEADER, ApiKeyUsage, IssuedApiKey } from "@launchpad/contract";
import { env } from "./client";

const REQUESTS = 6;
const PREPARES = 2;

/** Counts are kept per minute, so a test that counts requests starts in a fresh one, clear of what ran before it. */
async function nextMinute() {
  const left = 60_000 - (Date.now() % 60_000);
  await new Promise((r) => setTimeout(r, left + 500));
}

describe("per-IP rate limits", () => {
  it("refuses a caller without a key past the limit, prepare requests sooner, and lets it back in the next minute", async () => {
    const h = env();
    const api = await startApi({
      port: await freePort(),
      databaseUrl: h.databaseUrl,
      vars: { ...h.apiVars, ANON_RATE_LIMIT_PER_MINUTE: String(REQUESTS), ANON_PREPARE_RATE_LIMIT_PER_MINUTE: String(PREPARES) },
    });
    try {
      const get = (headers: Record<string, string> = {}) => fetch(`${api.url}/v1/platform`, { headers });
      const prepare = () => fetch(`${api.url}/v1/trades/prepare`, { method: "POST", headers: { "content-type": "application/json" }, body: "{}" });
      // A Creator Lock's claim is built for a wallet too, though its path does not end in "prepare" (#34).
      const claim = () =>
        fetch(`${api.url}/v1/launches/So11111111111111111111111111111111111111112/lock/claim`, { method: "POST", headers: { "content-type": "application/json" }, body: "{}" });
      const operator = { authorization: `Bearer ${h.operatorToken}`, "content-type": "application/json" };
      // Issued ahead: operator requests are never counted against an IP.
      const issued = await fetch(`${api.url}/v1/operator/api-keys`, { method: "POST", headers: operator, body: JSON.stringify({ name: "rate limit test" }) });
      const { key } = IssuedApiKey.parse(await issued.json());

      await nextMinute();
      // Prepare requests meet their own, tighter limit first; these are refused for their empty body, and still count.
      // Every request that has the API build a transaction for a wallet is one: a trade's, and a lock's claim.
      expect((await prepare()).status, "prepare 1").toBe(400);
      expect((await claim()).status, "prepare 2, a claim").toBe(400);
      const tooManyPrepares = await claim();
      expect(tooManyPrepares.status).toBe(429);
      expect(((await tooManyPrepares.json()) as { error: string }).error).toMatch(
        new RegExp(`^Rate limit of ${PREPARES} prepare requests a minute reached; try again in \\d+ seconds, or use an API key$`),
      );
      // Reads are still open: the three prepare requests used three of the six.
      for (let i = 0; i < REQUESTS - PREPARES - 1; i++) expect((await get()).status, `read ${i + 1}`).toBe(200);
      const tooMany = await get();
      expect(tooMany.status).toBe(429);
      const retryAfter = Number(tooMany.headers.get("retry-after"));
      expect(retryAfter).toBeGreaterThan(0);
      expect(retryAfter).toBeLessThanOrEqual(60);
      expect(((await tooMany.json()) as { error: string }).error).toBe(
        `Rate limit of ${REQUESTS} requests a minute reached; try again in ${retryAfter} seconds, or use an API key`,
      );

      // A key has its own limit, and the operator's and Helius's endpoints answer on their own authentication.
      expect((await get({ [API_KEY_HEADER]: key })).status).toBe(200);
      expect((await fetch(`${api.url}/v1/operator/api-keys`, { headers: operator })).status).toBe(200);
      expect((await fetch(`${api.url}/v1/webhooks/helius`, { method: "POST", headers: { authorization: "wrong" }, body: "[]" })).status).toBe(401);
      expect((await fetch(`${api.url}/v1/webhooks/helius`, { method: "POST", headers: { authorization: WEBHOOK_SECRET, "content-type": "application/json" }, body: "[]" })).status).toBe(200);
      expect((await fetch(`${api.url}/health`)).status).toBe(200);
      expect((await get()).status).toBe(429);

      await nextMinute();
      expect((await get()).status).toBe(200);
      expect((await prepare()).status).toBe(400);
      expect((await claim()).status).toBe(400);
      expect((await prepare()).status).toBe(429);
    } finally {
      await api.stop();
    }
  }, 240_000);

  it("never counts or refuses the operator's and Helius's requests for an API key they carry", async () => {
    // Those endpoints have their own authentication and are never cut off by a limit (#34: that held for a caller
    // without a key alone; with a key the request was counted against it, and refused once the key was past its limit
    // or unknown, before the operator's token was ever looked at).
    const h = env();
    const url = h.apiUrl;
    const operator = { authorization: `Bearer ${h.operatorToken}`, "content-type": "application/json" };
    const issued = await fetch(`${url}/v1/operator/api-keys`, { method: "POST", headers: operator, body: JSON.stringify({ name: "operator paths", rateLimitPerMinute: 2 }) });
    const { key, id } = IssuedApiKey.parse(await issued.json());
    try {
      const keyed = { [API_KEY_HEADER]: key };
      const used = async () => ApiKeyUsage.parse(await (await fetch(`${url}/v1/keys/me`, { headers: keyed })).json()).usage.reduce((sum, m) => sum + m.count, 0);
      if (60_000 - (Date.now() % 60_000) < 15_000) await nextMinute();
      // Past its limit of two on the public API.
      const reads = [];
      for (let i = 0; i < 3; i++) reads.push((await fetch(`${url}/v1/platform`, { headers: keyed })).status);
      expect(reads).toEqual([200, 200, 429]);
      const before = await used();

      const list = await fetch(`${url}/v1/operator/api-keys`, { headers: { ...operator, ...keyed } });
      expect(list.status).toBe(200);
      const delivery = (authorization: string, extra: Record<string, string>) =>
        fetch(`${url}/v1/webhooks/helius`, { method: "POST", headers: { authorization, "content-type": "application/json", ...extra }, body: "[]" });
      expect((await delivery(h.webhookSecret, keyed)).status).toBe(200);
      // A key nobody issued changes nothing there either: the path's own authentication answers.
      const unknown = { [API_KEY_HEADER]: "lp_nobodyIssuedThisKeyNobodyIssuedThisKey00" };
      expect((await fetch(`${url}/v1/operator/api-keys`, { headers: { ...operator, ...unknown } })).status).toBe(200);
      expect((await fetch(`${url}/v1/operator/api-keys`, { headers: unknown })).status).toBe(401);
      expect((await delivery(h.webhookSecret, unknown)).status).toBe(200);
      expect((await delivery("wrong", keyed)).status).toBe(401);
      // None of them was counted against the key: only the look at its own usage was.
      expect(await used()).toBe(before + 1);
      // And the key is still refused where it is the caller's identity.
      expect((await fetch(`${url}/v1/platform`, { headers: unknown })).status).toBe(401);
    } finally {
      expect((await fetch(`${url}/v1/operator/api-keys/${id}`, { method: "DELETE", headers: operator })).status).toBe(200);
    }
  }, 150_000);

  it("leaves the shared API, with limits out of reach, open to a burst", async () => {
    const answers = await Promise.all(Array.from({ length: 40 }, () => fetch(`${env().apiUrl}/v1/platform`)));
    expect(answers.map((r) => r.status)).toEqual(answers.map(() => 200));
  });
});

describe("the anonymous limiter's hash of an address (stoker-meteora #39)", () => {
  /** The requests counted against a caller in every minute there is. */
  async function counted(sql: postgres.Sql, caller: string) {
    const [row] = await sql<{ count: number }[]>`select coalesce(sum(count), 0)::int as count from api_key_usage where key_id = ${caller}`;
    return row!.count;
  }
  const salted = (salt: string, ip: string) => `ip:${createHmac("sha256", salt).update(ip).digest("hex").slice(0, 32)}`;
  /** What the limiter stored before the salt: the address's own SHA-256, which anyone can compute for every address. */
  const unsalted = (ip: string) => `ip:${createHash("sha256").update(ip).digest("hex").slice(0, 32)}`;

  it("counts two requests from one address together, under a hash only the salt's holder can compute", async () => {
    const h = env();
    const salt = h.apiVars.ANON_RATE_LIMIT_SALT!;
    expect(salt.length).toBeGreaterThanOrEqual(32);
    // Addresses nobody else calls from (TEST-NET-3), and of this run alone. The local Worker runtime keeps a caller's
    // own `cf-connecting-ip`; Cloudflare's edge overwrites it with the address the request came from.
    const tail = 1 + (process.pid % 250);
    const [one, other] = [`203.0.113.${tail}`, `198.51.100.${tail}`];
    const from = (ip: string) => fetch(`${h.apiUrl}/v1/platform`, { headers: { "cf-connecting-ip": ip } });
    const sql = postgres(h.databaseUrl, { max: 1, onnotice: () => {} });
    try {
      expect(await counted(sql, salted(salt, one))).toBe(0);
      expect((await from(one)).status).toBe(200);
      expect((await from(other)).status).toBe(200);
      expect((await from(one)).status).toBe(200);
      // One caller for the two requests of one address, and another for the other address.
      expect(await counted(sql, salted(salt, one))).toBe(2);
      expect(await counted(sql, salted(salt, other))).toBe(1);
      // Neither address is stored as its plain hash, nor under any other salt.
      expect(salted(salt, one)).not.toBe(unsalted(one));
      expect(await counted(sql, unsalted(one))).toBe(0);
      expect(await counted(sql, unsalted(other))).toBe(0);
      expect(await counted(sql, salted(`${salt}x`, one))).toBe(0);
      // Nothing of the address itself is kept either.
      const [plain] = await sql<{ count: number }[]>`select count(*)::int as count from api_key_usage where key_id like ${`%${one}%`} or key_id like ${`%${other}%`}`;
      expect(plain!.count).toBe(0);
    } finally {
      await sql.end();
    }
  });

  it("does not start without the salt, or with a short one, and names the variable", async () => {
    const h = env();
    const { ANON_RATE_LIMIT_SALT: _salt, ...withoutSalt } = h.apiVars;
    void _salt;
    for (const vars of [withoutSalt, { ...withoutSalt, ANON_RATE_LIMIT_SALT: "a-salt-too-short" }]) {
      const api = await startApi({ port: await freePort(), databaseUrl: h.databaseUrl, vars });
      try {
        // Unhealthy, and no request is served, counted or not: there is no limiter to fall back to.
        expect((await fetch(`${api.url}/health`)).status).toBe(500);
        expect((await fetch(`${api.url}/v1/platform`)).status).toBe(500);
        await expect.poll(() => api.log(), { timeout: 10_000 }).toContain("ANON_RATE_LIMIT_SALT must be a secret of at least 32 characters");
      } finally {
        await api.stop();
      }
    }
  }, 240_000);
});
