// The referral (#21) at the API's edge: what it says of every Quote Asset, a referrer paid in the asset a coin is
// paired with, and who may not be one. The Dynamic Bonding Curve itself pays a referred curve trade's referrer, out of
// Meteora's own part of the fee; that the trader pays no more for it and the platform collects the same, and that
// nothing is paid after Graduation, is `meteora-rebates.test.ts`.
import { describe, expect, it } from "vitest";
import { Keypair, PublicKey } from "@solana/web3.js";
import { getAssociatedTokenAddressSync, NATIVE_MINT } from "@solana/spl-token";
import { PreparedTrade, TradeList, TradeQuote } from "@launchpad/contract";
import { LOCAL_QUOTES, mintLocalQuote } from "@launchpad/localnet";
import { connection, deliverWebhook, env, fundedWallet, launch, launchedCoin, listQuotes, platformInfo, quote, signAndSend, tokenBalance } from "./client";

const api = (path: string, init?: RequestInit) => fetch(`${env().apiUrl}${path}`, init);

async function referredTrade(trader: Keypair, mint: string, amount: bigint, referrer: PublicKey) {
  const res = await api("/v1/trades/prepare", {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ mint, trader: trader.publicKey.toBase58(), side: "buy", amount: amount.toString(), slippageBps: 100, referrer: referrer.toBase58() }),
  });
  if (!res.ok) throw new Error(`prepare failed: ${res.status} ${await res.text()}`);
  const prepared = PreparedTrade.parse(await res.json());
  const signature = await signAndSend(prepared, trader);
  await deliverWebhook([signature]);
  return { quote: prepared.quote, signature };
}

describe("the referral share fee", () => {
  it("is reported for every Quote Asset alike, at the curve's own rate", async () => {
    const { bps } = (await platformInfo()).feeModel.referral;
    expect(bps).toBeGreaterThan(0);
    const quotes = await listQuotes();
    expect(quotes.map((q) => q.mint)).toEqual(expect.arrayContaining([NATIVE_MINT, LOCAL_QUOTES.USDC, LOCAL_QUOTES.JTO].map((m) => m.toBase58())));
    for (const q of quotes) expect(q.referralShare, q.symbol ?? q.mint).toEqual({ allowed: true, bps });
  });

  it("pays the referrer in the coin's own Quote Asset on a referred buy, shown in the quote and recorded on the trade", async () => {
    const creator = await fundedWallet();
    const { prepared, signature } = await launch(creator, { symbol: "REFR", quoteMint: LOCAL_QUOTES.JTO.toBase58() });
    await deliverWebhook([signature]);
    const { mint } = prepared;
    const trader = await fundedWallet();
    const referrer = Keypair.generate();
    const spend = 1_000_000_000n;
    await mintLocalQuote(connection(), LOCAL_QUOTES.JTO, trader.publicKey, spend);
    const shown = TradeQuote.parse(await (await quote(mint, { side: "buy", amount: spend.toString(), referrer: referrer.publicKey.toBase58() })).json());
    expect(shown.referral).toMatchObject({ referrer: referrer.publicKey.toBase58(), applies: true, bps: (await platformInfo()).feeModel.referral.bps, reason: null });
    expect(BigInt(shown.referral!.fee)).toBeGreaterThan(0n);
    // Unreferred, the same buy gets the same coins for the same fees.
    const plain = TradeQuote.parse(await (await quote(mint, { side: "buy", amount: spend.toString() })).json());
    expect({ ...shown, referral: null }).toEqual(plain);

    const { quote: q, signature: bought } = await referredTrade(trader, mint, spend, referrer.publicKey);
    expect(q.referral).toEqual(shown.referral);
    // The referrer had no account of JTO: the trader opened one for them.
    expect(await tokenBalance(getAssociatedTokenAddressSync(LOCAL_QUOTES.JTO, referrer.publicKey))).toBe(BigInt(q.referral!.fee));
    const { trades } = TradeList.parse(await (await api(`/v1/launches/${mint}/trades`)).json());
    expect(trades.find((t) => t.signature === bought)).toMatchObject({ referral: { referrer: referrer.publicKey.toBase58(), fee: q.referral!.fee } });
  });

  it("refuses a referrer that is the trader, or not a wallet", async () => {
    const { mint } = await launchedCoin();
    const trader = await fundedWallet();
    // A quote names no trader, so a trader who refers themselves is refused when the trade is prepared.
    const res = await api("/v1/trades/prepare", {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ mint, trader: trader.publicKey.toBase58(), side: "buy", amount: "1000000", referrer: trader.publicKey.toBase58() }),
    });
    expect(res.status).toBe(400);
    const bad = await quote(mint, { side: "buy", amount: "1000000", referrer: "not-an-address" });
    expect(bad.status).toBe(400);
  });
});
