import { describe, expect, it } from "vitest";
import { Keypair, PublicKey, VersionedTransaction } from "@solana/web3.js";
import { metadataPda, WSOL_MINT } from "@launchpad/chain";
import { decodeCurve, decodeCurveConfig } from "@launchpad/chain/meteora";
import { LINK_HOSTS, PreparedLaunch } from "@launchpad/contract";
import { connection, deliverWebhook, env, fundedWallet, getLaunch, launch, listLaunches, PNG, prepare } from "./client";

describe("launching a SOL-paired coin", () => {
  it("goes from the API to the chain to the board, with its metadata resolvable", async () => {
    const creator = await fundedWallet();
    const { prepared, signature } = await launch(creator, {
      name: "Tracer Bullet",
      symbol: "TRCR",
      description: "First Launch end to end",
      website: "https://example.com",
      x: "https://x.com/example",
      telegram: "https://t.me/example",
      discord: "https://discord.gg/example",
      tiktok: "https://tiktok.com/@example",
      instagram: "https://instagram.com/example",
      youtube: "https://youtube.com/@example",
      exact: true,
    });

    // The curve and the coin exist on-chain, the Creator's, on a launch config whose fees are ours and which is priced in SOL.
    const pool = await connection().getAccountInfo(new PublicKey(prepared.pool));
    expect(pool).not.toBeNull();
    const { poolState } = decodeCurve(pool!.data);
    expect(poolState.baseMint.toBase58()).toBe(prepared.mint);
    expect(poolState.creator.toBase58()).toBe(creator.publicKey.toBase58());
    const config = decodeCurveConfig((await connection().getAccountInfo(poolState.config))!.data);
    expect(config.feeClaimer.toBase58()).toBe(env().platform.operationsWallet);
    expect(config.quoteMint.toBase58()).toBe(WSOL_MINT.toBase58());
    expect(config.migrationQuoteThreshold.toString()).toBe(env().platform.graduationTargetLamports);

    // The on-chain coin metadata points at the metadata the API stored.
    const onChainMetadata = await connection().getAccountInfo(metadataPda(new PublicKey(prepared.mint)));
    expect(onChainMetadata!.data.toString("utf8")).toContain(prepared.metadataUri);

    // Not on the board until the Indexer sees the transaction.
    expect((await getLaunch(prepared.mint)).status).toBe(404);
    const delivery = await deliverWebhook([signature]);
    expect(delivery.status).toBe(200);
    expect(await delivery.json()).toEqual({ launched: 1, traded: 0, graduated: 0, airdropped: 0 });

    const board = await listLaunches();
    expect(board[0]).toMatchObject({
      mint: prepared.mint,
      pool: prepared.pool,
      venue: "meteora",
      config: poolState.config.toBase58(),
      creator: creator.publicKey.toBase58(),
      quote: { mint: WSOL_MINT.toBase58(), symbol: "SOL", name: "Solana", decimals: 9 },
      name: "Tracer Bullet",
      symbol: "TRCR",
      description: "First Launch end to end",
      links: {
        website: "https://example.com", x: "https://x.com/example", telegram: "https://t.me/example", discord: "https://discord.gg/example",
        tiktok: "https://tiktok.com/@example", instagram: "https://instagram.com/example", youtube: "https://youtube.com/@example",
      },
      graduationTarget: env().platform.graduationTargetLamports,
      createdSignature: signature,
    });

    // The on-chain URI is on Arweave (the stand-in here), where the Metadata Upload job posts the document right after
    // the launch is indexed; its image is there too.
    expect(prepared.metadataUri.startsWith(`${env().turbo.url}/`)).toBe(true);
    await expect.poll(async () => (await fetch(prepared.metadataUri)).status, { timeout: 30_000 }).toBe(200);
    const metadata = (await (await fetch(prepared.metadataUri)).json()) as { image: string };
    expect(metadata).toMatchObject({
      name: "Tracer Bullet", symbol: "TRCR", description: "First Launch end to end", external_url: "https://example.com",
      extensions: {
        website: "https://example.com", twitter: "https://x.com/example", telegram: "https://t.me/example", discord: "https://discord.gg/example",
        tiktok: "https://tiktok.com/@example", instagram: "https://instagram.com/example", youtube: "https://youtube.com/@example",
      },
    });
    expect(metadata.image.startsWith(`${env().turbo.url}/`)).toBe(true);
    await expect.poll(async () => (await fetch(metadata.image)).status, { timeout: 30_000 }).toBe(200);
    const image = await fetch(metadata.image);
    expect(image.headers.get("content-type")).toBe("image/png");
    expect(new Uint8Array(await image.arrayBuffer())).toEqual(PNG);
  });

  it("needs only the Creator's signature: the mint has already signed", async () => {
    const creator = await fundedWallet();
    const res = await prepare({ creator: creator.publicKey.toBase58() });
    const prepared = PreparedLaunch.parse(await res.json());
    const tx = VersionedTransaction.deserialize(Buffer.from(prepared.transaction, "base64"));
    const signers = tx.message.staticAccountKeys.slice(0, tx.message.header.numRequiredSignatures).map((k) => k.toBase58());
    expect(signers).toEqual([creator.publicKey.toBase58(), prepared.mint]);
    const empty = new Uint8Array(64);
    expect(Buffer.from(tx.signatures[0]!).equals(Buffer.from(empty))).toBe(true);
    expect(Buffer.from(tx.signatures[1]!).equals(Buffer.from(empty))).toBe(false);
  });
});

