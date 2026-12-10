/**
 * Pricing: what each Quote Asset is worth, and the Graduation Target that makes. Prices come from a pluggable source
 * (Jupiter on mainnet, a static table on the local chain and devnet) and are kept exact: a Graduation Target is an integer
 * number of raw units, so floating point never touches it.
 */

/** A positive decimal as an exact fraction, `digits / 10^scale`. */
export type Decimal = { digits: bigint; scale: number };

/** Parses "1.5", "2.5e-7" or a JS number (which prints the same way); anything else, zero or negative is not a price. */
export function parseDecimal(value: string | number): Decimal | null {
  const text = typeof value === "number" ? (Number.isFinite(value) ? String(value) : "") : value.trim();
  const m = /^(\d+)(?:\.(\d+))?(?:e([+-]?\d+))?$/i.exec(text);
  if (!m) return null;
  const fraction = m[2] ?? "";
  let digits = BigInt(m[1]! + fraction);
  let scale = fraction.length - Number(m[3] ?? 0);
  if (scale < 0) {
    digits *= 10n ** BigInt(-scale);
    scale = 0;
  }
  return digits > 0n ? { digits, scale } : null;
}

export function formatDecimal({ digits, scale }: Decimal) {
  if (scale === 0) return digits.toString();
  const s = digits.toString().padStart(scale + 1, "0");
  return `${s.slice(0, -scale)}.${s.slice(-scale)}`.replace(/\.?0+$/, "");
}

const RATIO_SCALE = 18;

/** a / b, to 18 decimal places. */
export function divide(a: Decimal, b: Decimal): Decimal {
  const digits = (a.digits * 10n ** BigInt(b.scale + RATIO_SCALE)) / (b.digits * 10n ** BigInt(a.scale));
  return { digits, scale: RATIO_SCALE };
}

const LAMPORTS_PER_SOL = 10n ** 9n;

/**
 * The raw units of a Quote Asset worth `lamports` of SOL: lamports / 1e9 * (SOL's USD price / the asset's USD price) * 10^decimals,
 * rounded to the nearest unit. The decimals are where a naive port goes wrong: 85 SOL is 85e9 raw units of SOL but
 * 12,750e6 raw units of a 6-decimal $1 stablecoin.
 */
export function graduationTargetRaw(lamports: bigint, decimals: number, quoteUsd: Decimal, solUsd: Decimal): bigint {
  const numerator = lamports * 10n ** BigInt(decimals) * solUsd.digits * 10n ** BigInt(quoteUsd.scale);
  const denominator = LAMPORTS_PER_SOL * quoteUsd.digits * 10n ** BigInt(solUsd.scale);
  return (numerator * 2n + denominator) / (2n * denominator);
}

/**
 * What a token list says about a mint: whether it is on the list's verified set, the market liquidity it tracks, in USD,
 * and its tags (Jupiter's `meme`, `defi`, `stocks`, `lst`, `major`...), which help place a Quote Asset in its category (ADR 0010).
 */
export type TokenListing = { verified: boolean; liquidityUsd: number | null; tags: string[] };

/** Where Quote Asset prices, logos and token-list facts (Quote Risk Labels, #11) come from. */
export interface QuoteMarket {
  /** USD prices by mint, for the mints the source prices reliably. The rest are left out, never guessed. */
  usdPrices(mints: string[]): Promise<Map<string, Decimal>>;
  /** Logo URLs by mint, where the source knows one. */
  logos(mints: string[]): Promise<Map<string, string>>;
  /** The token list's entry for each mint it knows; a mint it doesn't know is left out, which is itself a fact. */
  listings(mints: string[]): Promise<Map<string, TokenListing>>;
  /** How the token list is named to people in a label's source: "Jupiter's token list". */
  listName: string;
  /**
   * The mints the source's own list offers as Quote Assets: what a venue that can pair any mint lists, since it has no
   * list of its own (ADR 0031: "any SPL mint the registry prices"). A venue with a list of its own never asks.
   */
  listed(): Promise<string[]>;
}

/**
 * A fixed table of USD prices by mint (JSON), for chains with no market: the local chain and devnet. The token list is
 * a fixed table too (`{ "<mint>": { "verified": true, "liquidityUsd": 5000000, "tags": ["defi"] } }`), and so are the
 * logos (`{ "<mint>": "<url or data URI>" }`), so a local Quote Asset shows its mark where mainnet's shows Jupiter's.
 */
