// The Fee Collector on Meteora (stoker-meteora #12, ADR 0031): through an API whose launches go to Meteora, the
// platform's revenue is claimed coin by coin, a curve's trading fees while the curve sells, the fees of the one locked
// position after Graduation, and a Graduation's surplus, and every claim is on the Ledger under its coin. Meteora keeps
// a fifth of every trading fee, which never arrives: what the Ledger holds is what the trades paid less that fifth.
// The fee figures the read API states are held to the config, to the pool and to what the programs really took.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { ComputeBudgetProgram, Keypair, PublicKey, Transaction } from "@solana/web3.js";
import { getAssociatedTokenAddressSync } from "@solana/spl-token";
import BN from "bn.js";
import { tradeAccounts, WSOL_MINT } from "@launchpad/chain";
import {
  curveClaimInstructions, curveClaimsWaiting, curveFeeBps, curveSwapIx, decodeCurve, decodeCurveConfig, decodeGraduatedPool, decodeMeteoraTransaction, decodePosition,
  graduatedPoolFeeBps, METEORA_SHARES, positionFeesWaiting, type CurveKeys, type MeteoraGraduation, type MeteoraPoolSwap, type MeteoraTrade,
} from "@launchpad/chain/meteora";
import { TOKEN_PROGRAM_ID } from "@solana/spl-token";
import { LedgerPage, type JobRun, type LedgerEntry, type TradeQuote } from "@launchpad/contract";
import { SOL, confirmOutcome, connection, deliverWebhook, env, fundedWallet, getLaunch, launch, networkFee, platformInfo, rawTransaction, trade } from "./client";
import { neverLanded, startMeteoraApi, type MeteoraApi } from "./meteora";

const WSOL = WSOL_MINT.toBase58();
const big = (v: { toString(): string }) => BigInt(v.toString());
const sum = (xs: bigint[]) => xs.reduce((a, b) => a + b, 0n);

let api: MeteoraApi;
beforeAll(async () => {
  api = await startMeteoraApi();
});
afterAll(async () => {
  await api?.stop();
});

const ops = () => api.operations.publicKey;
const lamportsOf = async (owner: PublicKey) => BigInt(await connection().getBalance(owner, "confirmed"));

type Sent = { purpose: string; subject: string; signature: string; outcome: string; entries: number; error?: string };
type Summary = { settled: { signature: string; outcome: string; entries: number }[]; sent: Sent[]; leftToGrow: number; positionsLeftForLater: number; sweep: string; problems: string[] };
const summaryOf = (run: JobRun) => run.summary as Summary;

/** Runs this API's Fee Collector once and answers its summary; the run must have succeeded. */
async function collect() {
  const run = await api.job("fee-collector");
  if (run.status !== "succeeded") throw new Error(`the Fee Collector failed: ${JSON.stringify(run)}`);
  return summaryOf(run);
}

/** Every entry of this API's Ledger, oldest first. */
async function ledger(): Promise<LedgerEntry[]> {
  const entries: LedgerEntry[] = [];
  for (let before: string | null = ""; before !== null; ) {
    const page: LedgerPage = LedgerPage.parse(await (await fetch(`${env().apiUrl}/v1/ledger?limit=100${before ? `&before=${before}` : ""}`)).json());
    entries.push(...page.entries);
    before = page.next;
  }
  return entries.reverse();
}
const entriesOf = async (signature: string) => (await ledger()).filter((e) => e.signature === signature);

async function curveOnChain(pool: PublicKey) {
  const curve = decodeCurve((await connection().getAccountInfo(pool, "confirmed"))!.data);
  const config = decodeCurveConfig((await connection().getAccountInfo(curve.poolState.config, "confirmed"))!.data);
  return { curve, config };
}

/** A standard coin paired with SOL, launched through the API and indexed. */
async function coin(firstBuy?: bigint) {
  const creator = await fundedWallet(10);
  const { prepared, signature } = await launch(creator, firstBuy ? { firstBuy: firstBuy.toString() } : {});
  await deliverWebhook([signature]);
  return { mint: prepared.mint, curve: new PublicKey(prepared.pool), creator, firstBuy: prepared.firstBuy, launched: signature };
}

