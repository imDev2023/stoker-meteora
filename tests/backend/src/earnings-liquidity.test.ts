// The `liquidity` Creator Earnings Destination (ADR 0011, #184) over a coin's life: a Creator fixes at launch that their
// share of the platform's revenue on the coin becomes locked liquidity. Before Graduation the share waits in the coin's
// pot and never reaches the Creator's wallet. After it, the Creator Forward adds the pot to the coin's one locked
// position (ADR 0031) whenever it is worth an addition, the coins one addition left going into the next, and an addition
// whose run died is settled by its signature and never made twice. Every addition is held to the plan made from the pool
// as the test read it. `meteora-liquidity.test.ts` holds the first addition of a pool paired with USDC and of a Reward
// Launch's pool to the same; what is here is what happens around an addition and after it.
//
// On an API of this file's own, since every figure is exact, which reads the chain through a stand-in (`./solana-rpc`):
// that is how an addition gets lost on its way. Everything else passes through it untouched.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PublicKey, SystemProgram, Transaction, sendAndConfirmTransaction, type Keypair, type VersionedTransaction } from "@solana/web3.js";
import { TOKEN_2022_PROGRAM_ID, TOKEN_PROGRAM_ID, getAssociatedTokenAddressSync } from "@solana/spl-token";
import BN from "bn.js";
import { liquidityCoinAccount, rewardTaxFee, WSOL_MINT } from "@launchpad/chain";
import { planAdditionWithQuote } from "@launchpad/chain/meteora";
import { CoinEarnings, CoinRewards, CreatorForwardList, LedgerPage } from "@launchpad/contract";
import { SOL, coinsOf, confirmOutcome, connection, deliverWebhook, env, fundedWallet, getLaunch, launch, tokenBalance, trade, trades } from "./client";
import { chainNow, expectLocked, graduatedIn, poolOf, standing, type Graduated } from "./locked-position";
import { startMeteoraApi, unknownSignature, type MeteoraApi } from "./meteora";
import { startSolanaRpcStandIn, type SolanaRpcStandIn } from "./solana-rpc";

const WSOL = WSOL_MINT.toBase58();
const big = (v: { toString(): string }) => BigInt(v.toString());
const bn = (v: bigint) => new BN(v.toString());

let rpc: SolanaRpcStandIn;
let api: MeteoraApi;
beforeAll(async () => {
  rpc = await startSolanaRpcStandIn(env().rpcUrl);
  // No alert webhook: a run this file fails on purpose raises an alert that is this API's own and nobody else's to count.
  api = await startMeteoraApi({ RPC_URL: rpc.url, ALERT_WEBHOOK_URL: "" });
}, 300_000);
afterAll(async () => {
  await api?.stop();
  await rpc?.stop();
});

/** A test on this file's API; afterwards the stand-in is a plain proxy again, whatever the test left on it. */
const mine = (name: string, work: () => Promise<void>, timeout = 240_000) =>
  it(name, () =>
    api.on(async () => {
      try {
        await work();
      } finally {
        rpc.beforeSend = null;
      }
    }), timeout);

const call = (path: string) => fetch(`${env().apiUrl}${path}`);
const ops = () => api.operations.publicKey;

type Buyback = { mint: string; kind: string; venue: string; signature: string; outcome: string; spent: string | null; coins: string | null; error?: string };
type Forwarded = {
  sent: { creator: string }[];
  rules: { settled: { signature: string; outcome: string }[]; buybacks: Buyback[]; belowMinimum: number; skipped: { mint: string; reason: string }[]; problems: string[] };
};
type Collected = { sent: { purpose: string; subject: string; signature: string; outcome: string }[]; problems: string[] };

/** One run of a job, which must succeed; returns what it did. */
async function ran<T>(name: "fee-collector" | "creator-forward") {
  const run = await api.job(name);
  expect(run.status, JSON.stringify(run)).toBe("succeeded");
  return run.summary as T;
}
const collect = () => ran<Collected>("fee-collector");
const forward = () => ran<Forwarded>("creator-forward");

