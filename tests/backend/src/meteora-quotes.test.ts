// The config registry and the Quote Registry on Meteora (stoker-meteora #11, ADR 0031): a coin pairs with any mint the
// price source lists and prices, on a config made the first time its key is asked for; a Token-2022 mint when the curve
// takes it by itself or Meteora has badged it; a new config once the asset's price has left the registry's band; a buy
// paid with SOL before and after Graduation; the operator's list of configs with what each cost; and the two rules the
// launch record's findings asked for: a refresh with no SOL price changes nothing, and a stored price goes stale.
//
// The API under test prices through a source the file moves by hand (./priceStandIn), in Jupiter's own shapes.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Keypair, PublicKey } from "@solana/web3.js";
import { TOKEN_2022_PROGRAM_ID, createMint, getAssociatedTokenAddressSync, getOrCreateAssociatedTokenAccount, mintTo } from "@solana/spl-token";
import { WSOL_MINT } from "@launchpad/chain";
import { decodeCurveConfig, graduationStep, decodeCurve, meteoraPdas, readLaunchConfig } from "@launchpad/chain/meteora";
import { FirstBuyQuote, LedgerPage, OperatorAlertList, OperatorLaunchConfigList, PlatformInfo, PreparedLaunch, PreparedTrade, TradeQuote, type QuoteAsset } from "@launchpad/contract";
import { LOCAL_QUOTES, mintLocalQuote } from "@launchpad/localnet";
import {
  SOL, coinsOf, connection, deliverWebhook, env, fundedWallet, getLaunch, launch, listQuotes, networkFee, prepare, prepareTrade, quote, signAndSend, solOf, tokenBalance,
  trade,
} from "./client";
import { startMeteoraApi, type MeteoraApi } from "./meteora";
import { startPriceStandIn, type PriceStandIn } from "./priceStandIn";

const WSOL = WSOL_MINT.toBase58();
const { USDC, JTO, NVDAx, TAXQ, BULLWHALE } = LOCAL_QUOTES;

/** A Quote Asset of this file: its mint, its decimals and token program, and how a wallet is handed some of it. */
type Asset = { name: string; mint: PublicKey; decimals: number; program: PublicKey; usd: number; give: (owner: PublicKey, amount: bigint) => Promise<unknown> };
const local = (name: string, mint: PublicKey, decimals: number, usd: number, program: PublicKey = new PublicKey("TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA")): Asset => ({
  name, mint, decimals, program, usd, give: (owner, amount) => mintLocalQuote(connection(), mint, owner, amount),
});

let api: MeteoraApi;
let market: PriceStandIn;
/** A Token-2022 mint with no extension at all, made by this file: the plainest Token-2022 asset there is. */
let plain: Asset;
const usdc = local("USDC", USDC, 6, 1);
const jto = local("JTO", JTO, 9, 2.5);
const nvdax = local("NVDAx", NVDAx, 8, 180, TOKEN_2022_PROGRAM_ID);
const SOL_USD = 150;

/** The raw units of an asset worth the stack's Graduation Target, one SOL, at a price. */
const targetAt = (a: Pick<Asset, "decimals">, usd: number) => BigInt(Math.round((SOL_USD / usd) * 10 ** a.decimals));
const byMint = async (mint: PublicKey | string) => (await listQuotes()).find((q) => q.mint === mint.toString())!;
const held = (a: Asset, owner: PublicKey) => tokenBalance(getAssociatedTokenAddressSync(a.mint, owner, false, a.program));

type ConfigRow = { config: string; quote_mint: string; options: string; graduation_target: string; created_signature: string | null };
const registry = async (quoteMint?: PublicKey) =>
  [...(await api.sql<ConfigRow[]>`select config, quote_mint, options, graduation_target::text, created_signature from launch_configs order by created_at`)].filter(
    (r) => !quoteMint || r.quote_mint === quoteMint.toBase58(),
  );
