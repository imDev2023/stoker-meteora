// What the Creator Forward does with a forward its Creator's own account cannot take (stoker-meteora #76): the account
// at the Creator's address handed to another key, frozen by the asset's issuer, or asking for a memo. Such a forward
// waits: nothing is sent or written for it, the other Creators are paid, the job succeeds, and the first run after
// the account can take it pays it, once. A failure that is ours (the operations wallet's own account frozen) still
// fails the job, so its alert means a fault of ours and never a Creator's doing. The failures that count are the
// Reward Engine's own list (`RECIPIENT_FAULTS`, #62), which `reward-engine-faults.test.ts` holds for a Reward Round.
//
// On a stack of its own: the runs here fail on purpose and leave the operations wallet's own account frozen for a
// moment, which would fail every other file's Fee Collector and Creator Forward, and it quotes the unlucky Quote
// Asset, the one Quote Asset of a local chain whose accounts a test can freeze. A second API on that stack reads the
// chain through a stand-in (`./solana-rpc`), which is how a forward that passed its simulation gets to fail on chain.
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import postgres from "postgres";
import { LAMPORTS_PER_SOL, PublicKey, SystemProgram, Transaction, sendAndConfirmTransaction, type Keypair } from "@solana/web3.js";
import { TOKEN_2022_PROGRAM_ID, calculateEpochFee, getAssociatedTokenAddressSync, getMint, getTransferFeeConfig } from "@solana/spl-token";
import { WSOL_MINT } from "@launchpad/chain";
import { CreatorEarnings, CreatorForwardList, JobRun, LedgerPage, OperatorAlertList } from "@launchpad/contract";
import { LOCAL_QUOTES, mintLocalQuote } from "@launchpad/localnet";
import { startStack } from "@launchpad/stack";
import { SOL, connection, deliverWebhook, env, fundedWallet, launch, onStack, solOf, tokenBalance, trade } from "./client";
import { askForMemo, freeze, handBack, handOver, mendAccounts, quoteAccount, stopAskingForMemo, thaw, unlucky, usdcAccount } from "./refusing-accounts";
import { startApiBehind, startSolanaRpcStandIn, type SolanaRpcStandIn } from "./solana-rpc";

const WSOL = WSOL_MINT.toBase58();
const USDC = LOCAL_QUOTES.USDC;
const TAXQ = LOCAL_QUOTES.TAXQ;
/** An account with no data holds this or nothing: a SOL payment that would leave less in an empty wallet cannot land. */
const RENT_MINIMUM = 890_880n;

type Forward = { creator: string; mint: string; amount: string; signature: string; outcome: string; error?: string };
type Waiting = { creator: string; mint: string; amount: string; reason: string; signature?: string };
type Summary = { sent: Forward[]; waiting: Waiting[]; belowMinimum: number; problems: string[] };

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
    own = await startStack({ unluckyQuote: true });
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

/**
 * A test on this file's own stack: every helper of `./client` acts on it. Afterwards the stand-in is a plain proxy
 * again, and an account a failed test left with a stranger or frozen is mended (`mendAccounts`), so that test alone fails.
 */
const mine = (name: string, work: () => Promise<void>, timeout = 240_000) =>
  test(name, () =>
    onStack(own.env, async () => {
      try {
        await work();
      } finally {
        rpc.skipPreflight = false;
        rpc.beforeSend = null;
        await mendAccounts();
      }
    }), timeout);

const api = (path: string, init?: RequestInit) => fetch(`${env().apiUrl}${path}`, init);
const operator = () => ({ authorization: `Bearer ${env().operatorToken}` });
const operations = () => new PublicKey(env().platform.operationsWallet);

/** One run of the Creator Forward, as the operator starts one: on the stack's API, or on the one behind the stand-in. */
async function forward(opts: { behindStandIn?: boolean } = {}) {
  const res = await fetch(`${opts.behindStandIn ? faulty.url : env().apiUrl}/v1/operator/jobs/creator-forward`, { method: "POST", headers: operator() });
  const run = JobRun.parse(await res.json());
  return { status: res.status, job: run.status, error: run.error, summary: run.summary as Summary };
}

/** A run that must succeed as a job, with no alert left open; returns what it did. */
async function forwarded(opts: Parameters<typeof forward>[0] = {}) {
  const run = await forward(opts);
  expect(run.status, JSON.stringify(run)).toBe(200);
  expect(run).toMatchObject({ job: "succeeded", error: null });
  expect(await jobFailed()).toEqual([]);
  return run.summary;
}

