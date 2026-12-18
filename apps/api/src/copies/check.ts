/**
 * Copy Protection (#120, ADR 0012): for a window after a coin launches here (COPY_PROTECTION_SECONDS, seven days), nobody
 * else may launch a coin with its name, its ticker or its image. The check runs at prepare time, where it refuses, and
 * when a launch is indexed, where it labels a coin that took an earlier coin's name, ticker or image (inside the window:
 * one made without our API, or in the minute before the original was indexed; after it: allowed, and still said). A
 * Creator may reuse their own coins' name, ticker and image.
 *
 * The window covers every chain (#253): a protected coin's name, ticker and image are refused on Solana and on every
 * EVM chain alike. Every Solana coin is protected. A coin on an EVM chain is protected only when it was launched
 * through this API, which is to say Stoker holds its record and the Indexer wrote its metadata address
 * (`../evm/prepared.ts`): a coin sent straight to the factory costs cents, and protecting it would let anyone lock
 * names on every chain (#279). Such a coin is never an original, and is labelled when it copies one.
 */
import { Connection } from "@solana/web3.js";
import { and, asc, desc, eq, gt, inArray, ne, or, sql, type SQL } from "drizzle-orm";
import type { Chain, CopyKind, CopyVerdict, ProtectedCoin } from "@launchpad/contract";
import { launches, type Db } from "@launchpad/db";
import { chainNowOrWall } from "../chainClock";
import type { Config } from "../env";
import { COPY_DISTANCE } from "./imageHash";
import { coreKey, keysOf, nearCoreKeys, nearTo, type CoinKeys } from "./keys";

export type Candidate = {
  name?: string | null;
  symbol?: string | null;
  /** The image's perceptual hash; undefined when no image was sent, null when it couldn't be hashed. */
  imageHash?: string | null;
  /** The Creator, whose own coins never count against them. */
  creator?: string | null;
};

export type CopyVerdicts = { name: CopyVerdict | null; symbol: CopyVerdict | null; image: CopyVerdict | null };

/** What a verdict says of the coin it found. */
const PROTECTED = { mint: launches.mint, chain: launches.chain, name: launches.name, symbol: launches.symbol, createdAt: launches.createdAt };
type ProtectedRow = { mint: string; chain: string; name: string; symbol: string; createdAt: Date };

/** How many coins stored under a near key are read at a time, until one of them is near (`nearCoreKeys`). */
const NEAR_PAGE = 200;

/**
 * The verdict on each of a candidate's fields, each from the launches table's own indexes, so a check reads the coins
 * that match and never a list of launches: there is no number of launches past which a copy goes unseen (#40).
 *
 * With the window (the default, what the check endpoint and both prepares ask) a verdict is about the coins inside
 * their window at `now`, and names the newest of them: the one whose window ends last, which is when the name is free.
 * `window` false looks past the window at every earlier launch, and names the oldest of them, the original: what the
 * Indexer labels a new coin with, since after the window a copy is allowed but still worth a word ("same ticker as X,
 * launched on ..."). A coin that copies a copy is so labelled a copy of the first coin, like the copy before it.
 *
 * A Solana coin's window is counted on Solana's own clock, which dated its launch: the wall clock may be ahead of it
 * (#89). An EVM coin's is counted on the wall clock.
 */
