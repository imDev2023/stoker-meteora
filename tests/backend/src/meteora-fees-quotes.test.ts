// Fees on Meteora in a Quote Asset other than SOL (stoker-meteora #12, on #11's Quote Assets): the Fee Collector
// claims in the asset the coin is paired with, the Creator Forward pays in it, a Volume Rebate counts its fee by its
// worth in SOL, and a buy paid with SOL through the SOL route pays its referrer in it. An asset the registry cannot
// price is never held back by a minimum nobody can measure it against: its fees are claimed and forwarded however
// small, and its trades count for nothing in a rebate.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Keypair, PublicKey } from "@solana/web3.js";
import { getAssociatedTokenAddressSync } from "@solana/spl-token";
import { WSOL_MINT } from "@launchpad/chain";
import { LedgerPage, PreparedTrade, TradeList, TradeQuote, WalletRebates, type BudgetShares, type JobRun, type LedgerEntry } from "@launchpad/contract";
import { LOCAL_QUOTES, mintLocalQuote } from "@launchpad/localnet";
import { SOL, connection, deliverWebhook, env, fundedWallet, launch, quote, signAndSend, tokenBalance, trade } from "./client";
import { startMeteoraApi, type MeteoraApi } from "./meteora";
import { startPriceStandIn, type PriceStandIn } from "./priceStandIn";

const WSOL = WSOL_MINT.toBase58();
const { USDC, JTO } = LOCAL_QUOTES;
const SOL_USD = 150;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

let api: MeteoraApi;
let market: PriceStandIn;
beforeAll(async () => {
  // Prices as #11's tests set them: SOL at 150 USD, USDC at 1 and JTO at 2.5, and the chain's DAMM v2 pools as the SOL route.
  market = await startPriceStandIn();
  const verified = (liquidity: number) => ({ isVerified: true, liquidity, tags: ["verified"] });
  for (const [mint, usd, liquidity] of [[WSOL, SOL_USD, 2_500_000_000], [USDC.toBase58(), 1, 900_000_000], [JTO.toBase58(), 2.5, 12_000_000]] as const) {
    market.tokens.set(mint, verified(liquidity));
    market.prices.set(mint, usd);
  }
  api = await startMeteoraApi({
    PRICE_SOURCE: "jupiter", JUPITER_API_URL: market.url, SOL_ROUTE_SOURCE: "meteora-damm-v2", SOL_ROUTE_POOLS: JSON.stringify(env().meteoraSolRoutes.pools),
  });
}, 240_000);
afterAll(async () => {
  await api?.stop();
  await market?.stop();
});

const ops = () => api.operations.publicKey;
const call = (path: string, init?: RequestInit) => fetch(`${env().apiUrl}${path}`, init);
const operator = () => ({ authorization: `Bearer ${env().operatorToken}`, "content-type": "application/json" });
const held = (mint: PublicKey, owner: PublicKey) => tokenBalance(getAssociatedTokenAddressSync(mint, owner, true));
const chainTime = async () => ((await connection().getBlockTime(await connection().getSlot("confirmed"))) ?? Math.floor(Date.now() / 1000)) * 1000;

type Sent = { purpose: string; subject: string; signature: string; outcome: string; entries: number };
type Collected = { sent: Sent[]; leftToGrow: number; problems: string[] };
type Forwarded = { sent: { creator: string; mint: string; amount: string; outcome: string }[]; belowMinimum: number; problems: string[] };
async function job<T>(name: "fee-collector" | "creator-forward") {
  const run: JobRun = await api.job(name);
  if (run.status !== "succeeded") throw new Error(`${name} failed: ${JSON.stringify(run)}`);
  return run.summary as T;
}
const entriesOf = async (signature: string): Promise<LedgerEntry[]> =>
  LedgerPage.parse(await (await call("/v1/ledger?limit=100")).json()).entries.filter((e) => e.signature === signature).sort((a, b) => a.index - b.index);

/** An asset's price as the Quote Registry's row holds it: a decimal string of SOL for one whole unit. */
const priceSol = async (mint: PublicKey) => (await api.sql<{ price: string }[]>`select price_sol::text as price from quote_assets where mint = ${mint.toBase58()}`)[0]!.price;

/** A coin paired with an asset, launched through the API and indexed. */
async function coinPairedWith(asset: PublicKey) {
  const creator = await fundedWallet(10);
  const { prepared, signature } = await launch(creator, { quoteMint: asset.toBase58() });
  await deliverWebhook([signature]);
  return { mint: prepared.mint, curve: prepared.pool, creator };
}

