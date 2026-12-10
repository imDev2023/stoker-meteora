// The Creator Ladder across versions whose shares differ (stoker-meteora #52, from the findings #45; ADR 0020): a pool
// fee collection is shared at the share its coin's tier had under the version in force when the collection landed. A
// later version with other shares moves nothing collected before it, and from its start every collection follows it,
// whichever version the coin reached its tier under. `creator-ladder.test.ts` climbs under two versions with the same
// shares, so it cannot tell a collection shared at its own version's share from one shared at the latest.
//
// On the suite's own stack, like that file: an Active Day lasts ten seconds, the ladders announced here ask a whole
// Graduation Target of pool trading a day, which no other file's coin trades, and the first ladder's rule is in force
// again when this file ends, in `afterAll` if a test failed.
import { afterAll, describe, expect, it } from "vitest";
import { PublicKey } from "@solana/web3.js";
import { WSOL_MINT } from "@launchpad/chain";
import { migrateCurve } from "@launchpad/localnet";
import { CreatorEarnings, JobRun, LedgerPage, PlatformInfo, type AnnounceCreatorLadder, type LedgerEntry } from "@launchpad/contract";
import { SOL, connection, deliverWebhook, env, fundedWallet, getLaunch, graduationFeeIn, launch, quote, rawTransaction, solOf, trade } from "./client";

const WSOL = WSOL_MINT.toBase58();
const api = (path: string, init?: RequestInit) => fetch(`${env().apiUrl}${path}`, init);
const operator = () => ({ authorization: `Bearer ${env().operatorToken}`, "content-type": "application/json" });
const published = async () => PlatformInfo.parse(await (await api("/v1/platform")).json()).creatorForward.ladder;
type Rule = Omit<AnnounceCreatorLadder, "effectiveAt" | "note">;
const announce = (rule: Rule, effectiveAt: Date, note: string) =>
  api("/v1/operator/creator-ladder", { method: "POST", headers: operator(), body: JSON.stringify({ ...rule, effectiveAt: effectiveAt.toISOString(), note }) });

/** The first ladder (the migration writes it): 60% after 15 Active Days, 70% after 30, a day at 1% of the Graduation Target. */
const FIRST: Rule = { secondBps: 6000, secondActiveDays: 15, topBps: 7000, topActiveDays: 30, activeDayFloorBps: 100 };
/** Two quick ladders, two and three Active Days of a whole Graduation Target each, that differ in what a tier earns. */
const EARLIER: Rule = { secondBps: 6000, secondActiveDays: 2, topBps: 7000, topActiveDays: 3, activeDayFloorBps: 10_000 };
const LATER: Rule = { ...EARLIER, secondBps: 6500, topBps: 8000 };
/** The first tier's share, on every version: half. */
const FLOOR_BPS = 5000;

const lead = () => env().feeChangeLeadSeconds * 1000;
const dayMs = () => env().activeDaySeconds * 1000;

/** The chain's clock, which dates a trade and a Ledger entry; it need not agree with the wall clock. */
async function chainTime() {
  const time = await connection().getBlockTime(await connection().getSlot("confirmed"));
  return new Date((time ?? Math.floor(Date.now() / 1000)) * 1000);
}

/** Announces a version as early as the lead time allows, by the wall clock and by the chain's, and waits until every entry the chain now writes falls under it. */
async function inForce(rule: Rule, note: string) {
  const effectiveAt = new Date(Math.max(Date.now(), (await chainTime()).getTime()) + lead() + 2_000);
  const res = await announce(rule, effectiveAt, note);
  expect(res.status, await res.clone().text()).toBe(201);
  for (;;) {
    if (Date.now() > effectiveAt.getTime() + 1_000 && (await chainTime()).getTime() > effectiveAt.getTime() + 1_000) break;
    await new Promise((r) => setTimeout(r, 500));
  }
  expect((await published()).inForce).toMatchObject({ tiers: [{ shareBps: FLOOR_BPS }, { shareBps: rule.secondBps }, { shareBps: rule.topBps }], note });
}

/** Runs the Fee Collector now, as the operator would, and returns the Creator Tiers it recorded for the coin. */
async function collect(mint: string) {
  const res = await api("/v1/operator/jobs/fee-collector", { method: "POST", headers: operator() });
  const run = JobRun.parse(await res.json());
  expect(res.status, JSON.stringify(run)).toBe(200);
  return (run.summary as { tiers: { mint: string; tier: number; activeDays: number }[] }).tiers.filter((t) => t.mint === mint);
}

/** Every pool creator fee collected from a coin's pool in SOL, oldest first, from the public Ledger. */
async function poolFees(mint: string) {
  const found: LedgerEntry[] = [];
  for (let before: string | null = null; ; ) {
    const res: LedgerPage = LedgerPage.parse(await (await api(`/v1/ledger?kind=pool_fee&limit=100${before ? `&before=${encodeURIComponent(before)}` : ""}`)).json());
    found.push(...res.entries.filter((e) => e.launch?.mint === mint && e.asset.mint === WSOL));
    if (!res.next) break;
    before = res.next;
  }
  return found.reverse();
}

const shareOf = (entry: LedgerEntry, bps: number) => (BigInt(entry.amount) * BigInt(bps)) / 10_000n;
const earnings = async (creator: PublicKey) => CreatorEarnings.parse(await (await api(`/v1/creators/${creator.toBase58()}/earnings`)).json());
const standing = async (mint: string) => (await getLaunch(mint)).launch!.graduation!.creatorTier!;