describe("indexing", () => {
  it("writes one Launch however many times the same transaction is delivered", async () => {
    const creator = await fundedWallet();
    const { prepared, signature } = await launch(creator);
    expect(await (await deliverWebhook([signature])).json()).toEqual({ launched: 1, traded: 0, graduated: 0, airdropped: 0 });
    expect(await (await deliverWebhook([signature, signature])).json()).toEqual({ launched: 0, traded: 0, graduated: 0, airdropped: 0 });
    expect((await listLaunches()).filter((l) => l.mint === prepared.mint)).toHaveLength(1);
  });

  it("indexes a confirmed signature reported by the client without waiting for the webhook", async () => {
    const creator = await fundedWallet();
    const { prepared, signature } = await launch(creator);
    const res = await fetch(`${env().apiUrl}/v1/transactions/${signature}`, { method: "POST" });
    expect(await res.json()).toEqual({ launched: 1, traded: 0, graduated: 0, airdropped: 0 });
    expect((await getLaunch(prepared.mint)).launch?.createdSignature).toBe(signature);
  });

  it("rejects webhook deliveries without the shared secret", async () => {
    const creator = await fundedWallet();
    const { prepared, signature } = await launch(creator);
    expect((await deliverWebhook([signature], "wrong")).status).toBe(401);
    expect((await getLaunch(prepared.mint)).status).toBe(404);
  });
});

describe("launch form validation", () => {
  const creator = Keypair.generate().publicKey.toBase58();

  it.each([
    ["an empty name", { name: "" }],
    ["a symbol with spaces", { symbol: "TWO WORDS" }],
    ["a symbol longer than 10 characters", { symbol: "ABCDEFGHIJK" }],
    ["a non-http website", { website: "javascript:alert(1)" }],
    ["a creator that is not an address", { creator: "not-an-address" }],
  ])("rejects %s", async (_label, override) => {
    const res = await prepare({ creator, ...override });
    expect(res.status).toBe(400);
  });

  // Each kind of link but the website takes its own site's hosts (#223): a Telegram chip that leads elsewhere is how a
  // visitor gets sent to a page that asks for their wallet.
  it.each([
    ["telegram", "https://example.com/not-telegram"],
    ["x", "https://example.com/x"],
    ["discord", "https://example.com/discord"],
    ["tiktok", "https://example.com/tt"],
    ["instagram", "https://example.com/ig"],
    ["youtube", "https://example.com/yt"],
  ] as const)("refuses a %s link on another site, naming the field and the hosts it takes", async (kind, link) => {
    const res = await prepare({ creator, [kind]: link });
    expect(res.status).toBe(400);
    const body = (await res.json()) as { error: string; details: { path: string[]; message: string }[] };
    expect(body.error).toBe("invalid launch fields");
    expect(body.details).toHaveLength(1);
    expect(body.details[0]!.path).toEqual([kind]);
    expect(body.details[0]!.message).toBe(`must be a link on ${LINK_HOSTS[kind].join(" or ")}`);
  });

  it.each([
    ["a host that only starts with the site's", { telegram: "https://t.me.example.com/coin" }],
    ["a host that only ends with the site's", { telegram: "https://nott.me/coin" }],
    ["the site's name in the path alone", { x: "https://example.com/x.com/coin" }],
    ["the site's name as the sign-in part of another host", { discord: "https://discord.gg@example.com/coin" }],
    ["a backslash before another host's sign-in part", { youtube: "https://example.com\\@youtube.com/@coin" }],
    ["another subdomain of the site", { tiktok: "https://shop.tiktok.com/@coin" }],
    // The Cyrillic letter that looks like "a": the host a browser opens is another one (punycode).
    ["a lookalike letter in the host", { instagram: "https://instagr\u0430m.com/coin" }],
    ["one kind's site under another kind", { telegram: "https://x.com/coin" }],
  ])("refuses %s", async (_label, override) => {
    const res = await prepare({ creator, ...override });
    expect(res.status).toBe(400);
    expect(await res.json()).toMatchObject({ error: "invalid launch fields", details: [{ path: [Object.keys(override)[0]] }] });
  });

  it.each([
    ["each site's other host", {
      telegram: "https://telegram.me/coin", x: "https://twitter.com/coin", discord: "https://discord.com/invite/coin",
      tiktok: "https://www.tiktok.com/@coin", instagram: "https://www.instagram.com/coin", youtube: "https://youtu.be/dQw4w9WgXcQ",
    }],
    ["www, the mobile subdomains, capitals and http", {
      telegram: "https://www.t.me/coin", x: "https://mobile.x.com/coin", discord: "http://WWW.Discord.GG/coin",
      tiktok: "https://m.tiktok.com/@coin", instagram: "https://m.instagram.com/coin", youtube: "https://m.youtube.com/@coin",
      website: "https://coin.example.org/any/site",
    }],
  ])("takes %s", async (_label, links) => {
    const res = await prepare({ creator, ...links });
    expect(res.status).toBe(200);
  });

  it("requires an image", async () => {
    const res = await prepare({ creator, image: null });
    expect(res.status).toBe(400);
    expect(await res.json()).toMatchObject({ error: "an image is required" });
  });

  it("rejects a file that is not an image, whatever its declared type", async () => {
    const res = await prepare({ creator, image: { bytes: new TextEncoder().encode("<svg onload=alert(1)>"), type: "image/png" } });
    expect(res.status).toBe(400);
  });

  it("rejects images over 2 MB", async () => {
    const big = new Uint8Array(2 * 1024 * 1024 + 1);
    big.set(PNG);
    const res = await prepare({ creator, image: { bytes: big, type: "image/png" } });
    expect(res.status).toBe(400);
  });
});
