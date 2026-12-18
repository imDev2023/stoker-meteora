// Reward Launches on Meteora (stoker-meteora #14, ADR 0031): a Token-2022 coin on a DBC config whose transfer fee, 1% to
// 5%, is fixed for good, with the platform's wallet as the one that withdraws what the fee withholds. Through an API
// of this file's own: a Reward Launch at every tax step, trades at the quoted wallet-side amount, the
// Reward Engine's harvest from holders, the curve's vault and the graduated pool's vault in the fewest transactions the
// chain allows, Reward Rounds in the coin and in the Quote Asset, the Reward Burn in the withdrawal's own transaction,
// Graduation into a Compounding pool with what Meteora kept of the raise on record, and what stands guard: a withdrawal
// left in flight, the alert for a tax someone could still change, and a coin launched on our config without our API.
//
// The API reads the chain through a stand-in (`./solana-rpc`), which is how a withdrawal gets lost on its way and a
// mint gets read as someone else's to change; everything else passes through it untouched.
import { writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { ComputeBudgetProgram, Keypair, PublicKey, Transaction, sendAndConfirmTransaction, type VersionedTransaction } from "@solana/web3.js";
import {
  TOKEN_2022_PROGRAM_ID, TOKEN_PROGRAM_ID, createAssociatedTokenAccountIdempotentInstruction, createTransferCheckedInstruction, getAccount,
  getAssociatedTokenAddressSync, getMint, getTransferFeeAmount, getTransferFeeConfig,
} from "@solana/spl-token";
import { WSOL_MINT } from "@launchpad/chain";
import {
  curveCoinReserve, decodeCurve, decodeCurveConfig, decodeGraduatedPool, decodeMeteoraTransaction, graduationStep, launchIx, meteoraPdas, readLaunchConfig,
  type MeteoraGraduation,
} from "@launchpad/chain/meteora";
import {
  CoinRewards, JobRun, LaunchSummary, LedgerPage, OperatorAlertList, PreparedLaunch, REWARD_SALE_MAX_RESERVE_BPS, REWARD_TAX_RATES, RewardRoundDetail, TradeQuote,
  type RewardTaxBps,
} from "@launchpad/contract";
import { freePort } from "@launchpad/stack";
import {
  SOL, confirmOutcome, connection, deliverWebhook, env, fundedWallet, getLaunch, networkFee, prepare, quote, rawTransaction, signAndSend, solOf, tokenBalance, trade,
  trades, uniqueTag, type LaunchForm,
} from "./client";
import { startMeteoraApi, type MeteoraApi } from "./meteora";
import { startSolanaRpcStandIn, type SolanaRpcStandIn } from "./solana-rpc";

const WSOL = WSOL_MINT.toBase58();
const big = (v: { toString(): string }) => BigInt(v.toString());
/** What a Token-2022 transfer of `amount` withholds at `bps`: the rate, rounded up to a whole raw unit. */
const taxOn = (amount: bigint, bps: number) => (amount * BigInt(bps) + 9_999n) / 10_000n;
const share = (amount: bigint, bps: number) => (amount * BigInt(bps)) / 10_000n;

let rpc: SolanaRpcStandIn;
let api: MeteoraApi;
/**
 * The operator's alert webhook, this file's own, and what was posted to it: a run this file fails on purpose raises an
 * alert that is this API's own and nobody else's to count.
 */
let alertSink: Server;
const posted: { alert: { kind: string; subject: string } }[] = [];
beforeAll(async () => {
  rpc = await startSolanaRpcStandIn(env().rpcUrl);
  alertSink = createServer((req, res) => {
    let body = "";
    req.on("data", (d) => (body += d));
    req.on("end", () => {
      posted.push(JSON.parse(body));
      res.writeHead(204).end();
    });
  });
  const port = await freePort();
  await new Promise<void>((resolve) => alertSink.listen(port, "127.0.0.1", resolve));
  api = await startMeteoraApi({ RPC_URL: rpc.url, ALERT_WEBHOOK_URL: `http://127.0.0.1:${port}` });
}, 300_000);
afterAll(async () => {
  await api?.stop();
  await rpc?.stop();
  await new Promise<void>((resolve) => {
    if (!alertSink) return resolve();
    alertSink.close(() => resolve());
    // The API's process may have left a connection open, which must not keep the file from ending.
    alertSink.closeAllConnections();
  });
});

/** A test on this file's API; afterwards the stand-in is a plain proxy again, whatever the test left on it. */
const onMeteora = (name: string, work: () => Promise<void>, timeout = 240_000) =>
  it(name, () =>
    api.on(async () => {
      try {
        await work();
      } finally {
        rpc.beforeSend = null;
        rpc.accounts.clear();
      }
    }), timeout);

const call = (path: string, init?: RequestInit) => fetch(`${env().apiUrl}${path}`, init);
const operator = () => ({ authorization: `Bearer ${env().operatorToken}` });
const operations = () => new PublicKey(env().platform.operationsWallet);

type Summary = {
  collected: { mint: string; amount: string; transactions: string[] }[];
  burned: { mint: string; signature: string; burned: string; kept: string; outcome: string }[];
  burnWaiting: string[];
  liquidityWaiting: { mint: string; reason: string }[];
  sold: { mint: string; signature: string; venue: "curve" | "pool"; coins: string; proceeds: string | null; outcome: string }[];
  unsold: { mint: string; reason: string }[];
  opened: { mint: string; round: string; holders: number; amount: string }[];
  paid: { round: string; payouts: number }[];
  finished: string[];
  settled: { burns: { landed: number; failed: number; expired: number } };
  problems: string[];
};

/** One run of the Reward Engine, as the operator starts one. */
async function engine() {
  const res = await call("/v1/operator/jobs/reward-rounds", { method: "POST", headers: operator() });
  const run = JobRun.parse(await res.json());
  return { status: res.status, error: run.error, summary: run.summary as Summary };
}

/** A run that must succeed; returns what it did. */
async function ran() {
  const run = await engine();
  expect(run.status, JSON.stringify(run)).toBe(200);
  return run.summary;
}

const account = (mint: string, owner: PublicKey) => getAssociatedTokenAddressSync(new PublicKey(mint), owner, true, TOKEN_2022_PROGRAM_ID);
const held = (mint: string, owner: PublicKey) => tokenBalance(account(mint, owner));
/** The tax withheld in one account of a coin, waiting for a harvest. */
const withheldIn = async (address: PublicKey) => getTransferFeeAmount(await getAccount(connection(), address, "confirmed", TOKEN_2022_PROGRAM_ID))?.withheldAmount ?? 0n;
const taxConfig = async (mint: string) => getTransferFeeConfig(await getMint(connection(), new PublicKey(mint), "confirmed", TOKEN_2022_PROGRAM_ID))!;
const supplyOf = async (mint: string) => (await getMint(connection(), new PublicKey(mint), "confirmed", TOKEN_2022_PROGRAM_ID)).supply;
const rewards = async (mint: string) => CoinRewards.parse(await (await call(`/v1/launches/${mint}/rewards`)).json());
const summaryOf = async (mint: string) => LaunchSummary.parse((await getLaunch(mint)).launch);
const round = async (id: string) => RewardRoundDetail.parse(await (await call(`/v1/rewards/rounds/${id}`)).json());
const ledgerOf = async (kind: string, mint: string) =>
  LedgerPage.parse(await (await call(`/v1/ledger?kind=${kind}&limit=100`)).json()).entries.filter((e) => e.launch?.mint === mint).sort((a, b) => a.index - b.index);
const quoted = async (mint: string, side: "buy" | "sell", amount: bigint) => {
  const res = await quote(mint, { side, amount: amount.toString(), slippageBps: "100" });
  if (!res.ok) throw new Error(`quote failed: ${res.status} ${await res.text()}`);
  return TradeQuote.parse(await res.json());
};

async function curveOnChain(pool: PublicKey) {
  const curve = decodeCurve((await connection().getAccountInfo(pool, "confirmed"))!.data);
  const config = decodeCurveConfig((await connection().getAccountInfo(curve.poolState.config, "confirmed"))!.data);
  return { curve, config };
}

type Coin = { mint: string; pool: PublicKey; bps: RewardTaxBps; creator: Keypair; curveVault: PublicKey; prepared: PreparedLaunch };

/** A Reward Launch through the API, launched and indexed. */
async function rewardCoin(bps: RewardTaxBps, form: Partial<LaunchForm> = {}): Promise<Coin> {
  const creator = await fundedWallet(10);
  const res = await prepare({ creator: creator.publicKey.toBase58(), rewardTax: String(bps), ...form });
  if (!res.ok) throw new Error(`prepare failed: ${res.status} ${await res.text()}`);
  const prepared = PreparedLaunch.parse(await res.json());
  const signature = await signAndSend(prepared, creator);
  expect(await (await deliverWebhook([signature])).json()).toMatchObject({ launched: 1 });
  const pool = new PublicKey(prepared.pool);
  return { mint: prepared.mint, pool, bps, creator, curveVault: meteoraPdas.dbc.vault(pool, new PublicKey(prepared.mint)), prepared };
}

/** A trade through the API, indexed, with the quote it was prepared on. */
async function traded(trader: Keypair, mint: string, side: "buy" | "sell", amount: bigint) {
  const done = await trade(trader, mint, side, amount);
  await deliverWebhook([done.signature]);
  return done.quote;
}

/** Sends coins to wallets that hold no SOL, the sender paying for their coin accounts; each arrival withholds the tax. */
async function giveCoins(from: Keypair, mint: string, to: PublicKey[], amount: bigint) {
  const m = new PublicKey(mint);
  const source = account(mint, from.publicKey);
  for (let i = 0; i < to.length; i += 5) {
    const tx = new Transaction().add(ComputeBudgetProgram.setComputeUnitLimit({ units: 400_000 }));
    for (const wallet of to.slice(i, i + 5)) {
      const destination = account(mint, wallet);
      tx.add(
        createAssociatedTokenAccountIdempotentInstruction(from.publicKey, destination, wallet, m, TOKEN_2022_PROGRAM_ID),
        createTransferCheckedInstruction(source, m, destination, from.publicKey, amount, 6, [], TOKEN_2022_PROGRAM_ID),
      );
    }
    await sendAndConfirmTransaction(connection(), tx, [from], { commitment: "confirmed" });
  }
}

/** The accounts a Token-2022 harvest instruction of a transaction names, the mint apart. */
async function harvestedBy(signature: string) {
  const raw = await rawTransaction(signature);
  const keys = [...raw.transaction.message.accountKeys, ...(raw.meta?.loadedAddresses?.writable ?? []), ...(raw.meta?.loadedAddresses?.readonly ?? [])];
  const harvested: string[] = [];
  for (const ix of raw.transaction.message.instructions) {
    if (keys[ix.programIdIndex] !== TOKEN_2022_PROGRAM_ID.toBase58()) continue;
    harvested.push(...ix.accounts.map((a) => keys[a]!));
  }
  return { keys, named: new Set(harvested), failed: raw.meta?.err ?? null };
}

/** The most one Reward Sale may sell on a curve right now: the published share of the coin side of its constant product. */
async function curveSaleCap(pool: PublicKey) {
  const { curve, config } = await curveOnChain(pool);
  return (big(curveCoinReserve({ liquidity: big(config.curve[0]!.liquidity) }, curve.poolState.sqrtPrice)) * BigInt(REWARD_SALE_MAX_RESERVE_BPS)) / 10_000n;
}

/** Buys the curve out and has the graduation watch graduate the coin. */
async function graduate(coin: Coin) {
  const buyer = await fundedWallet(10);
  const buyout = await traded(buyer, coin.mint, "buy", SOL(2));
  expect(buyout.completesCurve).toBe(true);
  await api.watchGraduations();
  const launch = await summaryOf(coin.mint);
  expect(launch.curve.status).toBe("graduated");
  return { buyer, launch, pool: meteoraPdas.damm.pool(new PublicKey(coin.mint), WSOL_MINT) };
}

describe("a Reward Launch on Meteora", () => {
  /** The coin of each tax step, launched by the first test, for the tests after it. */
  const launched = new Map<RewardTaxBps, Coin>();

  it.each(REWARD_TAX_RATES)("launches at %i bps on a config made on first use, and trades at the quote with the step's share withheld", (bps) =>
    api.on(async () => {
      const coin = await rewardCoin(bps);
      launched.set(bps, coin);
      expect(coin.prepared.rewardTax).toEqual({ bps, payout: "coin", burnBps: 0, liquidityBps: 0 });

      // The config: made by the platform's wallet for this step, one for the Quote Asset, the target and the tax.
      const rows = await api.sql<{ config: string; quote_mint: string; graduation_target: string; created_signature: string | null }[]>`
        select config, quote_mint, graduation_target, created_signature from launch_configs where options = ${`tax-${bps}`}`;
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({ quote_mint: WSOL, graduation_target: env().platform.graduationTargetLamports, created_signature: expect.any(String) });
      const config = decodeCurveConfig((await connection().getAccountInfo(new PublicKey(rows[0]!.config), "confirmed"))!.data);
      expect(readLaunchConfig(config)).toEqual({ target: BigInt(env().platform.graduationTargetLamports), options: { taxBps: bps } });
      expect(config.feeClaimer.equals(operations())).toBe(true);
      // A Token-2022 coin whose graduated pool compounds (DBC allows a taxed coin nothing else), adding none of its fee
      // to its own liquidity, so the fee stays claimable in the Quote Asset.
      expect([config.tokenType, config.transferFeeBasisPoints, config.migratedCollectFeeMode, config.migratedCompoundingFeeBps]).toEqual([1, bps, 2, 0]);

      // The coin: Token-2022, the tax at the step on every transfer, nobody able to change it from the launch on, and
      // the platform's wallet the one that withdraws what it withholds.
      expect((await connection().getAccountInfo(new PublicKey(coin.mint), "confirmed"))!.owner.equals(TOKEN_2022_PROGRAM_ID)).toBe(true);
      const tax = await taxConfig(coin.mint);
      expect([tax.newerTransferFee.transferFeeBasisPoints, tax.olderTransferFee.transferFeeBasisPoints]).toEqual([bps, bps]);
      expect(tax.transferFeeConfigAuthority.equals(PublicKey.default)).toBe(true);
      expect(tax.withdrawWithheldAuthority.equals(operations())).toBe(true);
      expect(await summaryOf(coin.mint)).toMatchObject({
        venue: "meteora", config: rows[0]!.config, creatorLock: null, liquidityTax: null, rewardTax: { bps, payout: "coin", burnBps: 0, liquidityBps: 0 },
      });

      // A buy: the wallet receives the quote's amount, and the step's share of what the curve sent is withheld on it.
      const trader = await fundedWallet(10);
      const asked = await quoted(coin.mint, "buy", SOL(0.1));
      const buy = await traded(trader, coin.mint, "buy", SOL(0.1));
      expect(buy).toEqual(asked);
      expect(buy.transferFeeBps).toEqual({ quote: 0, base: bps });
      const received = await held(coin.mint, trader.publicKey);
      expect(received).toBe(BigInt(buy.amountOut));
      const sent = received + BigInt(buy.transferFees.base);
      expect(BigInt(buy.transferFees.base)).toBe(taxOn(sent, bps));
      expect(await withheldIn(account(coin.mint, trader.publicKey))).toBe(taxOn(sent, bps));

      // A sell: the wallet receives the quote's SOL, and the step's share of the coins it sent is withheld on the curve's vault.
      const selling = received / 2n;
      const before = await solOf(trader);
      const sell = await quoted(coin.mint, "sell", selling);
      const sold = await trade(trader, coin.mint, "sell", selling);
      await deliverWebhook([sold.signature]);
      expect(sold.quote).toEqual(sell);
      expect((await solOf(trader)) - before + (await networkFee(sold.signature))).toBe(BigInt(sell.amountOut));
      expect(await held(coin.mint, trader.publicKey)).toBe(received - selling);
      expect(BigInt(sell.transferFees.base)).toBe(taxOn(selling, bps));
      expect(await withheldIn(coin.curveVault)).toBe(taxOn(selling, bps));
    }), 240_000);

  onMeteora("refuses a tax beside a Creator Lock and a rate that is no step, with no config made for either", async () => {
    const creator = (await fundedWallet(1)).publicKey.toBase58();
    const configs = async () => (await api.sql<{ n: number }[]>`select count(*)::int as n from launch_configs`)[0]!.n;
    const before = await configs();
    const locked = await prepare({ creator, rewardTax: "300", lockBps: "1000", lockCliffSeconds: String(7 * 86_400) });
    expect(locked.status).toBe(400);
    expect(((await locked.json()) as { error: string }).error).toMatch(/A coin with a tax can't have a Creator Lock/);
    expect((await prepare({ creator, rewardTax: "250" })).status).toBe(400);
    expect(await configs()).toBe(before);
  });

  onMeteora("records the tax as final from the launch, on the chain's own word", async () => {
    // The every-minute run reads each coin's mint: nobody holds the authority to change its tax, so it is recorded with
    // the launch itself as the transaction that fixed it. Nothing is owed at Graduation.
    await api.watchGraduations();
    for (const coin of launched.values()) {
      const [row] = await api.sql<{ created_signature: string }[]>`select created_signature from launches where mint = ${coin.mint}`;
      expect((await summaryOf(coin.mint)).rewardTax!.locked).toMatchObject({ signature: row!.created_signature });
    }
  });

  onMeteora("harvests the holders' accounts and the curve's vault in one transaction, burns its share there, and pays a round in the coin", async () => {
    // Settle the coins before it first, so this run's figures are this coin's alone to read.
    await ran();
    const coin = await rewardCoin(300, { rewardBurn: "2500" });
    const [bigger, smaller] = [await fundedWallet(10), await fundedWallet(10)];
    await traded(bigger, coin.mint, "buy", SOL(0.1));
    await traded(smaller, coin.mint, "buy", SOL(0.04));
    // A sell leaves its tax on the curve's own vault.
    await traded(smaller, coin.mint, "sell", (await held(coin.mint, smaller.publicKey)) / 4n);
    const places = [account(coin.mint, bigger.publicKey), account(coin.mint, smaller.publicKey), coin.curveVault];
    const waiting = await Promise.all(places.map(withheldIn));
    expect(waiting.every((w) => w > 0n)).toBe(true);
    const withheld = waiting.reduce((a, b) => a + b, 0n);
    expect((await rewards(coin.mint)).waiting).toMatchObject({ inAccounts: withheld.toString(), inMint: "0", collected: "0" });
    const holdings = { bigger: await held(coin.mint, bigger.publicKey), smaller: await held(coin.mint, smaller.publicKey) };
    const supply = await supplyOf(coin.mint);

    const run = await ran();
    const collected = run.collected.find((c) => c.mint === coin.mint)!;
    expect(collected.amount).toBe(withheld.toString());
    // One transaction: the harvest of all three accounts, the withdrawal and the burn.
    expect(collected.transactions).toHaveLength(1);
    const tx = await harvestedBy(collected.transactions[0]!);
    expect(tx.failed).toBeNull();
    for (const place of places) expect(tx.named.has(place.toBase58())).toBe(true);
    // Nothing of that tax is left in the curve's vault (what the holders' accounts hold withheld by now is checked below).
    expect(await withheldIn(coin.curveVault)).toBe(0n);

    // The Reward Burn: a quarter of the harvest, destroyed in that same transaction and on the Ledger under it.
    const burned = share(withheld, 2500);
    expect(run.burned.filter((b) => b.mint === coin.mint)).toEqual([{ mint: coin.mint, signature: collected.transactions[0], burned: burned.toString(), kept: "0", outcome: "landed" }]);
    expect(await supplyOf(coin.mint)).toBe(supply - burned);
    const entries = await ledgerOf("reward_burn", coin.mint);
    expect(entries.map((e) => [e.signature, e.amount, e.source, e.asset.mint])).toEqual([[collected.transactions[0], burned.toString(), operations().toBase58(), coin.mint]]);
    expect((await rewards(coin.mint)).burn).toMatchObject({ bps: 2500, burned: burned.toString() });

    // The rest is the holders': a round in the coin, pro rata, paid in the same run. Nothing of it is on the Ledger.
    const [opened] = run.opened.filter((o) => o.mint === coin.mint);
    expect(run.finished).toContain(opened!.round);
    const paid = await round(opened!.round);
    const pot = withheld - burned;
    expect(paid).toMatchObject({ status: "paid", pot: pot.toString(), eligibleHolders: 2 });
    const total = holdings.bigger + holdings.smaller;
    const owed = (wallet: Keypair, holding: bigint) => ({ wallet: wallet.publicKey.toBase58(), holding: holding.toString(), amount: ((pot * holding) / total).toString(), status: "paid" });
    expect(paid.payouts.map((p) => ({ wallet: p.wallet, holding: p.holding, amount: p.amount, status: p.status }))).toEqual([owed(bigger, holdings.bigger), owed(smaller, holdings.smaller)]);
    // Each wallet holds its share less the tax the payout itself withholds, and that tax is all that is withheld on its
    // account now: everything withheld before the run left with the harvest.
    for (const [wallet, holding] of [[bigger, holdings.bigger], [smaller, holdings.smaller]] as const) {
      const amount = (pot * holding) / total;
      expect((await held(coin.mint, wallet.publicKey)) - holding).toBe(amount - taxOn(amount, 300));
      expect(await withheldIn(account(coin.mint, wallet.publicKey))).toBe(taxOn(amount, 300));
    }
    expect(await ledgerOf("reward_sale", coin.mint)).toEqual([]);
  });

  onMeteora("harvests more accounts than one transaction holds in the fewest that do, the withdrawal and its burn in the last", async () => {
    await ran();
    const coin = await rewardCoin(200, { rewardBurn: "1000" });
    const holder = await fundedWallet(10);
    await traded(holder, coin.mint, "buy", SOL(0.2));
    // Forty wallets receive a coin each: under the rules' minimum holding, so none is paid, and each with tax withheld.
    const wallets = Array.from({ length: 40 }, () => Keypair.generate().publicKey);
    await giveCoins(holder, coin.mint, wallets, 1_000_000n);
    const places = [account(coin.mint, holder.publicKey), ...wallets.map((w) => account(coin.mint, w))];
    const waiting = await Promise.all(places.map(withheldIn));
    expect(waiting.every((w) => w > 0n)).toBe(true);
    const withheld = waiting.reduce((a, b) => a + b, 0n);

    const run = await ran();
    const collected = run.collected.find((c) => c.mint === coin.mint)!;
    expect(collected.amount).toBe(withheld.toString());
    // Forty-one accounts are more than one transaction can name beside the withdrawal, and fewer than two can: two it is.
    expect(collected.transactions).toHaveLength(2);
    const [first, last] = await Promise.all(collected.transactions.map(harvestedBy));
    expect([first!.failed, last!.failed]).toEqual([null, null]);
    // Every account is harvested by exactly one of the two, and the withdrawal's transaction is as full as it gets.
    for (const place of places) expect([first!.named.has(place.toBase58()), last!.named.has(place.toBase58())].filter(Boolean)).toHaveLength(1);
    expect(last!.named.size).toBeGreaterThan(first!.named.size);
    // Nothing is left withheld in any of the forty wallets' accounts; the one holder's holds the tax of the round's
    // own payout to it, the whole pot, and nothing of what was withheld before.
    const burned = share(withheld, 1000);
    expect(await Promise.all(places.map(withheldIn))).toEqual([taxOn(withheld - burned, 200), ...wallets.map(() => 0n)]);
    // A harvest alone runs on the 200,000 compute units a transaction of one instruction gets, and holds some thirty
    // accounts at most: what each account costs here leaves that room several times over.
    const alone = await connection().getTransaction(collected.transactions[0]!, { commitment: "confirmed", maxSupportedTransactionVersion: 0 });
    const each = alone!.meta!.computeUnitsConsumed! / (first!.named.size - 1);
    // `HARVEST_REPORT=<file>` writes what this one took.
    if (process.env.HARVEST_REPORT) writeFileSync(process.env.HARVEST_REPORT, JSON.stringify({ accounts: first!.named.size - 1, computeUnits: alone!.meta!.computeUnitsConsumed }));
    expect(each).toBeLessThan(3_000);
    // The burn rode with the withdrawal: a tenth of all forty-one accounts' tax, in the last transaction.
    expect(run.burned.filter((b) => b.mint === coin.mint)).toEqual([
      { mint: coin.mint, signature: collected.transactions[1], burned: burned.toString(), kept: "0", outcome: "landed" },
    ]);
  }, 300_000);

  describe("with a Quote Asset payout, across its Graduation", () => {
    let coin: Coin;
    let holders: [Keypair, Keypair];
    let pool: PublicKey;

    onMeteora("sells one bounded slice of the tax on the curve, books it on the Ledger and pays the holders in SOL", async () => {
      await ran();
      coin = await rewardCoin(500, { rewardPayout: "quote" });
      expect((await rewards(coin.mint)).payout).toMatchObject({ asset: "quote", symbol: "SOL", decimals: 9 });
      // Two holders buy half the curve between them, so the tax withheld is far more than one slice may sell.
      holders = [await fundedWallet(10), await fundedWallet(10)];
      await traded(holders[0], coin.mint, "buy", SOL(0.35));
      await traded(holders[1], coin.mint, "buy", SOL(0.15));
      const holdings = [await held(coin.mint, holders[0].publicKey), await held(coin.mint, holders[1].publicKey)] as const;
      const cap = await curveSaleCap(coin.pool);
      const sol = [await solOf(holders[0]), await solOf(holders[1])] as const;

      const run = await ran();
      const collected = run.collected.find((c) => c.mint === coin.mint)!;
      expect(collected.transactions).toHaveLength(1);
      expect(BigInt(collected.amount)).toBeGreaterThan(cap);
      // One slice, bounded to the published share of the curve's coin reserve, sold on the curve and landed.
      const [sale, ...more] = run.sold.filter((s) => s.mint === coin.mint);
      expect(more).toEqual([]);
      expect(sale).toMatchObject({ venue: "curve", outcome: "landed", coins: cap.toString() });
      const proceeds = BigInt(sale!.proceeds!);
      expect(proceeds).toBeGreaterThan(0n);
      // The rest of the harvest stays collected, for the next runs' slices.
      expect(await held(coin.mint, operations())).toBe(BigInt(collected.amount) - cap);
      // The sale is a trade of the coin like anyone else's, and on the Ledger as the coins out and the SOL in.
      expect((await trades(coin.mint)).find((t) => t.signature === sale!.signature)).toMatchObject({ side: "sell", venue: "curve", trader: operations().toBase58(), baseAmount: cap.toString(), quoteAmount: sale!.proceeds });
      expect((await ledgerOf("reward_sale", coin.mint)).filter((e) => e.signature === sale!.signature).map((e) => [e.asset.mint === coin.mint ? "coin" : e.asset.symbol, e.amount])).toEqual([
        ["coin", cap.toString()], ["SOL", sale!.proceeds],
      ]);

      // The round opened on what the sale brought in, and paid the two holders in plain SOL, pro rata.
      const [opened] = run.opened.filter((o) => o.mint === coin.mint);
      expect(run.finished).toContain(opened!.round);
      const paid = await round(opened!.round);
      expect(paid).toMatchObject({ status: "paid", pot: proceeds.toString(), eligibleHolders: 2 });
      const total = holdings[0] + holdings[1];
      for (const i of [0, 1] as const) expect((await solOf(holders[i])) - sol[i]).toBe((proceeds * holdings[i]) / total);
    });

    onMeteora("graduates into a Compounding pool, with what Meteora kept of the raise on record as the curve's own account has it", async () => {
      const graduated = await graduate(coin);
      pool = graduated.pool;
      const { curve, config } = await curveOnChain(coin.pool);
      expect(graduationStep(curve)).toBe("done");
      // A taxed coin's leftover pays the tax, so its receiver, the operations wallet, signed for it.
      expect(curve.poolState.isWithdrawLeftover).toBe(1);
      const state = decodeGraduatedPool((await connection().getAccountInfo(pool, "confirmed"))!.data);
      // Compounding, in DAMM v2's own numbering, with none of the fee added to the pool's liquidity.
      expect(state.collectFeeMode).toBe(2);
      expect(state.tokenAMint.toBase58()).toBe(coin.mint);

      // What Meteora kept: the curve's own account books it, and the coin's Graduation carries the same figure.
      const kept = big(curve.poolState.protocolMigrationQuoteFeeAmount);
      const target = big(config.migrationQuoteThreshold);
      expect(graduated.launch.graduation).toMatchObject({ pool: pool.toBase58(), venueKept: kept.toString() });
      // 0.2% of the raise, and the tax rate's share of the rest: the pool's coins pay the coin's own 5% on the way in.
      const flat = share(target, 20);
      expect(kept - flat - share(target - flat, 500)).toBeGreaterThanOrEqual(0n);
      expect(kept - flat - share(target - flat, 500)).toBeLessThan(10n);
      // And it is the part of the raise that never reached the pool.
      const migration = decodeMeteoraTransaction(await rawTransaction(graduated.launch.graduation!.signature)).find((e): e is MeteoraGraduation => e.kind === "meteora_graduated")!;
      expect(target - big(migration.quoteAmount)).toBe(kept);
      expect(await tokenBalance(meteoraPdas.damm.vault(pool, WSOL_MINT))).toBe(target - kept);

      // Trading goes on in the pool at the quote, the tax withheld there too.
      const asked = await quoted(coin.mint, "buy", SOL(0.05));
      expect(asked).toMatchObject({ venue: "pool", transferFeeBps: { quote: 0, base: 500 } });
      const before = await held(coin.mint, graduated.buyer.publicKey);
      const buy = await traded(graduated.buyer, coin.mint, "buy", SOL(0.05));
      expect(buy).toEqual(asked);
      const received = (await held(coin.mint, graduated.buyer.publicKey)) - before;
      expect(received).toBe(BigInt(buy.amountOut));
      expect(BigInt(buy.transferFees.base)).toBe(taxOn(received + BigInt(buy.transferFees.base), 500));
      const selling = received / 2n;
      const sol = await solOf(graduated.buyer);
      const sell = await quoted(coin.mint, "sell", selling);
      const sold = await trade(graduated.buyer, coin.mint, "sell", selling);
      await deliverWebhook([sold.signature]);
      expect(sold.quote).toEqual(sell);
      expect((await solOf(graduated.buyer)) - sol + (await networkFee(sold.signature))).toBe(BigInt(sell.amountOut));
      expect(BigInt(sell.transferFees.base)).toBe(taxOn(selling, 500));
    });

    onMeteora("harvests the pool's vault with the curve's and the holders' in one transaction, and sells the next slice in the pool", async () => {
      const poolVault = meteoraPdas.damm.vault(pool, new PublicKey(coin.mint));
      // The pool's vault holds the tax of the coins Graduation moved in and of the sell since; the curve's, the tax of
      // the engine's own sale on the curve; the holders', the tax of their payouts' company, the buys.
      const places = [poolVault, coin.curveVault];
      const waiting = await Promise.all(places.map(withheldIn));
      expect(waiting.every((w) => w > 0n)).toBe(true);
      const inAccounts = BigInt((await rewards(coin.mint)).waiting.inAccounts);
      expect(inAccounts).toBeGreaterThanOrEqual(waiting[0]! + waiting[1]!);
      const state = decodeGraduatedPool((await connection().getAccountInfo(pool, "confirmed"))!.data);
      const cap = (big(state.tokenAAmount) * BigInt(REWARD_SALE_MAX_RESERVE_BPS)) / 10_000n;
      const sol = await solOf(holders[0]);

      const run = await ran();
      const collected = run.collected.find((c) => c.mint === coin.mint)!;
      expect(collected.amount).toBe(inAccounts.toString());
      expect(collected.transactions).toHaveLength(1);
      const tx = await harvestedBy(collected.transactions[0]!);
      for (const place of places) expect(tx.named.has(place.toBase58())).toBe(true);

      // The slice is bounded by the pool's own coin reserve now, sold in the pool, and booked like the first.
      const [sale] = run.sold.filter((s) => s.mint === coin.mint);
      expect(sale).toMatchObject({ venue: "pool", outcome: "landed", coins: cap.toString() });
      // The curve's vault holds nothing withheld any more, and the pool's only the tax of the sale that followed the
      // harvest in the same run: the coins it sold paid the coin's tax on their way in, for the next harvest.
      expect(await Promise.all(places.map(withheldIn))).toEqual([taxOn(cap, 500), 0n]);
      expect((await trades(coin.mint)).find((t) => t.signature === sale!.signature)).toMatchObject({ side: "sell", venue: "pool", trader: operations().toBase58() });
      expect((await ledgerOf("reward_sale", coin.mint)).filter((e) => e.signature === sale!.signature).map((e) => [e.asset.mint === coin.mint ? "coin" : e.asset.symbol, e.amount])).toEqual([
        ["coin", cap.toString()], ["SOL", sale!.proceeds],
      ]);
      // And a round pays it out in SOL.
      const [opened] = run.opened.filter((o) => o.mint === coin.mint);
      expect(run.finished).toContain(opened!.round);
      expect((await solOf(holders[0])) - sol).toBeGreaterThan(0n);
      // The Reward Liquidity is the locked liquidity additions' slice: a coin that keeps none has nothing waiting on it.
      expect(run.liquidityWaiting.filter((w) => w.mint === coin.mint)).toEqual([]);
    });
  });

  onMeteora("settles a withdrawal a run that died left in flight, and collects nothing of the coin meanwhile", async () => {
    await ran();
    const coin = await rewardCoin(400, { rewardBurn: "5000" });
    const holder = await fundedWallet(10);
    await traded(holder, coin.mint, "buy", SOL(0.1));
    const withheld = await withheldIn(account(coin.mint, holder.publicKey));
    const supply = await supplyOf(coin.mint);

    // The run signs the withdrawal, writes it down, and its provider loses it: the run dies without knowing whether it went out.
    let lost: VersionedTransaction | null = null;
    rpc.beforeSend = async (tx) => {
      if (lost || !tx.message.staticAccountKeys.some((k) => k.toBase58() === coin.mint)) return;
      lost = tx;
      throw new Error("the provider dropped the connection");
    };
    const died = await engine();
    rpc.beforeSend = null;
    expect(died.status, JSON.stringify(died)).toBe(500);
    expect(lost).not.toBeNull();
    const pending = async () => [...(await api.sql<{ signature: string; purpose: string; status: string }[]>`select signature, purpose, status from job_transactions where subject = ${coin.mint}`)];
    const [written] = await pending();
    expect(written).toMatchObject({ purpose: "reward_split", status: "pending" });

    // While it may still land, the coin is left alone: nothing harvested, nothing withdrawn, nothing burned twice.
    const waiting = await ran();
    expect(waiting.burnWaiting).toContain(coin.mint);
    expect(waiting.collected.filter((c) => c.mint === coin.mint)).toEqual([]);
    expect(waiting.opened.filter((o) => o.mint === coin.mint)).toEqual([]);
    expect(await withheldIn(account(coin.mint, holder.publicKey))).toBe(withheld);
    expect(await supplyOf(coin.mint)).toBe(supply);
    expect((await pending())[0]!.status).toBe("pending");

    // It did go out after all, and lands late.
    const conn = connection();
    const { blockhash, lastValidBlockHeight } = await conn.getLatestBlockhash("confirmed");
    const landed = await confirmOutcome(conn, await conn.sendRawTransaction(lost!.serialize(), { skipPreflight: true }), blockhash, lastValidBlockHeight);
    expect(landed.err).toBeNull();
    expect(landed.signature).toBe(written!.signature);
    const burned = share(withheld, 5000);
    expect(await supplyOf(coin.mint)).toBe(supply - burned);

    // The next run finds it landed, books its burn on the Ledger under its own signature, and the coin's turn goes on:
    // the half that was not burned is paid out.
    const next = await ran();
    expect(next.settled.burns.landed).toBeGreaterThanOrEqual(1);
    expect(next.burnWaiting).not.toContain(coin.mint);
    expect((await pending())[0]!.status).toBe("landed");
    expect((await ledgerOf("reward_burn", coin.mint)).map((e) => [e.signature, e.amount])).toEqual([[written!.signature, burned.toString()]]);
    const [opened] = next.opened.filter((o) => o.mint === coin.mint);
    expect(await round(opened!.round)).toMatchObject({ pot: (withheld - burned).toString(), eligibleHolders: 1 });
    // The withdrawal was the lost transaction's alone: the run that settled it withdrew nothing more.
    expect(next.collected.filter((c) => c.mint === coin.mint)).toEqual([]);
  });

  onMeteora("alerts the operator once while a coin's mint names someone who could change its tax, and ends the alert once the chain says nobody can", async () => {
    const coin = await rewardCoin(100);
    // Nothing on a config of ours can make such a coin, so the chain is read as if one had: the mint's transfer fee
    // names a stranger as its authority. The job must take the chain's word, never the config's.
    const stranger = Keypair.generate().publicKey;
    rpc.accounts.set(coin.mint, (data) => withFeeAuthority(data, stranger));
    const alert = async () => {
      const res = await call("/v1/operator/alerts", { headers: operator() });
      return OperatorAlertList.parse(await res.json()).alerts.find((a) => a.kind === "reward_tax_unlocked" && a.subject === coin.mint);
    };

    await api.watchGraduations();
    const raised = await alert();
    expect(raised).toMatchObject({ resolvedAt: null });
    expect(raised!.message).toContain(stranger.toBase58());
    expect(raised!.message).toContain(coin.mint);
    expect((await summaryOf(coin.mint)).rewardTax!.locked).toBeNull();
    // Still so on the next two runs: the one alert stays open, and the operator is told of it once.
    const told = () => posted.filter((p) => p.alert.kind === "reward_tax_unlocked" && p.alert.subject === coin.mint);
    await api.watchGraduations();
    await api.watchGraduations();
    expect(await alert()).toMatchObject({ raisedAt: raised!.raisedAt, resolvedAt: null });
    expect(told()).toHaveLength(1);

    // The chain says nobody can: the tax is recorded as final and the alert's cause is gone.
    rpc.accounts.clear();
    await api.watchGraduations();
    expect((await summaryOf(coin.mint)).rewardTax!.locked).not.toBeNull();
    const over = await alert();
    expect(over!.resolvedAt).not.toBeNull();
    expect(over!.raisedAt).toBe(raised!.raisedAt);
    await api.watchGraduations();
    expect(told()).toHaveLength(1);
  });

  onMeteora("takes a coin launched on our config without our API for a Reward Launch that pays in the coin and burns nothing", async () => {
    await ran();
    // A stranger calls DBC themselves on the 3% config the registry holds: no draft, no choice of ours to read.
    const config = (await api.sql<{ config: string }[]>`select config from launch_configs where options = 'tax-300'`)[0]!.config;
    const stranger = await fundedWallet(10);
    const mint = Keypair.generate();
    const tag = uniqueTag();
    const signature = await sendAndConfirmTransaction(
      connection(),
      new Transaction().add(
        ComputeBudgetProgram.setComputeUnitLimit({ units: 400_000 }),
        launchIx(
          { config: new PublicKey(config), creator: stranger.publicKey, payer: stranger.publicKey, baseMint: mint.publicKey, quoteMint: WSOL_MINT, quoteTokenProgram: TOKEN_PROGRAM_ID, token2022: true },
          { name: `Outside ${tag}`, symbol: `O${tag}`, uri: "https://example.invalid/outside.json" },
        ),
      ),
      [stranger, mint],
      { commitment: "confirmed" },
    );
    expect(await (await deliverWebhook([signature])).json()).toMatchObject({ launched: 1 });
    const coin = mint.publicKey.toBase58();
    expect(await summaryOf(coin)).toMatchObject({
      venue: "meteora", config, creator: stranger.publicKey.toBase58(), earningsDestination: "wallet", liquidityTax: null,
      rewardTax: { bps: 300, payout: "coin", burnBps: 0, liquidityBps: 0 },
    });

    const [first, second] = [await fundedWallet(10), await fundedWallet(10)];
    await traded(first, coin, "buy", SOL(0.1));
    await traded(second, coin, "buy", SOL(0.05));
    const withheld = (await withheldIn(account(coin, first.publicKey))) + (await withheldIn(account(coin, second.publicKey)));
    const holdings = [await held(coin, first.publicKey), await held(coin, second.publicKey)] as const;
    const supply = await supplyOf(coin);

    const run = await ran();
    expect(run.collected.find((c) => c.mint === coin)).toMatchObject({ amount: withheld.toString() });
    // Nothing burned, nothing kept for the pool, nothing sold: the whole harvest is the holders', in the coin.
    expect(run.burned.filter((b) => b.mint === coin)).toEqual([]);
    expect(run.sold.filter((s) => s.mint === coin)).toEqual([]);
    expect(await supplyOf(coin)).toBe(supply);
    expect(await ledgerOf("reward_burn", coin)).toEqual([]);
    const [opened] = run.opened.filter((o) => o.mint === coin);
    const paid = await round(opened!.round);
    expect(paid).toMatchObject({ status: "paid", pot: withheld.toString(), eligibleHolders: 2 });
    const total = holdings[0] + holdings[1];
    for (const [i, wallet] of [first, second].entries()) {
      const amount = (withheld * holdings[i]!) / total;
      expect((await held(coin, wallet.publicKey)) - holdings[i]!).toBe(amount - taxOn(amount, 300));
    }
  });
});

/**
 * A Token-2022 mint's data with another key as the authority over its transfer fee. A mint with extensions is the
 * classic 82 bytes padded to an account's 165, one byte for the account type, then each extension as a two-byte type, a
 * two-byte length and its data; the transfer fee's is type 1 and opens with that authority.
 */
function withFeeAuthority(data: Buffer, authority: PublicKey): Buffer {
  const changed = Buffer.from(data);
  for (let at = 166; at + 4 <= changed.length; ) {
    const [type, length] = [changed.readUInt16LE(at), changed.readUInt16LE(at + 2)];
    if (type === 1) {
      authority.toBuffer().copy(changed, at + 4);
      return changed;
    }
    if (type === 0) break;
    at += 4 + length;
  }
  throw new Error("the mint carries no transfer fee");
}
