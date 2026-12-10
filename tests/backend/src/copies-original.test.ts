// Copy Protection's label and retry (stoker-meteora #40, ADR 0012): a copy's label names the original, the oldest
// earlier coin it copies, however many coins took the name in between and however many launches lie between the two;
// and a draft prepared again is held to the same check as its first prepare, so a retry never takes a name another
// wallet launched meanwhile.
//
// On an API of its own (./meteora): its window is 20 seconds, so three windows pass within the file, and its database
// is its own, so the 20,001 rows the last test writes between an original and its copies are in no other file's way.
// Black box otherwise: the check endpoint, both prepares, and the labels on the launch summary.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Keypair } from "@solana/web3.js";
import { CopyCheck, PreparedLaunch } from "@launchpad/contract";
import { deliverWebhook, env, fundedWallet, getLaunch, launch, prepare, signAndSend } from "./client";
import { startMeteoraApi, type MeteoraApi } from "./meteora";
import { png } from "./png";

const WINDOW_SECONDS = 20;
/** One more than the launches the label check read before it was fixed (`WINDOW_ROWS`, the newest 20,000). */
const LAUNCHES_BETWEEN = 20_001;

let api: MeteoraApi;
beforeAll(async () => {
  api = await startMeteoraApi({ COPY_PROTECTION_SECONDS: String(WINDOW_SECONDS) });
});
afterAll(async () => {
  await api?.stop();
});

/**
 * Letters no claim word and no derivative word can be spelled with (no vowel, no J, R, T, V or Y, no digit), so a name
 * or ticker made of them folds to itself and a test decides alone which of its coins are copies.
 */
const PLAIN = "BCDFGHKLMNPQSWXZ";
const letters = (n: number) => Array.from(crypto.getRandomValues(new Uint8Array(n)), (b) => PLAIN[b % PLAIN.length]).join("");
/** Another plain letter than `c`. */
const otherThan = (c: string) => PLAIN[(PLAIN.indexOf(c) + 1) % PLAIN.length]!;

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const image = (bytes: Uint8Array) => ({ bytes, type: "image/png" });

async function check(fields: { creator?: string; name?: string; symbol?: string }) {
  const body = new FormData();
  for (const [k, v] of Object.entries(fields)) body.set(k, v);
  const res = await fetch(`${env().apiUrl}/v1/launches/check`, { method: "POST", body });
  expect(res.status).toBe(200);
  return CopyCheck.parse(await res.json());
}

async function summary(mint: string) {
  const res = await getLaunch(mint);
  expect(res.status).toBe(200);
  return res.launch!;
}

/** A coin launched through the API and indexed. */
async function launched(creator: Keypair, form: { name: string; symbol: string; image?: { bytes: Uint8Array; type: string } }) {
  const made = await launch(creator, { ...form, exact: true });
  expect(await (await deliverWebhook([made.signature])).json()).toMatchObject({ launched: 1 });
  return summary(made.prepared.mint);
}

/** Waits until the coin's window has ended, so the next wallet's prepare is not refused. */
const windowEnds = (coin: { protection: { until: string } }) => sleep(Math.max(0, new Date(coin.protection.until).getTime() - Date.now() + 500));

const retry = (mint: string) => fetch(`${env().apiUrl}/v1/launches/${mint}/prepare`, { method: "POST" });

