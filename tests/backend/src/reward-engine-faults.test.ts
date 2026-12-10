// What the Reward Engine promises when something goes wrong (stoker-meteora #52, from the findings #43): a payout
// transaction that fails on chain is paid later and once, two rounds never share one payout transaction, a round that
// stays unpaid for an hour is an operator alert until it moves, a Reward Sale that fails, expires or meets a paused
// pool sells nothing, and a run makes 25 Holding Checks at most, the coins left for later first in the next. And what
// it does with a payout its holder's own account cannot take (#62): that one is set aside, back in the pot, and holds
// up nobody else, while a failure that is ours keeps every payout owed.
//
// On a stack of its own: the runs here fail on purpose, change rows of the database as a run that died leaves them, and
// launch dozens of coins that are checked again every Holding Day, none of which another file should meet. A second API
// on that stack reads the chain through a stand-in (`./solana-rpc`), which is how a payout or a sale gets to fail on
// chain, the market to move under a sale, a pool to read as paused and two transactions to be signed on one blockhash.
// The stack quotes the unlucky Quote Asset, the one whose issuer here is the local admin key, so a test can freeze an
// account of it as a stablecoin's or a stock's issuer can.
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import postgres from "postgres";
import { Connection, PublicKey, Transaction, sendAndConfirmTransaction, type Keypair } from "@solana/web3.js";
import {
  AuthorityType, ExtensionType, TOKEN_2022_PROGRAM_ID, TOKEN_PROGRAM_ID, createEnableRequiredMemoTransfersInstruction, createFreezeAccountInstruction,
  createReallocateInstruction, createSetAuthorityInstruction, createThawAccountInstruction, getAssociatedTokenAddressSync, getMint,
} from "@solana/spl-token";
import { loadCurve, loadPool } from "@launchpad/chain";
import {
  CoinEarnings, CoinRewards, JobRun, LedgerPage, OperatorAlertList, PreparedLaunch, REWARD_SALE_MAX_RESERVE_BPS, RewardRoundDetail, WalletRewards,
} from "@launchpad/contract";
import { LOCAL_QUOTES, localnetKeys, migrateCurve, mintLocalQuote, send } from "@launchpad/localnet";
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
  returned: { round: string; payouts: number }[];
  setAside: { round: string; wallet: string; reason: string }[];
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
    // A Holding Day of ten seconds, as on the suite's own stack, so the last test sees coins fall due again, and the
    // unlucky Quote Asset, the one Quote Asset of a local chain whose accounts a test can freeze.
    own = await startStack({ holdingDaySeconds: 10, unluckyQuote: true });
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
/** Accounts of the unlucky Quote Asset a test has frozen and not thawed yet (`freeze`). */
const frozen: PublicKey[] = [];