/** A SOL-paired coin that sold out its curve and was migrated into its pool, open for swaps, all indexed. */
async function graduatedCoin() {
  const creator = await fundedWallet();
  const { prepared, signature } = await launch(creator, { symbol: "VERS" });
  await deliverWebhook([signature]);
  const trader = await fundedWallet(30);
  const bought = await trade(trader, prepared.mint, "buy", SOL(2));
  expect(bought.quote.completesCurve).toBe(true);
  const migration = await migrateCurve(connection(), new PublicKey(prepared.pool));
  await deliverWebhook([bought.signature, migration.signature]);
  for (let i = 0; i < 40 && !(await quote(prepared.mint, { side: "buy", amount: "1000000" })).ok; i++) await new Promise((r) => setTimeout(r, 250));
  const target = BigInt((await getLaunch(prepared.mint)).launch!.graduationTarget);
  return { creator, mint: prepared.mint, trader, onCurve: BigInt(bought.quote.fees.platform) / 2n, target };
}

/**
 * A buy in the coin's pool, indexed, in a later Active Day than `after` (the day of an earlier buy): waits for the
 * chain's clock to enter a new day first. Returns the day the buy landed in.
 */
async function poolBuy(coin: { mint: string; trader: Awaited<ReturnType<typeof fundedWallet>> }, amount: bigint, after: number | null) {
  const dayOf = (time: number) => Math.floor(time / dayMs());
  while (after !== null && dayOf((await chainTime()).getTime()) <= after) await new Promise((r) => setTimeout(r, 500));
  const bought = await trade(coin.trader, coin.mint, "buy", amount);
  expect(bought.quote.venue).toBe("pool");
  await deliverWebhook([bought.signature]);
  return dayOf((await rawTransaction(bought.signature)).blockTime! * 1000);
}

/** Whatever this file announced, the first ladder's rule is in force again when it ends, for every later file. */
let restored = true;
afterAll(async () => {
  if (!restored) await inForce(FIRST, "the first ladder again");
});

describe("a ladder version whose shares differ from the one before", () => {
  it("shares each collection at the share of the version in force when it landed, and moves nothing collected before it", { timeout: 300_000 }, async () => {
    const coin = await graduatedCoin();
    restored = false;
    await inForce(EARLIER, "a quick ladder");
    // A day under the floor is no Active Day, and a day at it is one.
    const small = coin.target / 20n;
    const whole = (coin.target * 11n) / 10n;

    // Two Active Days under the earlier version: the first collection on the first tier, the second on the second
    // tier, at that version's 60%.
    let day = await poolBuy(coin, whole, null);
    expect(await collect(coin.mint)).toEqual([]);
    day = await poolBuy(coin, whole, day);
    expect(await collect(coin.mint)).toEqual([{ mint: coin.mint, tier: 2, activeDays: 2 }]);
    let fees = await poolFees(coin.mint);
    expect(fees).toHaveLength(2);
    const underEarlier = shareOf(fees[0]!, FLOOR_BPS) + shareOf(fees[1]!, EARLIER.secondBps);
    const pool = async () => (await earnings(coin.creator.publicKey)).launches.find((l) => l.mint === coin.mint)!.pool;
    expect(await pool()).toBe(underEarlier.toString());

    // The later version pays the second tier 65%. Taking effect moves nothing: what was collected under the earlier
    // version is still shared at its 60%.
    await inForce(LATER, "a quick ladder that pays more");
    expect(await standing(coin.mint)).toMatchObject({ tier: 2, activeDays: 2 });
    expect(await pool()).toBe(underEarlier.toString());

    // A collection under the later version is shared at its 65%, though the coin reached the tier under the earlier
    // one; the two before it stay as they were.
    day = await poolBuy(coin, small, day);
    expect(await collect(coin.mint)).toEqual([]);
    fees = await poolFees(coin.mint);
    expect(fees).toHaveLength(3);
    const second = underEarlier + shareOf(fees[2]!, LATER.secondBps);
    expect(await pool()).toBe(second.toString());
    expect(shareOf(fees[2]!, LATER.secondBps)).toBeGreaterThan(shareOf(fees[2]!, EARLIER.secondBps));

    // The third Active Day reaches the top tier under the later version: its collection is shared at that version's 80%.
    day = await poolBuy(coin, whole, day);
    expect(await collect(coin.mint)).toEqual([{ mint: coin.mint, tier: 3, activeDays: 3 }]);
    fees = await poolFees(coin.mint);
    expect(fees).toHaveLength(4);
    const top = second + shareOf(fees[3]!, LATER.topBps);
    expect(await pool()).toBe(top.toString());

    // The first ladder's rule again, which pays the top tier 70%: the coin keeps its tier, the next collection is
    // shared at 70%, and the collection made at 80% is still shared at 80%.
    await inForce(FIRST, "the first ladder again");
    restored = true;
    expect(await pool()).toBe(top.toString());
    await poolBuy(coin, small, day);
    expect(await collect(coin.mint)).toEqual([]);
    expect(await standing(coin.mint)).toMatchObject({ tier: 3, activeDays: 3, next: null });
    fees = await poolFees(coin.mint);
    expect(fees).toHaveLength(5);
    const all = top + shareOf(fees[4]!, FIRST.topBps);
    expect(await pool()).toBe(all.toString());

    // The money follows the same figures: the Creator Forward pays the curve's half and the five pool shares, less the
    // coin's Graduation Fee.
    const held = await solOf(coin.creator);
    const forward = await api("/v1/operator/jobs/creator-forward", { method: "POST", headers: operator() });
    expect(forward.status, await forward.clone().text()).toBe(200);
    expect((await solOf(coin.creator)) - held).toBe(coin.onCurve + all - (await graduationFeeIn(WSOL)));
  });
});
