// The Fee Collector: on its schedule it claims the platform's revenue into the operations wallet, coin by coin (the
// Platform Fee from each coin's own curve, and after Graduation the fees of its one locked position), sweeps the wallet
// into the treasury (ADR 0004), and records every movement on the public Ledger. Tests trigger its Cron Trigger and check each
// Ledger entry against what moved on-chain. The same Cron Trigger then runs the Creator Forward (ADR 0009), which pays
// Creators their share of what was collected; the sweep leaves that share behind for it.
import { beforeAll, describe, expect, it } from "vitest";
import { PublicKey, type Keypair } from "@solana/web3.js";
import {
  createAssociatedTokenAccountIdempotentInstruction, createFreezeAccountInstruction, createThawAccountInstruction, createTransferCheckedInstruction,
  getAssociatedTokenAddressSync,
} from "@solana/spl-token";
import { WSOL_MINT } from "@launchpad/chain";
import {
  curveClaimsWaiting, decodeCurve, decodeCurveConfig, decodeGraduatedPool, decodeMeteoraTransaction, decodePosition, positionFeesWaiting, type MeteoraGraduation,
} from "@launchpad/chain/meteora";
import { LOCAL_QUOTES, UNLUCKY_QUOTE_TRIES, accountAddressTries, localnetKeys, migrateCurve, mintLocalQuote, send } from "@launchpad/localnet";
import { FEE_COLLECTOR_CRON } from "@launchpad/stack";
import { BudgetsPage, CoinRewards, HolderList, JobRun, JobRunList, LaunchList, LedgerPage, Revenue, type LedgerEntry } from "@launchpad/contract";
import {
  SOL, coinsOf, connection, curveFees, deliverWebhook, env, feeRates, fundedWallet, graduationFeeIn, launch, launchedCoin, networkFee, quote, rawTransaction,
  tokenBalance, trade, uniqueTag,
} from "./client";

const WSOL = WSOL_MINT.toBase58();
const USDC = LOCAL_QUOTES.USDC;
const usdc = (n: number) => BigInt(Math.round(n * 1e6));
const ops = () => new PublicKey(env().platform.operationsWallet);
/**
 * The stack's unlucky Quote Asset (#282), worth 1 USD like USDC and with its 6 decimals: the operations wallet's account
 * for it has an address that takes at least 14 tries to derive, where half of all accounts take one.
 */
const unlucky = () => new PublicKey(env().unluckyQuote!);

/**
 * SOL the operations wallet holds for the holders of Reward Launches paid in SOL (ADR 0006, #43): what their Reward
 * Sales brought in and no round has paid out yet. Other test files leave such pots behind; the sweep never takes them.
 */
async function rewardPots() {
  let pots = 0n;
  for (let offset: number | null = 0; offset !== null; ) {
    const page = LaunchList.parse(await (await fetch(`${env().apiUrl}/v1/launches?limit=100&offset=${offset}`)).json());
    for (const l of page.launches) {
      if (l.rewardTax?.payout !== "quote" || l.quote.mint !== WSOL) continue;
      const r = CoinRewards.parse(await (await fetch(`${env().apiUrl}/v1/launches/${l.mint}/rewards`)).json());
      pots += BigInt(r.sales!.proceeds) - r.rounds.reduce((paid, round) => paid + BigInt(round.paid), 0n);
    }
    offset = page.nextOffset;
  }
  return pots;
}
const treasury = () => new PublicKey(env().treasury);
/** What a coin's curve holds for the platform right now, in raw units of its Quote Asset. */
async function waitingOnCurve(address: PublicKey) {
  const curve = decodeCurve((await connection().getAccountInfo(address, "confirmed"))!.data);
  const config = decodeCurveConfig((await connection().getAccountInfo(curve.poolState.config, "confirmed"))!.data);
  return BigInt(curveClaimsWaiting(curve, config).fees.quote.toString());
}
const lamportsOf = async (owner: PublicKey) => BigInt(await connection().getBalance(owner, "confirmed"));
const tokensOf = (owner: PublicKey, mint: PublicKey) => tokenBalance(getAssociatedTokenAddressSync(mint, owner, true));
const sum = (xs: bigint[]) => xs.reduce((a, b) => a + b, 0n);

/** Runs the Fee Collector's Cron Trigger and returns the run it recorded, as the operator sees it. */
async function runCollector() {
  const { ok, status, run } = await collectorRun();
  if (!ok || run.status !== "succeeded") throw new Error(`the Fee Collector failed: ${status} ${JSON.stringify(run)}`);
  return run;
}

/** The same, for a run that may fail: whether the Cron Trigger's whole run succeeded, and the Fee Collector's record of its own. */
async function collectorRun() {
  const res = await fetch(`${env().apiUrl}/__scheduled?cron=${encodeURIComponent(FEE_COLLECTOR_CRON)}`);
  const [run] = (await jobRuns()).runs;
  expect(run, "the run's record").toBeDefined();
  return { ok: res.ok, status: res.status, run: run! };
}

/** A coin paired with `quoteMint` and one buy of it on its curve, indexed: the Platform Fee the buy left in the curve. */
async function curveBuy(quoteMint: PublicKey, amount: bigint) {
  const creator = await fundedWallet();
  const { prepared, signature } = await launch(creator, { quoteMint: quoteMint.toBase58() });
  await deliverWebhook([signature]);
  const trader = await fundedWallet();
  if (!quoteMint.equals(WSOL_MINT)) await mintLocalQuote(connection(), quoteMint, trader.publicKey, amount);
  const buy = await trade(trader, prepared.mint, "buy", amount);
  await deliverWebhook([buy.signature]);
  return { mint: prepared.mint, curve: new PublicKey(prepared.pool), creator, fee: BigInt(buy.quote.fees.platform) };
}

