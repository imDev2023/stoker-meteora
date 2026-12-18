// A changed fee or launch shape reaches a pairing that already has a config (stoker-meteora #90, ADR 0031): a config on
// chain is never changed, so the next launch of the same Quote Asset, options and Graduation Target makes a new one, the
// old row stays, and the coins on the old config trade, are indexed and graduate on the terms they launched with.
//
// The fee and the shape are constants of the code, so the file changes them as a deploy does: an API built with the
// earlier terms (./fixtures/earlier-terms) launches first, and today's code then takes its place on the same database.
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Keypair, PublicKey } from "@solana/web3.js";
import { WSOL_MINT } from "@launchpad/chain";
import { curveFeeBps, decodeCurveConfig, launchCurve, METEORA_FEES } from "@launchpad/chain/meteora";
import { FeeAnnouncement, FeeAnnouncementList, LedgerPage, OperatorLaunchConfigList, PreparedLaunch, TradeQuote } from "@launchpad/contract";
import { SOL, coinsOf, connection, deliverWebhook, env, fundedWallet, getLaunch, launch, listQuotes, platformInfo, prepare, quote, signAndSend, trade } from "./client";
import { EARLIER_CURVE_BPS, EARLIER_SALE } from "./fixtures/earlier-terms/terms";
import { startMeteoraApi, type MeteoraApi } from "./meteora";

const WSOL = WSOL_MINT.toBase58();
const EARLIER = fileURLToPath(new URL("./fixtures/earlier-terms/worker.mjs", import.meta.url));

let api: MeteoraApi;
/** The trader of every coin here. */
let trader: Keypair;
/** The config the earlier code made for a standard coin paired with SOL, and the one today's makes for the same key. */
const made = { earlier: "", today: "" };
/** A coin launched before the change, and two launches prepared before it: one the Creator has signed, one never sent. */
let coin: { mint: string; config: string };
let inFlight: { prepared: PreparedLaunch; creator: Keypair };
let waiting: PreparedLaunch;
/** The announcement of the new fee, made while the earlier one is what coins launch with. */
let announcement: FeeAnnouncement;

type ConfigRow = { config: string; quote_mint: string; options: string; graduation_target: string; created_signature: string | null };
const registry = async () => [...(await api.sql<ConfigRow[]>`select config, quote_mint, options, graduation_target::text, created_signature from launch_configs order by created_at`)];
const offeredList = async () => {
  const res = await fetch(`${env().apiUrl}/v1/operator/configs`, { headers: { authorization: `Bearer ${env().operatorToken}` } });
  return OperatorLaunchConfigList.parse(await res.json()).configs.map((c) => ({ config: c.config, offered: c.offered, launches: c.launches }));
};
const announcements = async () => FeeAnnouncementList.parse(await (await fetch(`${env().apiUrl}/v1/announcements`)).json()).announcements;
const solQuote = async () => (await listQuotes()).find((q) => q.mint === WSOL)!;
const onChain = async (config: string) => decodeCurveConfig((await connection().getAccountInfo(new PublicKey(config), "confirmed"))!.data);
const feeOf = async (config: string) => curveFeeBps((await onChain(config)).poolFees.baseFee.cliffFeeNumerator);
const stored = async (mint: string) =>
  (await api.sql<{ total_base_sell: string; supply: string }[]>`select total_base_sell, supply from launches where mint = ${mint}`)[0]!;
const asked = async (mint: string, query: { side: "buy" | "sell"; amount: string }) => {
  const res = await quote(mint, { slippageBps: "100", ...query });
  expect(res.status, await res.clone().text()).toBe(200);
  return TradeQuote.parse(await res.json());
};
const retry = (mint: string) => fetch(`${env().apiUrl}/v1/launches/${mint}/prepare`, { method: "POST" });

/** A launch through the API, indexed; the config the read API says it is on. */
async function launched() {
  const done = await launch(await fundedWallet());
  expect(await (await deliverWebhook([done.signature])).json()).toMatchObject({ launched: 1 });
  return { mint: done.prepared.mint, config: (await getLaunch(done.prepared.mint)).launch!.config! };
}

/** A trade at the quote, indexed: the price it found and the price it left, as stored, with the quote. */
async function traded(mint: string, side: "buy" | "sell", amount: bigint) {
  const done = await trade(trader, mint, side, amount);
  expect(await (await deliverWebhook([done.signature])).json()).toMatchObject({ traded: 1 });
  const [row] = await api.sql<{ price_before: number; price_after: number; protocol_fee: string; platform_fee: string }[]>`
    select price_before, price_after, protocol_fee, platform_fee from trades where signature = ${done.signature}`;
  return { ...row!, quote: done.quote };
}