export function staticMarket(pricesJson: string, tokenListJson = "{}", logosJson = "{}"): QuoteMarket {
  const table = new Map<string, Decimal>();
  for (const [mint, price] of Object.entries(JSON.parse(pricesJson || "{}") as Record<string, string>)) {
    const d = parseDecimal(price);
    if (!d) throw new Error(`QUOTE_PRICES_USD: ${mint} has an invalid price ${price}`);
    table.set(mint, d);
  }
  const listings = new Map<string, TokenListing>();
  type Entry = { verified?: boolean; liquidityUsd?: number | null; tags?: string[] };
  for (const [mint, entry] of Object.entries(JSON.parse(tokenListJson || "{}") as Record<string, Entry>)) {
    if (entry.liquidityUsd != null && !(Number.isFinite(entry.liquidityUsd) && entry.liquidityUsd >= 0))
      throw new Error(`QUOTE_TOKEN_LIST: ${mint} has an invalid liquidityUsd ${String(entry.liquidityUsd)}`);
    if (entry.tags !== undefined && !(Array.isArray(entry.tags) && entry.tags.every((t) => typeof t === "string")))
      throw new Error(`QUOTE_TOKEN_LIST: ${mint} has tags that are not a list of strings`);
    listings.set(mint, { verified: entry.verified === true, liquidityUsd: entry.liquidityUsd ?? null, tags: entry.tags ?? [] });
  }
  const logos = new Map<string, string>();
  for (const [mint, url] of Object.entries(JSON.parse(logosJson || "{}") as Record<string, unknown>)) {
    if (typeof url !== "string" || !url) throw new Error(`QUOTE_LOGOS: ${mint} has an invalid logo`);
    logos.set(mint, url);
  }
  return {
    usdPrices: async (mints) => new Map(mints.flatMap((m) => (table.has(m) ? [[m, table.get(m)!] as const] : []))),
    logos: async (mints) => new Map(mints.flatMap((m) => (logos.has(m) ? [[m, logos.get(m)!] as const] : []))),
    listings: async (mints) => new Map(mints.flatMap((m) => (listings.has(m) ? [[m, listings.get(m)!] as const] : []))),
    listName: "the local token list",
    // The token list is the list: a mint that is only priced (the EVM chains' price twin) is no Quote Asset.
    listed: async () => [...listings.keys()],
  };
}

const JUPITER_PRICE_IDS_MAX = 50;
const JUPITER_TOKEN_IDS_MAX = 100;
/** How often a call refused with 429 is tried again, and the longest one wait for the window to turn. */
/**
 * How many of Jupiter's verified tokens are offered as Quote Assets, the deepest markets first. Its verified list held
 * 3,840 mints on 2026-12-10, and every listed mint is read, priced and labelled on every refresh, 50 prices a call.
 */
const JUPITER_LISTED_MAX = 1_000;
const JUPITER_RETRIES = 3;
const JUPITER_WAIT_MAX_MS = 15_000;

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/** A numeric header, or null when absent or not a number (`Number(null)` would be 0). */
function numberHeader(res: Response, name: string) {
  const raw = res.headers.get(name);
  if (raw === null) return null;
  const n = Number(raw);
  return Number.isFinite(n) ? n : null;
}

type JupiterToken = { id: string; icon?: string; isVerified?: boolean; liquidity?: number | null; tags?: string[] | null };

/**
 * Jupiter's Price API v3, which leaves out tokens it can't price reliably, and its Tokens API v2 for logos and for what
 * its list says about a mint: `isVerified` (Jupiter's verified set), `liquidity` (USD across the markets it routes) and
 * `tags` (its categories: `meme`, `defi`, `stocks`, `lst`, `major`, `stable`...). Uses the keyed host when an API key is
 * configured, the free one otherwise.
 */