/**
 * A test on this file's own stack: every helper of `./client` acts on it. Afterwards the stand-in is a plain proxy
 * again, an account a failed test left with a stranger is its holder's again and one it left frozen is thawed, so that
 * test alone fails: the operations wallet's own account left frozen would fail every later run of the engine.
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
        for (const a of frozen.splice(0)) await thaw(a).catch(() => undefined);
      }
    }), timeout);

const api = (path: string, init?: RequestInit) => fetch(`${env().apiUrl}${path}`, init);
const operator = () => ({ authorization: `Bearer ${env().operatorToken}` });

/** One run of the Reward Engine, as the operator starts one: on the stack's API, or on the one behind the stand-in. */
async function engine(opts: { behindStandIn?: boolean; maxPayouts?: number } = {}) {
  const url = opts.behindStandIn ? faulty.url : env().apiUrl;
  const res = await fetch(`${url}/v1/operator/jobs/reward-rounds${opts.maxPayouts ? `?maxPayouts=${opts.maxPayouts}` : ""}`, { method: "POST", headers: operator() });
  const run = JobRun.parse(await res.json());
  return { status: res.status, job: run.status, error: run.error, summary: run.summary as Summary };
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

/** A Reward Launch, or a standard coin when the form names no tax, launched through the API and indexed. */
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
/** The stack's freezable Quote Asset: an SPL Token whose mint and freeze authority is the local admin key. */
const unlucky = () => new PublicKey(env().unluckyQuote!);
const operations = () => new PublicKey(env().platform.operationsWallet);
/** A wallet's account of a Quote Asset that is a classic SPL Token, as USDC and the unlucky one are. */
const quoteAccount = (quote: PublicKey, owner: PublicKey) => getAssociatedTokenAddressSync(quote, owner, false, TOKEN_PROGRAM_ID);
const usdcAccount = (owner: PublicKey) => quoteAccount(USDC, owner);
const earnings = async (mint: string) => CoinEarnings.parse(await (await api(`/v1/launches/${mint}/earnings`)).json());
const sum = (amounts: (string | bigint)[]) => amounts.reduce<bigint>((total, a) => total + BigInt(a), 0n);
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

type QuoteCoin = Coin & { quote: PublicKey; holder: Keypair };

/** A Reward Launch paired with `quote` that pays its holders in it, with one holder who bought 60 of it. */
async function quoteCoin(quote: PublicKey, form: Omit<LaunchForm, "creator" | "quoteMint" | "rewardPayout"> & { symbol: string }): Promise<QuoteCoin> {
  const coin = { ...(await rewardCoin({ rewardTax: "400", ...form, rewardPayout: "quote", quoteMint: quote.toBase58() })), quote };
  return { ...coin, holder: await holderOf(coin, 60_000_000n) };
}

/**
 * Paired with USDC, a classic SPL Token whose issuer is not on a local chain: a wallet's account of it can change hands
 * (`handOver`), which a coin's own account cannot, and nobody here can freeze one.
 */
const usdcCoin = (form: Parameters<typeof quoteCoin>[1]) => quoteCoin(USDC, form);
/** Paired with the unlucky Quote Asset, whose issuer here is the local admin key: an account of it can be frozen (`freeze`). */
const freezableCoin = (form: Parameters<typeof quoteCoin>[1]) => quoteCoin(unlucky(), form);

/** A fresh wallet that buys the coin with `amount` of its Quote Asset. */
async function holderOf(coin: { mint: string; quote: PublicKey }, amount: bigint) {
  const holder = await fundedWallet();
  await mintLocalQuote(connection(), coin.quote, holder.publicKey, 100_000_000n);
  await traded(holder, coin.mint, "buy", amount);
  return holder;
}

/**
 * The issuer freezes a wallet's account of the unlucky Quote Asset, as a stablecoin's or a stock's issuer can: nothing
 * moves into it or out of it until it is thawed. The token program gives one error for both directions.
 */
async function freeze(owner: PublicKey) {
  const { admin } = localnetKeys();
  const account = quoteAccount(unlucky(), owner);
  await send(connection(), [createFreezeAccountInstruction(account, unlucky(), admin.publicKey)], [admin]);
  frozen.push(account);
  return account;
}

async function thaw(account: PublicKey) {
  const { admin } = localnetKeys();
  await send(connection(), [createThawAccountInstruction(account, unlucky(), admin.publicKey)], [admin]);
  const i = frozen.indexOf(account);
  if (i >= 0) frozen.splice(i, 1);
}

/**
 * Hands a wallet's USDC account to a stranger's key, as its owner may at any time. The account stays at the wallet's
 * address, which is where a payout goes, and no longer belongs to the wallet: no payout to it can land, since the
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

/**
 * A run behind the stand-in whose payout transaction to `holder`, of a coin paired with the unlucky Quote Asset, fails
 * on chain for a reason that is ours and not the holder's: the issuer freezes the operations wallet's own account of the
 * asset after the payout was signed and before it lands, and thaws it once the run is over. The run must fail; returns
 * that transaction, the run's error and what the run did.
 */
async function failedPayoutRun(holder: PublicKey) {
  const paying = quoteAccount(unlucky(), holder).toBase58();
  const sentBefore = rpc.sent.length;
  let ours: PublicKey | null = null;
  rpc.skipPreflight = true;
  rpc.beforeSend = async (tx) => {
    if (ours || !tx.message.staticAccountKeys.some((k) => k.toBase58() === paying)) return;
    ours = await freeze(operations());
  };
  const run = await engine({ behindStandIn: true });
  rpc.beforeSend = null;
  rpc.skipPreflight = false;
  expect(ours, "the run sent no payout to the holder").not.toBeNull();
  await thaw(ours!);
  expect(run.status, JSON.stringify(run)).toBe(500);
  const failed = rpc.sent.slice(sentBefore).find((t) => t.accounts.includes(paying))?.signature;
  expect(failed, JSON.stringify(run)).toBeTruthy();
  // The token program's AccountFrozen, which it raises for the paying account as for the receiving one.
  expect(JSON.stringify(await transactionError(failed!))).toMatch(/"Custom":17/);
  return { failed: failed!, error: run.error ?? "", summary: run.summary };
}

describe("a Reward Round's payouts", () => {
  mine("a payout transaction that fails on chain for a reason of ours goes back to unpaid, every payout of it, and a later run pays each once", async () => {
    const coin = await freezableCoin({ symbol: "FAIL" });
    const second = await holderOf(coin, 30_000_000n);
    const wallets = [coin.holder.publicKey, second.publicKey];
    const accounts = wallets.map((w) => quoteAccount(coin.quote, w));
    const before = await Promise.all(accounts.map(tokenBalance));

    // The run sells the tax, opens the round and sends its two payouts in one transaction, which lands and fails, our
    // own account frozen under it. Sent again one by one in the same run, each would fail the same way, and neither
    // failure is the holder's: the run says so, nothing is set aside, and both are to be paid again, with no
    // transaction to their name.
    const { failed, error, summary } = await failedPayoutRun(coin.holder.publicKey);
    const opened = summary.opened.filter((o) => o.mint === coin.mint);
    expect(opened).toHaveLength(1);
    const round = opened[0]!.round;
    for (const w of wallets) expect(error).toContain(`the payout to ${w.toBase58()} would fail: {"InstructionError":[1,{"Custom":17}]}`);
    expect(summary.paid.filter((p) => p.round === round)).toEqual([]);
    expect(summary.returned.filter((p) => p.round === round)).toEqual([]);
    expect(summary.setAside.filter((p) => p.round === round)).toEqual([]);
    expect(summary.finished).not.toContain(round);
    let detail = await roundDetail(round);
    expect(detail.status).toBe("paying");
    expect(detail.payouts.map((p) => p.wallet).sort()).toEqual(wallets.map((w) => w.toBase58()).sort());
    for (const p of detail.payouts) expect(p).toMatchObject({ status: "unpaid", signature: null, paidAt: null });
    const owed = wallets.map((w) => BigInt(detail.payouts.find((p) => p.wallet === w.toBase58())!.amount));
    for (const amount of owed) expect(amount).toBeGreaterThan(0n);
    expect(await Promise.all(accounts.map(tokenBalance))).toEqual(before);

    // A run that died after sending leaves the payouts in flight under their transaction. Found failed by the next run,
    // they go back to unpaid there too, and that run pays them, our account being thawed.
    await db`update reward_payouts set status = 'sending', signature = ${failed}, sendable_until = ${Number.MAX_SAFE_INTEGER} where round_id = ${round}`;
    for (const p of (await roundDetail(round)).payouts) expect(p).toMatchObject({ status: "sending" });
    const next = await ran();
    expect(next.settled.expired).toBe(2);
    expect(next.paid.filter((p) => p.round === round)).toEqual([{ round, payouts: 2 }]);
    expect(next.returned.filter((p) => p.round === round)).toEqual([]);
    expect(next.finished).toContain(round);
    detail = await roundDetail(round);
    expect(detail).toMatchObject({ status: "paid", paid: sum(owed).toString() });
    for (const p of detail.payouts) expect(p).toMatchObject({ status: "paid" });
    // One transaction carried both, as a batch does when nothing is in its way.
    const paidBy = detail.payouts[0]!.signature!;
    expect(detail.payouts.map((p) => p.signature)).toEqual([paidBy, paidBy]);
    expect(paidBy).not.toBe(failed);
    expect(await transactionError(paidBy)).toBeNull();
    expect(await Promise.all(accounts.map(async (a, i) => (await tokenBalance(a)) - before[i]!))).toEqual(owed);

    // Once: a further run pays nothing more on this round, and each holder has received exactly what its payouts say.
    const third = await ran();
    expect(third.paid.filter((p) => p.round === round)).toEqual([]);
    expect((await roundDetail(round)).payouts.map((p) => p.signature)).toEqual([paidBy, paidBy]);
    for (const [i, w] of wallets.entries()) {
      const received = await payoutsOf(w, coin.mint);
      expect(received.every((p) => p.status === "paid")).toBe(true);
      expect((await tokenBalance(accounts[i]!)) - before[i]!).toBe(sum(received.map((p) => p.amount)));
    }
  });

  mine("two rounds of one coin that owe the same wallet the same amount never share a payout transaction", async () => {
    // A Reward Launch whose Creator Earnings go to its holders has a round of each source, both paid in its Quote
    // Asset. A trader who keeps nothing makes the volume that fills the Creator's share.
    const coin = await freezableCoin({ symbol: "TWIN", rewardTax: "100", earningsDestination: "holders" });
    const trader = await fundedWallet();
    await mintLocalQuote(connection(), coin.quote, trader.publicKey, 200_000_000n);
    for (let i = 0; i < 2; i++) {
      await traded(trader, coin.mint, "buy", 60_000_000n);
      await traded(trader, coin.mint, "sell", await held(coin.mint, trader.publicKey));
    }
    const holder = coin.holder.publicKey;
    const account = quoteAccount(coin.quote, holder);
    const before = await tokenBalance(account);

    // Both rounds open and stay unpaid: the tax round's payout fails on chain, our account frozen under it, and the
    // earnings round is opened by the Creator Forward and paid by the engine alone.
    const { summary } = await failedPayoutRun(holder);
    const tax = summary.opened.find((o) => o.mint === coin.mint)!.round;
    await job("fee-collector");
    await job("creator-forward");
    const open = await payoutsOf(holder, coin.mint);
    expect(open.map((p) => [p.source, p.status]).sort()).toEqual([["earnings", "unpaid"], ["tax", "unpaid"]]);
    const dividend = open.find((p) => p.source === "earnings")!.round;
    const amount = BigInt(open.find((p) => p.source === "tax")!.amount);
    // The earnings round is made to owe what the tax round owes, as chance can: never more than its own pot holds.
    expect(BigInt(open.find((p) => p.source === "earnings")!.amount)).toBeGreaterThanOrEqual(amount);
    await db`update reward_payouts set amount = ${amount.toString()} where round_id = ${dividend}`;

    // One run, every transaction of it signed on one blockhash: the two payouts are the same transfer by the same
    // payer, so they would sign to one signature. The tax round is paid; the earnings round waits for the next run.
    rpc.pinBlockhash(true);
    const first = await ran({ behindStandIn: true });
    rpc.pinBlockhash(false);
    expect(first.paid.filter((p) => [tax, dividend].includes(p.round))).toEqual([{ round: tax, payouts: 1 }]);
    const taxPaid = (await roundDetail(tax)).payouts[0]!;
    expect(taxPaid).toMatchObject({ status: "paid", amount: amount.toString() });
    expect(await roundDetail(dividend)).toMatchObject({ status: "paying", payouts: [{ status: "unpaid", signature: null, amount: amount.toString() }] });
    expect(await ledgerOf("holder_dividend", coin.mint)).toEqual([]);

    // The next run signs on a blockhash of its own and pays the earnings round, in a transaction of its own, which is
    // the one the Ledger records the dividend under.
    const second = await ran();
    expect(second.paid.filter((p) => p.round === dividend)).toEqual([{ round: dividend, payouts: 1 }]);
    const dividendPaid = (await roundDetail(dividend)).payouts[0]!;
    expect(dividendPaid).toMatchObject({ status: "paid", amount: amount.toString() });
    expect(dividendPaid.signature).not.toBe(taxPaid.signature);
    expect(await transactionError(dividendPaid.signature!)).toBeNull();
    expect((await ledgerOf("holder_dividend", coin.mint)).map((e) => [e.signature, e.amount])).toEqual([[dividendPaid.signature, amount.toString()]]);
    // The holder was paid by both rounds: every payout marked paid has a transaction of its own and reached the wallet.
    const paid = (await payoutsOf(holder, coin.mint)).filter((p) => p.status === "paid");
    expect(paid.map((p) => p.round)).toEqual(expect.arrayContaining([tax, dividend]));
    expect(new Set(paid.map((p) => p.signature)).size).toBe(paid.length);
    expect((await tokenBalance(account)) - before).toBe(sum(paid.map((p) => p.amount)));
  });

  mine("a round still paying an hour after it opened is an operator alert, raised once and resolved when the round is paid", async () => {
    const alerts = async (round: string) =>
      OperatorAlertList.parse(await (await api("/v1/operator/alerts", { headers: operator() })).json()).alerts.filter((a) => a.kind === "reward_round_stalled" && a.subject === round);
    const told = async (round: string) =>
      ((await (await fetch(env().alertSinkUrl)).json()) as { alert?: { kind: string; subject: string } }[]).filter((n) => n.alert?.kind === "reward_round_stalled" && n.alert.subject === round);
    const coin = await freezableCoin({ symbol: "STAL" });
    const holder = coin.holder.publicKey;
    // A round whose one payout does not land, run after run, for a reason that is ours: our own account, frozen.
    const round = (await failedPayoutRun(holder)).summary.opened.find((o) => o.mint === coin.mint)!.round;
    // Minutes old and unpaid is no alert yet.
    expect(await alerts(round)).toEqual([]);

    // An hour on, the next run raises it and the operator is told, though the run itself failed on the payout again.
    await db`update reward_rounds set started_at = started_at - interval '61 minutes' where id = ${round}`;
    await failedPayoutRun(holder);
    const [raised, ...more] = await alerts(round);
    expect(more).toEqual([]);
    expect(raised).toMatchObject({ resolvedAt: null });
    expect(raised!.message).toMatch(new RegExp(`^Reward Round ${round} on ${coin.mint} opened 6[1-9] min ago and is still paying`));
    expect(await told(round)).toHaveLength(1);

    // Still stalled a run later: the same alert, not a second one, and the operator is not told again.
    await failedPayoutRun(holder);
    expect(await alerts(round)).toEqual([raised]);
    expect(await told(round)).toHaveLength(1);

    // The cause mended, the round is paid, and the run that finishes it resolves the alert.
    const paid = await ran();
    expect(paid.finished).toContain(round);
    const [resolved, ...others] = await alerts(round);
    expect(others).toEqual([]);
    expect(resolved).toMatchObject({ raisedAt: raised!.raisedAt });
    expect(resolved!.resolvedAt).not.toBeNull();
  });
});

describe("a payout its holder's own account cannot take (#62)", () => {
  /** The operator's open alert that the Reward Engine's job failed, if there is one. */
  const jobFailed = async () =>
    OperatorAlertList.parse(await (await api("/v1/operator/alerts", { headers: operator() })).json()).alerts.filter((a) => a.kind === "job_failed" && a.subject === "reward-rounds" && a.resolvedAt === null);
  /**
   * What a run did with one round whose every payout but `aside`'s could land: the others paid, each in a transaction
   * of its own once their batch could not land as one, `aside`'s set aside for `reason` and nothing sent for it, the
   * round finished, and the run a success of its job. Returns the round as it stands, and what it paid.
   */
  async function setAsideIn(run: Awaited<ReturnType<typeof engine>>, round: string, aside: PublicKey, others: PublicKey[], reason: string) {
    expect(run.status, JSON.stringify(run)).toBe(200);
    expect(run).toMatchObject({ job: "succeeded", error: null });
    expect(await jobFailed()).toEqual([]);
    const { summary } = run;
    expect(summary.paid.filter((p) => p.round === round)).toEqual([{ round, payouts: others.length }]);
    expect(summary.returned.filter((p) => p.round === round)).toEqual([{ round, payouts: 1 }]);
    expect(summary.setAside.filter((p) => p.round === round)).toEqual([{ round, wallet: aside.toBase58(), reason }]);
    expect(summary.finished).toContain(round);
    const detail = await roundDetail(round);
    const byWallet = new Map(detail.payouts.map((p) => [p.wallet, p]));
    expect([...byWallet.keys()].sort()).toEqual([aside, ...others].map((w) => w.toBase58()).sort());
    expect(byWallet.get(aside.toBase58())).toMatchObject({ status: "returned", signature: null, paidAt: null });
    const paid = others.map((w) => byWallet.get(w.toBase58())!);
    for (const p of paid) {
      expect(p).toMatchObject({ status: "paid" });
      expect(await transactionError(p.signature!)).toBeNull();
    }
    expect(new Set(paid.map((p) => p.signature)).size).toBe(others.length);
    const total = sum(paid.map((p) => p.amount));
    expect(detail).toMatchObject({ status: "paid", paid: total.toString() });
    expect(detail.finishedAt).not.toBeNull();
    return { detail, byWallet, paid: total, returned: BigInt(byWallet.get(aside.toBase58())!.amount) };
  }

  mine("is set aside when the account at the holder's address belongs to another key: the others of its batch are paid, the round finishes, the run succeeds, and the amount is in the pot of the next round", async () => {
    const coin = await usdcCoin({ symbol: "ASDE" });
    const others = [await holderOf(coin, 20_000_000n), await holderOf(coin, 15_000_000n)];
    const everyone = [coin.holder, ...others];
    const account = (w: Keypair) => usdcAccount(w.publicKey);
    const before = new Map(await Promise.all(everyone.map(async (w) => [w, await tokenBalance(account(w))] as const)));
    // One transaction and its fee is all it costs the holder: the account at its address is a stranger's now.
    const given = await handOver(coin.holder);

    // The stack's own API, the node's preflight on, as the Cron Trigger runs the engine.
    const run = await engine();
    const opened = run.summary.opened?.filter((o) => o.mint === coin.mint) ?? [];
    expect(opened, JSON.stringify(run)).toHaveLength(1);
    const round = opened[0]!.round;
    const first = await setAsideIn(run, round, coin.holder.publicKey, others.map((o) => o.publicKey), "the account at the holder's address belongs to another key");
    for (const o of others) expect((await tokenBalance(account(o))) - before.get(o)!).toBe(BigInt(first.byWallet.get(o.publicKey.toBase58())!.amount));
    expect(await tokenBalance(account(coin.holder))).toBe(before.get(coin.holder)!);

    // The sums: the round's pot is what its sale brought in, and what it did not pay, the payout set aside and the
    // rounding, is the coin's pot again. Nothing of it is on the Ledger as paid, a tax round being the holders' own money.
    const page = await rewards(coin.mint);
    const pot = BigInt(first.detail.pot);
    expect(page.sales!.proceeds).toBe(pot.toString());
    expect(BigInt(page.waiting.pot)).toBe(pot - first.paid);
    expect(BigInt(page.waiting.pot)).toBeGreaterThanOrEqual(first.returned);
    expect(await ledgerOf("holder_dividend", coin.mint)).toEqual([]);

    // The round over, the coin's tax is collected and sold again, and the next round's pot is the next sale's proceeds
    // and what the first round left. The account is the holder's again, so this round pays it, its share of that pot.
    await handBack(given);
    await traded(others[0]!, coin.mint, "buy", 10_000_000n);
    const next = await ran();
    expect(next.collected.filter((c) => c.mint === coin.mint)).toHaveLength(1);
    const [sale, ...more] = next.sold.filter((s) => s.mint === coin.mint);
    expect(more).toEqual([]);
    expect(sale).toMatchObject({ outcome: "landed" });
    const [second] = next.opened.filter((o) => o.mint === coin.mint);
    expect(second).toBeDefined();
    expect(next.setAside.filter((p) => p.round === second!.round)).toEqual([]);
    expect(next.paid.filter((p) => p.round === second!.round)).toEqual([{ round: second!.round, payouts: 3 }]);
    const detail = await roundDetail(second!.round);
    expect(detail).toMatchObject({ status: "paid", pot: (pot - first.paid + BigInt(sale!.proceeds!)).toString() });
    const mended = detail.payouts.find((p) => p.wallet === coin.holder.publicKey.toBase58())!;
    expect(mended).toMatchObject({ status: "paid" });

    // Nothing twice: every wallet holds exactly what its payouts marked paid say, each under a transaction, and what
    // the coin's sales brought in is what was paid and what is still in the pot.
    for (const w of everyone) {
      const received = (await payoutsOf(w.publicKey, coin.mint)).filter((p) => p.status === "paid");
      expect((await tokenBalance(account(w))) - before.get(w)!, w.publicKey.toBase58()).toBe(sum(received.map((p) => p.amount)) - (w === others[0] ? 10_000_000n : 0n));
    }
    const after = await rewards(coin.mint);
    expect(BigInt(after.sales!.proceeds)).toBe(BigInt(after.waiting.pot) + first.paid + BigInt(detail.paid));
  });

  mine("is set aside when the issuer has frozen the holder's account, and the others of its batch are paid", async () => {
    const coin = await freezableCoin({ symbol: "FRZN" });
    const others = [await holderOf(coin, 20_000_000n), await holderOf(coin, 15_000_000n)];
    const account = (w: Keypair) => quoteAccount(coin.quote, w.publicKey);
    const before = new Map(await Promise.all([coin.holder, ...others].map(async (w) => [w, await tokenBalance(account(w))] as const)));
    await freeze(coin.holder.publicKey);

    const run = await engine();
    const opened = run.summary.opened?.filter((o) => o.mint === coin.mint) ?? [];
    expect(opened, JSON.stringify(run)).toHaveLength(1);
    const { byWallet, detail, paid } = await setAsideIn(run, opened[0]!.round, coin.holder.publicKey, others.map((o) => o.publicKey), "the holder's account is frozen");
    for (const o of others) expect((await tokenBalance(account(o))) - before.get(o)!).toBe(BigInt(byWallet.get(o.publicKey.toBase58())!.amount));
    expect(await tokenBalance(account(coin.holder))).toBe(before.get(coin.holder)!);
    expect(BigInt((await rewards(coin.mint)).waiting.pot)).toBe(BigInt(detail.pot) - paid);
  });

  mine("in the coin can be blocked one way, an account that takes no transfer without a memo, and is set aside for it; a coin's account cannot change hands or be frozen", async () => {
    const coin = await rewardCoin({ symbol: "MEMO", rewardTax: "500" });
    const holders = [await fundedWallet(), await fundedWallet(), await fundedWallet()];
    for (const h of holders) await traded(h, coin.mint, "buy", 200_000_000n);
    const [blocked, ...others] = holders as [Keypair, Keypair, Keypair];
    const mint = new PublicKey(coin.mint);
    const account = (w: Keypair) => getAssociatedTokenAddressSync(mint, w.publicKey, false, TOKEN_2022_PROGRAM_ID);

    // The two ways a Quote Asset's account is lost to its holder do not exist for a coin: nobody can freeze an account
    // of it, and the account at a wallet's address can never be handed to another key.
    expect((await getMint(connection(), mint, "confirmed", TOKEN_2022_PROGRAM_ID)).freezeAuthority).toBeNull();
    const stranger = await fundedWallet(1);
    const handover = new Transaction().add(createSetAuthorityInstruction(account(blocked), blocked.publicKey, AuthorityType.AccountOwner, stranger.publicKey, [], TOKEN_2022_PROGRAM_ID));
    // Token-2022's ImmutableOwner.
    await expect(sendAndConfirmTransaction(connection(), handover, [blocked], { commitment: "confirmed" })).rejects.toThrow(/custom program error: 0x22/);

    // What a holder can do to its own Token-2022 account is ask for a memo with every transfer in, which a payout
    // does not carry: the batch cannot land with that payout in it.
    await sendAndConfirmTransaction(connection(), new Transaction().add(
      createReallocateInstruction(account(blocked), blocked.publicKey, [ExtensionType.MemoTransfer], blocked.publicKey, [], TOKEN_2022_PROGRAM_ID),
      createEnableRequiredMemoTransfersInstruction(account(blocked), blocked.publicKey, [], TOKEN_2022_PROGRAM_ID),
    ), [blocked], { commitment: "confirmed" });
    const before = new Map(await Promise.all(holders.map(async (w) => [w, await tokenBalance(account(w))] as const)));

    const run = await engine();
    const opened = run.summary.opened?.filter((o) => o.mint === coin.mint) ?? [];
    expect(opened, JSON.stringify(run)).toHaveLength(1);
    const { byWallet } = await setAsideIn(run, opened[0]!.round, blocked.publicKey, others.map((o) => o.publicKey), "the holder's account takes no transfer without a memo");
    // A coin payout withholds the coin's tax on the way, so a holder's balance rises by less than the payout, and by something.
    for (const o of others) {
      const gained = (await tokenBalance(account(o))) - before.get(o)!;
      expect(gained).toBeGreaterThan(0n);
      expect(gained).toBeLessThan(BigInt(byWallet.get(o.publicKey.toBase58())!.amount));
    }
    expect(await tokenBalance(account(blocked))).toBe(before.get(blocked)!);
  });

  mine("of an earnings round is set aside the same way: the others are paid, the Ledger holds what was sent and no more, and the amount is back in the coin's pot", async () => {
    // A standard coin whose Creator Earnings go to its holders, in USDC. A trader who keeps nothing makes the volume
    // that fills the Creator's share.
    const coin = { ...(await rewardCoin({ symbol: "DIVS", quoteMint: USDC.toBase58(), earningsDestination: "holders" })), quote: USDC };
    // Small holdings: with the trader's 60 the curve stays short of selling out.
    const holders = [await holderOf(coin, 30_000_000n), await holderOf(coin, 20_000_000n), await holderOf(coin, 10_000_000n)];
    const trader = await fundedWallet();
    await mintLocalQuote(connection(), USDC, trader.publicKey, 200_000_000n);
    for (let i = 0; i < 2; i++) {
      await traded(trader, coin.mint, "buy", 60_000_000n);
      // A standard coin is a classic SPL Token.
      await traded(trader, coin.mint, "sell", await tokenBalance(getAssociatedTokenAddressSync(new PublicKey(coin.mint), trader.publicKey)));
    }
    await job("fee-collector");
    await job("creator-forward");
    const [blocked, ...others] = holders as [Keypair, Keypair, Keypair];
    const [open] = await payoutsOf(blocked.publicKey, coin.mint);
    expect(open).toMatchObject({ source: "earnings", status: "unpaid" });
    const round = open!.round;
    const before = new Map(await Promise.all(holders.map(async (w) => [w, await tokenBalance(usdcAccount(w.publicKey))] as const)));
    const waiting = await earnings(coin.mint);
    await handOver(blocked);

    const run = await engine();
    const { byWallet, paid, returned } = await setAsideIn(run, round, blocked.publicKey, others.map((o) => o.publicKey), "the account at the holder's address belongs to another key");
    for (const o of others) expect((await tokenBalance(usdcAccount(o.publicKey))) - before.get(o)!).toBe(BigInt(byWallet.get(o.publicKey.toBase58())!.amount));
    expect(await tokenBalance(usdcAccount(blocked.publicKey))).toBe(before.get(blocked)!);

    // The Ledger: one `holder_dividend` entry for each payout transaction that landed, its amount what that one sent.
    // What was set aside left no wallet and is on no entry.
    const entries = await ledgerOf("holder_dividend", coin.mint);
    expect(new Map(entries.map((e) => [e.signature, e.amount]))).toEqual(new Map(others.map((o) => { const p = byWallet.get(o.publicKey.toBase58())!; return [p.signature!, p.amount]; })));
    expect(sum(entries.map((e) => e.amount))).toBe(paid);
    // The coin's pot: committed to the round while it paid, the amount set aside waits for the next round again.
    const after = await earnings(coin.mint);
    expect(after).toMatchObject({ collected: waiting.collected, applied: paid.toString(), totals: { paidToHolders: paid.toString(), rounds: 1 } });
    expect(BigInt(after.waiting!) - BigInt(waiting.waiting!)).toBe(returned);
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
