// A price source a test moves by hand (stoker-meteora #11): Jupiter's Price API v3 and Tokens API v2 as the API's Quote
// Registry calls them (`/price/v3`, `/tokens/v2/search`, `/tokens/v2/tag?query=verified`), answered from two tables the
// test owns. An API started with `PRICE_SOURCE` "jupiter" and this as its `JUPITER_API_URL` prices through the very
// client mainnet uses, so a test can move a price, drop one, or take the whole source down between two requests.
import { createServer } from "node:http";
import { freePort } from "@launchpad/stack";

export type ListedToken = { isVerified: boolean; liquidity: number | null; tags: string[] };

export type PriceStandIn = {
  url: string;
  /** USD prices by mint; a mint that is not here is one the source cannot price, and is left out of its answer. */
  prices: Map<string, number>;
  /** The source's own list by mint: what it offers as Quote Assets, and what it says of each. */
  tokens: Map<string, ListedToken>;
  /** While true every call fails, as when the source is down. */
  down: boolean;
  stop: () => Promise<void>;
};

export async function startPriceStandIn(): Promise<PriceStandIn> {
  const port = await freePort();
  const url = `http://127.0.0.1:${port}`;
  const standIn: PriceStandIn = { url, prices: new Map(), tokens: new Map(), down: false, stop: () => Promise.resolve() };
  const server = createServer((req, res) => {
    const u = new URL(req.url ?? "/", url);
    const json = (status: number, body: unknown) => {
      res.writeHead(status, { "content-type": "application/json" });
      res.end(JSON.stringify(body));
    };
    if (standIn.down) return json(503, { error: "the price source is down" });
    const listed = (ids: string[]) => ids.flatMap((id) => (standIn.tokens.has(id) ? [{ id, ...standIn.tokens.get(id)! }] : []));
    if (u.pathname === "/price/v3") {
      const ids = (u.searchParams.get("ids") ?? "").split(",").filter(Boolean);
      return json(200, Object.fromEntries(ids.flatMap((id) => (standIn.prices.has(id) ? [[id, { usdPrice: standIn.prices.get(id)! }]] : []))));
    }
    if (u.pathname === "/tokens/v2/search") return json(200, listed((u.searchParams.get("query") ?? "").split(",").filter(Boolean)));
    if (u.pathname === "/tokens/v2/tag") return json(200, u.searchParams.get("query") === "verified" ? listed([...standIn.tokens.keys()]).filter((t) => t.isVerified) : []);
    return json(404, { error: `no such endpoint: ${u.pathname}` });
  });
  await new Promise<void>((resolve) => server.listen(port, "127.0.0.1", resolve));
  standIn.stop = () => new Promise<void>((resolve) => server.close(() => resolve()));
  return standIn;
}