export async function checkCopies(
  db: Db, cfg: Pick<Config, "copyProtectionSeconds" | "rpcUrl">, c: Candidate, now = new Date(), { window = true } = {},
): Promise<CopyVerdicts> {
  const opened = (at: Date) => gt(launches.createdAt, new Date(at.getTime() - cfg.copyProtectionSeconds * 1000));
  const solanaNow = window ? await chainNowOrWall(new Connection(cfg.rpcUrl, "confirmed"), "Copy Protection") : now;
  const inForce = and(
    window ? or(and(eq(launches.chain, "solana"), opened(solanaNow)), and(ne(launches.chain, "solana"), opened(now))) : undefined,
    sql`${launches.createdAt} <= ${now.toISOString()}::timestamptz`,
    // The protected coins: Solana's, and an EVM chain's that were launched through this API.
    or(eq(launches.chain, "solana"), ne(launches.metadataUri, "")),
    c.creator ? ne(launches.creator, c.creator) : undefined,
  );
  // Two coins of one block share a time, so the address settles which comes first, the same way on every read.
  const order = window ? [desc(launches.createdAt), desc(launches.mint)] : [asc(launches.createdAt), asc(launches.mint)];
  /** The first protected coin `match` finds, in the order above; with `accept`, the first of them it takes. */
  async function first(match: SQL | undefined, accept?: (r: ProtectedRow) => boolean): Promise<ProtectedRow | null> {
    const found = () => db.select(PROTECTED).from(launches).where(and(inForce, match)).orderBy(...order);
    if (!accept) return (await found().limit(1))[0] ?? null;
    for (let offset = 0; ; offset += NEAR_PAGE) {
      const rows = await found().limit(NEAR_PAGE).offset(offset);
      const taken = rows.find(accept);
      if (taken || rows.length < NEAR_PAGE) return taken ?? null;
    }
  }
  /** A name's or a ticker's copy: the coin stored under the same core key, or failing one, a coin one edit or one derivative word away. */
  async function ofText(text: string, key: typeof launches.nameKey | typeof launches.symbolKey, textOf: (r: ProtectedRow) => string) {
    const keys: CoinKeys = keysOf(text);
    const same = keys.core ? await first(eq(key, keys.core)) : null;
    if (same) return { same, near: null };
    const nearKeys = nearCoreKeys(keys);
    return { same: null, near: nearKeys.length ? await first(inArray(key, nearKeys), (r) => nearTo(keys, keysOf(textOf(r)))) : null };
  }

  const until = (r: ProtectedRow) => new Date(r.createdAt.getTime() + cfg.copyProtectionSeconds * 1000);
  const coin = (r: ProtectedRow): ProtectedCoin => ({
    mint: r.mint, chain: r.chain as Chain, symbol: r.symbol, name: r.name, launchedAt: r.createdAt.toISOString(), protectedUntil: until(r).toISOString(),
  });
  const free: CopyVerdict = { status: "free", kind: null, of: null, reason: null };
  const taken = (kind: CopyKind, r: ProtectedRow, reason: string): CopyVerdict => ({ status: "taken", kind, of: coin(r), reason });
  const day = (d: Date) => d.toISOString().slice(0, 10);
  const dates = (r: ProtectedRow) => `launched here on ${day(r.createdAt)} and protected until ${day(until(r))}`;

  const symbol = c.symbol?.trim() ? c.symbol.trim() : null;
  const name = c.name?.trim() ? c.name.trim() : null;

  async function symbolVerdict(): Promise<CopyVerdict | null> {
    if (symbol === null) return null;
    const { same, near } = await ofText(symbol, launches.symbolKey, (r) => r.symbol);
    if (same) return taken("ticker", same, `${symbol.toUpperCase()} is taken: ${same.name} (${same.symbol}) ${dates(same)}.`);
    return near ? taken("near", near, `${symbol.toUpperCase()} is too close to ${near.symbol} (${near.name}), ${dates(near)}.`) : free;
  }

  async function nameVerdict(): Promise<CopyVerdict | null> {
    if (name === null) return null;
    const { same, near } = await ofText(name, launches.nameKey, (r) => r.name);
    if (same) return taken("name", same, `The name ${name} is taken: ${same.name} (${same.symbol}) ${dates(same)}.`);
    return near ? taken("near", near, `The name ${name} is too close to ${near.name} (${near.symbol}), ${dates(near)}.`) : free;
  }

  async function imageVerdict(): Promise<CopyVerdict | null> {
    if (c.imageHash === undefined) return null;
    if (c.imageHash === null) return { status: "unchecked", kind: null, of: null, reason: null };
    // The bits that differ between two hashes, counted by the database as `hashDistance` counts them: a hash is 16 hex digits.
    const distance = sql`bit_count(('x' || ${launches.imageHash})::bit(64) # ('x' || ${c.imageHash}::text)::bit(64))`;
    const same = await first(sql`${launches.imageHash} is not null and ${distance} <= ${COPY_DISTANCE}`);
    return same ? taken("image", same, `This image is ${same.symbol}'s (${same.name}), ${dates(same)}.`) : free;
  }

  const [symbolFound, nameFound, imageFound] = await Promise.all([symbolVerdict(), nameVerdict(), imageVerdict()]);
  return { name: nameFound, symbol: symbolFound, image: imageFound };
}

/** The first field found to be a copy, ticker first: what a prepare refuses with, and what the Indexer labels. */
export function firstCopy(v: CopyVerdicts): CopyVerdict | null {
  for (const field of [v.symbol, v.name, v.image]) if (field?.status === "taken") return field;
  return null;
}

/** The keys a launch is stored with, from its on-chain name and symbol. */
export const launchKeys = (name: string, symbol: string) => ({ nameKey: coreKey(name), symbolKey: coreKey(symbol) });