async function collect() {
  const res = await api("/v1/operator/jobs/fee-collector", { method: "POST", headers: operator() });
  expect(res.status, await res.clone().text()).toBe(200);
}

/** The operator's open alert that the Creator Forward's job failed, if there is one. */
const jobFailed = async () =>
  OperatorAlertList.parse(await (await api("/v1/operator/alerts", { headers: operator() })).json()).alerts.filter((a) => a.kind === "job_failed" && a.subject === "creator-forward" && a.resolvedAt === null);

type Creator = { wallet: Keypair; address: string; mint: string };

/**
 * A Creator with one coin paired with `quote`, and a trader's buy of `amount` on its curve, indexed: the Creator has
 * earned half of that buy's Platform Fee, owed once the Fee Collector has run.
 */
async function creatorOf(quote: PublicKey, amount: bigint): Promise<Creator> {
  const wallet = await fundedWallet();
  const { prepared, signature } = await launch(wallet, quote.equals(WSOL_MINT) ? {} : { quoteMint: quote.toBase58() });
  await deliverWebhook([signature]);
  const trader = await fundedWallet();
  if (!quote.equals(WSOL_MINT)) await mintLocalQuote(connection(), quote, trader.publicKey, amount * 2n);
  const buy = await trade(trader, prepared.mint, "buy", amount);
  await deliverWebhook([buy.signature]);
  return { wallet, address: wallet.publicKey.toBase58(), mint: prepared.mint };
}

/** What a Creator's page says of one Quote Asset. */
async function earned(creator: Creator, quote: PublicKey) {
  const page = CreatorEarnings.parse(await (await api(`/v1/creators/${creator.address}/earnings`)).json());
  const asset = page.assets.find((a) => a.quote.mint === quote.toBase58());
  expect(asset, JSON.stringify(page)).toBeDefined();
  return asset!;
}

/** What a Creator is still to be sent of one Quote Asset: all of it earned, something, and nothing of it forwarded. */
async function owed(creator: Creator, quote: PublicKey) {
  const asset = await earned(creator, quote);
  expect(asset).toMatchObject({ forwarded: "0", pending: asset.earned });
  expect(BigInt(asset.pending)).toBeGreaterThan(0n);
  return BigInt(asset.pending);
}

const of = <T extends { creator: string }>(list: T[] | undefined, creator: Creator) => (list ?? []).filter((f) => f.creator === creator.address);
/** The forwards a Creator's page lists: the ones paid or on their way. */
const listed = async (creator: Creator) => CreatorForwardList.parse(await (await api(`/v1/creators/${creator.address}/forwards`)).json()).forwards;
/** The Ledger's Creator Forwards to one Creator. */
const onLedger = async (creator: Creator) =>
  LedgerPage.parse(await (await api("/v1/ledger?kind=creator_forward&limit=100")).json()).entries.filter((e) => e.destination === creator.address);
/** Every forward ever written down for a Creator, whatever became of it, oldest first. */
const written = async (creator: Creator) =>
  [...(await db<{ signature: string; status: string; amount: string; error: string | null }[]>`
    select signature, status, amount, error from creator_forwards where creator = ${creator.address} order by created_at`)];
const transactionError = async (signature: string) => (await connection().getTransaction(signature, { commitment: "confirmed", maxSupportedTransactionVersion: 0 }))?.meta?.err;

/** A forward waits: nothing was sent or written for it, the Creator's page still owes the amount, and no Ledger entry names it. */
async function waits(summary: Summary, creator: Creator, quote: PublicKey, amount: bigint, reason: string) {
  expect(of(summary.waiting, creator)).toEqual([{ creator: creator.address, mint: quote.toBase58(), amount: amount.toString(), reason }]);
  expect(of(summary.sent, creator)).toEqual([]);
  expect(summary.problems.filter((p) => p.includes(creator.address))).toEqual([]);
  expect(await earned(creator, quote)).toMatchObject({ forwarded: "0", pending: amount.toString() });
  expect(await listed(creator)).toEqual([]);
  expect(await onLedger(creator)).toEqual([]);
}

/**
 * A forward was paid, by this run and once in all: one transaction that landed, one `paid` row, one Ledger entry from
 * the operations wallet for the amount, and nothing left owed. Returns its signature.
 */