/** What the Creator Forward sent in the Cron Trigger's run just made, which must have succeeded. */
async function forwarded() {
  const [run] = (await jobRuns(env().operatorToken, "creator-forward")).runs;
  expect(run, "the Creator Forward's run").toMatchObject({ status: "succeeded" });
  return (run!.summary as { sent: Forward[] }).sent;
}

type Forward = { creator: string; mint: string; amount: string; signature: string; outcome: string };
const forwardedIn = (forwards: Forward[], mint: string) => sum(forwards.filter((f) => f.mint === mint).map((f) => BigInt(f.amount)));

async function jobRuns(token = env().operatorToken, job = "fee-collector") {
  const res = await fetch(`${env().apiUrl}/v1/operator/jobs?job=${job}`, { headers: { authorization: `Bearer ${token}` } });
  if (res.status === 401) return { status: 401, runs: [], pending: [] };
  return { status: res.status, ...JobRunList.parse(await res.json()) };
}

type Sent = { purpose: string; subject: string; signature: string; outcome: string; entries: number };
const sentBy = (run: JobRun) => (run.summary as { sent: Sent[] }).sent;

/** Every Ledger entry, newest first, following the cursor to the end. */
async function ledger(query: Record<string, string> = {}) {
  const entries: LedgerEntry[] = [];
  let before: string | null = null;
  do {
    const params = new URLSearchParams({ limit: "100", ...query, ...(before ? { before } : {}) });
    const page = LedgerPage.parse(await (await fetch(`${env().apiUrl}/v1/ledger?${params}`)).json());
    entries.push(...page.entries);
    before = page.next;
  } while (before);
  return entries;
}

const entriesOf = async (signatures: string[]) => (await ledger()).filter((e) => signatures.includes(e.signature));

async function revenue() {
  return Revenue.parse(await (await fetch(`${env().apiUrl}/v1/revenue`)).json());
}

/** What the platform has collected for Creators in one asset and not forwarded yet: shares still under the minimum. */
async function pendingForCreators(mint: PublicKey) {
  return BigInt((await revenue()).totals.find((t) => t.asset.mint === mint.toBase58())?.creatorPending ?? "0");
}

/**
 * What the operations wallet holds in a Quote Asset beyond what Creators are owed: the Burn's and the Flywheel's two-step
 * buy of a coin paired with it leaves what its swap delivered beyond what the pool took, which is outside the Ledger and
 * never swept.
 */
async function surplusOf(mint: PublicKey) {
  return (await tokensOf(ops(), mint)) - (await pendingForCreators(mint));
}

/** A graduated coin's one locked position, from its Graduation, and what it has earned and not been paid yet. */
async function positionOf(graduation: string) {
  const made = decodeMeteoraTransaction(await rawTransaction(graduation)).find((e): e is MeteoraGraduation => e.kind === "meteora_graduated")!;
  const [pool, position] = await Promise.all([made.pool, made.position].map((a) => connection().getAccountInfo(a, "confirmed")));
  const waiting = positionFeesWaiting(decodeGraduatedPool(pool!.data), decodePosition(position!.data));
  // A pool of ours takes its fee in the Quote Asset alone, so the position is never owed any of the coin.
  expect(waiting.base.isZero()).toBe(true);
  return { subject: made.positionNftMint.toBase58(), waiting: BigInt(waiting.quote.toString()) };
}

/** Holds what a locked position is owed to what `trades` paid it: the same, less the raw unit a trade the pool's own fee counter rounds away. */
function expectPaid(waiting: bigint, paid: bigint, trades: number) {
  expect(paid - waiting).toBeGreaterThanOrEqual(0n);
  expect(paid - waiting).toBeLessThanOrEqual(BigInt(trades));
}

/** A coin that sold out its curve and that somebody else's keeper graduated into its pool, open for swaps, all indexed. */
async function graduatedCoin(opts: { quoteMint?: PublicKey } = {}) {
  const quoteMint = opts.quoteMint ?? WSOL_MINT;
  const creator = await fundedWallet();
  // A ticker of its own per coin: Copy Protection refuses a second "FEES" from another wallet inside the stack's window,
  // and a near copy too, so the whole six-character tag (prepare's own tail, see `client.ts`).
  const symbol = `FEE${uniqueTag()}`;
  const { prepared, signature } = await launch(creator, { quoteMint: quoteMint.toBase58(), symbol, exact: true });
  await deliverWebhook([signature]);
  const trader = await fundedWallet(10);
  // The local Graduation Target is 1 SOL, which the stack prices at 150 USDC.
  if (!quoteMint.equals(WSOL_MINT)) await mintLocalQuote(connection(), quoteMint, trader.publicKey, usdc(1_000));
  const buyout = await trade(trader, prepared.mint, "buy", quoteMint.equals(WSOL_MINT) ? SOL(2) : usdc(200));
  expect(buyout.quote.completesCurve).toBe(true);
  const migration = await migrateCurve(connection(), new PublicKey(prepared.pool));
  await deliverWebhook([buyout.signature, migration.signature]);
  for (let i = 0; i < 40 && !(await quote(prepared.mint, { side: "buy", amount: "1000000" })).ok; i++) await new Promise((r) => setTimeout(r, 250));
  // The buyout is the coin's only curve trade, so half of its Platform Fee is all the Creator earned on the curve (ADR 0009).
  const curveFee = BigInt(buyout.quote.fees.platform);
  return {
    mint: prepared.mint, symbol, curve: new PublicKey(prepared.pool), pool: migration.pool, graduation: migration.signature, trader, quoteMint, creator, curveFee, curveShare: curveFee / 2n,
  };
}