export function jupiterMarket(apiKey: string | undefined, apiUrl?: string): QuoteMarket {
  // `apiUrl` names another host: the stand-in that answers from the mainnet snapshot on the local chain.
  const host = apiUrl ?? (apiKey ? "https://api.jup.ag" : "https://lite-api.jup.ag");
  // A key's plan is a window of requests (the free one: 10 a window of about ten seconds, measured 2026-10-14), told by
  // `x-ratelimit-remaining` and `x-ratelimit-reset` (an epoch second), and a refresh of mainnet's 605 Quote Assets makes
  // about thirty calls: wait for the window to turn when it is used up, and try a call refused with 429 again after it,
  // rather than fail the whole run.
  let remaining: number | null = null;
  let windowResetsAt = 0;
  // What `listed` read of each mint, for the calls of the same run that ask about it again.
  const known = new Map<string, JupiterToken>();
  const get = async (path: string): Promise<unknown> => {
    for (let attempt = 0; ; attempt++) {
      if (remaining !== null && remaining <= 0 && windowResetsAt > Date.now()) await sleep(Math.min(windowResetsAt - Date.now(), JUPITER_WAIT_MAX_MS) + 200);
      const res = await fetch(`${host}${path}`, { headers: apiKey ? { "x-api-key": apiKey } : {} });
      remaining = numberHeader(res, "x-ratelimit-remaining");
      const reset = numberHeader(res, "x-ratelimit-reset");
      windowResetsAt = reset !== null && reset > 0 ? reset * 1000 : Date.now() + 1000;
      if (res.status === 429 && attempt < JUPITER_RETRIES) {
        const retryAfter = numberHeader(res, "retry-after");
        const waitMs = retryAfter !== null && retryAfter > 0 ? retryAfter * 1000 : Math.max(windowResetsAt - Date.now(), 1000);
        await sleep(Math.min(waitMs, JUPITER_WAIT_MAX_MS) + 200);
        remaining = null;
        continue;
      }
      if (!res.ok) throw new Error(`Jupiter ${path.split("?")[0]} failed: ${res.status}`);
      return res.json();
    }
  };
  return {
    async usdPrices(mints) {
      const out = new Map<string, Decimal>();
      for (let i = 0; i < mints.length; i += JUPITER_PRICE_IDS_MAX) {
        const body = (await get(`/price/v3?ids=${mints.slice(i, i + JUPITER_PRICE_IDS_MAX).join(",")}`)) as Record<
          string,
          { usdPrice?: number; scaledUiConfig?: { usdPricePrescaled?: number } } | null
        >;
        for (const [mint, p] of Object.entries(body ?? {})) {
          // Curves work in raw units, so a ScaledUiAmount mint (most xStocks) needs the price per unscaled unit.
          const price = parseDecimal(p?.scaledUiConfig?.usdPricePrescaled ?? p?.usdPrice ?? NaN);
          if (price) out.set(mint, price);
        }
      }
      return out;
    },
    async logos(mints) {
      const out = new Map<string, string>();
      for (const t of await tokens(mints)) if (t.icon && /^https:\/\//.test(t.icon)) out.set(t.id, t.icon);
      return out;
    },
    async listings(mints) {
      const out = new Map<string, TokenListing>();
      for (const t of await tokens(mints))
        out.set(t.id, {
          verified: t.isVerified === true,
          liquidityUsd: typeof t.liquidity === "number" && Number.isFinite(t.liquidity) ? t.liquidity : null,
          tags: Array.isArray(t.tags) ? t.tags.filter((tag): tag is string => typeof tag === "string") : [],
        });
      return out;
    },
    listName: "Jupiter's token list",
    async listed() {
      const verified = ((await get("/tokens/v2/tag?query=verified")) as JupiterToken[] | null) ?? [];
      const deepest = verified
        .filter((t) => typeof t.id === "string" && t.isVerified !== false)
        .sort((a, b) => (b.liquidity ?? -1) - (a.liquidity ?? -1))
        .slice(0, JUPITER_LISTED_MAX);
      // The list's own entries answer the logo and listing calls that follow in the same run.
      for (const t of deepest) known.set(t.id, t);
      return deepest.map((t) => t.id);
    },
  };
  async function tokens(mints: string[]) {
    const out: JupiterToken[] = mints.flatMap((m) => known.get(m) ?? []);
    const unknown = mints.filter((m) => !known.has(m));
    for (let i = 0; i < unknown.length; i += JUPITER_TOKEN_IDS_MAX)
      out.push(...(((await get(`/tokens/v2/search?query=${unknown.slice(i, i + JUPITER_TOKEN_IDS_MAX).join(",")}`)) as JupiterToken[] | null) ?? []));
    return out;
  }
}