/** A trade through the API, indexed; what it paid in fees is the quote's, which the tracer's file holds to the chain. */
async function traded(trader: Keypair, mint: string, side: "buy" | "sell", amount: bigint) {
  const done = await trade(trader, mint, side, amount);
  await deliverWebhook([done.signature]);
  return done;
}
const platformFee = (q: Pick<TradeQuote, "fees">) => BigInt(q.fees.platform);
const venueFee = (q: Pick<TradeQuote, "fees">) => BigInt(q.fees.raydium);

/** Buys a coin's curve out through the API and has the graduation watch graduate it; answers the coin's DAMM v2 pool. */
async function graduate(mint: string, buyer: Keypair) {
  const buyout = await traded(buyer, mint, "buy", SOL(3));
  expect(buyout.quote.completesCurve).toBe(true);
  await api.watchGraduations();
  const l = (await getLaunch(mint)).launch!;
  expect(l.curve.status).toBe("graduated");
  return { buyout, pool: new PublicKey(l.graduation!.pool), graduation: l.graduation!.signature };
}

const keysOf = (c: { mint: string; curve: PublicKey }, config: PublicKey): CurveKeys => ({
  pool: c.curve, config, baseMint: new PublicKey(c.mint), quoteMint: WSOL_MINT, baseTokenProgram: TOKEN_PROGRAM_ID, quoteTokenProgram: TOKEN_PROGRAM_ID,
});

/** Signs a transaction as this API's operations wallet does and waits for it to land. */
async function sendAsOperations(instructions: Parameters<Transaction["add"]>) {
  const { blockhash, lastValidBlockHeight } = await connection().getLatestBlockhash("confirmed");
  const tx = new Transaction({ feePayer: ops(), blockhash, lastValidBlockHeight }).add(...instructions);
  tx.sign(api.operations);
  const signature = await connection().sendRawTransaction(tx.serialize());
  await connection().confirmTransaction({ signature, blockhash, lastValidBlockHeight }, "confirmed");
  return { signature, lastValidBlockHeight };
}

/** A curve's claim, built and sent as the Fee Collector does it, but by hand: what a run sends just before it dies. */
async function claimByHand(c: { mint: string; curve: PublicKey }) {
  const { curve, config } = await curveOnChain(c.curve);
  const waiting = curveClaimsWaiting(curve, config);
  const sent = await sendAsOperations(await curveClaimInstructions(connection(), keysOf(c, curve.poolState.config), { feeClaimer: ops(), fees: waiting.fees, surplus: !waiting.surplus.isZero() }));
  return { ...sent, amount: big(waiting.fees.quote) + big(waiting.surplus) };
}

/** A transaction of the Fee Collector as a run writes it down before sending it: still pending, for the next run to settle. */
const writtenDown = (t: { signature: string; lastValidBlockHeight: number }, subject: string) =>
  api.sql`insert into job_transactions (signature, job, purpose, subject, last_valid_block_height) values (${t.signature}, 'fee-collector', 'platform_fee', ${subject}, ${t.lastValidBlockHeight})`;

/**
 * A buy sent straight to DBC in exact-in mode, as no client of ours sends one (the API's buys are partial fills, which
 * stop at the Graduation Target). Answers how the chain ended it.
 */