/** Two trades in a graduated coin's pool, indexed; returns what they paid the platform, which its locked position can claim. */
async function poolTrades(coin: { mint: string; trader: Keypair }, buy: bigint) {
  const b = await trade(coin.trader, coin.mint, "buy", buy);
  const s = await trade(coin.trader, coin.mint, "sell", (await coinsOf(coin.mint, coin.trader)) / 5n);
  await deliverWebhook([b.signature, s.signature]);
  return BigInt(b.quote.fees.platform) + BigInt(s.quote.fees.platform);
}

const networkFees = async (signatures: string[]) => sum(await Promise.all(signatures.map(networkFee)));

beforeAll(async () => {
  // Whatever earlier test files left to collect is collected, and the operations wallet swept, so each test here starts
  // from curves with nothing worth claiming and a wallet below the sweep threshold. A run sends a bounded number of
  // claims, so it is run until none is left for a later one.
  for (;;) {
    const run = await runCollector();
    if ((run.summary as { claimsLeftForLater: number }).claimsLeftForLater === 0) break;
  }
});

describe("the Platform Fee", () => {
  it("claims exactly what a coin's trades paid into its curve, as plain SOL, and records it on the Ledger under the coin", async () => {
    // The Creator's First Buy, in the launch transaction, pays the Platform Fee like any curve trade.
    const creator = await fundedWallet();
    const launched = await launch(creator, { firstBuy: SOL(0.2).toString() });
    await deliverWebhook([launched.signature]);
    const mint = launched.prepared.mint;
    const trader = await fundedWallet();
    const trades = [await trade(trader, mint, "buy", SOL(0.4)), await trade(trader, mint, "buy", SOL(0.1))];
    trades.push(await trade(trader, mint, "sell", (await coinsOf(mint, trader)) / 2n));
    const paid = BigInt(launched.prepared.firstBuy!.fees.platform) + sum(trades.map((t) => BigInt(t.quote.fees.platform)));
    expect(BigInt(launched.prepared.firstBuy!.fees.platform)).toBe(curveFees(SOL(0.2), await feeRates()).platform);
    await deliverWebhook(trades.map((t) => t.signature));
    // Half of each trade's Platform Fee is the Creator's (ADR 0009); the chain itself paid the Creator nothing.
    expect([launched.prepared.firstBuy!.fees.creator, ...trades.map((t) => t.quote.fees.creator)]).toEqual(["0", "0", "0", "0"]);
    const share = BigInt(launched.prepared.firstBuy!.fees.platform) / 2n + sum(trades.map((t) => BigInt(t.quote.fees.platform) / 2n));
    const creatorSol = await lamportsOf(creator.publicKey);
    const curve = new PublicKey(launched.prepared.pool);
    expect(await waitingOnCurve(curve)).toBe(paid);

    const before = await lamportsOf(ops());
    const run = await runCollector();
    const claims = sentBy(run).filter((s) => s.purpose === "platform_fee");
    expect(claims).toEqual([{ purpose: "platform_fee", subject: curve.toBase58(), signature: expect.any(String), outcome: "landed", entries: 1 }]);
    expect(await waitingOnCurve(curve)).toBe(0n);
    // The wrapped SOL the claim paid out was unwrapped in the same transaction.
    expect(await connection().getAccountInfo(getAssociatedTokenAddressSync(WSOL_MINT, ops()))).toBeNull();
    // The Creator's share then went on to the Creator, as plain SOL, in the same Cron Trigger.
    const forwards = await forwarded();
    expect(forwards).toEqual([{ creator: creator.publicKey.toBase58(), mint: WSOL, amount: share.toString(), signature: expect.any(String), outcome: "paid" }]);
    expect((await lamportsOf(creator.publicKey)) - creatorSol).toBe(share);
    expect((await lamportsOf(ops())) - before).toBe(paid - share - (await networkFees([...sentBy(run), ...forwards].map((s) => s.signature))));

    expect(await entriesOf([claims[0]!.signature])).toEqual([{
      chain: "solana", signature: claims[0]!.signature, index: 0, kind: "platform_fee", asset: expect.objectContaining({ mint: WSOL, symbol: "SOL", decimals: 9 }),
      amount: paid.toString(), source: curve.toBase58(), destination: ops().toBase58(),
      launch: { mint, symbol: expect.any(String), name: expect.stringMatching(/^Tracer /) }, slot: expect.any(Number), time: expect.any(String),
    }]);
  });

  it("claims the fees of a coin paired with USDC in USDC and sweeps them on to the treasury", async () => {
    const creator = await fundedWallet();
    const { prepared, signature } = await launch(creator, { quoteMint: USDC.toBase58(), symbol: "USDF" });
    await deliverWebhook([signature]);
    const trader = await fundedWallet();
    await mintLocalQuote(connection(), USDC, trader.publicKey, usdc(100));
    const curve = new PublicKey(prepared.pool);
    const buys = [await trade(trader, prepared.mint, "buy", usdc(40)), await trade(trader, prepared.mint, "buy", usdc(12.5))];
    await deliverWebhook(buys.map((t) => t.signature));
    const paid = sum(buys.map((t) => BigInt(t.quote.fees.platform)));
    const rates = await feeRates();
    expect(paid).toBe(curveFees(usdc(40), rates).platform + curveFees(usdc(12.5), rates).platform);
    const share = sum(buys.map((t) => BigInt(t.quote.fees.platform) / 2n));
    expect(await waitingOnCurve(curve)).toBe(paid);
    const inTreasury = await tokensOf(treasury(), USDC);
    const surplus = await surplusOf(USDC);
    const held = (await tokensOf(ops(), USDC)) - surplus;

    const run = await runCollector();
    const claim = sentBy(run).find((s) => s.purpose === "platform_fee" && s.subject === curve.toBase58())!;
    const sweep = sentBy(run).find((s) => s.purpose === "sweep")!;
    expect(await waitingOnCurve(curve)).toBe(0n);
    // The sweep left the Creator's share behind, and the Creator Forward paid it to the Creator in USDC.
    const forwards = await forwarded();
    const forward = forwards.find((f) => f.creator === creator.publicKey.toBase58())!;
    expect(forward).toMatchObject({ mint: USDC.toBase58(), amount: share.toString(), outcome: "paid" });
    expect(await tokensOf(creator.publicKey, USDC)).toBe(share);
    expect(await tokensOf(ops(), USDC)).toBe(surplus + (await pendingForCreators(USDC)));
    // Everything else went to the treasury: this coin's fees less its Creator's share.
    const swept = held + paid - forwardedIn(forwards, USDC.toBase58()) - (await pendingForCreators(USDC));
    expect(swept).toBe(paid - share);
    expect((await tokensOf(treasury(), USDC)) - inTreasury).toBe(swept);

    const usdcRef = expect.objectContaining({ mint: USDC.toBase58(), symbol: "USDC", decimals: 6 });
    expect(await entriesOf([claim.signature, sweep.signature, forward.signature])).toEqual([
      expect.objectContaining({ signature: forward.signature, kind: "creator_forward", asset: usdcRef, amount: share.toString(), source: ops().toBase58(), destination: creator.publicKey.toBase58(), launch: null }),
      expect.objectContaining({ signature: sweep.signature, kind: "sweep", asset: usdcRef, amount: swept.toString(), source: ops().toBase58(), destination: treasury().toBase58() }),
      expect.objectContaining({ signature: claim.signature, kind: "platform_fee", asset: usdcRef, amount: paid.toString(), source: curve.toBase58(), launch: expect.objectContaining({ mint: prepared.mint }) }),
    ]);
  });
});