async function paidOnce(summary: Summary, creator: Creator, quote: PublicKey, amount: bigint) {
  expect(of(summary.waiting, creator)).toEqual([]);
  expect(of(summary.sent, creator)).toMatchObject([{ mint: quote.toBase58(), amount: amount.toString(), outcome: "paid" }]);
  const { signature } = of(summary.sent, creator)[0]!;
  expect(await transactionError(signature)).toBeNull();
  expect((await written(creator)).filter((f) => f.status === "paid")).toEqual([{ signature, status: "paid", amount: amount.toString(), error: null }]);
  expect(await listed(creator)).toMatchObject([{ signature, amount: amount.toString(), status: "paid" }]);
  expect((await onLedger(creator)).map((e) => [e.signature, e.asset.mint, e.amount, e.source])).toEqual([[signature, quote.toBase58(), amount.toString(), operations().toBase58()]]);
  expect(await earned(creator, quote)).toMatchObject({ forwarded: amount.toString(), pending: "0" });
  return signature;
}

describe("a forward the Creator's own account cannot take (#76)", () => {
  mine("waits while the account at the Creator's address belongs to another key: the other Creators are paid, the job succeeds run after run, and the first run after the account is handed back pays it once", async () => {
    // Three Creators owed USDC, the one whose account will refuse it owed the most, so its forward is the first tried.
    const [blocked, second, third] = [await creatorOf(USDC, 60_000_000n), await creatorOf(USDC, 40_000_000n), await creatorOf(USDC, 20_000_000n)] as const;
    const everyone = [blocked, second, third];
    // A Creator who holds some USDC already: the account at the wallet's address exists, and is the Creator's to give away.
    await mintLocalQuote(connection(), USDC, blocked.wallet.publicKey, 5_000_000n);
    const account = (c: Creator) => usdcAccount(c.wallet.publicKey);
    await collect();
    const shares = new Map(await Promise.all(everyone.map(async (c) => [c, await owed(c, USDC)] as const)));
    expect(shares.get(blocked)!).toBeGreaterThan(shares.get(second)!);
    // One transaction and its fee is all it costs the Creator: the account at its address is a stranger's now.
    const given = await handOver(blocked.wallet);

    // The stack's own API, the node's preflight on, as the Cron Trigger runs the job.
    const first = await forwarded();
    await waits(first, blocked, USDC, shares.get(blocked)!, "the account at the Creator's address belongs to another key");
    expect(await written(blocked)).toEqual([]);
    expect(await tokenBalance(account(blocked))).toBe(5_000_000n);
    for (const c of [second, third]) {
      await paidOnce(first, c, USDC, shares.get(c)!);
      expect(await tokenBalance(account(c))).toBe(shares.get(c)!);
    }

    // For as long as the account stays a stranger's the forward waits, and no run fails or pays anybody twice.
    const again = await forwarded();
    await waits(again, blocked, USDC, shares.get(blocked)!, "the account at the Creator's address belongs to another key");
    for (const c of [second, third]) expect(of(again.sent, c)).toEqual([]);

    // The account is the Creator's again: the next run pays the whole amount, and no run after it pays any more.
    await handBack(given);
    const mended = await forwarded();
    const signature = await paidOnce(mended, blocked, USDC, shares.get(blocked)!);
    expect(await tokenBalance(account(blocked))).toBe(5_000_000n + shares.get(blocked)!);
    const after = await forwarded();
    for (const c of everyone) expect(of(after.sent, c)).toEqual([]);
    expect(of(after.waiting, blocked)).toEqual([]);

    // The sums: each Creator holds exactly what the Ledger says was sent to it, which is exactly what it earned.
    expect(await written(blocked)).toEqual([{ signature, status: "paid", amount: shares.get(blocked)!.toString(), error: null }]);
    for (const c of everyone) {
      const entries = await onLedger(c);
      expect(entries).toHaveLength(1);
      expect(BigInt(entries[0]!.amount)).toBe(shares.get(c)!);
      expect((await tokenBalance(account(c))) - (c === blocked ? 5_000_000n : 0n)).toBe(shares.get(c)!);
      expect(await earned(c, USDC)).toMatchObject({ earned: shares.get(c)!.toString(), forwarded: shares.get(c)!.toString(), pending: "0" });
    }
  });

  mine("waits while the issuer has the Creator's account frozen, whether the forward is refused before it is sent or fails on chain, and is paid once after the thaw", async () => {
    const creator = await creatorOf(unlucky(), 60_000_000n);
    const other = await creatorOf(unlucky(), 30_000_000n);
    const account = await mintLocalQuote(connection(), unlucky(), creator.wallet.publicKey, 5_000_000n);
    expect(account.equals(quoteAccount(unlucky(), creator.wallet.publicKey))).toBe(true);
    await collect();
    const [share, othersShare] = [await owed(creator, unlucky()), await owed(other, unlucky())];
    await freeze(creator.wallet.publicKey);

    // Frozen before the run: the forward would fail, so it is never sent, and the other Creator is paid.
    const first = await forwarded();
    await waits(first, creator, unlucky(), share, "the Creator's account is frozen");
    expect(await written(creator)).toEqual([]);
    await paidOnce(first, other, unlucky(), othersShare);

    // Frozen between the forward's signing and its landing: the transaction lands and fails, and the run reads the
    // same failure off the chain. The forward waits all the same, and the transaction that failed is on its row.
    await thaw(account);
    let caught = false;
    rpc.skipPreflight = true;
    rpc.beforeSend = async (tx) => {
      if (caught || !tx.message.staticAccountKeys.some((k) => k.equals(account))) return;
      caught = true;
      await freeze(creator.wallet.publicKey);
    };
    const second = await forwarded({ behindStandIn: true });
    rpc.beforeSend = null;
    rpc.skipPreflight = false;
    expect(caught, "the run sent no forward to the Creator").toBe(true);
    const [waiting] = of(second.waiting, creator);
    expect(waiting).toMatchObject({ mint: unlucky().toBase58(), amount: share.toString(), reason: "the Creator's account is frozen" });
    // The token program's AccountFrozen, on the transfer.
    expect(await transactionError(waiting!.signature!)).toEqual({ InstructionError: [1, { Custom: 17 }] });
    expect(await written(creator)).toEqual([{ signature: waiting!.signature, status: "failed", amount: share.toString(), error: JSON.stringify({ InstructionError: [1, { Custom: 17 }] }) }]);
    expect(of(second.sent, creator)).toEqual([]);
    expect(await earned(creator, unlucky())).toMatchObject({ forwarded: "0", pending: share.toString() });
    expect(await onLedger(creator)).toEqual([]);
    expect(await tokenBalance(account)).toBe(5_000_000n);

    // The issuer thaws the account, and the next run pays the amount, once.
    await thaw(account);
    await paidOnce(await forwarded(), creator, unlucky(), share);
    expect(await tokenBalance(account)).toBe(5_000_000n + share);
    expect(of((await forwarded()).sent, creator)).toEqual([]);
  });

  mine("waits while the Creator's account of a Token-2022 Quote Asset takes no transfer without a memo, and is paid once it takes one again", async () => {
    const creator = await creatorOf(TAXQ, 60_000_000n);
    const account = await mintLocalQuote(connection(), TAXQ, creator.wallet.publicKey, 5_000_000n);
    const before = await tokenBalance(account);
    await collect();
    const share = await owed(creator, TAXQ);
    await askForMemo(account, creator.wallet);

    await waits(await forwarded(), creator, TAXQ, share, "the Creator's account takes no transfer without a memo");
    expect(await written(creator)).toEqual([]);
    expect(await tokenBalance(account)).toBe(before);

    await stopAskingForMemo(account, creator.wallet);
    await paidOnce(await forwarded(), creator, TAXQ, share);
    // The Creator receives it less the issuer's own fee, as on any transfer of the asset; the Ledger holds what was sent.
    const mint = await getMint(connection(), TAXQ, "confirmed", TOKEN_2022_PROGRAM_ID);
    const withheld = calculateEpochFee(getTransferFeeConfig(mint)!, BigInt((await connection().getEpochInfo("confirmed")).epoch), share);
    expect(await tokenBalance(getAssociatedTokenAddressSync(TAXQ, creator.wallet.publicKey, false, TOKEN_2022_PROGRAM_ID))).toBe(before + share - withheld);
  });

  mine("in SOL waits while the wallet is empty and the amount is under an account's rent minimum, and is paid once the wallet holds SOL", async () => {
    // Half of a 0.05 SOL buy's Platform Fee: over the forward's minimum and under what an empty wallet can hold.
    const creator = await creatorOf(WSOL_MINT, SOL(0.05));
    await collect();
    const share = await owed(creator, WSOL_MINT);
    expect(share).toBeGreaterThanOrEqual(BigInt(env().creatorForwardMinLamports));
    expect(share).toBeLessThan(RENT_MINIMUM);
    // The Creator moves every lamport out: the wallet is no account at all any more.
    const elsewhere = await fundedWallet(1);
    const all = await solOf(creator.wallet);
    await sendAndConfirmTransaction(connection(), new Transaction().add(
      SystemProgram.transfer({ fromPubkey: creator.wallet.publicKey, toPubkey: elsewhere.publicKey, lamports: all - 5_000n }),
    ), [creator.wallet], { commitment: "confirmed" });
    expect(await solOf(creator.wallet)).toBe(0n);

    const first = await forwarded();
    expect(first.belowMinimum).toBeGreaterThanOrEqual(1);
    expect(of(first.sent, creator)).toEqual([]);
    expect(of(first.waiting, creator)).toEqual([]);
    expect(await written(creator)).toEqual([]);
    expect(await solOf(creator.wallet)).toBe(0n);
    expect(await earned(creator, WSOL_MINT)).toMatchObject({ forwarded: "0", pending: share.toString() });

    // With SOL in the wallet again the same amount can land, and does.
    await sendAndConfirmTransaction(connection(), new Transaction().add(
      SystemProgram.transfer({ fromPubkey: elsewhere.publicKey, toPubkey: creator.wallet.publicKey, lamports: LAMPORTS_PER_SOL / 2 }),
    ), [elsewhere], { commitment: "confirmed" });
    const paid = await forwarded();
    expect(of(paid.sent, creator)).toMatchObject([{ mint: WSOL, amount: share.toString(), outcome: "paid" }]);
    expect(await solOf(creator.wallet)).toBe(BigInt(LAMPORTS_PER_SOL / 2) + share);
    expect(await earned(creator, WSOL_MINT)).toMatchObject({ forwarded: share.toString(), pending: "0" });
  });
});

