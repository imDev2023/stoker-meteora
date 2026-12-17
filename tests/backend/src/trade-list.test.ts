// The trade list (stoker-meteora #40): `GET /v1/launches/:mint/trades` answers a coin's indexed trades newest first, a
// page at a time, each page's `next` the cursor of the one after it, so a client reads past the newest hundred. Its
// `limit` and `before` are the contract's (`TradeListQuery`), and what the contract refuses the endpoint answers 400.
// Black box: one coin with more trades than a page holds, several of them in one slot.
import { describe, expect, it } from "vitest";
import { TradeList, TRADES_PAGE_MAX } from "@launchpad/contract";
import { deliverWebhook, env, fundedWallet, launch, SOL, trade } from "./client";

const list = (mint: string, query: Record<string, string> = {}) => fetch(`${env().apiUrl}/v1/launches/${mint}/trades?${new URLSearchParams(query)}`);

async function page(mint: string, query: Record<string, string> = {}) {
  const res = await list(mint, query);
  expect(res.status, JSON.stringify(query)).toBe(200);
  return TradeList.parse(await res.json());
}

/** Every trade of the coin, read `limit` at a time from the newest back, and how many pages that took. */
async function walk(mint: string, limit: number) {
  const signatures: string[] = [];
  let pages = 0;
  for (let before: string | null = null, first = true; first || before !== null; first = false) {
    const p: TradeList = await page(mint, { limit: String(limit), ...(before === null ? {} : { before }) });
    // Only the last page is short, and only the last page has no cursor.
    if (p.next !== null) expect(p.trades.length).toBe(limit);
    signatures.push(...p.trades.map((t) => t.signature));
    before = p.next;
    pages++;
  }
  return { signatures, pages };
}

describe("The trade list", () => {
  it("pages past its newest hundred trades by the cursor each page answers, in one order whatever the page's size", async () => {
    const creator = await fundedWallet(10);
    const { prepared, signature } = await launch(creator, { firstBuy: SOL(0.01).toString() });
    await deliverWebhook([signature]);
    const mint = prepared.mint;

    // Eight wallets buy at once, thirteen times over: 104 trades and the First Buy, with trades of one slot among them,
    // which only the transaction's signature orders. Each buy is quoted before the others land, so it takes a wide limit.
    const wallets = await Promise.all(Array.from({ length: 8 }, () => fundedWallet()));
    const sent = [signature];
    for (let round = 0; round < 13; round++) {
      const made = await Promise.all(wallets.map((w) => trade(w, mint, "buy", SOL(0.001), 5_000)));
      await deliverWebhook(made.map((t) => t.signature));
      sent.push(...made.map((t) => t.signature));
    }
    expect(sent.length).toBe(105);
    expect(sent.length).toBeGreaterThan(TRADES_PAGE_MAX);

    // The largest page, and the one after it.
    const newest = await page(mint, { limit: String(TRADES_PAGE_MAX) });
    expect(newest.trades.length).toBe(TRADES_PAGE_MAX);
    expect(typeof newest.next).toBe("string");
    const rest = await page(mint, { limit: String(TRADES_PAGE_MAX), before: newest.next! });
    expect(rest.trades.length).toBe(sent.length - TRADES_PAGE_MAX);
    expect(rest.next).toBeNull();
    const all = [...newest.trades, ...rest.trades];
    // Every trade once, the newest first and the launch's own First Buy last.
    expect(new Set(all.map((t) => t.signature))).toEqual(new Set(sent));
    expect(all.map((t) => t.signature).at(-1)).toBe(signature);
    for (let i = 1; i < all.length; i++) expect(Date.parse(all[i]!.time)).toBeLessThanOrEqual(Date.parse(all[i - 1]!.time));

    // Seven at a time the same trades come in the same order, none twice and none skipped where a page ends inside a slot.
    const bySeven = await walk(mint, 7);
    expect(bySeven.signatures).toEqual(all.map((t) => t.signature));
    expect(bySeven.pages).toBe(Math.ceil(sent.length / 7));

    // With nothing asked: the newest fifty, and a cursor.
    const byDefault = await page(mint);
    expect(byDefault.trades.map((t) => t.signature)).toEqual(all.slice(0, 50).map((t) => t.signature));
    expect(typeof byDefault.next).toBe("string");
  }, 240_000);

  it("refuses a limit or a cursor the contract does not allow, and answers no trades for a coin nobody launched", async () => {
    const { prepared, signature } = await launch(await fundedWallet(), { firstBuy: SOL(0.01).toString() });
    await deliverWebhook([signature]);
    for (const limit of ["0", String(TRADES_PAGE_MAX + 1), "many", "1.5", "-3"]) {
      const res = await list(prepared.mint, { limit });
      expect(res.status, `limit=${limit}`).toBe(400);
      expect(((await res.json()) as { error: string }).error).toBe("invalid trades request");
    }
    for (const before of ["yesterday", "12", `12.${signature}`, `12.${signature}.x`, `12.not a signature.0`])
      expect((await list(prepared.mint, { before })).status, `before=${before}`).toBe(400);
    expect((await page(prepared.mint, { limit: "1" })).trades.map((t) => t.signature)).toEqual([signature]);
    expect(await page(prepared.pool)).toEqual({ trades: [], next: null });
  });
});