async function exactInBuy(buyer: Keypair, c: { mint: string; curve: PublicKey }, amount: bigint) {
  const { curve } = await curveOnChain(c.curve);
  const keys = keysOf(c, curve.poolState.config);
  const amountIn = new BN(amount.toString());
  const accounts = await tradeAccounts(connection(), { ...keys, trader: buyer.publicKey, side: "buy", amountIn });
  const swap = curveSwapIx(keys, { trader: buyer.publicKey, inputTokenAccount: accounts.quote, outputTokenAccount: accounts.base, side: "buy", amountIn, minimumAmountOut: new BN(1) });
  // `swap2`'s last argument is its mode, and 0 is exact-in.
  swap.data[swap.data.length - 1] = 0;
  const conn = connection();
  const { blockhash, lastValidBlockHeight } = await conn.getLatestBlockhash("confirmed");
  const tx = new Transaction({ feePayer: buyer.publicKey, blockhash, lastValidBlockHeight }).add(ComputeBudgetProgram.setComputeUnitLimit({ units: 300_000 }), ...accounts.setup, swap, ...accounts.cleanup);
  tx.sign(buyer);
  return confirmOutcome(conn, await conn.sendRawTransaction(tx.serialize(), { skipPreflight: true }), blockhash, lastValidBlockHeight);
}

describe("the fee model the read API states for Meteora", () => {
  it("is the config's and the program's own: what a trader pays, Meteora's fifth, what the platform collects, and what Meteora keeps at a Graduation", () =>
    api.on(async () => {
      const c = await coin(SOL(0.05));
      const { config } = await curveOnChain(c.curve);
      const p = await platformInfo();
      const curve = curveFeeBps(config.poolFees.baseFee.cliffFeeNumerator);
      const pool = graduatedPoolFeeBps(config.migratedPoolFeeBps);
      expect(p.feeModel).toEqual({
        venue: "meteora",
        curve: { traderBps: curve.total, venueBps: curve.venue, platformBps: curve.platform, creatorBps: config.creatorTradingFeePercentage },
        pool: { traderBps: pool.total, venueBps: pool.venue, platformBps: pool.platform },
        referral: { bps: curve.referral, paidBy: "venue" },
        venueKeeps: {
          feeShareBps: METEORA_SHARES.feeShareBps, graduationLiquidityBps: METEORA_SHARES.graduatedLiquidityBps, graduationSurplusShareBps: METEORA_SHARES.surplusShareBps,
          taxedRaiseShare: true,
        },
      });
      // Meteora's part is a fifth of each fee, and the platform collects the rest: the figures add up to what a trader pays.
      expect(p.feeModel.curve.venueBps * 10_000).toBe(p.feeModel.curve.traderBps * p.feeModel.venueKeeps.feeShareBps!);
      expect(p.feeModel.curve.platformBps + p.feeModel.curve.venueBps).toBe(p.feeModel.curve.traderBps);
      expect(p.feeModel.pool.platformBps + p.feeModel.pool.venueBps).toBe(p.feeModel.pool.traderBps);
      // The older names carry the same figures, and the Creator's first-tier half is half of what the platform collects.
      expect(p).toMatchObject({ platformFeeBps: curve.platform, creatorFeeBps: 0, poolCreatorFeeBps: pool.platform, poolCreatorFeeShareBps: 0, referralShareBps: curve.referral });
      expect(p.raydiumFee).toEqual({ curveBps: curve.venue, poolBps: pool.venue, poolLpShareBps: 0 });
      expect(p.creatorForward).toMatchObject({ curveBps: curve.platform / 2, poolBps: pool.platform / 2 });
      // The curve's program, as the read API names it for anyone checking the site against the chain (stoker-meteora
      // #18), is the one that owns this coin's curve.
      expect(p.venuePrograms.curve).toBe((await connection().getAccountInfo(c.curve, "confirmed"))!.owner.toBase58());

      // What the program really took of the First Buy: the fee the config names, a fifth of it Meteora's.
      const [first] = decodeMeteoraTransaction(await rawTransaction(c.launched)).filter((e): e is MeteoraTrade => e.kind === "meteora_trade");
      const paid = big(first!.fees.trading) + big(first!.fees.protocol);
      expect(paid).toBe((SOL(0.05) * BigInt(curve.total)) / 10_000n);
      expect(big(first!.fees.protocol)).toBe((paid * BigInt(METEORA_SHARES.feeShareBps)) / 10_000n);
      expect(big(first!.fees.trading)).toBe(BigInt(c.firstBuy!.fees.platform));
    }), 180_000);

  it("charges a trader 1.25% of a curve buy, as on LaunchLab, and leaves the platform 1.00% of it to claim (the owner's verdict, #84)", () =>
    api.on(async () => {
      const c = await coin();
      const buyer = await fundedWallet(5);
      const amount = SOL(0.4);
      const done = await traded(buyer, c.mint, "buy", amount);
      // Read from the curve's own account after the buy, with no figure of ours in between: what stayed out of the
      // reserve is the fee the trader was charged, and the fee claimer's part of it is what the platform can claim.
      const { curve, config } = await curveOnChain(c.curve);
      const charged = amount - big(curve.poolState.quoteReserve);
      expect(charged).toBe((amount * 125n) / 10_000n);
      expect(big(curveClaimsWaiting(curve, config).fees.quote)).toBe((amount * 100n) / 10_000n);
      expect(big(curve.poolState.protocolQuoteFee)).toBe((amount * 25n) / 10_000n);
      expect(done.quote.feeBps).toEqual({ raydium: 25, platform: 100, creator: 0 });
      // And as the read API states it for everyone (`/fees` draws these).
      expect((await platformInfo()).feeModel.curve).toEqual({ traderBps: 125, venueBps: 25, platformBps: 100, creatorBps: 0 });
    }), 180_000);
});