/** The curves whose claim a test here made fail on purpose, for the operator's view of the runs at the end. */
const refusedClaims: string[] = [];

describe("a Quote Asset whose account for the operations wallet has an unlucky address", () => {
  // The claim opens the operations wallet's account for the Quote Asset when nothing has yet, and whatever derives the
  // account's address on chain searches for it at 1,500 compute units a try. Half of all accounts take one try; this
  // one takes 14 or more, so a claim whose limit left no room for the search would run out of units on every run, with
  // nothing else to open the account (#282).
  const account = () => getAssociatedTokenAddressSync(unlucky(), ops(), true);

  it("claims its fees like any other, opening the account in the claim", async () => {
    expect(accountAddressTries(ops(), unlucky())).toBeGreaterThanOrEqual(UNLUCKY_QUOTE_TRIES);
    expect(UNLUCKY_QUOTE_TRIES).toBeGreaterThanOrEqual(12);
    // No other file launches against the asset and nothing here has yet, so nothing has opened the account.
    expect(await connection().getAccountInfo(account())).toBeNull();
    const bought = await curveBuy(unlucky(), usdc(40));
    expect(await waitingOnCurve(bought.curve)).toBe(bought.fee);
    // A coin paired with SOL waits in the same run, which claims its fees whatever becomes of the other claim.
    const sol = await curveBuy(WSOL_MINT, SOL(0.3));

    const run = await runCollector();
    const claims = sentBy(run).filter((s) => s.purpose === "platform_fee");
    expect(claims).toContainEqual({ purpose: "platform_fee", subject: bought.curve.toBase58(), signature: expect.any(String), outcome: "landed", entries: 1 });
    expect(claims).toContainEqual({ purpose: "platform_fee", subject: sol.curve.toBase58(), signature: expect.any(String), outcome: "landed", entries: 1 });
    expect(await waitingOnCurve(bought.curve)).toBe(0n);
    const claim = claims.find((c) => c.subject === bought.curve.toBase58())!;
    expect(await entriesOf([claim.signature])).toEqual([expect.objectContaining({
      kind: "platform_fee", asset: expect.objectContaining({ mint: unlucky().toBase58(), symbol: "UNLUCKY", decimals: 6 }), amount: bought.fee.toString(),
      source: bought.curve.toBase58(), destination: ops().toBase58(), launch: expect.objectContaining({ mint: bought.mint }),
    })]);
    // The claim left the account open, and what it paid in went where every Platform Fee goes: the Creator's half to
    // the Creator (ADR 0009), the rest to the treasury.
    const share = bought.fee / 2n;
    expect(await connection().getAccountInfo(account())).not.toBeNull();
    expect((await forwarded()).find((f) => f.creator === bought.creator.publicKey.toBase58())).toMatchObject({ mint: unlucky().toBase58(), amount: share.toString(), outcome: "paid" });
    expect(await tokensOf(bought.creator.publicKey, unlucky())).toBe(share);
    expect(await tokensOf(treasury(), unlucky())).toBe(bought.fee - share);
    expect(await tokensOf(ops(), unlucky())).toBe(0n);
  });

  it("goes on to every other collection when its claim fails, and claims it once it can", async () => {
    // The asset's issuer can freeze wallets, as a stablecoin's or a stock's can, and freezes the operations wallet's
    // account: the claim of this one coin's fees fails for as long as that lasts.
    const { admin } = localnetKeys();
    const bought = await curveBuy(unlucky(), usdc(40));
    const sol = await curveBuy(WSOL_MINT, SOL(0.3));
    refusedClaims.push(bought.curve.toBase58());
    await send(connection(), [createFreezeAccountInstruction(account(), unlucky(), admin.publicKey)], [admin]);
    try {
      const failed = await collectorRun();
      expect(failed.ok).toBe(false);
      expect(failed.run).toMatchObject({ status: "failed", error: expect.stringContaining(`platform_fee ${bought.curve.toBase58()}: failed`) });
      // The run's record keeps what it did beside why it failed: the other coin's fees were claimed, and are on the Ledger.
      const sent = sentBy(failed.run);
      expect(sent.find((s) => s.subject === bought.curve.toBase58())).toMatchObject({ purpose: "platform_fee", outcome: "failed", entries: 0 });
      const solClaim = sent.find((s) => s.subject === sol.curve.toBase58())!;
      expect(solClaim).toMatchObject({ purpose: "platform_fee", outcome: "landed", entries: 1 });
      expect(await entriesOf([solClaim.signature])).toEqual([expect.objectContaining({ kind: "platform_fee", amount: sol.fee.toString() })]);
      // The Creator Forward, the next job of the same Cron Trigger, paid the SOL coin's Creator all the same.
      expect((await forwarded()).find((f) => f.creator === sol.creator.publicKey.toBase58())).toMatchObject({ mint: WSOL, amount: (sol.fee / 2n).toString(), outcome: "paid" });
      // Nothing is lost: what the failed claim would have moved is still in its curve.
      expect(await waitingOnCurve(bought.curve)).toBe(bought.fee);
    } finally {
      await send(connection(), [createThawAccountInstruction(account(), unlucky(), admin.publicKey)], [admin]);
    }
    const run = await runCollector();
    expect(sentBy(run).find((s) => s.subject === bought.curve.toBase58())).toMatchObject({ purpose: "platform_fee", outcome: "landed", entries: 1 });
    expect(await waitingOnCurve(bought.curve)).toBe(0n);
    expect((await forwarded()).find((f) => f.creator === bought.creator.publicKey.toBase58())).toMatchObject({ mint: unlucky().toBase58(), amount: (bought.fee / 2n).toString(), outcome: "paid" });
  });
});

