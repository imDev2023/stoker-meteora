// What the Reward Engine promises when something goes wrong (stoker-meteora #52, from the findings #43): a payout
// transaction that fails on chain is paid later and once, two rounds never share one payout transaction, a round that
// stays unpaid for an hour is an operator alert until it moves, a Reward Sale that fails, expires or meets a paused
// pool sells nothing, and a run makes 25 Holding Checks at most, the coins left for later first in the next.
//
// On a stack of its own: the runs here fail on purpose, change rows of the database as a run that died leaves them, and
// launch dozens of coins that are checked again every Holding Day, none of which another file should meet. A second API
// on that stack reads the chain through a stand-in (`./solana-rpc`), which is how a payout or a sale gets to fail on
// chain, the market to move under a sale, a pool to read as paused and two transactions to be signed on one blockhash.
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import postgres from "postgres";
import { Connection, PublicKey, Transaction, sendAndConfirmTransaction, type Keypair } from "@solana/web3.js";
import { AuthorityType, TOKEN_2022_PROGRAM_ID, TOKEN_PROGRAM_ID, createSetAuthorityInstruction, getAssociatedTokenAddressSync } from "@solana/spl-token";
import { loadCurve, loadPool } from "@launchpad/chain";
import {
  CoinRewards, JobRun, LedgerPage, OperatorAlertList, PreparedLaunch, REWARD_SALE_MAX_RESERVE_BPS, RewardRoundDetail, WalletRewards,
} from "@launchpad/contract";
import { LOCAL_QUOTES, migrateCurve, mintLocalQuote } from "@launchpad/localnet";
import { startStack } from "@launchpad/stack";
import { connection, deliverWebhook, env, fundedWallet, launch, onStack, prepare, quote, signAndSend, tokenBalance, trade, trades, type LaunchForm } from "./client";
import { startApiBehind, startSolanaRpcStandIn, type SolanaRpcStandIn } from "./solana-rpc";

const USDC = LOCAL_QUOTES.USDC;
/** Coins checked in one run of the Reward Engine, as ADR 0022 and the Holding Weight's record publish it. */
const HOLDING_CHECKS_A_RUN = 25;
/** A CPMM pool's status byte: after the account's 8-byte tag, ten addresses and the authority's bump. Bit 2 switches swaps off. */
const POOL_STATUS_OFFSET = 8 + 10 * 32 + 1;
const POOL_SWAPS_OFF = 1 << 2;

type Summary = {
  holdingChecks: { day: number; checked: { mint: string }[]; leftForLater: number };
  collected: { mint: string; amount: string }[];
  sold: { mint: string; signature: string; venue: "curve" | "pool"; coins: string; proceeds: string | null; outcome: string }[];
  unsold: { mint: string; reason: string }[];
  opened: { mint: string; round: string; holders: number; amount: string }[];
  paid: { round: string; payouts: number }[];
  finished: string[];
  settled: { landed: number; expired: number; sales: { landed: number; failed: number; expired: number } };
  problems: string[];
};

let own: Awaited<ReturnType<typeof startStack>>;
let rpc: SolanaRpcStandIn;
/** The stack's second API, whose chain is the stand-in's. */
let faulty: Awaited<ReturnType<typeof startApiBehind>>;
let db: postgres.Sql;

beforeAll(async () => {
  // Solana alone: nothing here touches an EVM chain, so the stack forks none.
  const evm = process.env.STACK_EVM;
  process.env.STACK_EVM = "off";
  try {
    // A Holding Day of ten seconds, as on the suite's own stack, so the last test sees coins fall due again.
    own = await startStack({ holdingDaySeconds: 10 });
  } finally {
    if (evm === undefined) delete process.env.STACK_EVM;
    else process.env.STACK_EVM = evm;
  }
  rpc = await startSolanaRpcStandIn(own.env.rpcUrl);
  faulty = await startApiBehind(rpc, own.env);
  db = postgres(own.env.databaseUrl, { max: 1, onnotice: () => {} });
}, 400_000);

afterAll(async () => {
  await db?.end();
  await faulty?.stop();
  await rpc?.stop();
  await own?.stop();
}, 120_000);

/** USDC accounts a test has handed to a stranger and not handed back yet (`handOver`). */
const handedOver: { account: PublicKey; holder: Keypair; stranger: Keypair }[] = [];