const earningsOf = async (mint: string) => CoinEarnings.parse(await (await call(`/v1/launches/${mint}/earnings`)).json());
const ledgerOf = async (kind: string, mint: string) =>
  LedgerPage.parse(await (await call(`/v1/ledger?kind=${kind}&limit=100`)).json()).entries.filter((e) => e.launch?.mint === mint).sort((a, b) => a.index - b.index);
/** What a token account holds; nothing when it is not there. */
const heldAt = async (address: PublicKey) => ((await connection().getAccountInfo(address, "confirmed")) ? tokenBalance(address) : 0n);

type Coin = { mint: string; creator: Keypair; trader: Keypair; taxBps: number; program: PublicKey };

/** A coin paired with SOL whose Creator Earnings go to liquidity, launched through the API and indexed. */
async function liquidityCoin(taxBps = 0): Promise<Coin> {
  const creator = await fundedWallet();
  const { prepared, signature } = await launch(creator, { earningsDestination: "liquidity", ...(taxBps ? { rewardTax: String(taxBps) } : {}) });
  await deliverWebhook([signature]);
  return { mint: prepared.mint, creator, trader: await fundedWallet(50), taxBps, program: taxBps ? TOKEN_2022_PROGRAM_ID : TOKEN_PROGRAM_ID };
}

/** Buys the rest of the curve and has the graduation watch graduate the coin. */
async function graduate(coin: Coin) {
  const bought = await trade(coin.trader, coin.mint, "buy", SOL(2));
  expect(bought.quote.completesCurve).toBe(true);
  await deliverWebhook([bought.signature]);
  await api.watchGraduations();
  return graduatedIn((await getLaunch(coin.mint)).launch!.graduation!.signature);
}

/** A buy in a standard coin's pool and a sale of everything it bought, both indexed: trading that pays the pool's fee. */
async function roundTrip(coin: Coin, amount: bigint) {
  const before = await coinsOf(coin.mint, coin.trader);
  const buy = await trade(coin.trader, coin.mint, "buy", amount);
  const sell = await trade(coin.trader, coin.mint, "sell", (await coinsOf(coin.mint, coin.trader)) - before);
  await deliverWebhook([buy.signature, sell.signature]);
}

/** The rule's own account of the coin, and the wallet's associated one, which the rule must never use, with what each holds. */
async function accountsOf(coin: Coin) {
  const mint = new PublicKey(coin.mint);
  const { address } = await liquidityCoinAccount(ops(), mint, coin.program);
  return { address, onHand: await heldAt(address), walletCoins: await heldAt(getAssociatedTokenAddressSync(mint, ops(), true, coin.program)) };
}

/** What the rule plans from a pool for a pot with `held` coins on hand, by the package's own arithmetic. */
async function planned(pool: Awaited<ReturnType<typeof poolOf>>, coin: Coin, pot: bigint, held: bigint) {
  const plan = planAdditionWithQuote(pool, { amount: bn(pot), held: bn(held), currentPoint: await chainNow(), tax: rewardTaxFee(coin.taxBps) });
  expect(plan?.buy, "an addition for the pot").toBeTruthy();
  return { ...plan!, buy: plan!.buy! };
}

/**
 * One run of the rule for the coin, checked against the chain: what its one transaction did to the pool, the position
 * and the rule's account must be exactly what the plan from the pool as it stood says. `freed` is what a buyback the run
 * settles first gives back to the pot.
 */