/** What the read API says a new launch pays: the fee model, the referral beside it on the Quote Asset, and SOL's config. */
async function stated() {
  const [p, sol] = [await platformInfo(), await solQuote()];
  expect(sol.referralShare).toEqual({ allowed: true, bps: p.feeModel.referral.bps });
  return { curveBps: p.feeModel.curve.traderBps, platformBps: p.feeModel.curve.platformBps, referralBps: p.feeModel.referral.bps, config: sol.launchConfig };
}
const statedAt = (curve: { total: number; platform: number; referral: number }, config: string) => ({
  curveBps: curve.total, platformBps: curve.platform, referralBps: Math.floor(curve.referral), config,
});

beforeAll(async () => {
  api = await startMeteoraApi({}, EARLIER);
  trader = await fundedWallet(20);
}, 240_000);
afterAll(async () => {
  await api?.stop();
});

describe("a fee and a launch shape changed by a deploy", () => {
  it("begins with a config made at the earlier fee and shape, a coin on it, and two launches prepared on it", () =>
    api.on(async () => {
      coin = await launched();
      made.earlier = coin.config;
      expect(await registry()).toMatchObject([{ config: made.earlier, quote_mint: WSOL, options: "standard" }]);
      const fee = await feeOf(made.earlier);
      expect(fee.total).toBe(EARLIER_CURVE_BPS);
      expect(EARLIER_SALE - BigInt((await onChain(made.earlier)).swapBaseAmount.toString())).toBeLessThan(EARLIER_SALE / 100_000n);
      expect(await stated()).toEqual(statedAt(fee, made.earlier));
      expect(await offeredList()).toEqual([{ config: made.earlier, offered: true, launches: 1 }]);
      await traded(coin.mint, "buy", SOL(0.1));

      const creator = await fundedWallet();
      inFlight = { creator, prepared: PreparedLaunch.parse(await (await prepare({ creator: creator.publicKey.toBase58() })).json()) };
      waiting = PreparedLaunch.parse(await (await prepare({ creator: (await fundedWallet(1)).publicKey.toBase58() })).json());
      expect(await registry()).toHaveLength(1);

      // The fees of today's code are announced the lead time ahead of the release that carries them.
      const effectiveAt = new Date(Date.now() + env().feeChangeLeadSeconds * 1000 + 1_500).toISOString();
      const res = await fetch(`${env().apiUrl}/v1/operator/fees/announce`, {
        method: "POST", headers: { authorization: `Bearer ${env().operatorToken}`, "content-type": "application/json" },
        body: JSON.stringify({ curveBps: METEORA_FEES.curveBps, poolBps: METEORA_FEES.graduatedPoolBps, effectiveAt }),
      });
      expect(res.status, await res.clone().text()).toBe(201);
      announcement = FeeAnnouncement.parse(await res.json());
      expect(announcement).toMatchObject({ curveBps: METEORA_FEES.curveBps, effectiveAt, state: "announced" });
    }), 180_000);

  it("states the new fee and the new config everywhere once the first refresh has run, before anyone has launched on it", () =>
    api.on(async () => {
      // The announced time passes with the earlier code still running: the change is due, and the fee stays the old one.
      await expect.poll(async () => (await announcements())[0], { timeout: 15_000 }).toEqual({ ...announcement, state: "due" });
      expect(await stated()).toEqual(statedAt(await feeOf(made.earlier), made.earlier));

      await api.redeploy();
      expect(await api.refreshQuotes()).toMatchObject({ ok: true });
      expect(await announcements()).toEqual([{ ...announcement, state: "in_force" }]);
      const next = await stated();
      expect(next).toMatchObject({ curveBps: METEORA_FEES.curveBps });
      made.today = next.config!;
      expect(made.today).not.toBe(made.earlier);
      expect(await connection().getAccountInfo(new PublicKey(made.today), "confirmed")).toBeNull();
      expect(await registry()).toHaveLength(1);
      expect(await offeredList()).toEqual([{ config: made.earlier, offered: false, launches: 1 }]);
    }), 180_000);

  it("makes a new config for the next launch of the same key, at the new fee and shape, and reuses it; the old row stays", () =>
    api.on(async () => {
      const [old] = await registry();
      const first = await launched();
      expect(first.config).toBe(made.today);
      expect((await launched()).config).toBe(made.today);
      const rows = await registry();
      expect(rows).toEqual([old, { ...old, config: made.today, created_signature: expect.any(String) }]);

      const fee = await feeOf(made.today);
      expect(fee.total).toBe(METEORA_FEES.curveBps);
      expect(await stated()).toEqual(statedAt(fee, made.today));
      const shape = launchCurve(BigInt(env().platform.graduationTargetLamports));
      expect((await onChain(made.today)).swapBaseAmount.toString()).toBe(shape.swapBaseAmount.toString());
      expect((await stored(first.mint)).total_base_sell).toBe(shape.swapBaseAmount.toString());
      expect((await asked(first.mint, { side: "buy", amount: SOL(0.1).toString() })).feeBps).toEqual({ raydium: fee.venue, platform: fee.platform, creator: 0 });
      expect(await offeredList()).toEqual([
        { config: made.today, offered: true, launches: 2 },
        { config: made.earlier, offered: false, launches: 1 },
      ]);
      // Each config was paid for once.
      const costs = LedgerPage.parse(await (await fetch(`${env().apiUrl}/v1/ledger?kind=launch_config`)).json()).entries.map((e) => e.destination);
      expect(costs.sort()).toEqual([made.earlier, made.today].sort());
    }), 180_000);

  it("quotes and indexes a coin on the old config at that config's own fee and on its own curve", () =>
    api.on(async () => {
      const fee = await feeOf(made.earlier);
      const bps = { raydium: fee.venue, platform: fee.platform, creator: 0 };
      expect((await getLaunch(coin.mint)).launch).toMatchObject({ config: made.earlier });
      const [before] = await api.sql<{ price_after: number }[]>`
        select price_after from trades where mint = ${coin.mint} order by slot desc limit 1`;
      const buy = await traded(coin.mint, "buy", SOL(0.2));
      expect(buy.quote.feeBps).toEqual(bps);
      expect(BigInt(buy.platform_fee) + BigInt(buy.protocol_fee)).toBe((SOL(0.2) * BigInt(EARLIER_CURVE_BPS)) / 10_000n);
      expect(buy.platform_fee).toBe(buy.quote.fees.platform);
      // The price a trade found is worked out from the curve, so it says which curve the Indexer took the coin to be on;
      // the chain counts what a curve has raised in whole raw units, which is a few parts in a hundred million here.
      expect(buy.price_before / before!.price_after).toBeCloseTo(1, 6);
      const sell = await traded(coin.mint, "sell", (await coinsOf(coin.mint, trader)) / 3n);
      expect(sell.quote.feeBps).toEqual(bps);
      expect(sell.price_before / buy.price_after).toBeCloseTo(1, 6);
    }), 180_000);

  it("takes a launch that was signed before the change and lands after it for the coin it is, on the old config's shape", () =>
    api.on(async () => {
      const signature = await signAndSend(inFlight.prepared, inFlight.creator);
      expect(await (await deliverWebhook([signature])).json()).toMatchObject({ launched: 1 });
      expect((await getLaunch(inFlight.prepared.mint)).launch).toMatchObject({ config: made.earlier });
      expect((await stored(inFlight.prepared.mint)).total_base_sell).toBe((await onChain(made.earlier)).swapBaseAmount.toString());
    }), 120_000);

  it("refuses to prepare a launch again on a config that is no longer offered, in words for the Creator, and makes nothing", () =>
    api.on(async () => {
      const rows = await registry();
      const res = await retry(waiting.mint);
      expect(res.status).toBe(409);
      expect(((await res.json()) as { error: string }).error).toMatch(/fees or the shape of new coins/i);
      expect(await registry()).toEqual(rows);
      // A launch prepared on the config new coins use is prepared again as ever.
      const fresh = PreparedLaunch.parse(await (await prepare({ creator: (await fundedWallet(1)).publicKey.toBase58() })).json());
      expect((await retry(fresh.mint)).status).toBe(200);
    }), 120_000);

  it("graduates the coin on the old config, which then trades in its pool", () =>
    api.on(async () => {
      const target = BigInt(env().platform.graduationTargetLamports);
      const buyout = await traded(coin.mint, "buy", target * 2n);
      expect(buyout.quote.completesCurve).toBe(true);
      await api.watchGraduations();
      expect((await getLaunch(coin.mint)).launch!.curve.status).toBe("graduated");
      expect((await traded(coin.mint, "sell", (await coinsOf(coin.mint, trader)) / 10n)).quote.venue).toBe("pool");
    }), 180_000);

  it("takes the old config up again when the change is taken back, from the first launch on, and pays for no third", () =>
    api.on(async () => {
      const rows = await registry();
      await api.redeploy(EARLIER);
      // No refresh has run: the launch is made on the right config, and the Quote Asset names it from then on.
      expect((await launched()).config).toBe(made.earlier);
      expect((await solQuote()).launchConfig).toBe(made.earlier);
      expect(await registry()).toEqual(rows);
      expect(await api.refreshQuotes()).toMatchObject({ ok: true });
      expect(await stated()).toEqual(statedAt(await feeOf(made.earlier), made.earlier));
      expect((await offeredList()).find((c) => c.config === made.today)).toMatchObject({ offered: false });
      // The change was made and then taken back: it is not one still to be made, which a banner would tell every visitor.
      expect(await announcements()).toEqual([{ ...announcement, state: "replaced" }]);
    }), 180_000);
});