/**
 * A test on this file's own stack: every helper of `./client` acts on it. Afterwards the stand-in is a plain proxy
 * again, and an account a failed test left with a stranger is its holder's again, so that test alone fails: a payout
 * that cannot land fails every later run of the engine.
 */
const mine = (name: string, work: () => Promise<void>, timeout = 240_000) =>
  test(name, () =>
    onStack(own.env, async () => {
      try {
        await work();
      } finally {
        rpc.skipPreflight = false;
        rpc.beforeSend = null;
        rpc.pinBlockhash(false);
        rpc.accounts.clear();
        for (const h of handedOver.splice(0)) await handBack(h).catch(() => undefined);
      }
    }), timeout);

const api = (path: string, init?: RequestInit) => fetch(`${env().apiUrl}${path}`, init);
const operator = () => ({ authorization: `Bearer ${env().operatorToken}` });

/** One run of the Reward Engine, as the operator starts one: on the stack's API, or on the one behind the stand-in. */
async function engine(opts: { behindStandIn?: boolean; maxPayouts?: number } = {}) {
  const url = opts.behindStandIn ? faulty.url : env().apiUrl;
  const res = await fetch(`${url}/v1/operator/jobs/reward-rounds${opts.maxPayouts ? `?maxPayouts=${opts.maxPayouts}` : ""}`, { method: "POST", headers: operator() });
  const run = JobRun.parse(await res.json());
  return { status: res.status, error: run.error, summary: run.summary as Summary };
}

/** A run that must succeed; returns what it did. */
async function ran(opts: Parameters<typeof engine>[0] = {}) {
  const run = await engine(opts);
  expect(run.status, JSON.stringify(run)).toBe(200);
  return run.summary;
}

async function job(name: "fee-collector" | "creator-forward") {
  const res = await api(`/v1/operator/jobs/${name}`, { method: "POST", headers: operator() });
  expect(res.status, await res.clone().text()).toBe(200);
}

type Coin = { creator: Keypair; mint: string; curve: PublicKey };

/** A Reward Launch, launched through the API and indexed. */
async function rewardCoin(form: Omit<LaunchForm, "creator"> & { symbol: string }): Promise<Coin> {
  const creator = await fundedWallet(10);
  const res = await prepare({ creator: creator.publicKey.toBase58(), ...form });
  expect(res.status, await res.clone().text()).toBe(200);
  const prepared = PreparedLaunch.parse(await res.json());
  await deliverWebhook([await signAndSend(prepared, creator)]);
  return { creator, mint: prepared.mint, curve: new PublicKey(prepared.pool) };
}

/** A trade through the API, indexed. */
async function traded(...args: Parameters<typeof trade>) {
  const t = await trade(...args);
  await deliverWebhook([t.signature]);
  return t;
}

const rewards = async (mint: string) => CoinRewards.parse(await (await api(`/v1/launches/${mint}/rewards`)).json());
const roundDetail = async (id: string) => RewardRoundDetail.parse(await (await api(`/v1/rewards/rounds/${id}`)).json());
/** A wallet's payouts of one coin, in every round of it. */
const payoutsOf = async (wallet: PublicKey, mint: string) =>
  WalletRewards.parse(await (await api(`/v1/wallets/${wallet.toBase58()}/rewards`)).json()).rewards.filter((r) => r.mint === mint);
const held = (mint: string, wallet: PublicKey) => tokenBalance(getAssociatedTokenAddressSync(new PublicKey(mint), wallet, false, TOKEN_2022_PROGRAM_ID));
const usdcAccount = (owner: PublicKey) => getAssociatedTokenAddressSync(USDC, owner, false, TOKEN_PROGRAM_ID);
const ledgerOf = async (kind: string, mint: string) => LedgerPage.parse(await (await api(`/v1/ledger?kind=${kind}&limit=100`)).json()).entries.filter((e) => e.launch?.mint === mint);
const transactionError = async (signature: string) => (await connection().getTransaction(signature, { commitment: "confirmed", maxSupportedTransactionVersion: 0 }))?.meta?.err;

/** The most one Reward Sale may sell on a curve right now: the published share of its constant-product coin reserve. */
async function saleCap(curve: PublicKey) {
  const c = (await loadCurve(connection(), curve))!;
  return ((BigInt(c.reserves.virtualBase.toString()) - BigInt(c.reserves.realBase.toString())) * BigInt(REWARD_SALE_MAX_RESERVE_BPS)) / 10_000n;
}