describe("after Graduation", () => {
  it("collects the fees of a graduated coin's locked position in SOL, exactly as the chain pays them, and withholds its Graduation Fee", async () => {
    const coin = await graduatedCoin();
    const counted = await poolTrades(coin, SOL(0.5));
    const { subject, waiting: paid } = await positionOf(coin.graduation);
    expectPaid(paid, counted, 2);
    expect(await waitingOnCurve(coin.curve)).toBe(coin.curveFee);
    const sol = await lamportsOf(ops());

    const run = await runCollector();
    const sent = sentBy(run);
    // The curve's buyout paid a Platform Fee too, which the same run claimed, and nothing else was worth a claim.
    expect(sent.filter((s) => s.purpose !== "sweep")).toEqual([
      { purpose: "platform_fee", subject: coin.curve.toBase58(), signature: expect.any(String), outcome: "landed", entries: expect.any(Number) },
      { purpose: "pool_fee", subject, signature: expect.any(String), outcome: "landed", entries: 1 },
    ]);
    expect((await positionOf(coin.graduation)).waiting).toBe(0n);
    expect(await waitingOnCurve(coin.curve)).toBe(0n);

    const entries = await entriesOf(sent.map((s) => s.signature));
    const launch = { mint: coin.mint, symbol: coin.symbol, name: expect.stringMatching(/^Tracer /) };
    expect(entries.find((e) => e.kind === "platform_fee")).toMatchObject({ asset: { mint: WSOL }, amount: coin.curveFee.toString(), source: coin.curve.toBase58(), launch });
    expect(entries.find((e) => e.kind === "pool_fee")).toMatchObject({ asset: { mint: WSOL }, amount: paid.toString(), source: coin.pool.toBase58(), destination: ops().toBase58(), launch });

    // Every lamport the operations wallet gained is on the Ledger, less the network fees: the accounts a claim opens are
    // closed in its own transaction, so it pays no rent. A raw unit of rounding the curve raised above its target is a
    // `graduation_surplus`, the platform's alone.
    const moved = (kinds: string[]) => sum(entries.filter((e) => kinds.includes(e.kind)).map((e) => BigInt(e.amount)));
    const surplus = moved(["graduation_surplus"]);
    expect(surplus).toBeLessThanOrEqual(2n);
    // The Creator's share of it (ADR 0009) went on to the Creator: half of the curve's Platform Fee, and half of the pool
    // fee, less the coin's Graduation Fee (ADR 0015), which the run withheld before the sweep.
    const forwards = await forwarded();
    const share = coin.curveShare + paid / 2n;
    const graduationFee = await graduationFeeIn(WSOL);
    expect(graduationFee).toBeLessThan(share);
    expect(forwards).toEqual([
      { creator: coin.creator.publicKey.toBase58(), mint: WSOL, amount: (share - graduationFee).toString(), signature: expect.any(String), outcome: "paid" },
    ]);
    expect((run.summary as { graduationFees: { mint: string; amount: string; settled: boolean }[] }).graduationFees).toEqual([
      { mint: coin.mint, creator: coin.creator.publicKey.toBase58(), assetMint: WSOL, amount: graduationFee.toString(), lamports: env().graduationFeeLamports, settled: true },
    ]);
    expect((await lamportsOf(ops())) - sol).toBe(
      coin.curveFee + paid + surplus - moved(["sweep"]) - forwardedIn(forwards, WSOL) - (await networkFees([...sent, ...forwards].map((s) => s.signature))),
    );
    // The pool takes its fee in SOL alone, so the claims left the wallet no account for the coin.
    expect(await connection().getAccountInfo(getAssociatedTokenAddressSync(new PublicKey(coin.mint), ops()), "confirmed")).toBeNull();

    // A treasury that holds some of the coin is named as the platform's among its holders, rather than as an unknown wallet.
    const mint = new PublicKey(coin.mint);
    const inTreasury = getAssociatedTokenAddressSync(mint, treasury());
    await send(connection(), [
      createAssociatedTokenAccountIdempotentInstruction(coin.trader.publicKey, inTreasury, treasury(), mint),
      createTransferCheckedInstruction(getAssociatedTokenAddressSync(mint, coin.trader.publicKey), mint, inTreasury, coin.trader.publicKey, 1_000_000n, 6),
    ], [coin.trader]);
    const { holders } = HolderList.parse(await (await fetch(`${env().apiUrl}/v1/launches/${coin.mint}/holders`)).json());
    expect(holders).toContainEqual(expect.objectContaining({ owner: treasury().toBase58(), kind: "treasury", amount: "1000000" }));
  });

  it("collects the fees of a graduated coin paired with USDC in USDC, and sweeps all but the Creator's share", async () => {
    const coin = await graduatedCoin({ quoteMint: USDC });
    const counted = await poolTrades(coin, usdc(50));
    const { subject, waiting: paid } = await positionOf(coin.graduation);
    expectPaid(paid, counted, 2);
    const inTreasury = await tokensOf(treasury(), USDC);
    const surplus = await surplusOf(USDC);

    const run = await runCollector();
    const sent = sentBy(run);
    expect(sent.map((s) => [s.purpose, s.subject, s.outcome])).toEqual([
      ["platform_fee", coin.curve.toBase58(), "landed"], ["pool_fee", subject, "landed"], ["sweep", treasury().toBase58(), "landed"],
    ]);
    const entries = await entriesOf(sent.map((s) => s.signature));
    expect(entries.find((e) => e.kind === "pool_fee")).toMatchObject({ asset: { symbol: "USDC" }, amount: paid.toString(), source: coin.pool.toBase58(), launch: { mint: coin.mint } });
    expect((await positionOf(coin.graduation)).waiting).toBe(0n);
    // Every USDC collected (the buyout's Platform Fee, the pool fee, and the surplus when rounding left one) went on to
    // the treasury in the same run, but for the Creator's share: half of the curve's Platform Fee and half of the pool
    // fee, which the Creator got less the Graduation Fee (ADR 0015), the fee's worth in USDC at the registry's price,
    // which the sweep took too.
    const usdcOf = (kinds: string[]) => sum(entries.filter((e) => e.asset.mint === USDC.toBase58() && kinds.includes(e.kind)).map((e) => BigInt(e.amount)));
    expect(usdcOf(["platform_fee"])).toBe(coin.curveFee);
    const graduationFee = await graduationFeeIn(USDC.toBase58());
    const share = coin.curveShare + paid / 2n - graduationFee;
    expect(graduationFee).toBeGreaterThan(0n);
    expect(usdcOf(["sweep"])).toBe(usdcOf(["platform_fee", "pool_fee", "graduation_surplus"]) - share);
    expect((await tokensOf(treasury(), USDC)) - inTreasury).toBe(usdcOf(["sweep"]));
    expect((await forwarded()).find((f) => f.creator === coin.creator.publicKey.toBase58())).toMatchObject({ mint: USDC.toBase58(), amount: share.toString(), outcome: "paid" });
    expect(await tokensOf(coin.creator.publicKey, USDC)).toBe(share);
    expect(await tokensOf(ops(), USDC)).toBe(surplus + (await pendingForCreators(USDC)));
  });

  it("leaves a pool fee worth less than the collection minimum to grow, and collects it once it is worth it", async () => {
    const coin = await graduatedCoin();
    await runCollector(); // what the buyout left behind
    // The platform's 1% of a 0.005 SOL buy is 50,000 lamports, under the 100,000 minimum.
    const tiny = await trade(coin.trader, coin.mint, "buy", SOL(0.005));
    await deliverWebhook([tiny.signature]);
    const fee = BigInt(tiny.quote.fees.platform);
    expect(fee).toBeLessThan(BigInt(env().collectMinLamports));

    const skipped = await runCollector();
    const { subject, waiting } = await positionOf(coin.graduation);
    expect(sentBy(skipped).filter((s) => s.subject === subject)).toEqual([]);
    expect((skipped.summary as { leftToGrow: number }).leftToGrow).toBeGreaterThan(0);
    expectPaid(waiting, fee, 1);

    const big = await trade(coin.trader, coin.mint, "buy", SOL(0.2));
    await deliverWebhook([big.signature]);
    const grown = (await positionOf(coin.graduation)).waiting;
    expectPaid(grown, fee + BigInt(big.quote.fees.platform), 2);
    const collected = await runCollector();
    const poolFee = sentBy(collected).find((s) => s.purpose === "pool_fee" && s.subject === subject)!;
    expect(await entriesOf([poolFee.signature])).toEqual([expect.objectContaining({ kind: "pool_fee", amount: grown.toString() })]);
  });
});