describe("Copy Protection's label and retry", () => {
  it("labels a third coin with one ticker a copy of the first, never of the copy before it", () => api.on(async () => {
    const ticker = `ORB${letters(5)}`;
    const [a, b, c] = await Promise.all([fundedWallet(), fundedWallet(), fundedWallet()]);
    const first = await launched(a, { name: `First ${letters(8)}`, symbol: ticker });
    expect(first.copyOf).toBeNull();

    await windowEnds(first);
    const second = await launched(b, { name: `Second ${letters(8)}`, symbol: ticker });
    expect(second.copyOf).toMatchObject({ kind: "ticker", mint: first.mint });

    // The second coin protects the ticker for a window of its own; once that has ended too, a third wallet takes it.
    await windowEnds(second);
    const third = await launched(c, { name: `Third ${letters(8)}`, symbol: ticker });
    expect(third.copyOf).toMatchObject({ kind: "ticker", mint: first.mint, symbol: ticker, name: first.name, launchedAt: first.createdAt });
    // The earlier labels stand as they were written.
    expect((await summary(second.mint)).copyOf).toMatchObject({ mint: first.mint });
    expect((await summary(first.mint)).copyOf).toBeNull();
  }), 180_000);

  it("refuses the retry of a draft whose name another wallet launched meanwhile, and prepares it again once that coin's window has ended", () => api.on(async () => {
    const name = `Kindle ${letters(8)}`;
    const symbol = `KND${letters(5)}`;
    const [slow, quick] = await Promise.all([fundedWallet(), fundedWallet()]);
    // A draft holds nothing: the name is free for whoever launches first.
    const drafted = await prepare({ creator: slow.publicKey.toBase58(), name, symbol, exact: true });
    expect(drafted.status).toBe(200);
    const draft = PreparedLaunch.parse(await drafted.json());
    const taken = await launched(quick, { name, symbol });
    expect(taken.copyOf).toBeNull();

    // Inside the window the retry is refused as a first prepare would be: the same status, the same sentence, the coin.
    const refused = await retry(draft.mint);
    expect(refused.status).toBe(409);
    const body = (await refused.json()) as { error: string; copy: { kind: string; of: { mint: string } } };
    expect(body.copy).toMatchObject({ status: "taken", kind: "ticker", of: { mint: taken.mint, protectedUntil: taken.protection.until } });
    expect(body.error).toBe((await check({ creator: slow.publicKey.toBase58(), symbol })).symbol!.reason);
    const first = await prepare({ creator: slow.publicKey.toBase58(), name, symbol, exact: true });
    expect(first.status).toBe(409);
    expect(((await first.json()) as { error: string }).error).toBe(body.error);

    // After it the retry is prepared for the same address, and the coin lands with the label.
    await windowEnds(taken);
    const again = await retry(draft.mint);
    expect(again.status).toBe(200);
    const prepared = PreparedLaunch.parse(await again.json());
    expect(prepared.mint).toBe(draft.mint);
    expect(await (await deliverWebhook([await signAndSend(prepared, slow)])).json()).toMatchObject({ launched: 1 });
    expect((await summary(draft.mint)).copyOf).toMatchObject({ kind: "ticker", mint: taken.mint });
  }), 120_000);

  it("answers a name one letter away, a letter longer or shorter, or with a derivative word in front as a near copy, whatever claim word the original carries", () => api.on(async () => {
    const tail = letters(6);
    // "Real" is a claim word, so the original's stored key is the name without it, while a near copy is one edit from
    // the whole name.
    const name = `Real Ember ${tail}`;
    const original = await launched(await fundedWallet(), { name, symbol: `MBR${letters(5)}` });
    const of = expect.objectContaining({ mint: original.mint });
    const verdict = async (candidate: string) => (await check({ name: candidate })).name!;

    const changed = `${tail.slice(0, -1)}${otherThan(tail.at(-1)!)}`;
    expect(await verdict(`Real Ember ${changed}`)).toMatchObject({ status: "taken", kind: "near", of });
    expect(await verdict(`Real Ember ${tail}${otherThan(tail.at(-1)!)}`)).toMatchObject({ status: "taken", kind: "near", of });
    expect(await verdict(`Real Ember ${tail.slice(0, -1)}`)).toMatchObject({ status: "taken", kind: "near", of });
    expect(await verdict(`Real Embr ${tail}`)).toMatchObject({ status: "taken", kind: "near", of });
    expect(await verdict(`Baby Real Ember ${tail}`)).toMatchObject({ status: "taken", kind: "near", of });
    // The same name under another claim word is the name itself, and two letters away is another name.
    expect(await verdict(`Official Ember ${tail}`)).toMatchObject({ status: "taken", kind: "name", of });
    expect(await verdict(`Real Ember ${changed.slice(0, -2)}${otherThan(changed.at(-2)!)}${changed.at(-1)}`)).toMatchObject({ status: "free" });
    // Its Creator's own wallet is never refused its own name.
    expect((await check({ creator: original.creator, name: `Real Ember ${changed}` })).name).toMatchObject({ status: "free" });
  }), 60_000);

  it("finds an original with more launches between it and its copies than the label check once read, by its ticker, by a name one letter away and by its picture", () => api.on(async () => {
    const tail = letters(8);
    const picture = png([240, 80, 20], [20, 40, 200]);
    const original = await launched(await fundedWallet(), { name: `Elder ${tail}`, symbol: `LDR${letters(5)}`, image: image(picture) });

    // The original launched over a year ago, and 20,001 other coins have launched since: rows of this API's own
    // database, each with a name and a ticker of its own, where launching them would take hours.
    await api.sql`update launches set created_at = now() - interval '400 days' where mint = ${original.mint}`;
    await api.sql`
      insert into launches (mint, pool, creator, quote_mint, venue, name, symbol, name_key, symbol_key, metadata_uri, decimals, supply, total_base_sell, graduation_target,
        created_signature, created_slot, created_at)
      select 'between-mint-' || i, 'between-pool-' || i, 'between-creator', ${original.quote.mint}, ${original.venue}, 'Qz ' || tag, 'QZ' || tag, 'QZ' || tag, 'QZ' || tag,
        'https://example.invalid/' || i || '.json', 6, 1000000000000000000, 793100000000000000, 1, 'between-signature-' || i, i, now() - interval '300 days' + i * interval '1 minute'
      from (select i, translate(i::text, '0123456789', 'BCDFGHKLMN') as tag from generate_series(1, ${LAUNCHES_BETWEEN}) i) made`;
    const [counted] = await api.sql<{ between: number }[]>`
      select count(*)::int as between from launches where created_at > (select created_at from launches where mint = ${original.mint})`;
    expect(counted!.between).toBeGreaterThanOrEqual(LAUNCHES_BETWEEN);

    const of = { mint: original.mint, symbol: original.symbol, name: original.name };
    const byTicker = await launched(await fundedWallet(), { name: `Unlike ${letters(8)}`, symbol: original.symbol });
    expect(byTicker.copyOf).toMatchObject({ kind: "ticker", ...of });
    const byName = await launched(await fundedWallet(), { name: `Elder ${tail.slice(0, -1)}${otherThan(tail.at(-1)!)}`, symbol: `NRM${letters(5)}` });
    expect(byName.copyOf).toMatchObject({ kind: "near", ...of });
    // The same stripes at twice the size in other shades, under a name and a ticker of its own.
    const byPicture = await launched(await fundedWallet(), { name: `Sketch ${letters(8)}`, symbol: `SKT${letters(5)}`, image: image(png([250, 100, 40], [10, 30, 180], 64)) });
    expect(byPicture.copyOf).toMatchObject({ kind: "image", ...of });
    expect((await summary(original.mint)).copyOf).toBeNull();
  }), 120_000);
});