/** A signature nobody made: 64 random bytes in base58, which the chain has never seen. */
function strangerSignature() {
  const alphabet = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";
  const bytes = crypto.getRandomValues(new Uint8Array(64));
  let n = bytes.reduce((v, b) => (v << 8n) | BigInt(b), 0n);
  let out = "";
  while (n > 0n) {
    out = alphabet[Number(n % 58n)]! + out;
    n /= 58n;
  }
  return out;
}

/**
 * A Reward Launch paired with USDC that pays its holders in USDC, with one holder who bought 60 USDC of it. USDC is a
 * classic SPL Token, so a wallet's account of it can change hands (`handOver`), which a coin's own account cannot.
 */
async function usdcCoin(form: Omit<LaunchForm, "creator" | "quoteMint" | "rewardPayout"> & { symbol: string }) {
  const coin = await rewardCoin({ rewardTax: "400", ...form, rewardPayout: "quote", quoteMint: USDC.toBase58() });
  const holder = await fundedWallet();
  await mintLocalQuote(connection(), USDC, holder.publicKey, 100_000_000n);
  await traded(holder, coin.mint, "buy", 60_000_000n);
  return { ...coin, holder };
}

/**
 * Hands a wallet's USDC account to a stranger's key, as its owner may at any time. The account stays at the wallet's
 * address, which is where a payout goes, and no longer belongs to the wallet: a payout to it fails on chain, since the
 * account the payout must find or open there is somebody else's. Handing it back mends it.
 */
async function handOver(holder: Keypair) {
  const given = { account: usdcAccount(holder.publicKey), holder, stranger: await fundedWallet(1) };
  await setOwner(given.account, holder, given.stranger.publicKey);
  handedOver.push(given);
  return given;
}

/** The stranger hands the account back to the wallet whose address it sits at. */
async function handBack(given: (typeof handedOver)[number]) {
  await setOwner(given.account, given.stranger, given.holder.publicKey);
  const i = handedOver.indexOf(given);
  if (i >= 0) handedOver.splice(i, 1);
}

async function setOwner(account: PublicKey, from: Keypair, to: PublicKey) {
  const tx = new Transaction().add(createSetAuthorityInstruction(account, from.publicKey, AuthorityType.AccountOwner, to, [], TOKEN_PROGRAM_ID));
  await sendAndConfirmTransaction(connection(), tx, [from], { commitment: "confirmed" });
}

/** A run behind the stand-in, without the node's preflight, that must fail on a payout transaction; returns that transaction and what the run did. */
async function failedPayoutRun() {
  rpc.skipPreflight = true;
  const run = await engine({ behindStandIn: true });
  rpc.skipPreflight = false;
  expect(run.status, JSON.stringify(run)).toBe(500);
  const failed = /payout transaction (\w+) failed on-chain/.exec(run.error ?? "")?.[1];
  expect(failed, run.error ?? "").toBeDefined();
  return { failed: failed!, summary: run.summary };
}