async function addLiquidity(coin: Coin, g: Graduated, freed = 0n) {
  const page = await earningsOf(coin.mint);
  const pot = BigInt(page.waiting!) + freed;
  const [pool, stood, before] = [await poolOf(g.pool), await standing(g), await accountsOf(coin)];
  const plan = await planned(pool, coin, pot, before.onHand);
  expect(big(plan.budget)).toBeLessThanOrEqual(pot);

  const { rules } = await forward();
  const [sent, ...more] = rules.buybacks.filter((b) => b.mint === coin.mint);
  expect(more).toEqual([]);
  const bought = big(plan.buy.coins);
  const spent = big(plan.buy.amountIn) + big(plan.quote.transfer);
  expect(sent, JSON.stringify(rules)).toEqual({ mint: coin.mint, kind: "liquidity", venue: "pool", signature: expect.any(String), outcome: "landed", spent: spent.toString(), coins: bought.toString() });
  await expectLocked(sent!.signature, g, stood, big(plan.liquidity));

  // The rule's own account: what was on hand, plus the coins bought, less what the deposit took. The wallet's own
  // account of the coin is not touched, and SOL was wrapped for the transaction alone.
  const after = await accountsOf(coin);
  expect(after.onHand - before.onHand).toBe(bought - big(plan.coins.transfer));
  expect(after.walletCoins).toBe(before.walletCoins);
  expect(await connection().getAccountInfo(getAssociatedTokenAddressSync(WSOL_MINT, ops(), true), "confirmed")).toBeNull();

  // The earnings page: the buyback with what it spent and added, and the pot down by exactly what was spent.
  const now = await earningsOf(coin.mint);
  expect(now.buybacks.find((b) => b.signature === sent!.signature)).toMatchObject({
    kind: "liquidity", venue: "pool", status: "landed", spent: spent.toString(), coins: bought.toString(), burned: null,
    liquidity: {
      coins: plan.coins.added.toString(), quote: plan.quote.added.toString(), lpAmount: plan.liquidity.toString(), feeKey: g.nftMint.toBase58(), lockedLiquidity: g.position.toBase58(),
    },
  });
  expect(BigInt(now.waiting!)).toBe(pot - spent);
  expect(now.waitsForGraduation).toBe(false);
  // The Ledger: the Quote Asset that left the wallet, then the coins that went into the pool.
  expect((await ledgerOf("creator_liquidity", coin.mint)).filter((e) => e.signature === sent!.signature).map((e) => [e.index, e.asset.mint, e.amount, e.source, e.destination])).toEqual([
    [0, WSOL, spent.toString(), ops().toBase58(), g.pool.toBase58()],
    [1, coin.mint, plan.coins.added.toString(), ops().toBase58(), g.pool.toBase58()],
  ]);
  return { signature: sent!.signature, rules, plan, pool, pot, spent, before, after };
}

/** What the rule's row of a coin says of every addition it wrote down, oldest first. */
const rowsOf = async (mint: string) => [...(await api.sql<{ signature: string; status: string }[]>`select signature, status from creator_buybacks where mint = ${mint} order by created_at`)];