describe("a forward that fails for a reason of ours", () => {
  mine("fails the job, refused before it is sent or failed on chain, leaves the amount owed, and is paid once when the cause is mended", async () => {
    const creator = await creatorOf(unlucky(), 60_000_000n);
    await collect();
    const share = await owed(creator, unlucky());
    const theirs = quoteAccount(unlucky(), creator.wallet.publicKey);
    // The token program's AccountFrozen on the transfer: the very error a frozen Creator's account gives.
    const frozen = JSON.stringify({ InstructionError: [1, { Custom: 17 }] });

    // The issuer freezes the operations wallet's own account of the asset. The forward would fail, and the fault is
    // not the Creator's: nothing waits, nothing is sent or written, and the run fails as a job, for the operator.
    const ours = await freeze(operations());
    const refused = await forward();
    expect(refused.status, JSON.stringify(refused)).toBe(500);
    expect(refused).toMatchObject({ job: "failed" });
    expect(refused.error).toContain(`the forward of ${share} of ${unlucky().toBase58()} to ${creator.address} would fail: ${frozen}`);
    expect(of(refused.summary.waiting, creator)).toEqual([]);
    expect(of(refused.summary.sent, creator)).toEqual([]);
    expect(await written(creator)).toEqual([]);
    expect((await jobFailed()).map((a) => a.message)).toEqual([expect.stringMatching(/creator-forward job failed/)]);
    expect(await earned(creator, unlucky())).toMatchObject({ forwarded: "0", pending: share.toString() });

    // Frozen between the forward's signing and its landing: the transaction lands and fails. Still ours, still a
    // failed job, and the amount is free for the next run.
    await thaw(ours);
    let caught = false;
    rpc.skipPreflight = true;
    rpc.beforeSend = async (tx) => {
      if (caught || !tx.message.staticAccountKeys.some((k) => k.equals(theirs))) return;
      caught = true;
      await freeze(operations());
    };
    const failed = await forward({ behindStandIn: true });
    rpc.beforeSend = null;
    rpc.skipPreflight = false;
    expect(caught, "the run sent no forward to the Creator").toBe(true);
    expect(failed.status, JSON.stringify(failed)).toBe(500);
    const [sent] = of(failed.summary.sent, creator);
    expect(sent).toMatchObject({ mint: unlucky().toBase58(), amount: share.toString(), outcome: "failed", error: frozen });
    expect(failed.error).toContain(`forward to ${creator.address} of ${unlucky().toBase58()}: failed (${frozen})`);
    expect(of(failed.summary.waiting, creator)).toEqual([]);
    expect(JSON.stringify(await transactionError(sent!.signature))).toBe(frozen);
    expect(await written(creator)).toEqual([{ signature: sent!.signature, status: "failed", amount: share.toString(), error: frozen }]);
    expect(await jobFailed()).toHaveLength(1);
    expect(await onLedger(creator)).toEqual([]);
    expect(await tokenBalance(theirs)).toBe(0n);

    // Our account thawed, the next run pays the amount once, and the alert is over.
    await thaw(ours);
    await paidOnce(await forwarded(), creator, unlucky(), share);
    expect(await tokenBalance(theirs)).toBe(share);
    expect(of((await forwarded()).sent, creator)).toEqual([]);
  });
});