describe("a Reward Round's payouts", () => {
  mine("a payout transaction that fails on chain goes back to unpaid, and a later run pays it once", async () => {
    const coin = await usdcCoin({ symbol: "FAIL" });
    const account = usdcAccount(coin.holder.publicKey);
    const before = await tokenBalance(account);
    const given = await handOver(coin.holder);

    // The run sells the tax, opens the round and sends its one payout, which lands and fails: the run says so, and
    // the payout is to be paid again, with no transaction to its name.
    const { failed, summary } = await failedPayoutRun();
    expect(await transactionError(failed)).toBeTruthy();
    const opened = summary.opened.filter((o) => o.mint === coin.mint);
    expect(opened).toHaveLength(1);
    const round = opened[0]!.round;
    expect(summary.paid.filter((p) => p.round === round)).toEqual([]);
    expect(summary.finished).not.toContain(round);
    let detail = await roundDetail(round);
    expect(detail.status).toBe("paying");
    expect(detail.payouts).toMatchObject([{ wallet: coin.holder.publicKey.toBase58(), status: "unpaid", signature: null, paidAt: null }]);
    const amount = BigInt(detail.payouts[0]!.amount);
    expect(amount).toBeGreaterThan(0n);
    expect(await tokenBalance(account)).toBe(before);

    // A run that died after sending leaves the payout in flight under its transaction. Found failed by the next run, it
    // goes back to unpaid there too, and that run pays it, the account being the holder's again.
    await db`update reward_payouts set status = 'sending', signature = ${failed}, sendable_until = ${Number.MAX_SAFE_INTEGER} where round_id = ${round}`;
    expect((await roundDetail(round)).payouts).toMatchObject([{ status: "sending" }]);
    await handBack(given);
    const second = await ran();
    expect(second.settled.expired).toBe(1);
    expect(second.paid.filter((p) => p.round === round)).toEqual([{ round, payouts: 1 }]);
    expect(second.finished).toContain(round);
    detail = await roundDetail(round);
    expect(detail).toMatchObject({ status: "paid", paid: amount.toString() });
    expect(detail.payouts).toMatchObject([{ status: "paid", amount: amount.toString() }]);
    const paidBy = detail.payouts[0]!.signature!;
    expect(paidBy).not.toBe(failed);
    expect(await transactionError(paidBy)).toBeNull();
    expect((await tokenBalance(account)) - before).toBe(amount);

    // Once: a further run pays nothing more on this round, and the holder has received exactly what its payouts say.
    const third = await ran();
    expect(third.paid.filter((p) => p.round === round)).toEqual([]);
    expect((await roundDetail(round)).payouts.map((p) => p.signature)).toEqual([paidBy]);
    const received = await payoutsOf(coin.holder.publicKey, coin.mint);
    expect(received.every((p) => p.status === "paid")).toBe(true);
    expect(new Set(received.map((p) => p.signature)).size).toBe(received.length);
    expect((await tokenBalance(account)) - before).toBe(received.reduce((sum, p) => sum + BigInt(p.amount), 0n));
  });

  mine("two rounds of one coin that owe the same wallet the same amount never share a payout transaction", async () => {
    // A Reward Launch whose Creator Earnings go to its holders has a round of each source, both paid in its Quote
    // Asset. A trader who keeps nothing makes the volume that fills the Creator's share.
    const coin = await usdcCoin({ symbol: "TWIN", rewardTax: "100", earningsDestination: "holders" });
    const trader = await fundedWallet();
    await mintLocalQuote(connection(), USDC, trader.publicKey, 200_000_000n);
    for (let i = 0; i < 2; i++) {
      await traded(trader, coin.mint, "buy", 60_000_000n);
      await traded(trader, coin.mint, "sell", await held(coin.mint, trader.publicKey));
    }
    const holder = coin.holder.publicKey;
    const account = usdcAccount(holder);
    const before = await tokenBalance(account);

    // Both rounds open and stay unpaid: the tax round's payout fails on chain while the account is not the holder's,
    // and the earnings round is opened by the Creator Forward and paid by the engine alone.
    const given = await handOver(coin.holder);
    const { summary } = await failedPayoutRun();
    const tax = summary.opened.find((o) => o.mint === coin.mint)!.round;
    await job("fee-collector");
    await job("creator-forward");
    const open = await payoutsOf(holder, coin.mint);
    expect(open.map((p) => [p.source, p.status]).sort()).toEqual([["earnings", "unpaid"], ["tax", "unpaid"]]);
    const earnings = open.find((p) => p.source === "earnings")!.round;
    const amount = BigInt(open.find((p) => p.source === "tax")!.amount);
    // The earnings round is made to owe what the tax round owes, as chance can: never more than its own pot holds.
    expect(BigInt(open.find((p) => p.source === "earnings")!.amount)).toBeGreaterThanOrEqual(amount);
    await db`update reward_payouts set amount = ${amount.toString()} where round_id = ${earnings}`;
    await handBack(given);

    // One run, every transaction of it signed on one blockhash: the two payouts are the same transfer by the same
    // payer, so they would sign to one signature. The tax round is paid; the earnings round waits for the next run.
    rpc.pinBlockhash(true);
    const first = await ran({ behindStandIn: true });
    rpc.pinBlockhash(false);
    expect(first.paid.filter((p) => [tax, earnings].includes(p.round))).toEqual([{ round: tax, payouts: 1 }]);
    const taxPaid = (await roundDetail(tax)).payouts[0]!;
    expect(taxPaid).toMatchObject({ status: "paid", amount: amount.toString() });
    expect(await roundDetail(earnings)).toMatchObject({ status: "paying", payouts: [{ status: "unpaid", signature: null, amount: amount.toString() }] });
    expect(await ledgerOf("holder_dividend", coin.mint)).toEqual([]);

    // The next run signs on a blockhash of its own and pays the earnings round, in a transaction of its own, which is
    // the one the Ledger records the dividend under.
    const second = await ran();
    expect(second.paid.filter((p) => p.round === earnings)).toEqual([{ round: earnings, payouts: 1 }]);
    const earningsPaid = (await roundDetail(earnings)).payouts[0]!;
    expect(earningsPaid).toMatchObject({ status: "paid", amount: amount.toString() });
    expect(earningsPaid.signature).not.toBe(taxPaid.signature);
    expect(await transactionError(earningsPaid.signature!)).toBeNull();
    expect((await ledgerOf("holder_dividend", coin.mint)).map((e) => [e.signature, e.amount])).toEqual([[earningsPaid.signature, amount.toString()]]);
    // The holder was paid by both rounds: every payout marked paid has a transaction of its own and reached the wallet.
    const paid = (await payoutsOf(holder, coin.mint)).filter((p) => p.status === "paid");
    expect(paid.map((p) => p.round)).toEqual(expect.arrayContaining([tax, earnings]));
    expect(new Set(paid.map((p) => p.signature)).size).toBe(paid.length);
    expect((await tokenBalance(account)) - before).toBe(paid.reduce((sum, p) => sum + BigInt(p.amount), 0n));
  });

  mine("a round still paying an hour after it opened is an operator alert, raised once and resolved when the round is paid", async () => {
    const alerts = async (round: string) =>
      OperatorAlertList.parse(await (await api("/v1/operator/alerts", { headers: operator() })).json()).alerts.filter((a) => a.kind === "reward_round_stalled" && a.subject === round);
    const told = async (round: string) =>
      ((await (await fetch(env().alertSinkUrl)).json()) as { alert?: { kind: string; subject: string } }[]).filter((n) => n.alert?.kind === "reward_round_stalled" && n.alert.subject === round);
    const coin = await usdcCoin({ symbol: "STAL" });
    // A round whose one payout cannot land, for as long as the holder's account is somebody else's.
    const given = await handOver(coin.holder);
    const round = (await failedPayoutRun()).summary.opened.find((o) => o.mint === coin.mint)!.round;
    // Minutes old and unpaid is no alert yet.
    expect(await alerts(round)).toEqual([]);

    // An hour on, the next run raises it and the operator is told, though the run itself failed on the payout again.
    await db`update reward_rounds set started_at = started_at - interval '61 minutes' where id = ${round}`;
    await failedPayoutRun();
    const [raised, ...more] = await alerts(round);
    expect(more).toEqual([]);
    expect(raised).toMatchObject({ resolvedAt: null });
    expect(raised!.message).toMatch(new RegExp(`^Reward Round ${round} on ${coin.mint} opened 6[1-9] min ago and is still paying`));
    expect(await told(round)).toHaveLength(1);

    // Still stalled a run later: the same alert, not a second one, and the operator is not told again.
    await failedPayoutRun();
    expect(await alerts(round)).toEqual([raised]);
    expect(await told(round)).toHaveLength(1);

    // The cause mended, the round is paid, and the run that finishes it resolves the alert.
    await handBack(given);
    const paid = await ran();
    expect(paid.finished).toContain(round);
    const [resolved, ...others] = await alerts(round);
    expect(others).toEqual([]);
    expect(resolved).toMatchObject({ raisedAt: raised!.raisedAt });
    expect(resolved!.resolvedAt).not.toBeNull();
  });
});