const operator = async (path: string) => fetch(`${env().apiUrl}/v1/operator/${path}`, { headers: { authorization: `Bearer ${env().operatorToken}` } });
const configsListed = async () => OperatorLaunchConfigList.parse(await (await operator("configs")).json()).configs;

async function quoted(mint: string, query: Record<string, string>) {
  const res = await quote(mint, { slippageBps: "100", ...query });
  if (!res.ok) throw new Error(`quote failed: ${res.status} ${await res.text()}`);
  return TradeQuote.parse(await res.json());
}

/** A coin paired with an asset, launched through the API and indexed. */
async function launched(a: Asset) {
  const creator = await fundedWallet();
  const done = await launch(creator, { quoteMint: a.mint.toBase58() });
  expect(await (await deliverWebhook([done.signature])).json()).toMatchObject({ launched: 1 });
  return { mint: done.prepared.mint, pool: new PublicKey(done.prepared.pool), creator };
}

/** A trade in the asset's own units, at the quote, delivered to the Indexer. */
async function traded(a: Asset, trader: Keypair, mint: string, side: "buy" | "sell", amount: bigint) {
  const before = { quote: await held(a, trader.publicKey), coins: await coinsOf(mint, trader) };
  const asked = await quoted(mint, { side, amount: amount.toString() });
  const done = await trade(trader, mint, side, amount);
  await deliverWebhook([done.signature]);
  expect(done.quote).toEqual(asked);
  return { signature: done.signature, asked, quote: (await held(a, trader.publicKey)) - before.quote, coins: (await coinsOf(mint, trader)) - before.coins };
}

/** Sells a coin's curve out and has the graduation watch move it to its pool. */
async function graduate(a: Asset, trader: Keypair, coin: { mint: string; pool: PublicKey }) {
  const target = BigInt((await getLaunch(coin.mint)).launch!.graduationTarget);
  const buyout = await traded(a, trader, coin.mint, "buy", target * 2n);
  expect(buyout.asked.completesCurve).toBe(true);
  // A partial fill: charged for the coins the curve had left, in the asset.
  expect(buyout.quote).toBe(-BigInt(buyout.asked.amountIn));
  expect(graduationStep(decodeCurve((await connection().getAccountInfo(coin.pool, "confirmed"))!.data))).toBe("migration");
  await api.watchGraduations();
  const l = (await getLaunch(coin.mint)).launch!;
  expect(l.curve.status).toBe("graduated");
  expect(l.graduation).toMatchObject({ pool: meteoraPdas.damm.pool(new PublicKey(coin.mint), a.mint).toBase58() });
  return l;
}

beforeAll(async () => {
  market = await startPriceStandIn();
  const payer = await fundedWallet(2);
  const issuer = Keypair.generate();
  const mint = await createMint(connection(), payer, issuer.publicKey, null, 6, Keypair.generate(), { commitment: "confirmed" }, TOKEN_2022_PROGRAM_ID);
  plain = {
    name: "a Token-2022 mint with no extensions", mint, decimals: 6, program: TOKEN_2022_PROGRAM_ID, usd: 0.5,
    give: async (owner, amount) => {
      const account = await getOrCreateAssociatedTokenAccount(connection(), payer, mint, owner, false, "confirmed", { commitment: "confirmed" }, TOKEN_2022_PROGRAM_ID);
      await mintTo(connection(), payer, mint, account.address, issuer, amount, [], { commitment: "confirmed" }, TOKEN_2022_PROGRAM_ID);
    },
  };
  const verified = (liquidity: number, tags: string[] = ["verified"]) => ({ isVerified: true, liquidity, tags });
  market.tokens.set(WSOL, verified(2_500_000_000, ["verified", "major"]));
  for (const [a, liquidity] of [[usdc, 900_000_000], [jto, 12_000_000], [nvdax, 4_000_000], [plain, 1_000_000]] as const) {
    market.tokens.set(a.mint.toBase58(), verified(liquidity));
    market.prices.set(a.mint.toBase58(), a.usd);
  }
  market.prices.set(WSOL, SOL_USD);
  // Listed and priced, but its mint charges a fee and Meteora has made no badge for it.
  market.tokens.set(TAXQ.toBase58(), verified(25_000));
  market.prices.set(TAXQ.toBase58(), 1);
  // Listed, and the source cannot price it.
  market.tokens.set(BULLWHALE.toBase58(), verified(10_000, ["verified", "meme"]));
  api = await startMeteoraApi({
    PRICE_SOURCE: "jupiter", JUPITER_API_URL: market.url, SOL_ROUTE_SOURCE: "meteora-damm-v2", SOL_ROUTE_POOLS: JSON.stringify(env().solRoutes.pools),
  });
}, 240_000);
afterAll(async () => {
  await api?.stop();
  await market?.stop();
});