describe("a coin whose Creator Earnings go to liquidity", () => {
  let coin: Coin;
  let graduated: Graduated;
  let first: Awaited<ReturnType<typeof addLiquidity>>;

  mine("keeps the share waiting in its pot before Graduation, and forwards none of it to the Creator", async () => {
    coin = await liquidityCoin();
    const buy = await trade(coin.trader, coin.mint, "buy", SOL(0.4));
    await deliverWebhook([buy.signature]);
    const share = BigInt(buy.quote.fees.platform) / 2n;
    expect(share).toBeGreaterThan(BigInt(env().creatorForwardMinLamports));
    const creatorSol = await connection().getBalance(coin.creator.publicKey, "confirmed");

    await collect();
    const { sent, rules } = await forward();
    expect(rules.skipped).toEqual([{ mint: coin.mint, reason: expect.stringMatching(/^waits for Graduation/) }]);
    expect(rules.buybacks).toEqual([]);

    expect(await earningsOf(coin.mint)).toMatchObject({
      destination: "liquidity", collected: share.toString(), withheld: "0", applied: "0", waiting: share.toString(), waitsForGraduation: true, buybacks: [],
      totals: { spent: "0", buybacks: 0, coinsAdded: "0", quoteAdded: "0" },
    });
    // Nothing went to the Creator's wallet.
    expect(sent).toEqual([]);
    expect(CreatorForwardList.parse(await (await call(`/v1/creators/${coin.creator.publicKey.toBase58()}/forwards`)).json()).forwards).toEqual([]);
    expect(await connection().getBalance(coin.creator.publicKey, "confirmed")).toBe(creatorSol);
    // And nothing was bought on the curve with it.
    expect((await trades(coin.mint)).filter((t) => t.trader === ops().toBase58())).toEqual([]);
  });

  mine("adds the pot, less the Graduation Fee, to the coin's locked position once the coin has graduated, and leaves what is worth too little to wait", async () => {
    graduated = await graduate(coin);
    // The collector claims the buyout's Platform Fee and withholds the coin's Graduation Fee out of the pot (ADR 0015).
    await collect();
    const pot = await earningsOf(coin.mint);
    expect(pot).toMatchObject({ waitsForGraduation: false, withheld: env().graduationFeeLamports, applied: "0" });
    expect(BigInt(pot.waiting!)).toBe(BigInt(pot.collected) - BigInt(env().graduationFeeLamports));

    first = await addLiquidity(coin, graduated);
    // The slack the deposit was sized with left a few coins in the rule's account, which is the wallet's, at an address
    // of its own; the wallet's associated account of the coin holds only the few units the curve's rounding left, which
    // the keeper took out at Graduation, and the addition left them alone.
    expect(first.before.onHand).toBe(0n);
    expect(first.after.onHand).toBeGreaterThan(0n);
    const account = (await connection().getParsedAccountInfo(first.after.address, "confirmed")).value!;
    expect((account.data as { parsed: { info: { owner: string; mint: string } } }).parsed.info).toMatchObject({ owner: ops().toBase58(), mint: coin.mint });
    expect(first.after.address.equals(getAssociatedTokenAddressSync(new PublicKey(coin.mint), ops(), true))).toBe(false);
    expect(first.after.walletCoins).toBe(first.before.walletCoins);
    expect(first.after.walletCoins).toBeLessThan(10_000n);

    // What is left of the pot is worth less than an addition must be, and waits.
    const left = await earningsOf(coin.mint);
    expect(left.minLamports).toBe(env().apiVars.LIQUIDITY_ADD_MIN_LAMPORTS);
    expect(BigInt(left.waiting!)).toBeGreaterThan(0n);
    expect(BigInt(left.waiting!)).toBeLessThan(BigInt(left.minLamports!));
    const stood = await standing(graduated);
    const { rules } = await forward();
    expect(rules).toMatchObject({ buybacks: [], skipped: [], belowMinimum: 1 });
    expect(await earningsOf(coin.mint)).toMatchObject({ waiting: left.waiting, applied: left.applied, totals: { buybacks: 1 } });
    expect(await standing(graduated)).toEqual(stood);
  });

  mine("puts the coins the first addition left into the next one, and no collection or sweep takes them meanwhile", async () => {
    // Trading in the pool pays its fee to the position, the additions' liquidity with the rest, and the Creator's share
    // of that is the pot's once it is collected.
    await roundTrip(coin, SOL(0.5));
    const collected = await collect();
    const claims = collected.sent.filter((s) => s.purpose === "pool_fee");
    expect(claims).toMatchObject([{ subject: graduated.nftMint.toBase58(), outcome: "landed" }]);
    const entries = (await ledgerOf("pool_fee", coin.mint)).filter((e) => e.signature === claims[0]!.signature);
    expect(entries.map((e) => e.asset.mint)).toContain(WSOL);
    for (const e of entries) expect(e).toMatchObject({ source: graduated.pool.toBase58(), destination: ops().toBase58() });
    expect((await accountsOf(coin)).onHand).toBe(first.after.onHand);

    const second = await addLiquidity(coin, graduated);
    expect(second.before.onHand).toBe(first.after.onHand);
    // The same pot with no coins on hand would have added less.
    expect(big(second.plan.liquidity)).toBeGreaterThan(big((await planned(second.pool, coin, second.pot, 0n)).liquidity));
    expect((await earningsOf(coin.mint)).totals).toMatchObject({
      buybacks: 2, spent: (first.spent + second.spent).toString(),
      coinsAdded: (big(first.plan.coins.added) + big(second.plan.coins.added)).toString(),
      quoteAdded: (big(first.plan.quote.added) + big(second.plan.quote.added)).toString(),
    });
  });

  mine("adds nothing while an addition of a run that died may still land, and settles it once it has landed: on the Ledger once, the pot spent once", async () => {
    await roundTrip(coin, SOL(0.5));
    await collect();
    const pot = BigInt((await earningsOf(coin.mint)).waiting!);
    const [stood, entries] = [await standing(graduated), await ledgerOf("creator_liquidity", coin.mint)];

    // The run signs the addition, writes it down, and its provider loses it: the run ends without knowing whether it went out.
    let lost: VersionedTransaction | null = null;
    rpc.beforeSend = async (tx) => {
      if (lost || !tx.message.staticAccountKeys.some((k) => k.equals(graduated.position))) return;
      lost = tx;
      throw new Error("the provider dropped the connection");
    };
    const died = await api.job("creator-forward");
    rpc.beforeSend = null;
    expect(died.status, JSON.stringify(died)).toBe("failed");
    expect(lost).not.toBeNull();
    const written = (await rowsOf(coin.mint)).at(-1)!;
    expect(written.status).toBe("sending");

    // While it may still land it is counted at all it may spend, which is the whole pot.
    const waiting = await forward();
    expect(waiting.rules).toMatchObject({ settled: [], buybacks: [] });
    expect(await standing(graduated)).toEqual(stood);
    expect(BigInt((await earningsOf(coin.mint)).waiting!)).toBeLessThan(pot / 20n);
    // And when trading has filled the pot again, nothing is added beside it: the coin is left alone until it is settled.
    await roundTrip(coin, SOL(0.5));
    await collect();
    const more = BigInt((await earningsOf(coin.mint)).waiting!);
    expect(more).toBeGreaterThan(BigInt(env().apiVars.LIQUIDITY_ADD_MIN_LAMPORTS!));
    const beside = await forward();
    expect(beside.rules).toMatchObject({ settled: [], buybacks: [], skipped: [{ mint: coin.mint, reason: "an earlier buyback may still land" }] });
    expect(await standing(graduated)).toEqual(stood);

    // It did go out after all, and lands late.
    const conn = connection();
    const { blockhash, lastValidBlockHeight } = await conn.getLatestBlockhash("confirmed");
    const landed = await confirmOutcome(conn, await conn.sendRawTransaction(lost!.serialize(), { skipPreflight: true }), blockhash, lastValidBlockHeight);
    expect(landed).toEqual({ signature: written.signature, err: null });
    await expectLocked(written.signature, graduated, stood, (await standing(graduated)).locked - stood.locked);

    // The next run finds it landed, books it under its own signature, and only then adds what has come in since.
    const total = BigInt((await earningsOf(coin.mint)).collected) - BigInt(env().graduationFeeLamports);
    const next = await forward();
    expect(next.rules.settled).toEqual([{ signature: written.signature, outcome: "landed" }]);
    expect(next.rules.buybacks).toMatchObject([{ mint: coin.mint, outcome: "landed" }]);
    expect(next.rules.buybacks[0]!.signature).not.toBe(written.signature);
    const booked = (await ledgerOf("creator_liquidity", coin.mint)).filter((e) => !entries.some((b) => b.signature === e.signature));
    const of = (signature: string) => booked.filter((e) => e.signature === signature).map((e) => [e.index, e.asset.mint]);
    expect(of(written.signature)).toEqual([[0, WSOL], [1, coin.mint]]);
    expect(of(next.rules.buybacks[0]!.signature)).toEqual([[0, WSOL], [1, coin.mint]]);
    expect(booked).toHaveLength(4);
    const after = await earningsOf(coin.mint);
    expect(after.buybacks.find((b) => b.signature === written.signature)).toMatchObject({ status: "landed", spent: booked.find((e) => e.signature === written.signature && e.index === 0)!.amount });
    // The pot is what was collected less every addition's spend, each once.
    expect(BigInt(after.waiting!)).toBe(total - BigInt(after.totals.spent));
  });

  mine("frees the budget of an addition that never landed, and goes on adding whenever the pot is worth an addition, until it is not", async () => {
    await roundTrip(coin, SOL(0.5));
    await collect();
    // An addition written down and never seen landing, its blockhash long past.
    const never = unknownSignature();
    await api.sql`insert into creator_buybacks (signature, mint, kind, venue, market, quote_mint, quote_decimals, coin_decimals, budget, lp_amount, fee_key, locked_liquidity, last_valid_block_height)
      values (${never}, ${coin.mint}, 'liquidity', 'pool', ${graduated.pool.toBase58()}, ${WSOL}, 9, 6, 1000, 1, ${graduated.nftMint.toBase58()}, ${graduated.position.toBase58()}, 1)`;
    const freed = await addLiquidity(coin, graduated, 1_000n);
    expect(freed.rules.settled).toEqual([{ signature: never, outcome: "expired" }]);
    expect((await ledgerOf("creator_liquidity", coin.mint)).filter((e) => e.signature === never)).toEqual([]);

    // Each addition's own buy pays the pool's fee too, a little less each time, so the rule runs until what is left is
    // under the minimum.
    await roundTrip(coin, SOL(2));
    await collect();
    let additions = 0;
    for (; ; additions++) {
      const pot = await earningsOf(coin.mint);
      if (BigInt(pot.waiting!) < BigInt(pot.minLamports!)) break;
      expect((await addLiquidity(coin, graduated)).before.onHand).toBeGreaterThan(0n);
      await collect();
    }
    expect(additions).toBeGreaterThanOrEqual(1);
    const stood = await standing(graduated);
    expect((await forward()).rules.buybacks).toEqual([]);
    expect(await standing(graduated)).toEqual(stood);
    expect((await rowsOf(coin.mint)).map((r) => r.status).filter((s) => s !== "landed")).toEqual(["expired"]);
  });
});