describe("a Reward Sale", () => {
  mine("fails whole when the market moves past its slippage limit: nothing is sold, and the next run sells the slice again", async () => {
    const coin = await rewardCoin({ symbol: "SLIP", rewardTax: "500", rewardPayout: "quote" });
    const [holder, dumper] = [await fundedWallet(), await fundedWallet()];
    await traded(holder, coin.mint, "buy", 300_000_000n);
    await traded(dumper, coin.mint, "buy", 300_000_000n);
    const solBefore = BigInt(await connection().getBalance(holder.publicKey, "confirmed"));

    // The sale is quoted and signed, and before it lands a holder sells out: the price falls by far more than the
    // sale's limit allows under its quote.
    let dumped = false;
    rpc.skipPreflight = true;
    rpc.beforeSend = async (tx) => {
      if (dumped || !tx.message.staticAccountKeys.some((k) => k.equals(coin.curve))) return;
      dumped = true;
      await traded(dumper, coin.mint, "sell", await held(coin.mint, dumper.publicKey));
    };
    const run = await engine({ behindStandIn: true });
    rpc.beforeSend = null;
    rpc.skipPreflight = false;
    expect(dumped).toBe(true);
    expect(run.status, JSON.stringify(run)).toBe(500);
    const failed = /sale (\w+) of \S+ failed on-chain/.exec(run.error ?? "")?.[1];
    expect(failed, run.error ?? "").toBeDefined();
    // LaunchLab's own refusal of a trade under its minimum: error 6004, in the transaction the chain has.
    expect(JSON.stringify(await transactionError(failed!))).toMatch(/"Custom":6004/);
    expect(run.error).toMatch(/"Custom":6004/);

    // Whole: every coin of tax the run collected is still in the wallet, nothing was sold, recorded or indexed as sold,
    // and no round opened on it.
    const collected = run.summary.collected.find((c) => c.mint === coin.mint)!;
    expect(run.summary.sold.filter((s) => s.mint === coin.mint)).toEqual([]);
    expect(run.summary.opened.filter((o) => o.mint === coin.mint)).toEqual([]);
    let page = await rewards(coin.mint);
    expect(page.waiting).toMatchObject({ collected: collected.amount, pot: "0" });
    expect(page.sales).toMatchObject({ sold: "0", proceeds: "0", recent: [] });
    expect(page.rounds).toEqual([]);
    expect(await ledgerOf("reward_sale", coin.mint)).toEqual([]);
    expect((await trades(coin.mint)).filter((t) => t.trader === env().platform.operationsWallet)).toEqual([]);
    expect([...(await db`select status, proceeds from reward_sales where mint = ${coin.mint}`)]).toEqual([{ status: "failed", proceeds: null }]);

    // The next run quotes the market as it now is and sells one bounded slice, and the holder is paid in SOL.
    const cap = await saleCap(coin.curve);
    const next = await ran();
    const [sale, ...more] = next.sold.filter((s) => s.mint === coin.mint);
    expect(more).toEqual([]);
    expect(sale).toMatchObject({ venue: "curve", outcome: "landed", coins: cap.toString() });
    expect(sale!.signature).not.toBe(failed);
    page = await rewards(coin.mint);
    expect(page.sales).toMatchObject({ sold: cap.toString(), proceeds: sale!.proceeds });
    expect(page.rounds).toMatchObject([{ status: "paid", pot: sale!.proceeds, sold: cap.toString(), eligibleHolders: 1 }]);
    expect(BigInt(await connection().getBalance(holder.publicKey, "confirmed")) - solBefore).toBe(BigInt(page.rounds[0]!.paid));
  });

  mine("left in flight by a run that died keeps the next slice from being sold until it has expired", async () => {
    const coin = await rewardCoin({ symbol: "EXPR", rewardTax: "500", rewardPayout: "quote" });
    await traded(await fundedWallet(), coin.mint, "buy", 300_000_000n);
    // A sale written down and never seen landing, as a run that died after sending it leaves one.
    const lost = strangerSignature();
    await db`insert into reward_sales (signature, mint, venue, coins, quote_mint, quote_decimals, last_valid_block_height)
             values (${lost}, ${coin.mint}, 'curve', '1', 'So11111111111111111111111111111111111111112', 9, ${Number.MAX_SAFE_INTEGER})`;

    // While it may still land nothing more is sold: the collected tax waits in the wallet.
    const waiting = await ran();
    const collected = waiting.collected.find((c) => c.mint === coin.mint)!;
    expect(waiting.unsold.filter((u) => u.mint === coin.mint)).toEqual([{ mint: coin.mint, reason: `sale ${lost} may still land` }]);
    expect(waiting.sold.filter((s) => s.mint === coin.mint)).toEqual([]);
    expect(waiting.opened.filter((o) => o.mint === coin.mint)).toEqual([]);
    expect((await rewards(coin.mint)).waiting).toMatchObject({ collected: collected.amount, pot: "0" });

    // Its blockhash has run out: the next run marks it expired, having brought in nothing, and sells a slice.
    await db`update reward_sales set last_valid_block_height = 0 where signature = ${lost}`;
    const cap = await saleCap(coin.curve);
    const next = await ran();
    expect(next.settled.sales).toEqual({ landed: 0, failed: 0, expired: 1 });
    const [sale, ...more] = next.sold.filter((s) => s.mint === coin.mint);
    expect(more).toEqual([]);
    expect(sale).toMatchObject({ venue: "curve", outcome: "landed", coins: cap.toString() });
    expect([...(await db`select status, proceeds from reward_sales where signature = ${lost}`)]).toEqual([{ status: "expired", proceeds: null }]);
    // The expired sale sold nothing and is no part of what the coin's page says was sold.
    const page = await rewards(coin.mint);
    expect(page.sales).toMatchObject({ sold: cap.toString(), proceeds: sale!.proceeds });
    expect(page.sales!.recent.map((s) => s.signature)).toEqual([sale!.signature]);
  });

  mine("is not sent while the coin's pool is paused, and is sold once the pause is lifted", async () => {
    const coin = await rewardCoin({ symbol: "PAUS", rewardTax: "300", rewardPayout: "quote" });
    const trader = await fundedWallet(10);
    const buyout = await trade(trader, coin.mint, "buy", 2_000_000_000n);
    expect(buyout.quote.completesCurve).toBe(true);
    const migration = await migrateCurve(connection(), coin.curve);
    await deliverWebhook([buyout.signature, migration.signature]);
    for (let i = 0; i < 40 && !(await quote(coin.mint, { side: "buy", amount: "10000000" })).ok; i++) await new Promise((r) => setTimeout(r, 250));
    const pool = migration.pool;

    // Raydium's admin switches the pool's swaps off: the stand-in answers the pool with that bit set, as the chain would.
    rpc.accounts.set(pool.toBase58(), (data) => {
      const paused = Buffer.from(data);
      paused[POOL_STATUS_OFFSET] = paused[POOL_STATUS_OFFSET]! | POOL_SWAPS_OFF;
      return paused;
    });
    expect((await loadPool(connection(), pool))!.swapEnabled).toBe(true);
    expect((await loadPool(new Connection(rpc.url, "confirmed"), pool))!.swapEnabled).toBe(false);

    // The tax is collected and kept: no sale is built, written down or sent.
    const sentBefore = rpc.sent.length;
    const paused = await ran({ behindStandIn: true });
    const collected = paused.collected.find((c) => c.mint === coin.mint)!;
    expect(paused.unsold.filter((u) => u.mint === coin.mint)).toEqual([{ mint: coin.mint, reason: "Raydium has paused trading in the pool" }]);
    expect(paused.sold.filter((s) => s.mint === coin.mint)).toEqual([]);
    expect(rpc.sent.slice(sentBefore).filter((t) => t.accounts.includes(pool.toBase58()))).toEqual([]);
    expect([...(await db`select signature from reward_sales where mint = ${coin.mint}`)]).toEqual([]);
    expect((await rewards(coin.mint)).waiting).toMatchObject({ collected: collected.amount, pot: "0" });

    // The pause lifted, the same API sells the slice in the pool.
    rpc.accounts.clear();
    const open = await ran({ behindStandIn: true });
    const [sale, ...more] = open.sold.filter((s) => s.mint === coin.mint);
    expect(more).toEqual([]);
    expect(sale).toMatchObject({ venue: "pool", outcome: "landed" });
    expect(BigInt(sale!.proceeds!)).toBeGreaterThan(0n);
    expect(rpc.sent.filter((t) => t.signature === sale!.signature && t.accounts.includes(pool.toBase58()))).toHaveLength(1);
  });
});