describe("Quote Assets on Meteora", () => {
  it("lists SOL and every mint of the price source's own list, each priced asset with a Graduation Target and a config that need not exist yet", () =>
    api.on(async () => {
      const quotes = await listQuotes();
      expect(quotes.map((q) => q.mint).sort()).toEqual([WSOL, USDC, JTO, NVDAx, plain.mint, TAXQ, BULLWHALE].map(String).sort());
      expect(quotes[0]!.mint).toBe(WSOL);
      const offered = quotes.filter((q) => q.launchable);
      expect(offered.map((q) => q.mint)).toEqual([WSOL, USDC, JTO, NVDAx, plain.mint].map(String));
      for (const a of [usdc, jto, nvdax, plain]) {
        const q = quotes.find((x) => x.mint === a.mint.toBase58())!;
        expect(q).toMatchObject({ launchable: true, reason: null, tokenProgram: a.program.toBase58(), decimals: a.decimals, creatorLockCapBps: 2_000 });
        expect(q.graduationTarget!.raw).toBe(targetAt(a, a.usd).toString());
        // What the registry can make, not what exists: the config has an address and nobody has paid for it.
        expect(await connection().getAccountInfo(new PublicKey(q.launchConfig!), "confirmed")).toBeNull();
      }
      expect(new Set(offered.map((q) => q.launchConfig)).size).toBe(offered.length);
      expect(await registry()).toEqual([]);
    }));

  it("does not offer a Token-2022 asset that needs Meteora's badge and has none, nor one without a price, and says why", () =>
    api.on(async () => {
      const taxed = await byMint(TAXQ);
      expect(taxed).toMatchObject({ launchable: false, launchConfig: null, graduationTarget: null });
      expect(taxed.reason).toMatch(/TAXQ is a Token-2022 asset whose features Meteora has to approve/);
      const unpriced = await byMint(BULLWHALE);
      expect(unpriced).toMatchObject({ launchable: false, launchConfig: null, graduationTarget: null, price: null });
      expect(unpriced.reason).toMatch(/No reliable price/);

      // A direct request is refused with the same words, and nothing is made for it.
      const creator = (await fundedWallet(1)).publicKey.toBase58();
      const direct = await prepare({ creator, quoteMint: TAXQ.toBase58() });
      expect(direct.status).toBe(422);
      expect(((await direct.json()) as { error: string }).error).toMatch(/Meteora has to approve/);
      const noPrice = await prepare({ creator, quoteMint: BULLWHALE.toBase58() });
      expect(noPrice.status).toBe(422);
      expect(await registry()).toEqual([]);
    }));

  // One coin per asset, from its launch to its pool: a stablecoin, a low-priced asset whose target is sixty billion raw
  // units, a Token-2022 mint with no extensions, and a tokenized stock with its issuer's extensions, which DBC takes by
  // the token badge the local chain stands in for Meteora's operator with.
  const lives: Record<string, { mint: string; pool: PublicKey }> = {};
  for (const [label, pick] of [
    ["a stablecoin (USDC)", () => usdc], ["a low-priced asset (JTO)", () => jto], ["a Token-2022 mint with no extensions", () => plain],
    ["a tokenized stock Meteora has badged (NVDAx)", () => nvdax],
  ] as const) {
    it(`pairs a coin with ${label}: a config made on first use, trades at the quote in the asset's own units, and Graduation`, () =>
      api.on(async () => {
        const a = pick();
        const offered = await byMint(a.mint);
        const target = BigInt(offered.graduationTarget!.raw);
        expect(await registry(a.mint)).toEqual([]);

        const coin = await launched(a);
        lives[a.name] = coin;
        // The first launch made the config the read API had offered, at the offered target, and paid for it once.
        const [row] = await registry(a.mint);
        expect(row).toMatchObject({ config: offered.launchConfig, options: "standard", graduation_target: target.toString(), created_signature: expect.any(String) });
        const config = decodeCurveConfig((await connection().getAccountInfo(new PublicKey(row!.config), "confirmed"))!.data);
        expect(readLaunchConfig(config)).toEqual({ target, options: {} });
        expect(config.quoteMint.toBase58()).toBe(a.mint.toBase58());
        expect((await getLaunch(coin.mint)).launch).toMatchObject({ venue: "meteora", config: row!.config, graduationTarget: target.toString(), quote: { mint: a.mint.toBase58() } });

        const trader = await fundedWallet();
        await a.give(trader.publicKey, target * 3n);
        const spend = target / 10n;
        const buy = await traded(a, trader, coin.mint, "buy", spend);
        expect(buy.quote).toBe(-spend);
        expect(buy.coins).toBeGreaterThan(0n);
        const sell = await traded(a, trader, coin.mint, "sell", buy.coins / 2n);
        expect(sell.coins).toBe(-(buy.coins / 2n));
        expect(sell.quote).toBeGreaterThan(0n);
        // A second coin on the same key reuses the config. Its Creator buys first, in the asset, at the launch quote:
        // the quote a launch form asks for before anything is prepared, which answered 500 for a Token-2022 asset
        // until the venue handed the curve's arithmetic the asset's own mint (found by the UI suite, #18).
        const firstBuy = target / 20n;
        const asked = await fetch(`${env().apiUrl}/v1/launch-quote?${new URLSearchParams({ quoteMint: a.mint.toBase58(), firstBuy: firstBuy.toString() })}`);
        expect(asked.status, await asked.clone().text()).toBe(200);
        const promised = FirstBuyQuote.parse(await asked.json()).firstBuy;
        expect(promised).toMatchObject({ venue: "curve", side: "buy", amountIn: firstBuy.toString(), completesCurve: false });
        const second = await fundedWallet();
        await a.give(second.publicKey, firstBuy);
        const bought = await launch(second, { quoteMint: a.mint.toBase58(), firstBuy: firstBuy.toString() });
        expect(await (await deliverWebhook([bought.signature])).json()).toMatchObject({ launched: 1, traded: 1 });
        expect(bought.prepared.firstBuy).toEqual(promised);
        expect(await coinsOf(bought.prepared.mint, second)).toBe(BigInt(promised.amountOut));
        expect(await held(a, second.publicKey)).toBe(0n);
        expect(await registry(a.mint)).toHaveLength(1);

        const graduated = await graduate(a, trader, coin);
        expect(graduated.graduation!.pool).toBe(meteoraPdas.damm.pool(new PublicKey(coin.mint), a.mint).toBase58());
        // And it trades on in its pool, in the asset.
        const after = await traded(a, trader, coin.mint, "buy", spend);
        expect(after.quote).toBe(-spend);
        expect(after.coins).toBeGreaterThan(0n);
        expect((await quoted(coin.mint, { side: "sell", amount: after.coins.toString() })).venue).toBe("pool");
      }), 300_000);
  }

  it("buys with SOL a coin paired with another asset, before and after its Graduation, through the chain's DAMM v2 pool of SOL", () =>
    api.on(async () => {
      expect(PlatformInfo.parse(await (await fetch(`${env().apiUrl}/v1/platform`)).json()).solRoute).toBe("meteora-damm-v2");
      const live = await launched(usdc);
      for (const [coin, venue] of [[live, "curve"], [lives.USDC!, "pool"]] as const) {
        const trader = await fundedWallet();
        const lamports = SOL(0.1);
        const shown = await quoted(coin.mint, { side: "buy", amount: lamports.toString(), payWith: "sol" });
        expect(shown.venue).toBe(venue);
        expect(shown.route).toMatchObject({ source: "meteora-damm-v2", via: ["Meteora DAMM v2"], solIn: lamports.toString(), quoteOut: shown.amountIn, feeBps: 25 });
        // 0.1 SOL buys about 14.96 USDC in the 1,000 SOL : 150,000 USDC pool after its 0.25% fee.
        const expected = BigInt(shown.route!.quoteOut) + BigInt(shown.route!.kept);
        expect(expected).toBeGreaterThan(14_900_000n);
        expect(expected).toBeLessThan(15_000_000n);

        const res = await prepareTrade({ mint: coin.mint, trader: trader.publicKey.toBase58(), side: "buy", amount: lamports.toString(), slippageBps: 100, payWith: "sol" });
        if (!res.ok) throw new Error(`prepare failed: ${res.status} ${await res.text()}`);
        const prepared = PreparedTrade.parse(await res.json());
        expect(Buffer.from(prepared.transaction, "base64").length).toBeLessThanOrEqual(1232);
        const before = await solOf(trader);
        const signature = await signAndSend(prepared, trader);
        await deliverWebhook([signature]);
        // The coins are the quote's, the trade spent the least the swap could deliver, and the rest of the USDC stayed.
        expect(await coinsOf(coin.mint, trader)).toBe(BigInt(prepared.quote.amountOut));
        const kept = await held(usdc, trader.publicKey);
        expect(kept).toBeGreaterThanOrEqual(0n);
        expect(kept).toBeLessThan(BigInt(prepared.quote.route!.quoteOut) / 100n);
        // The trader paid the SOL, the fee, and the rent of the two accounts opened for them.
        const paid = before - (await solOf(trader)) - (await networkFee(signature));
        expect(paid).toBeGreaterThanOrEqual(lamports);
        expect(paid).toBeLessThan(lamports + SOL(0.01));
      }
    }), 300_000);

  it("keeps an asset's config while its price stays within the band, and makes a new one for the next launch once it has left it", () =>
    api.on(async () => {
      const before = await byMint(USDC);
      const [old] = await registry(USDC);
      const stays = await launched(usdc);

      // 4% dearer: inside the 5% band, so the offered target and its config stand.
      market.prices.set(USDC.toBase58(), 1.04);
      expect((await api.refreshQuotes()).ok).toBe(true);
      expect(await byMint(USDC)).toMatchObject({ graduationTarget: before.graduationTarget, launchConfig: before.launchConfig, launchable: true });
      await launched(usdc);
      expect(await registry(USDC)).toHaveLength(1);

      // 6% dearer: outside it. No refresh has run, and the next launch is priced live, so it makes the new config.
      market.prices.set(USDC.toBase58(), 1.06);
      const moved = targetAt(usdc, 1.06);
      const next = await launched(usdc);
      const configs = await registry(USDC);
      expect(configs).toHaveLength(2);
      expect(configs[1]).toMatchObject({ graduation_target: moved.toString(), created_signature: expect.any(String) });
      expect((await getLaunch(next.mint)).launch).toMatchObject({ config: configs[1]!.config, graduationTarget: moved.toString() });
      // The read API offers the new target at once, and still does after a refresh; the old config is no longer offered.
      for (const refresh of [false, true]) {
        if (refresh) expect((await api.refreshQuotes()).ok).toBe(true);
        expect(await byMint(USDC)).toMatchObject({ graduationTarget: { raw: moved.toString() }, launchConfig: configs[1]!.config, launchable: true });
      }
      const listed = await configsListed();
      expect(listed.find((c) => c.config === old!.config)).toMatchObject({ offered: false, graduationTarget: old!.graduation_target });
      expect(listed.find((c) => c.config === configs[1]!.config)).toMatchObject({ offered: true, graduationTarget: moved.toString(), launches: 1 });
      // A launch after it reuses the new config rather than making a third.
      await launched(usdc);
      expect(await registry(USDC)).toHaveLength(2);

      // The coin on the old config is untouched: it trades at its own target and graduates.
      expect((await getLaunch(stays.mint)).launch).toMatchObject({ config: old!.config, graduationTarget: old!.graduation_target });
      const trader = await fundedWallet();
      await usdc.give(trader.publicKey, BigInt(old!.graduation_target) * 3n);
      const buy = await traded(usdc, trader, stays.mint, "buy", 10_000_000n);
      expect(buy.coins).toBeGreaterThan(0n);
      await graduate(usdc, trader, stays);
      market.prices.set(USDC.toBase58(), 1);
    }), 300_000);

  it("prepares a launch again at the Graduation Target it was prepared at, and refuses once the price has moved the offered target", () =>
    api.on(async () => {
      const retry = (mint: string) => fetch(`${env().apiUrl}/v1/launches/${mint}/prepare`, { method: "POST" });
      const first = PreparedLaunch.parse(await (await prepare({ creator: (await fundedWallet(1)).publicKey.toBase58(), quoteMint: JTO.toBase58() })).json());
      expect(first.graduationTarget.raw).toBe(targetAt(jto, jto.usd).toString());
      const again = PreparedLaunch.parse(await (await retry(first.mint)).json());
      expect(again).toMatchObject({ mint: first.mint, pool: first.pool, graduationTarget: first.graduationTarget });
      const made = await registry(JTO);

      // JTO is 10% dearer at the next refresh, so a coin paired with it now launches at another target.
      market.prices.set(JTO.toBase58(), jto.usd * 1.1);
      try {
        expect((await api.refreshQuotes()).ok).toBe(true);
        expect((await byMint(JTO)).graduationTarget!.raw).toBe(targetAt(jto, jto.usd * 1.1).toString());
        const moved = await retry(first.mint);
        expect(moved.status).toBe(409);
        expect(((await moved.json()) as { error: string }).error).toMatch(/price has moved.*prepared at an earlier price.*Start a new launch\.$/);
        // Nothing was made for it: a config is paid for by a launch, not by a refusal.
        expect(await registry(JTO)).toEqual(made);
      } finally {
        market.prices.set(JTO.toBase58(), jto.usd);
        expect((await api.refreshQuotes()).ok).toBe(true);
      }
      // The price is back, and with it the target and the config the launch was prepared on.
      expect((await retry(first.mint)).status).toBe(200);
    }), 120_000);

  it("pairs a Reward Launch with another asset too: the tax step's own config at the asset's offered target, traded and graduated in the asset", () =>
    api.on(async () => {
      // The test before left USDC's price where it began; a refresh makes the offered target follow it.
      expect((await api.refreshQuotes()).ok).toBe(true);
      const target = (await byMint(USDC)).graduationTarget!.raw;
      expect(target).toBe(targetAt(usdc, 1).toString());
      const creator = await fundedWallet();
      const done = await launch(creator, { quoteMint: USDC.toBase58(), rewardTax: "300" });
      await deliverWebhook([done.signature]);
      const mint = done.prepared.mint;
      // A config of its own beside the standard coin's, for the same asset and the same target.
      const configs = await registry(USDC);
      const row = configs.find((r) => r.options === "tax-300")!;
      expect(row).toMatchObject({ graduation_target: target, created_signature: expect.any(String) });
      expect(configs.find((r) => r.options === "standard" && r.graduation_target === target)!.config).not.toBe(row.config);
      expect((await getLaunch(mint)).launch).toMatchObject({
        venue: "meteora", config: row.config, graduationTarget: target, quote: { mint: USDC.toBase58() }, rewardTax: { bps: 300 },
      });

      // The coin is a Token-2022 mint with its tax; what reaches the wallet is the quote's figure, the tax withheld.
      const trader = await fundedWallet();
      await usdc.give(trader.publicKey, BigInt(target) * 3n);
      const coins = () => tokenBalance(getAssociatedTokenAddressSync(new PublicKey(mint), trader.publicKey, false, TOKEN_2022_PROGRAM_ID));
      const asked = await quoted(mint, { side: "buy", amount: "10000000" });
      expect(asked.transferFeeBps.base).toBe(300);
      const bought = await trade(trader, mint, "buy", 10_000_000n);
      expect(await coins()).toBe(BigInt(asked.amountOut));
      const before = await held(usdc, trader.publicKey);
      const sold = await trade(trader, mint, "sell", (await coins()) / 2n);
      expect((await held(usdc, trader.publicKey)) - before).toBe(BigInt(sold.quote.amountOut));
      const buyout = await trade(trader, mint, "buy", BigInt(target) * 2n);
      expect(buyout.quote.completesCurve).toBe(true);
      await deliverWebhook([bought.signature, sold.signature, buyout.signature]);
      await api.watchGraduations();
      const l = (await getLaunch(mint)).launch!;
      expect(l.curve.status).toBe("graduated");
      expect(l.graduation).toMatchObject({ pool: meteoraPdas.damm.pool(new PublicKey(mint), USDC).toBase58() });
    }), 300_000);

  it("lists every config for the operator with its asset, options, target and age, and books what each cost on the Ledger", () =>
    api.on(async () => {
      expect((await fetch(`${env().apiUrl}/v1/operator/configs`)).status).toBe(401);
      const rows = await registry();
      const listed = await configsListed();
      expect(listed.map((c) => c.config).sort()).toEqual(rows.map((r) => r.config).sort());
      const ledger = LedgerPage.parse(await (await fetch(`${env().apiUrl}/v1/ledger?kind=launch_config&limit=100`)).json()).entries;
      expect(ledger).toHaveLength(rows.length);
      for (const row of rows) {
        const c = listed.find((x) => x.config === row.config)!;
        expect(c).toMatchObject({ venue: "meteora", quote: { mint: row.quote_mint }, options: row.options, graduationTarget: row.graduation_target, createdSignature: row.created_signature });
        expect(c.ageSeconds).toBeGreaterThanOrEqual(0);
        expect(c.ageSeconds).toBeLessThan(3_600);
        expect(c.launches).toBeGreaterThan(0);
        // What it cost the operations wallet: the config account's rent, and the fee of the transaction that made it.
        const rent = BigInt((await connection().getAccountInfo(new PublicKey(row.config), "confirmed"))!.lamports);
        expect(BigInt(c.costLamports!)).toBe(rent + (await networkFee(row.created_signature!)));
        expect(ledger.find((e) => e.signature === row.created_signature)).toMatchObject({
          kind: "launch_config", amount: c.costLamports, source: env().platform.operationsWallet, destination: row.config, asset: { mint: WSOL },
        });
      }
      const symbols = new Map(listed.map((c) => [c.quote.mint, c.quote.symbol]));
      expect(symbols.get(USDC.toBase58())).toBe("USDC");
      expect(symbols.get(JTO.toBase58())).toBe("JTO");
    }));

  it("changes no row and no offer when a refresh gets no SOL price, and raises the job's alert until one succeeds", () =>
    api.on(async () => {
      const rowsNow = () => api.sql`select mint, launch_config, graduation_target::text, rule_min::text, rule_max::text, price_sol::text, launch_blocker, priced_at, refreshed_at from quote_assets order by mint`;
      const openAlerts = async () => OperatorAlertList.parse(await (await operator("alerts")).json()).alerts.filter((a) => a.kind === "job_failed" && a.subject === "quote-registry" && !a.resolvedAt);
      const before = await rowsNow();
      const offeredBefore = (await listQuotes()).map((q: QuoteAsset) => [q.mint, q.launchable, q.graduationTarget?.raw ?? null]);
      expect(await openAlerts()).toEqual([]);

      market.prices.delete(WSOL);
      const run = await api.refreshQuotes();
      expect(run.ok).toBe(false);
      expect(await rowsNow()).toEqual(before);
      expect((await listQuotes()).map((q) => [q.mint, q.launchable, q.graduationTarget?.raw ?? null])).toEqual(offeredBefore);
      const [alert] = await openAlerts();
      expect(alert!.message).toMatch(/no price for SOL/);
      // SOL itself needs no price, so a coin paired with it still launches.
      await launched({ ...usdc, mint: WSOL_MINT });

      market.prices.set(WSOL, SOL_USD);
      expect((await api.refreshQuotes()).ok).toBe(true);
      expect(await openAlerts()).toEqual([]);
    }), 120_000);

  it("takes no new launch against an asset whose stored price is older than the limit, until a refresh stores a fresh one", () =>
    api.on(async () => {
      // The stack's limit is a day; a price two days old is what a registry that stopped refreshing would hold.
      await api.sql`update quote_assets set priced_at = now() - interval '2 days' where mint in (${JTO.toBase58()}, ${WSOL})`;
      const stale = await byMint(JTO);
      expect(stale.launchable).toBe(false);
      expect(stale.reason).toMatch(/JTO's price hasn't been refreshed for a while/);
      const refused = await prepare({ creator: (await fundedWallet(1)).publicKey.toBase58(), quoteMint: JTO.toBase58() });
      expect(refused.status).toBe(422);
      expect(((await refused.json()) as { error: string }).error).toMatch(/hasn't been refreshed/);
      // SOL's target is a setting, not a price, so SOL is never stale.
      expect(await byMint(WSOL)).toMatchObject({ launchable: true, reason: null });

      expect((await api.refreshQuotes()).ok).toBe(true);
      expect(await byMint(JTO)).toMatchObject({ launchable: true, reason: null });
      await launched(jto);
    }), 120_000);

  it("launches and trades a coin whose Graduation Target is near the largest a raw amount can be", () =>
    api.on(async () => {
      // An asset worth next to nothing: one SOL of it is nine tenths of what a u64 holds, the far end of the curve's
      // arithmetic against 1T coins.
      const bullwhale = local("BULLWHALE", BULLWHALE, 6, 9e-12, TOKEN_2022_PROGRAM_ID);
      const target = 16_666_666_666_666_666_667n;
      expect(target).toBeGreaterThan(((2n ** 64n - 1n) * 9n) / 10n);
      market.prices.set(BULLWHALE.toBase58(), bullwhale.usd);
      expect((await api.refreshQuotes()).ok).toBe(true);
      expect(await byMint(BULLWHALE)).toMatchObject({ launchable: true, reason: null, graduationTarget: { raw: target.toString() } });

      const coin = await launched(bullwhale);
      expect((await getLaunch(coin.mint)).launch).toMatchObject({ graduationTarget: target.toString() });
      const trader = await fundedWallet();
      const spend = target / 10n;
      await bullwhale.give(trader.publicKey, spend);
      const buy = await traded(bullwhale, trader, coin.mint, "buy", spend);
      expect(buy.quote).toBe(-spend);
      expect(buy.coins).toBe(BigInt(buy.asked.amountOut));
      expect(buy.coins).toBeGreaterThan(0n);
      const sell = await traded(bullwhale, trader, coin.mint, "sell", buy.coins / 2n);
      expect(sell.quote).toBe(BigInt(sell.asked.amountOut));
      expect(sell.quote).toBeGreaterThan(0n);
      expect((await getLaunch(coin.mint)).launch!.curve.status).toBe("live");
    }), 120_000);
});