describe("the sweep", () => {
  it("moves the operations wallet's SOL above its float to the treasury once it holds more than the threshold", async () => {
    const threshold = BigInt(env().sweepThresholdLamports);
    const float = BigInt(env().sweepFloatLamports);
    // Revenue piles up past the threshold (an airdrop stands in for a busy day).
    const signature = await connection().requestAirdrop(ops(), Number(SOL(4)));
    await connection().confirmTransaction({ signature, ...(await connection().getLatestBlockhash("confirmed")) }, "confirmed");
    const held = await lamportsOf(ops());
    expect(held).toBeGreaterThan(threshold);
    const inTreasury = await lamportsOf(treasury());

    const run = await runCollector();
    const sweeps = sentBy(run).filter((s) => s.purpose === "sweep");
    expect(sweeps).toHaveLength(1);
    // SOL the Budget Table's spending rows have not spent yet stays behind with the float (ADR 0006, ADR 0019): the
    // Burn's and the Flywheel's, and a trader program's once it has had a share.
    const budgets = BudgetsPage.parse(await (await fetch(`${env().apiUrl}/v1/budgets`)).json());
    const reserved = budgets.rows.reduce((sum, r) => sum + BigInt(r.availableLamports ?? "0"), 0n);
    // So does SOL owed to Creators (ADR 0009): what the Creator Forward then paid, and what still waits for its minimum.
    const forwards = await forwarded();
    expect(forwards.every((f) => f.mint === WSOL)).toBe(true);
    const waiting = await pendingForCreators(WSOL_MINT);
    // And so does the SOL that Reward Sales brought in for holders (ADR 0006): theirs, never revenue.
    const pots = await rewardPots();
    const owed = waiting + forwardedIn(forwards, WSOL) + pots;
    const [entry] = await entriesOf([sweeps[0]!.signature]);
    expect(entry).toMatchObject({ kind: "sweep", asset: { mint: WSOL }, amount: (held - float - reserved - owed).toString(), source: ops().toBase58(), destination: treasury().toBase58() });
    expect((await lamportsOf(treasury())) - inTreasury).toBe(held - float - reserved - owed);
    const left = await lamportsOf(ops());
    expect(left).toBe(float + reserved + waiting + pots - (await networkFees([sweeps[0]!, ...forwards].map((s) => s.signature))));
    expect(left - reserved - waiting - pots).toBeLessThan(threshold);
  });

  it("sweeps only a token's revenue, leaving anything else the wallet holds in it", async () => {
    // USDC the operations wallet holds for another reason, such as a Reward Round's payout float.
    const other = usdc(7);
    await mintLocalQuote(connection(), USDC, ops(), other);
    const creator = await fundedWallet();
    const { prepared, signature } = await launch(creator, { quoteMint: USDC.toBase58(), symbol: "KEEP" });
    await deliverWebhook([signature]);
    const trader = await fundedWallet();
    await mintLocalQuote(connection(), USDC, trader.publicKey, usdc(20));
    const bought = await trade(trader, prepared.mint, "buy", usdc(20));
    await deliverWebhook([bought.signature]);
    // The platform's part of the fee: the Creator's half of it is forwarded, never swept.
    const share = BigInt(bought.quote.fees.platform) / 2n;
    const fee = BigInt(bought.quote.fees.platform) - share;
    const inTreasury = await tokensOf(treasury(), USDC);
    const held = await tokensOf(ops(), USDC);

    const run = await runCollector();
    const sweep = sentBy(run).find((s) => s.purpose === "sweep")!;
    expect((await entriesOf([sweep.signature])).map((e) => [e.asset.mint, e.amount])).toEqual([[USDC.toBase58(), fee.toString()]]);
    expect((await tokensOf(treasury(), USDC)) - inTreasury).toBe(fee);
    expect((await forwarded()).find((f) => f.creator === creator.publicKey.toBase58())).toMatchObject({ amount: share.toString(), outcome: "paid" });
    expect(await tokensOf(ops(), USDC)).toBe(held);
  });

  it("leaves the wallet alone below the threshold", async () => {
    await runCollector();
    const run = await runCollector();
    expect(sentBy(run)).toEqual([]);
    expect(run.summary).toMatchObject({ sweep: "nothing to sweep" });
  });
});