describe("the Holding Checks of a run", () => {
  type Standing = { mint: string; createdSlot: number; latest: number | null };
  /** Every coin that can have a round, with the Holding Day of its latest check: what a run finds before it checks. */
  const standings = async (): Promise<Standing[]> =>
    (
      await db<{ mint: string; created_slot: string; latest: number | null }[]>`
        select l.mint, l.created_slot, (select max(c.day) from holding_checks c where c.mint = l.mint) as latest
        from launches l where l.chain = 'solana' and (l.tax_kind = 'reward' or l.earnings_destination = 'holders')`
    ).map((r) => ({ mint: r.mint, createdSlot: Number(r.created_slot), latest: r.latest }));
  /**
   * The published order (ADR 0022) of the coins due a check in Holding Day `day`: the coins never checked first, then
   * the ones unchecked for longest, coins launched earlier before later ones.
   */
  const due = (before: Standing[], day: number) =>
    before.filter((c) => c.latest === null || c.latest < day).sort((a, b) => (a.latest ?? -1) - (b.latest ?? -1) || a.createdSlot - b.createdSlot);
  /** One run, held against the published order: the first 25 of the coins due, in that order, and the rest counted as left for later. */
  async function checkedRun() {
    const before = await standings();
    const { holdingChecks } = await ran();
    const expected = due(before, holdingChecks.day);
    expect(holdingChecks.checked.map((c) => c.mint)).toEqual(expected.slice(0, HOLDING_CHECKS_A_RUN).map((c) => c.mint));
    expect(holdingChecks.leftForLater).toBe(Math.max(0, expected.length - HOLDING_CHECKS_A_RUN));
    return { day: holdingChecks.day, checked: holdingChecks.checked.map((c) => c.mint), expected, leftForLater: holdingChecks.leftForLater };
  }
  const dayNow = () => Math.floor(Date.now() / 1000 / env().holdingDaySeconds);
  const laterDayThan = async (day: number) => {
    while (dayNow() <= day) await new Promise((r) => setTimeout(r, 250));
  };

  mine("are 25 at most: the coins never checked come first, then the ones unchecked for longest, and the rest wait for the next run", async () => {
    // One more coin than a run checks, each launched in a slot of its own: coins whose Creator Earnings go to their
    // holders, which is all it takes to be checked. The coins of the tests above are due beside them.
    const creators = await Promise.all(Array.from({ length: HOLDING_CHECKS_A_RUN + 1 }, () => fundedWallet(1)));
    const launched: { mint: string; signature: string }[] = [];
    for (const creator of creators) {
      const { prepared, signature } = await launch(creator, { symbol: "HC", earningsDestination: "holders" });
      launched.push({ mint: prepared.mint, signature });
    }
    await deliverWebhook(launched.map((l) => l.signature));
    const fresh = launched.map((l) => l.mint);
    const all = await standings();
    expect(new Set(all.map((c) => c.createdSlot)).size).toBe(all.length);
    expect(all.filter((c) => c.latest === null).map((c) => c.mint).sort()).toEqual(expect.arrayContaining([...fresh].sort()));

    // The first run stops at 25, all of them coins never checked, in the order they were launched.
    const first = await checkedRun();
    expect(first.checked).toHaveLength(HOLDING_CHECKS_A_RUN);
    expect(first.leftForLater).toBeGreaterThanOrEqual(1);
    const never = first.expected.filter((c) => c.latest === null).map((c) => c.mint);
    expect(first.checked).toEqual(never.slice(0, HOLDING_CHECKS_A_RUN));
    const left = never.slice(HOLDING_CHECKS_A_RUN);
    expect(left).toContain(fresh.at(-1));

    // A Holding Day later every coin is due again. The coins the first run left unchecked are still first, then the
    // coins whose last check is oldest; what does not fit waits again.
    await laterDayThan(first.day);
    const second = await checkedRun();
    expect(second.day).toBeGreaterThan(first.day);
    expect(second.checked).toHaveLength(HOLDING_CHECKS_A_RUN);
    expect(second.checked.slice(0, left.length)).toEqual(left);
    expect(second.leftForLater).toBe(all.length - HOLDING_CHECKS_A_RUN);

    // Another day on, the coins the second run left behind were last checked the day before it or earlier, so they
    // come before every coin the second run checked.
    await laterDayThan(second.day);
    const third = await checkedRun();
    const waited = second.expected.slice(HOLDING_CHECKS_A_RUN).map((c) => c.mint);
    expect(waited.length).toBeGreaterThanOrEqual(1);
    expect(third.checked.slice(0, waited.length)).toEqual(waited);
    expect(third.checked.slice(waited.length).every((m) => second.checked.includes(m))).toBe(true);
  }, 300_000);
});