/** A buy paid in the coin's own Quote Asset, which the trader is handed first; indexed. */
async function bought(asset: PublicKey, trader: Keypair, mint: string, amount: bigint) {
  await mintLocalQuote(connection(), asset, trader.publicKey, amount);
  const done = await trade(trader, mint, "buy", amount);
  await deliverWebhook([done.signature]);
  return { ...done, fee: BigInt(done.quote.fees.platform) };
}

describe("fees on Meteora in a Quote Asset other than SOL", () => {
  // The two coins of the first test, which the others trade on.
  const usdc = { mint: "", curve: "", jtoCoin: "" };

  it("are claimed and forwarded in the asset: a priced one once worth the minimum, one the registry cannot price however small", () =>
    api.on(async () => {
      const [onUsdc, onJto] = [await coinPairedWith(USDC), await coinPairedWith(JTO)];
      const [usdcTrader, jtoTrader] = [await fundedWallet(), await fundedWallet()];
      // 30 USDC: a fee worth well over the collection minimum. Half a JTO: a fee worth less than it, at JTO's price.
      const paid = { usdc: await bought(USDC, usdcTrader, onUsdc.mint, 30_000_000n), jto: await bought(JTO, jtoTrader, onJto.mint, 500_000_000n) };
      const lamportsWorth = async (mint: PublicKey, raw: bigint, decimals: number) => (Number(await priceSol(mint)) * Number(raw) * 1e9) / 10 ** decimals;
      expect(await lamportsWorth(USDC, paid.usdc.fee, 6)).toBeGreaterThan(Number(env().collectMinLamports));
      expect(await lamportsWorth(JTO, paid.jto.fee, 9)).toBeLessThan(Number(env().collectMinLamports));

      // Priced: the USDC coin's fees are claimed in USDC, under the coin; the JTO coin's are left to grow, unread.
      const first = await job<Collected>("fee-collector");
      expect(first.problems).toEqual([]);
      const claim = first.sent.find((s) => s.subject === onUsdc.curve)!;
      expect(claim).toMatchObject({ purpose: "platform_fee", outcome: "landed", entries: 1 });
      expect(await entriesOf(claim.signature)).toMatchObject([
        { kind: "platform_fee", amount: paid.usdc.fee.toString(), asset: { mint: USDC.toBase58(), decimals: 6 }, source: onUsdc.curve, destination: ops().toBase58(), launch: { mint: onUsdc.mint } },
      ]);
      expect(first.sent.filter((s) => s.subject === onJto.curve)).toEqual([]);
      expect(first.leftToGrow).toBeGreaterThanOrEqual(1);
      // The Creator's half stays in the operations wallet for the forward; the platform's half was swept or is still there.
      const creatorsHalf = paid.usdc.fee / 2n;
      expect(await held(USDC, ops())).toBeGreaterThanOrEqual(creatorsHalf);
      const forwarded = await job<Forwarded>("creator-forward");
      expect(forwarded.sent.filter((s) => s.creator === onUsdc.creator.publicKey.toBase58())).toMatchObject([{ mint: USDC.toBase58(), amount: creatorsHalf.toString(), outcome: "paid" }]);
      expect(await held(USDC, onUsdc.creator.publicKey)).toBe(creatorsHalf);
      expect(forwarded.sent.filter((s) => s.creator === onJto.creator.publicKey.toBase58())).toEqual([]);

      // The registry loses JTO's price: there is no telling what its fees are worth, so no minimum holds them back.
      await api.sql`update quote_assets set price_sol = null where mint = ${JTO.toBase58()}`;
      const second = await job<Collected>("fee-collector");
      const unpriced = second.sent.find((s) => s.subject === onJto.curve)!;
      expect(unpriced).toMatchObject({ purpose: "platform_fee", outcome: "landed", entries: 1 });
      expect(await entriesOf(unpriced.signature)).toMatchObject([
        { kind: "platform_fee", amount: paid.jto.fee.toString(), asset: { mint: JTO.toBase58(), decimals: 9 }, launch: { mint: onJto.mint } },
      ]);
      // And the Creator's share of it is forwarded in JTO, small as it is.
      const again = await job<Forwarded>("creator-forward");
      expect(again.problems).toEqual([]);
      expect(again.sent.filter((s) => s.creator === onJto.creator.publicKey.toBase58())).toMatchObject([{ mint: JTO.toBase58(), amount: (paid.jto.fee / 2n).toString(), outcome: "paid" }]);
      expect(await held(JTO, onJto.creator.publicKey)).toBe(paid.jto.fee / 2n);
      Object.assign(usdc, { mint: onUsdc.mint, curve: onUsdc.curve, jtoCoin: onJto.mint });
    }), 300_000);

  it("count in a Volume Rebate by the fee's worth in SOL at the registry's price, and for nothing while the asset has none", () =>
    api.on(async () => {
      // The row gets a share on this API's own Budget Table; JTO is still without a price from the test before.
      const shares: BudgetShares = { burn: 6000, flywheel: 500, rebates: 2000, referrals: 0, integrators: 0, treasury: 1500 };
      const from = new Date(Math.max(Date.now(), await chainTime()) + env().feeChangeLeadSeconds * 1000 + 2_000);
      const announced = await call("/v1/operator/budget-table", { method: "POST", headers: operator(), body: JSON.stringify({ shares, effectiveAt: from.toISOString(), note: "volume rebates go live" }) });
      expect(announced.status, await announced.clone().text()).toBe(201);
      while (!(Date.now() > from.getTime() + 1_000 && (await chainTime()) > from.getTime() + 1_000)) await sleep(500);
      // A week that has only just begun by the chain's clock, so both trades and the reading fit inside it.
      const weekMs = env().rebateWeekSeconds * 1000;
      const intoWeek = async () => ((await chainTime()) - 4 * 86_400_000) % weekMs;
      while ((await intoWeek()) > weekMs / 4) await sleep(500);

      const [inUsdc, inJto] = [await fundedWallet(), await fundedWallet()];
      const paid = { usdc: await bought(USDC, inUsdc, usdc.mint, 20_000_000n), jto: await bought(JTO, inJto, usdc.jtoCoin, 2_000_000_000n) };
      const page = async (wallet: PublicKey) => WalletRebates.parse(await (await call(`/v1/wallets/${wallet.toBase58()}/rebates`)).json());
      // The registry's price as its row holds it, a decimal string of SOL a whole unit: the fee's worth, rounded down.
      const [whole, fraction = ""] = (await priceSol(USDC)).split(".");
      const worth = (paid.usdc.fee * BigInt(whole + fraction) * 1_000_000_000n) / (10n ** 6n * 10n ** BigInt(fraction.length));
      expect(worth).toBeGreaterThan(0n);
      expect((await page(inUsdc.publicKey)).current).toMatchObject({ feesLamports: worth.toString() });
      expect((await page(inJto.publicKey)).current).toMatchObject({ feesLamports: "0", estimateLamports: "0" });
    }), 300_000);

  it("pay a referrer in the asset on a buy paid with SOL through the SOL route, out of Meteora's part of the fee", () =>
    api.on(async () => {
      const [trader, referrer] = [await fundedWallet(), Keypair.generate()];
      const body = { side: "buy", amount: SOL(0.1).toString(), payWith: "sol", slippageBps: "100" };
      const quoted = async (query: Record<string, string>) => TradeQuote.parse(await (await quote(usdc.mint, query)).json());
      const plain = await quoted(body);
      const shown = await quoted({ ...body, referrer: referrer.publicKey.toBase58() });
      expect(shown.route).toMatchObject({ source: "meteora-damm-v2", solIn: SOL(0.1).toString() });
      expect(shown.referral).toMatchObject({ referrer: referrer.publicKey.toBase58(), applies: true, reason: null });
      // The same coins and the same Platform Fee as unreferred: the referral is a fifth of the venue's part, in USDC.
      expect([shown.amountOut, shown.fees.platform, shown.fees.raydium]).toEqual([plain.amountOut, plain.fees.platform, plain.fees.raydium]);
      expect(BigInt(shown.referral!.fee)).toBe((BigInt(shown.fees.raydium) * 2000n) / 10_000n);
      expect(BigInt(shown.referral!.fee)).toBeGreaterThan(0n);

      const res = await call("/v1/trades/prepare", {
        method: "POST", headers: { "content-type": "application/json" },
        body: JSON.stringify({ mint: usdc.mint, trader: trader.publicKey.toBase58(), side: "buy", amount: SOL(0.1).toString(), slippageBps: 100, payWith: "sol", referrer: referrer.publicKey.toBase58() }),
      });
      if (!res.ok) throw new Error(`prepare failed: ${res.status} ${await res.text()}`);
      const prepared = PreparedTrade.parse(await res.json());
      expect(Buffer.from(prepared.transaction, "base64").length).toBeLessThanOrEqual(1232);
      const signature = await signAndSend(prepared, trader);
      await deliverWebhook([signature]);
      // The referrer was paid what the quote said, in the coin's Quote Asset, into an account the trader opened for them.
      expect(await held(USDC, referrer.publicKey)).toBe(BigInt(prepared.quote.referral!.fee));
      const { trades } = TradeList.parse(await (await call(`/v1/launches/${usdc.mint}/trades`)).json());
      expect(trades.find((t) => t.signature === signature)).toMatchObject({ referral: { referrer: referrer.publicKey.toBase58(), fee: prepared.quote.referral!.fee } });
    }), 300_000);
});