describe("the Ledger", () => {
  it("records each collection exactly once, however often and however concurrently the job runs", async () => {
    const { mint, creator } = await launchedCoin();
    const trader = await fundedWallet();
    const t = await trade(trader, mint, "buy", SOL(0.3));
    await deliverWebhook([t.signature]);
    const before = await ledger();

    // A Cron Trigger and a manual run at the same moment: one holds the job's lease, the other steps aside.
    const [scheduled, manual] = await Promise.all([
      fetch(`${env().apiUrl}/__scheduled?cron=${encodeURIComponent(FEE_COLLECTOR_CRON)}`),
      fetch(`${env().apiUrl}/v1/operator/jobs/fee-collector`, { method: "POST", headers: { authorization: `Bearer ${env().operatorToken}` } }),
    ]);
    expect(scheduled.ok).toBe(true);
    expect(manual.ok).toBe(true);
    const [latest, earlier] = (await jobRuns()).runs;
    expect([latest!.status, earlier!.status].sort()).toEqual(["skipped", "succeeded"]);
    await runCollector();
    await runCollector();

    const after = await ledger();
    const added = after.filter((e) => !before.some((b) => b.signature === e.signature && b.index === e.index));
    // The collection, and the Creator's half of it forwarded once.
    expect(added.map((e) => [e.kind, e.amount, e.destination])).toEqual([
      ["creator_forward", (BigInt(t.quote.fees.platform) / 2n).toString(), creator.publicKey.toBase58()],
      ["platform_fee", t.quote.fees.platform, ops().toBase58()],
    ]);
    // No signature and position appears twice.
    expect(new Set(after.map((e) => `${e.signature}.${e.index}`)).size).toBe(after.length);
  });

  it("pages newest first with a cursor, and filters by kind", async () => {
    const all = await ledger();
    expect(all.length).toBeGreaterThan(3);
    const first = LedgerPage.parse(await (await fetch(`${env().apiUrl}/v1/ledger?limit=2`)).json());
    expect(first.entries).toEqual(all.slice(0, 2));
    const second = LedgerPage.parse(await (await fetch(`${env().apiUrl}/v1/ledger?limit=2&before=${first.next}`)).json());
    expect(second.entries).toEqual(all.slice(2, 4));
    expect(await ledger({ kind: "sweep" })).toEqual(all.filter((e) => e.kind === "sweep"));
    expect((await fetch(`${env().apiUrl}/v1/ledger?before=nonsense`)).status).toBe(400);
  });

  it("adds up to the revenue totals, per asset and per day", async () => {
    const [entries, r] = [await ledger(), await revenue()];
    expect(r).toMatchObject({ operationsWallet: ops().toBase58(), treasury: treasury().toBase58(), sweepThresholdLamports: env().sweepThresholdLamports });
    const total = (mint: string, kind: string) => sum(entries.filter((e) => e.asset.mint === mint && e.kind === kind).map((e) => BigInt(e.amount)));
    // Revenue streams only: the sweep moves revenue on, the Creator Forward pays Creators their share, the Burn and Flywheel
    // spend it, and a Reward Sale's proceeds are the holders'.
    const mints = [...new Set(entries.filter((e) => ["platform_fee", "pool_fee", "graduation_surplus"].includes(e.kind)).map((e) => e.asset.mint))];
    expect(r.totals.map((t) => t.asset.mint).sort()).toEqual(mints.sort());
    expect(r.totals[0]!.asset.mint).toBe(WSOL);
    for (const t of r.totals) {
      // What a curve paid is one stream: its trades' Platform Fee, and the surplus its Graduation left.
      const streams = { platformFee: total(t.asset.mint, "platform_fee") + total(t.asset.mint, "graduation_surplus"), poolFee: total(t.asset.mint, "pool_fee") };
      expect(t).toEqual({
        // Each asset's totals are those of the chain it was collected on (#254), the same chain as its entries.
        chain: entries.find((e) => e.asset.mint === t.asset.mint)!.chain,
        asset: expect.objectContaining({ mint: t.asset.mint }),
        platformFee: streams.platformFee.toString(),
        poolFee: streams.poolFee.toString(),
        total: (streams.platformFee + streams.poolFee).toString(),
        swept: total(t.asset.mint, "sweep").toString(),
        // Every way a Creator's share leaves: a forward, a dividend to holders, a buyback (ADR 0011); a buyback's second
        // entry is the coins, which name their own Launch and are no money out.
        creatorForwarded: sum(
          entries
            .filter((e) => e.asset.mint === t.asset.mint && ["creator_forward", "holder_dividend", "creator_burn", "creator_liquidity"].includes(e.kind) && e.launch?.mint !== e.asset.mint)
            .map((e) => BigInt(e.amount)),
        ).toString(),
        creatorPending: expect.stringMatching(/^\d+$/),
        graduationFee: total(t.asset.mint, "graduation_fee").toString(),
      });
    }
    // Everything here happened today, so today's totals are the all-time totals.
    expect(r.days).toHaveLength(1);
    expect(r.days[0]!.day).toBe(new Date().toISOString().slice(0, 10));
    expect(r.days[0]!.assets).toEqual(r.totals.map((t) => ({ chain: t.chain, asset: t.asset, platformFee: t.platformFee, poolFee: t.poolFee, total: t.total })));
  });
});

describe("the operator's view of the job", () => {
  it("is behind the operator token", async () => {
    expect((await jobRuns("wrong")).status).toBe(401);
    expect((await fetch(`${env().apiUrl}/v1/operator/jobs/fee-collector`, { method: "POST" })).status).toBe(401);
  });

  it("lists every run with what it did, and nothing left pending", async () => {
    const { runs, pending } = await jobRuns();
    expect(runs.length).toBeGreaterThan(5);
    // operator.test.ts makes one run fail on purpose (`?fail=simulated`), and the files run in any order; this file
    // makes one fail too, by freezing the operations wallet's account for the unlucky Quote Asset under its claim.
    const simulated = (r: JobRun) => r.status === "failed" && r.error === "failure simulated by the operator";
    const frozen = (r: JobRun) => r.status === "failed" && refusedClaims.some((curve) => r.error?.startsWith(`platform_fee ${curve}: failed`));
    expect(runs.filter((r) => r.job !== "fee-collector" || !(["succeeded", "skipped"].includes(r.status) || simulated(r) || frozen(r)))).toEqual([]);
    expect(pending).toEqual([]);
  });
});
