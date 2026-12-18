// The Helius webhook keeps itself current through Helius's webhook API (runbook, section 7): the API adds each launch
// config when it makes one, which every launch and curve trade on it names, and the Indexer adds each graduated pool when
// it indexes the Graduation, so both keep arriving without anyone editing the webhook. Neither ever adds a quote mint. The
// stack stands in for Helius's API.
import { describe, expect, it } from "vitest";
import { migrateCurve } from "@launchpad/localnet";
import { connection, deliverWebhook, env, fundedWallet, launchedCoin, listQuotes, refreshQuoteRegistry, SOL, trade } from "./client";

type Webhook = { webhookURL: string; transactionTypes: string[]; accountAddresses: string[]; webhookType: string; authHeader: string };

/** The webhook as Helius (here its stand-in) has it now. */
async function webhook(apiKey = env().heliusApiKey): Promise<{ status: number; webhook: Webhook | null }> {
  const res = await fetch(`${env().heliusApiUrl}/v0/webhooks/${env().heliusWebhookId}?api-key=${apiKey}`);
  return { status: res.status, webhook: res.ok ? ((await res.json()) as Webhook) : null };
}

describe("the Helius webhook's addresses", () => {
  it("never gain a quote mint: the Quote Registry refresh leaves the webhook as it was", async () => {
    const before = (await webhook()).webhook!;
    // As the owner created it: our operations wallet, and nothing else until a config is made or a pool graduates.
    expect(before.accountAddresses).toEqual(expect.arrayContaining([env().platform.operationsWallet]));
    await refreshQuoteRegistry();
    // Watching a mint would deliver every transaction that names it, which for SOL is much of the chain.
    const after = (await webhook()).webhook!;
    expect(after).toEqual(before);
    for (const q of await listQuotes()) expect(after.accountAddresses).not.toContain(q.mint);
  });

  it("gain a graduated Launch's pool when the Indexer indexes its Graduation", async () => {
    const coin = await launchedCoin();
    const buyout = await trade(await fundedWallet(10), coin.mint, "buy", SOL(2));
    expect(buyout.quote.completesCurve).toBe(true);
    await deliverWebhook([buyout.signature]);
    const migration = await migrateCurve(connection(), coin.pool);
    expect((await webhook()).webhook!.accountAddresses).not.toContain(migration.pool.toBase58());
    expect(await (await deliverWebhook([migration.signature])).json()).toMatchObject({ graduated: 1 });
    expect((await webhook()).webhook!.accountAddresses).toContain(migration.pool.toBase58());
    // Delivered again (Helius retries), the Graduation is a no-op and the pool is listed once.
    expect(await (await deliverWebhook([migration.signature])).json()).toMatchObject({ graduated: 0 });
    const addresses = (await webhook()).webhook!.accountAddresses;
    expect(addresses.filter((a) => a === migration.pool.toBase58())).toHaveLength(1);
    // The update replaces the whole webhook, so its URL, types, kind and auth header must travel back unchanged.
    expect((await webhook()).webhook).toMatchObject({
      webhookURL: `${env().apiUrl}/v1/webhooks/helius`, transactionTypes: ["ANY"], webhookType: "raw", authHeader: env().webhookSecret,
    });
  });

  it("are behind the API key, which the stand-in checks like Helius does", async () => {
    expect((await webhook("wrong-key")).status).toBe(401);
  });
});