describe("the Fee Collector on Meteora", () => {
  // One coin's fees through its life, in order: each test starts where the one before left it.
  const life = { mint: "", curve: new PublicKey(WSOL), pool: new PublicKey(WSOL), graduation: "", curveFees: 0n, poolFees: 0n, trades: [] as Pick<TradeQuote, "fees">[] };
  let trader: Keypair;

  it("claims a curve's trading fees from the coin's own curve: on the Ledger under the coin, in plain SOL, four fifths of what its trades paid", () =>
    api.on(async () => {
      const c = await coin();
      trader = await fundedWallet(20);
      const buy = await traded(trader, c.mint, "buy", SOL(0.5));
      const sell = await traded(trader, c.mint, "sell", BigInt(buy.quote.amountOut) / 2n);
      const fees = platformFee(buy.quote) + platformFee(sell.quote);
      const { curve, config } = await curveOnChain(c.curve);
      expect(big(curveClaimsWaiting(curve, config).fees.quote)).toBe(fees);

      const before = await lamportsOf(ops());
      const run = await collect();
      const claim = run.sent.find((s) => s.subject === c.curve.toBase58())!;
      expect(claim).toMatchObject({ purpose: "platform_fee", outcome: "landed", entries: 1 });
      const [entry] = await entriesOf(claim.signature);
      expect(entry).toMatchObject({
        kind: "platform_fee", amount: fees.toString(), source: c.curve.toBase58(), destination: ops().toBase58(), asset: { mint: WSOL },
        launch: { mint: c.mint },
      });
      // The curve holds nothing more for the platform, and Meteora's fifth is still there for Meteora to claim.
      const after = await curveOnChain(c.curve);
      expect(big(after.curve.poolState.partnerQuoteFee)).toBe(0n);
      expect(big(after.curve.poolState.protocolQuoteFee)).toBe(venueFee(buy.quote) + venueFee(sell.quote));
      // The fees arrived as plain SOL, and the claim left the wallet no account: neither for wrapped SOL nor for the coin.
      // (The run claimed every coin of this database that had fees waiting, and swept what the wallet held above its float.)
      const moved = async (which: (s: Sent) => boolean) => sum(await Promise.all(run.sent.filter(which).map(async (s) => sum((await entriesOf(s.signature)).map((e) => BigInt(e.amount))))));
      const [claimed, swept] = [await moved((s) => s.purpose !== "sweep"), await moved((s) => s.purpose === "sweep")];
      expect(claimed).toBeGreaterThanOrEqual(fees);
      const networkFees = sum(await Promise.all(run.sent.map((s) => networkFee(s.signature))));
      expect((await lamportsOf(ops())) - before).toBe(claimed - swept - networkFees);
      expect(await connection().getAccountInfo(getAssociatedTokenAddressSync(WSOL_MINT, ops(), true), "confirmed")).toBeNull();
      expect(await connection().getAccountInfo(getAssociatedTokenAddressSync(new PublicKey(c.mint), ops(), true), "confirmed")).toBeNull();

      // A second run finds nothing to claim: what the index knows was paid has been claimed.
      const again = await collect();
      expect(again.sent.filter((s) => s.purpose !== "sweep")).toEqual([]);
      Object.assign(life, { mint: c.mint, curve: c.curve, curveFees: fees, trades: [buy.quote, sell.quote] });
    }), 180_000);

  it("claims the last of the curve's fees and the locked position's fees after Graduation, and the Ledger sums to what the trades paid less Meteora's fifth", () =>
    api.on(async () => {
      const { buyout, pool, graduation } = await graduate(life.mint, trader);
      const poolBuy = await traded(trader, life.mint, "buy", SOL(0.4));
      const poolSell = await traded(trader, life.mint, "sell", BigInt(poolBuy.quote.amountOut) / 2n);
      const traderPaid = platformFee(poolBuy.quote) + platformFee(poolSell.quote);
      // The whole liquidity is the platform's one locked position, so what the pool's positions can claim is all its
      // own: what the two trades paid them, less the raw unit a trade the pool's fee counter rounds away.
      const made = decodeMeteoraTransaction(await rawTransaction(graduation)).find((e): e is MeteoraGraduation => e.kind === "meteora_graduated")!;
      const poolAccount = (await connection().getAccountInfo(pool, "confirmed"))!;
      // The pool's program, as the read API names it, is the one that owns the pool this coin graduated into.
      expect((await platformInfo()).venuePrograms.pool).toBe(poolAccount.owner.toBase58());
      const state = decodeGraduatedPool(poolAccount.data);
      const position = decodePosition((await connection().getAccountInfo(made.position, "confirmed"))!.data);
      const poolFees = big(positionFeesWaiting(state, position).quote);
      expect(traderPaid - poolFees).toBeGreaterThanOrEqual(0n);
      expect(traderPaid - poolFees).toBeLessThanOrEqual(2n);
      expect(big(positionFeesWaiting(state, position).base)).toBe(0n);

      const run = await collect();
      const curveClaim = run.sent.find((s) => s.subject === life.curve.toBase58())!;
      const positionClaim = run.sent.find((s) => s.subject === made.positionNftMint.toBase58())!;
      expect(curveClaim).toMatchObject({ purpose: "platform_fee", outcome: "landed", entries: 1 });
      expect(positionClaim).toMatchObject({ purpose: "pool_fee", outcome: "landed", entries: 1 });
      expect((await entriesOf(curveClaim.signature))[0]).toMatchObject({ kind: "platform_fee", amount: platformFee(buyout.quote).toString(), source: life.curve.toBase58(), launch: { mint: life.mint } });
      expect((await entriesOf(positionClaim.signature))[0]).toMatchObject({
        kind: "pool_fee", amount: poolFees.toString(), source: pool.toBase58(), destination: ops().toBase58(), asset: { mint: WSOL }, launch: { mint: life.mint },
      });
      Object.assign(life, { pool, graduation, curveFees: life.curveFees + platformFee(buyout.quote), poolFees, trades: [...life.trades, buyout.quote, poolBuy.quote, poolSell.quote] });

      // The coin's revenue on the Ledger: every fee its trades paid, less the fifth of each that is Meteora's. (Its
      // Graduation Fee is on the Ledger too, withheld from its Creator's share: no money of its own, and not counted.)
      const mine = (await ledger()).filter((e) => e.launch?.mint === life.mint && ["platform_fee", "pool_fee", "graduation_surplus"].includes(e.kind));
      expect(mine.map((e) => e.kind).sort()).toEqual(["platform_fee", "platform_fee", "pool_fee"]);
      const collected = sum(mine.map((e) => BigInt(e.amount)));
      expect(collected).toBe(life.curveFees + life.poolFees);
      // Meteora's fifth is rounded down on each trade by itself, so the odd raw unit is the platform's, trade by trade.
      const paid = (q: Pick<TradeQuote, "fees">) => platformFee(q) + venueFee(q);
      expect(life.trades).toHaveLength(5);
      for (const q of life.trades) expect(venueFee(q)).toBe((paid(q) * BigInt(METEORA_SHARES.feeShareBps)) / 10_000n);
      // And the Ledger holds the rest to the raw unit, but for what the pool's own counter rounded away (two at most, above).
      const roundedAway = traderPaid - poolFees;
      expect(collected).toBe(sum(life.trades.map(paid)) - sum(life.trades.map(venueFee)) - roundedAway);
      // What the pool really took of a trade is what the quote said: a fifth of the fee Meteora's, the rest the position's.
      const swap = decodeMeteoraTransaction(await rawTransaction(poolBuy.signature)).find((e): e is MeteoraPoolSwap => e.kind === "meteora_pool_swap")!;
      expect(big(swap.fees.claiming)).toBe(platformFee(poolBuy.quote));
      expect(big(swap.fees.protocol)).toBe(venueFee(poolBuy.quote));
      expect(state.poolFees.protocolFeePercent * 100).toBe(METEORA_SHARES.feeShareBps);
    }), 240_000);

  it("finds no surplus to speak of on a config of ours: DBC refuses a buy that would take a curve past its target, and what rounding leaves is claimed with the curve's last fees", () =>
    api.on(async () => {
      const c = await coin();
      const buyer = await fundedWallet(20);
      const { config } = await curveOnChain(c.curve);
      const target = big(config.migrationQuoteThreshold);
      // An exact-in buy for more than the curve has left to raise: the curve ends at the Graduation price, and DBC
      // refuses it (`InsufficientLiquidity`, 6033) where a partial fill would have stopped at the target.
      const refused = await exactInBuy(buyer, c, (target * 110n) / 100n);
      expect(refused.err).toMatchObject({ InstructionError: [expect.any(Number), { Custom: 6033 }] });
      expect(big((await curveOnChain(c.curve)).curve.poolState.quoteReserve)).toBe(0n);

      const { buyout } = await graduate(c.mint, buyer);
      const { curve } = await curveOnChain(c.curve);
      const raisedAbove = big(curve.poolState.quoteReserve) - target;
      expect(raisedAbove).toBeGreaterThanOrEqual(0n);
      expect(raisedAbove).toBeLessThanOrEqual(2n);
      // Meteora keeps its part of a surplus as it does of a fee; the Creator Fee on chain is 0, so the rest is the platform's.
      const surplus = big(curveClaimsWaiting(curve, config).surplus);
      expect(surplus).toBe(raisedAbove - (raisedAbove * BigInt(METEORA_SHARES.surplusShareBps) + 9_999n) / 10_000n);

      const run = await collect();
      const claim = run.sent.find((s) => s.subject === c.curve.toBase58())!;
      expect(claim).toMatchObject({ purpose: "platform_fee", outcome: "landed" });
      // The curve's fees, and under its own kind the surplus when rounding left one: never a fee, never a Creator's.
      expect((await entriesOf(claim.signature)).map((e) => [e.kind, e.amount, e.launch?.mint])).toEqual([
        ["platform_fee", platformFee(buyout.quote).toString(), c.mint],
        ...(surplus > 0n ? [["graduation_surplus", surplus.toString(), c.mint]] : []),
      ]);
      expect((await curveOnChain(c.curve)).curve.poolState.isPartnerWithdrawSurplus).toBe(surplus > 0n ? 1 : 0);
      expect((await collect()).sent.filter((s) => s.subject === c.curve.toBase58())).toEqual([]);
    }), 240_000);

  it("settles a claim a run that died left pending, landed and on the Ledger once, and one whose transaction never landed as expired, then claimed again", () =>
    api.on(async () => {
      const [landed, lost] = [await coin(SOL(0.06)), await coin(SOL(0.07))];
      // The first coin's claim landed and the run died before recording it.
      const byHand = await claimByHand(landed);
      expect(byHand.amount).toBe(BigInt(landed.firstBuy!.fees.platform));
      await writtenDown(byHand, landed.curve.toBase58());
      // The second coin's was written down and never reached the chain: its blockhash is long past.
      const never = neverLanded();
      await writtenDown(never, lost.curve.toBase58());

      const run = await collect();
      expect(run.settled).toEqual(expect.arrayContaining([
        { signature: byHand.signature, outcome: "landed", entries: 1 },
        { signature: never.signature, outcome: "expired", entries: 0 },
      ]));
      expect(await entriesOf(byHand.signature)).toMatchObject([{ kind: "platform_fee", amount: byHand.amount.toString(), launch: { mint: landed.mint } }]);
      // Nothing more was sent for the landed one, and the expired one's fees were claimed by this same run.
      expect(run.sent.filter((s) => s.subject === landed.curve.toBase58())).toEqual([]);
      const again = run.sent.find((s) => s.subject === lost.curve.toBase58())!;
      expect(again).toMatchObject({ purpose: "platform_fee", outcome: "landed", entries: 1 });
      expect(await entriesOf(again.signature)).toMatchObject([{ amount: lost.firstBuy!.fees.platform, launch: { mint: lost.mint } }]);
      const rows = await api.sql<{ signature: string; status: string }[]>`select signature, status from job_transactions where signature in ${api.sql([byHand.signature, never.signature])}`;
      expect([...rows].sort((a, b) => a.status.localeCompare(b.status))).toEqual([{ signature: never.signature, status: "expired" }, { signature: byHand.signature, status: "landed" }]);
    }), 240_000);

  it("takes the largest claims first when there are more than one run sends, leaves the rest for the next run, and never reads the chain for fees too small to claim", () =>
    api.on(async () => {
      // One run sends 25 claims of a kind (`CLAIMS_PER_RUN`): 26 coins with fees worth claiming, one of them the smallest, and one with too little.
      const firstBuys = [SOL(0.02), ...Array.from({ length: 25 }, (_, i) => SOL(0.05) + BigInt(i) * 1_000_000n), SOL(0.005)];
      const coins: Awaited<ReturnType<typeof coin>>[] = [];
      for (let i = 0; i < firstBuys.length; i += 9) coins.push(...(await Promise.all(firstBuys.slice(i, i + 9).map((amount) => coin(amount)))));
      const [smallest, tooSmall] = [coins[0]!, coins.at(-1)!];
      expect(BigInt(tooSmall.firstBuy!.fees.platform)).toBeLessThan(BigInt(env().collectMinLamports));
      expect(BigInt(smallest.firstBuy!.fees.platform)).toBeGreaterThanOrEqual(BigInt(env().collectMinLamports));

      const first = await collect();
      const claimed = (run: Summary) => run.sent.filter((s) => s.purpose === "platform_fee").map((s) => s.subject);
      expect(claimed(first).sort()).toEqual(coins.slice(1, 26).map((c) => c.curve.toBase58()).sort());
      expect(first.positionsLeftForLater).toBe(1);
      expect(first.leftToGrow).toBe(1);

      const second = await collect();
      expect(claimed(second)).toEqual([smallest.curve.toBase58()]);
      expect(second).toMatchObject({ positionsLeftForLater: 0, leftToGrow: 1 });
      // The coin with too little keeps its fee in its curve, to grow with its next trades.
      expect(big((await curveOnChain(tooSmall.curve)).curve.poolState.partnerQuoteFee)).toBe(BigInt(tooSmall.firstBuy!.fees.platform));
      expect((await ledger()).filter((e) => e.launch?.mint === tooSmall.mint)).toEqual([]);
    }), 420_000);
});