describe("a Reward Launch whose Creator Earnings go to liquidity", () => {
  mine("keeps the rule's coins in an account of their own, opened even where a stranger sent SOL first, and never counts them as the holders' tax", async () => {
    const coin = await liquidityCoin(300);
    const graduated = await graduate(coin);
    await collect();
    // Anyone can work out where the rule will keep this coin and send that address SOL before the rule opens it. An
    // account cannot be created at an address that holds lamports, so the rule tops it up and allocates it instead.
    const { address } = await accountsOf(coin);
    await sendAndConfirmTransaction(
      connection(), new Transaction().add(SystemProgram.transfer({ fromPubkey: coin.trader.publicKey, toPubkey: address, lamports: 1_000_000 })), [coin.trader], { commitment: "confirmed" },
    );
    const { plan, after } = await addLiquidity(coin, graduated);
    const account = (await connection().getAccountInfo(address, "confirmed"))!;
    expect(account.owner.equals(TOKEN_2022_PROGRAM_ID)).toBe(true);
    expect(account.lamports).toBe(await connection().getMinimumBalanceForRentExemption(account.data.length));
    // The deposit's transfer of the coin carried the tax on top of what the pool gained; the Quote Asset's carried none.
    expect(big(plan.coins.transfer)).toBeGreaterThan(big(plan.coins.added));
    expect(big(plan.quote.transfer)).toBe(big(plan.quote.added));
    // The rewards page counts the tax the wallet has collected for the holders, which is in its associated account, and
    // never the coins the rule keeps beside it.
    expect(after.onHand).toBeGreaterThan(0n);
    const rewards = CoinRewards.parse(await (await call(`/v1/launches/${coin.mint}/rewards`)).json());
    expect(rewards.waiting.collected).toBe(after.walletCoins.toString());
  });
});
