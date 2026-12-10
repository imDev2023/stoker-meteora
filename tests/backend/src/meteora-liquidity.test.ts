// Locked liquidity additions on Meteora (stoker-meteora #15, ADR 0031): every rule that puts value into a coin's own
// pool adds to the one position Graduation made, the platform's, and locks the addition in the same transaction. Through
// an API whose launches go to Meteora: a Stoke Launch's whole tax, a Reward Launch's Reward Liquidity share on a pool
// paired with USDC, and a Creator Earnings Destination of `liquidity` on a pool paired with SOL and on one paired with
// USDC. Each addition is held to the plan made from the pool as the test read it, to the raw unit; the position stays
// the only one on its pool and gives nothing back; the Ledger books both sides and no revenue; an addition worth less
// than the minimum waits, and so does one whose Quote Asset has no price.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Keypair, PublicKey, Transaction, TransactionInstruction } from "@solana/web3.js";
import {
  TOKEN_2022_PROGRAM_ID, TOKEN_PROGRAM_ID, createAssociatedTokenAccountIdempotentInstruction, getAccount, getAssociatedTokenAddressSync, getTransferFeeAmount,
} from "@solana/spl-token";
import BN from "bn.js";
import { LIQUIDITY_BUY_SLIPPAGE_BPS, liquidityCoinAccount, rewardLiquidityQuoteAccount, rewardTaxFee, WSOL_MINT } from "@launchpad/chain";
import {
  METEORA, decodeGraduatedPool, decodeLockedAddition, decodeMeteoraTransaction, decodePosition, meteoraInstructionName, meteoraPdas, planAdditionWithCoins, planAdditionWithQuote,
  type MeteoraGraduation,
} from "@launchpad/chain/meteora";
import { CoinEarnings, CoinLiquidityTax, CoinRewards, JobRun, LaunchSummary, LedgerPage, PreparedLaunch } from "@launchpad/contract";
import { LOCAL_QUOTES, mintLocalQuote } from "@launchpad/localnet";
import { SOL, confirmOutcome, connection, deliverWebhook, env, fundedWallet, getLaunch, launch, prepare, rawTransaction, signAndSend, tokenBalance, trade, trades } from "./client";
import { startMeteoraApi, type MeteoraApi } from "./meteora";
import { startPriceStandIn, type PriceStandIn } from "./priceStandIn";

const WSOL = WSOL_MINT.toBase58();
const { USDC } = LOCAL_QUOTES;
const big = (v: { toString(): string }) => BigInt(v.toString());
const bn = (v: bigint) => new BN(v.toString());
/** What a Token-2022 transfer of `amount` withholds at `bps`: the rate, rounded up to a whole raw unit. */
const taxOn = (amount: bigint, bps: number) => (amount * BigInt(bps) + 9_999n) / 10_000n;

let api: MeteoraApi;
let market: PriceStandIn;
beforeAll(async () => {
  // SOL at 150 USD and USDC at 1, as the other files of Meteora's Quote Assets set them.
  market = await startPriceStandIn();
  for (const [mint, usd, liquidity] of [[WSOL, 150, 2_500_000_000], [USDC.toBase58(), 1, 900_000_000]] as const) {
    market.tokens.set(mint, { isVerified: true, liquidity, tags: ["verified"] });
    market.prices.set(mint, usd);
  }
  api = await startMeteoraApi({ PRICE_SOURCE: "jupiter", JUPITER_API_URL: market.url, ALERT_WEBHOOK_URL: "" });
}, 300_000);
afterAll(async () => {
  await api?.stop();
  await market?.stop();
});

const onMeteora = (name: string, work: () => Promise<void>, timeout = 420_000) => it(name, () => api.on(work), timeout);
const call = (path: string, init?: RequestInit) => fetch(`${env().apiUrl}${path}`, init);
const operator = () => ({ authorization: `Bearer ${env().operatorToken}` });
const ops = () => api.operations.publicKey;
/** The least a liquidity addition must be worth on this stack, in lamports. */
const minimum = () => BigInt(api.stack.apiVars.LIQUIDITY_ADD_MIN_LAMPORTS!);

type Added = {
  mint: string; signature: string; outcome: string; coinsSold: string | null; coinsAdded: string | null; quoteAdded: string | null; position: string;
  plannedFrom: { coins: string; quote: string; coinReserve: string; quoteReserve: string };
};
type EngineSummary = {
  collected: { mint: string; amount: string; transactions: string[] }[];
  liquidityAdded: Added[];
  liquidityWaiting: { mint: string; reason: string }[];
  sold: { mint: string }[];
  opened: { mint: string; round: string; amount: string }[];
  problems: string[];
};
/** One run of the Reward Engine, as the operator starts one; it must succeed. */
async function engine() {
  const res = await call("/v1/operator/jobs/reward-rounds", { method: "POST", headers: operator() });
  const run = JobRun.parse(await res.json());
  expect(res.status, JSON.stringify(run)).toBe(200);
  return run.summary as EngineSummary;
}

type Buyback = { mint: string; kind: string; venue: string; signature: string; outcome: string; spent: string | null; coins: string | null; error?: string };
type ForwardSummary = { rules: { buybacks: Buyback[]; belowMinimum: number; skipped: { mint: string; reason: string }[]; problems: string[] } };
async function job<T>(name: "fee-collector" | "creator-forward") {
  const run = await api.job(name);
  if (run.status !== "succeeded") throw new Error(`${name} failed: ${JSON.stringify(run)}`);
  return run.summary as T;
}

const ledgerOf = async (kind: string, mint: string) =>
  LedgerPage.parse(await (await call(`/v1/ledger?kind=${kind}&limit=100`)).json()).entries.filter((e) => e.launch?.mint === mint).sort((a, b) => a.index - b.index);
/** Every Ledger entry of one transaction, whatever its kind. */
const ledgerOfTransaction = async (signature: string) =>
  LedgerPage.parse(await (await call("/v1/ledger?limit=100")).json()).entries.filter((e) => e.signature === signature).sort((a, b) => a.index - b.index);
const liquidityTax = async (mint: string) => CoinLiquidityTax.parse(await (await call(`/v1/launches/${mint}/liquidity-tax`)).json());
const rewards = async (mint: string) => CoinRewards.parse(await (await call(`/v1/launches/${mint}/rewards`)).json());
const coinEarnings = async (mint: string) => CoinEarnings.parse(await (await call(`/v1/launches/${mint}/earnings`)).json());
const summaryOf = async (mint: string) => LaunchSummary.parse((await getLaunch(mint)).launch);
/** The tax withheld in one account of a coin, waiting for a harvest. */
const withheldIn = async (address: PublicKey) => getTransferFeeAmount(await getAccount(connection(), address, "confirmed", TOKEN_2022_PROGRAM_ID))?.withheldAmount ?? 0n;
/** What a token account holds; nothing when it is not there. */
const heldAt = async (address: PublicKey) => ((await connection().getAccountInfo(address, "confirmed")) ? tokenBalance(address) : 0n);
/** The account a taxed coin's tax is kept in for its pool, and the Quote Asset account its additions' sales pay into. */
const keptCoins = async (mint: string) => heldAt((await liquidityCoinAccount(ops(), new PublicKey(mint), TOKEN_2022_PROGRAM_ID, "reward")).address);
const keptQuote = async (mint: string) => heldAt((await rewardLiquidityQuoteAccount(ops(), new PublicKey(mint), TOKEN_PROGRAM_ID)).address);
/** The chain's clock, which a pool's fee and its opening are judged by. */
const chainNow = async () => new BN((await connection().getBlockTime(await connection().getSlot("confirmed"))) ?? Math.floor(Date.now() / 1000));

type Coin = { mint: string; quote: PublicKey; creator: Keypair };
type Graduated = { pool: PublicKey; position: PublicKey; nftMint: PublicKey };

/** A coin launched through the API and indexed. */
async function coinOf(form: Record<string, string>, quote: PublicKey = WSOL_MINT): Promise<Coin> {
  const creator = await fundedWallet(10);
  const done = await launch(creator, { ...form, quoteMint: quote.toBase58() });
  expect(await (await deliverWebhook([done.signature])).json()).toMatchObject({ launched: 1 });
  return { mint: done.prepared.mint, quote, creator };
}

/** A wallet with SOL, and with `amount` of the coin's Quote Asset when that is another asset. */
async function traderFor(coin: Coin, amount: bigint) {
  const trader = await fundedWallet(20);
  if (!coin.quote.equals(WSOL_MINT)) await mintLocalQuote(connection(), coin.quote, trader.publicKey, amount);
  return trader;
}

/** A trade through the API, indexed. */
async function traded(trader: Keypair, coin: Coin, side: "buy" | "sell", amount: bigint) {
  const done = await trade(trader, coin.mint, side, amount);
  await deliverWebhook([done.signature]);
  return done;
}

/** Buys the curve out and has the graduation watch graduate the coin; the pool and the one position its Graduation made. */
async function graduate(coin: Coin): Promise<Graduated> {
  const target = BigInt((await summaryOf(coin.mint)).graduationTarget);
  const buyer = await traderFor(coin, target * 2n);
  const buyout = await traded(buyer, coin, "buy", target * 2n);
  expect(buyout.quote.completesCurve).toBe(true);
  await api.watchGraduations();
  const launched = await summaryOf(coin.mint);
  expect(launched.curve.status).toBe("graduated");
  const pool = meteoraPdas.damm.pool(new PublicKey(coin.mint), coin.quote);
  expect(launched.graduation).toMatchObject({ pool: pool.toBase58() });
  const made = decodeMeteoraTransaction(await rawTransaction(launched.graduation!.signature)).find((e): e is MeteoraGraduation => e.kind === "meteora_graduated")!;
  expect(made.positionOwner!.equals(ops())).toBe(true);
  return { pool, position: made.position, nftMint: made.positionNftMint };
}

const poolOf = async (pool: PublicKey) => decodeGraduatedPool((await connection().getAccountInfo(pool, "confirmed"))!.data);
const positionAt = async (position: PublicKey) => decodePosition((await connection().getAccountInfo(position, "confirmed"))!.data);
/** A position and its pool as they stand: what is locked for good, what is not, and the pool's whole liquidity. */
async function standing(g: Graduated) {
  const [position, pool] = [await positionAt(g.position), await poolOf(g.pool)];
  return {
    locked: big(position.permanentLockedLiquidity), unlocked: big(position.unlockedLiquidity), vested: big(position.vestedLiquidity),
    poolLocked: big(pool.permanentLockLiquidity), poolLiquidity: big(pool.liquidity),
  };
}

/** Every position on a pool, anybody's, read from DAMM v2 itself: a position's account names its pool right after its discriminator. */
async function positionsOn(pool: PublicKey) {
  const accounts = await connection().getProgramAccounts(METEORA.dammV2, { commitment: "confirmed", filters: [{ memcmp: { offset: 8, bytes: pool.toBase58() } }] });
  return accounts.flatMap(({ pubkey, account }) => {
    try {
      return decodePosition(account.data).pool.equals(pool) ? [pubkey.toBase58()] : [];
    } catch {
      return [];
    }
  });
}

/** The DAMM v2 instructions a landed transaction sent, by name and in order, each with its data. */
async function dammInstructions(signature: string) {
  const tx = await connection().getTransaction(signature, { commitment: "confirmed", maxSupportedTransactionVersion: 0 });
  if (!tx) throw new Error(`transaction ${signature} is not served`);
  const message = tx.transaction.message;
  // An addition names every account itself: it uses no lookup table.
  expect(message.addressTableLookups).toEqual([]);
  return message.compiledInstructions
    .filter((ix) => message.staticAccountKeys[ix.programIdIndex]!.equals(METEORA.dammV2))
    .map((ix) => Buffer.from(ix.data))
    .map((data) => ({ name: meteoraInstructionName(METEORA.dammV2, data), data }));
}

/**
 * What every landed addition must have done: raised the position's permanently locked liquidity and the pool's by
 * exactly `liquidity`, in one transaction that added and locked that much and left nothing unlocked, to the coin's one
 * position, which is still the only one on its pool and the only one on record.
 */
async function expectLocked(signature: string, g: Graduated, before: Awaited<ReturnType<typeof standing>>, liquidity: bigint) {
  const after = await standing(g);
  expect(liquidity).toBeGreaterThan(0n);
  expect(after.locked - before.locked).toBe(liquidity);
  expect(after.poolLocked - before.poolLocked).toBe(liquidity);
  expect(after.poolLiquidity - before.poolLiquidity).toBe(liquidity);
  expect([after.unlocked, after.vested]).toEqual([0n, 0n]);
  // The whole of what the pool holds locked is this one position's.
  expect(after.poolLocked).toBe(after.locked);
  const did = decodeLockedAddition(await rawTransaction(signature), g.pool)!;
  expect(did.position.equals(g.position) && did.positionNftMint.equals(g.nftMint)).toBe(true);
  expect([big(did.liquidity), big(did.locked), big(did.totalLocked)]).toEqual([liquidity, liquidity, after.locked]);
  // The addition, then its lock, in the one transaction.
  expect((await dammInstructions(signature)).map((ix) => ix.name).filter((name) => name !== "swap2")).toEqual(["addLiquidity", "permanentLockPosition"]);
  expect(await positionsOn(g.pool)).toEqual([g.position.toBase58()]);
  const recorded = await api.sql<{ nft_mint: string; locked_liquidity: string }[]>`select nft_mint, locked_liquidity from fee_keys where pool = ${g.pool.toBase58()}`;
  expect([...recorded]).toEqual([{ nft_mint: g.nftMint.toBase58(), locked_liquidity: g.position.toBase58() }]);
}

const u64 = (n: bigint) => {
  const b = Buffer.alloc(8);
  b.writeBigUInt64LE(n);
  return b;
};
const u128 = (n: bigint) => Buffer.concat([u64(n & ((1n << 64n) - 1n)), u64(n >> 64n)]);
/** DAMM v2's own two ways of taking liquidity out of a position, by their Anchor discriminators (the IDL the SDK ships). */
const REMOVE = { liquidity: Buffer.from([80, 85, 209, 72, 24, 206, 177, 108]), all: Buffer.from([10, 51, 61, 35, 112, 105, 24, 85]) };
/** DAMM v2's `InsufficientLiquidity` (6023) and `AmountIsZero` (6006): what it answers a withdrawal of liquidity a position does not have free. */
const REFUSALS = [6023, 6006];

/**
 * The platform's own wallet, which holds the position, asks DAMM v2 for liquidity back, a single unit of it and then
 * all of it: the program refuses both, and the position and the pool stand as they stood.
 */
async function expectNothingRemovable(coin: Coin, g: Graduated, coinProgram: PublicKey) {
  const before = await standing(g);
  const payer = await fundedWallet(1);
  const mint = new PublicKey(coin.mint);
  const [coins, quote] = [getAssociatedTokenAddressSync(mint, payer.publicKey, false, coinProgram), getAssociatedTokenAddressSync(coin.quote, payer.publicKey, false, TOKEN_PROGRAM_ID)];
  const account = (pubkey: PublicKey, isWritable = false, isSigner = false) => ({ pubkey, isWritable, isSigner });
  const keys = [
    account(meteoraPdas.damm.poolAuthority), account(g.pool, true), account(g.position, true), account(coins, true), account(quote, true),
    account(meteoraPdas.damm.vault(g.pool, mint), true), account(meteoraPdas.damm.vault(g.pool, coin.quote), true), account(mint), account(coin.quote),
    account(meteoraPdas.damm.positionNftAccount(g.nftMint)), account(ops(), false, true), account(coinProgram), account(TOKEN_PROGRAM_ID),
    account(meteoraPdas.damm.eventAuthority), account(METEORA.dammV2),
  ];
  for (const [name, data] of [["remove_liquidity", Buffer.concat([REMOVE.liquidity, u128(1n), u64(0n), u64(0n)])], ["remove_all_liquidity", Buffer.concat([REMOVE.all, u64(0n), u64(0n)])]] as const) {
    const { blockhash, lastValidBlockHeight } = await connection().getLatestBlockhash("confirmed");
    const tx = new Transaction({ feePayer: payer.publicKey, blockhash, lastValidBlockHeight }).add(
      createAssociatedTokenAccountIdempotentInstruction(payer.publicKey, coins, payer.publicKey, mint, coinProgram),
      createAssociatedTokenAccountIdempotentInstruction(payer.publicKey, quote, payer.publicKey, coin.quote, TOKEN_PROGRAM_ID),
      new TransactionInstruction({ programId: METEORA.dammV2, keys, data }),
    );
    tx.sign(payer, api.operations);
    const outcome = await confirmOutcome(connection(), await connection().sendRawTransaction(tx.serialize(), { skipPreflight: true }), blockhash, lastValidBlockHeight);
    // The third instruction is the withdrawal, and it is the program's own refusal, not a malformed call.
    const [index, reason] = outcome.err?.InstructionError ?? [];
    expect([name, index], JSON.stringify(outcome.err)).toEqual([name, 2]);
    expect(REFUSALS, `${name}: ${JSON.stringify(reason)}`).toContain((reason as { Custom?: number }).Custom);
  }
  expect(await standing(g)).toEqual(before);
  expect([await heldAt(coins), await heldAt(quote)]).toEqual([0n, 0n]);
}

/** What kept coins and Quote Asset are worth in the Quote Asset at a pool's price: the square of its Q64 square-root price. */
const worthAt = (pool: Awaited<ReturnType<typeof poolOf>>, coins: bigint, quote: bigint) => quote + (((coins * big(pool.sqrtPrice)) >> 64n) * big(pool.sqrtPrice) >> 64n);

describe("a Stoke Launch on Meteora", () => {
  let coin: Coin;
  let graduated: Graduated;
  const TAX = 300;

  onMeteora("launches on its tax step's config, the one a Reward Launch of that step uses, and keeps its whole harvest for the pool before Graduation", async () => {
    const creator = await fundedWallet(10);
    const res = await prepare({ creator: creator.publicKey.toBase58(), liquidityTax: String(TAX) });
    expect(res.status, await res.clone().text()).toBe(200);
    const prepared = PreparedLaunch.parse(await res.json());
    expect(prepared.liquidityTax).toEqual({ bps: TAX });
    expect(prepared.rewardTax).toBeNull();
    expect(await (await deliverWebhook([await signAndSend(prepared, creator)])).json()).toMatchObject({ launched: 1 });
    coin = { mint: prepared.mint, quote: WSOL_MINT, creator };
    const launched = await summaryOf(coin.mint);
    expect(launched).toMatchObject({ venue: "meteora", liquidityTax: { bps: TAX }, rewardTax: null });
    // A tax step is one config, whatever the tax is for: a Reward Launch of the same step launches on it too.
    const reward = await coinOf({ rewardTax: String(TAX) });
    expect((await summaryOf(reward.mint)).config).toBe(launched.config);
    const configs = await api.sql<{ config: string }[]>`select config from launch_configs where options = ${`tax-${TAX}`}`;
    expect(configs.map((c) => c.config)).toEqual([launched.config]);

    const trader = await fundedWallet(20);
    await traded(trader, coin, "buy", SOL(0.1));
    await traded(await fundedWallet(5), coin, "buy", SOL(0.04));
    const waiting = (await liquidityTax(coin.mint)).waiting;
    const withheld = BigInt(waiting.inAccounts) + BigInt(waiting.inMint);
    expect(withheld).toBeGreaterThan(0n);
    const run = await engine();
    // The whole harvest is withdrawn into the account kept for the pool, and waits there: the curve has no pool.
    expect(run.collected.find((c) => c.mint === coin.mint)?.amount).toBe(withheld.toString());
    expect(await keptCoins(coin.mint)).toBe(withheld);
    expect(run.liquidityAdded.filter((a) => a.mint === coin.mint)).toEqual([]);
    expect(run.liquidityWaiting.filter((w) => w.mint === coin.mint)).toEqual([{ mint: coin.mint, reason: expect.stringMatching(/^waits for Graduation/) }]);
    // Nothing of it is sold, paid or booked.
    expect([run.sold.filter((s) => s.mint === coin.mint), run.opened.filter((o) => o.mint === coin.mint), await ledgerOf("reward_liquidity", coin.mint)]).toEqual([[], [], []]);
  });

  onMeteora("adds the kept tax to the coin's one locked position once it has graduated, in one transaction that sells about half and locks what it adds", async () => {
    graduated = await graduate(coin);
    const before = await standing(graduated);
    // Graduation left the whole liquidity in one position, locked for good.
    expect([before.unlocked, before.locked]).toEqual([0n, before.poolLocked]);
    const pool = await poolOf(graduated.pool);
    const poolVault = meteoraPdas.damm.vault(graduated.pool, new PublicKey(coin.mint));
    // The buyout and Graduation withheld tax, the pool's vault among the accounts: this run harvests it all and adds everything kept.
    const waiting = (await liquidityTax(coin.mint)).waiting;
    const withheld = BigInt(waiting.inAccounts) + BigInt(waiting.inMint);
    expect(await withheldIn(poolVault)).toBeGreaterThan(0n);
    const onHand = (await keptCoins(coin.mint)) + withheld;
    const plan = planAdditionWithCoins(pool, { coins: bn(onHand), quote: bn(0n), currentPoint: await chainNow(), tax: rewardTaxFee(TAX) })!;
    expect(plan?.sale).toBeTruthy();
    const sale = plan.sale!;

    const run = await engine();
    expect(run.collected.find((c) => c.mint === coin.mint)?.amount).toBe(withheld.toString());
    expect(run.liquidityWaiting.filter((w) => w.mint === coin.mint)).toEqual([]);
    expect(run.problems.filter((p) => p.includes(coin.mint))).toEqual([]);
    const [added, ...more] = run.liquidityAdded.filter((a) => a.mint === coin.mint);
    expect(more).toEqual([]);
    // Planned from the coins this test worked out and the pool as it read it, and landed as planned, to the raw unit.
    expect(added).toMatchObject({
      outcome: "landed", position: graduated.position.toBase58(), coinsSold: sale.coins.toString(), coinsAdded: plan.coins.added.toString(), quoteAdded: plan.quote.added.toString(),
      plannedFrom: { coins: onHand.toString(), quote: "0", coinReserve: pool.tokenAAmount.toString(), quoteReserve: pool.tokenBAmount.toString() },
    });
    await expectLocked(added!.signature, graduated, before, big(plan.liquidity));

    // The sale: about half of what was kept, held to the published slippage under its quote, and it brought what the plan said.
    const [swap, ...rest] = await dammInstructions(added!.signature);
    expect([swap!.name, ...rest.map((ix) => ix.name)]).toEqual(["swap2", "addLiquidity", "permanentLockPosition"]);
    expect([swap!.data.readBigUInt64LE(8), swap!.data.readBigUInt64LE(16)]).toEqual([big(sale.coins), big(sale.minAmountOut)]);
    expect(big(sale.minAmountOut)).toBe((big(sale.amountOut) * BigInt(10_000 - LIQUIDITY_BUY_SLIPPAGE_BPS)) / 10_000n);
    const did = decodeLockedAddition(await rawTransaction(added!.signature), graduated.pool)!;
    expect([big(did.coinsSold), big(did.quoteFromSale), big(did.coinsDeposited)]).toEqual([big(sale.coins), big(sale.amountOut), big(plan.coins.transfer)]);
    expect(big(sale.coins) * 100n).toBeGreaterThan(big(plan.coins.transfer) * 95n);
    expect(big(sale.coins) * 100n).toBeLessThan(big(plan.coins.transfer) * 105n);
    // What the deposit left stays in the tax's own two accounts, for the next addition.
    expect(await keptCoins(coin.mint)).toBe(onHand - big(sale.coins) - big(plan.coins.transfer));
    expect(await keptQuote(coin.mint)).toBe(big(sale.amountOut) - big(plan.quote.transfer));
    // A taxed coin's sale and deposit pay the coin's tax, withheld on the pool's vault for the next harvest.
    expect(await withheldIn(poolVault)).toBe(taxOn(big(sale.coins), TAX) + big(plan.coins.transfer) - big(plan.coins.added));

    // On the Ledger: the sale into the pool, then the coins and the SOL into the locked position; no revenue, no other kind.
    const entries = await ledgerOfTransaction(added!.signature);
    expect(entries.map((e) => [e.kind, e.index, e.asset.mint, e.amount, e.destination])).toEqual([
      ["reward_liquidity", 0, coin.mint, sale.coins.toString(), graduated.pool.toBase58()],
      ["reward_liquidity", 1, coin.mint, plan.coins.added.toString(), graduated.position.toBase58()],
      ["reward_liquidity", 2, WSOL, plan.quote.added.toString(), graduated.position.toBase58()],
    ]);
    expect(entries.every((e) => e.source === ops().toBase58() && e.launch?.mint === coin.mint)).toBe(true);
    expect(await liquidityTax(coin.mint)).toMatchObject({
      coinsAdded: plan.coins.added.toString(), quoteAdded: plan.quote.added.toString(),
      recent: [{ signature: added!.signature, coins: plan.coins.added.toString(), quote: plan.quote.added.toString(), position: graduated.position.toBase58() }],
    });
    // The sale is a trade of the coin like any other, by the operations wallet.
    expect((await trades(coin.mint)).find((t) => t.signature === added!.signature)).toMatchObject({ side: "sell", venue: "pool", trader: ops().toBase58() });
    // Nothing is sold for a payout and no round is opened: the coin pays its holders nothing.
    expect([run.sold.filter((s) => s.mint === coin.mint), run.opened.filter((o) => o.mint === coin.mint)]).toEqual([[], []]);
  });

  onMeteora("gives nothing back: the platform's own wallet cannot take a unit of liquidity out of the position", async () => {
    await expectNothingRemovable(coin, graduated, TOKEN_2022_PROGRAM_ID);
  });

  onMeteora("adds what an addition left while it is worth the minimum, waits once it is worth less, and goes on when a harvest brings more", async () => {
    // Each addition leaves its slack behind, a few hundredths of itself: the runs after it add that, smaller each time,
    // until what is left is worth less than a locked addition must be.
    let waiting: EngineSummary | null = null;
    for (let runs = 0; !waiting; runs++) {
      expect(runs).toBeLessThan(6);
      const before = await standing(graduated);
      const run = await engine();
      const [added] = run.liquidityAdded.filter((a) => a.mint === coin.mint);
      if (!added) waiting = run;
      else await expectLocked(added.signature, graduated, before, (await standing(graduated)).locked - before.locked);
    }
    expect(waiting.liquidityWaiting.filter((w) => w.mint === coin.mint)).toEqual([{ mint: coin.mint, reason: "waits until what is kept is worth a locked position of its own" }]);
    const pool = await poolOf(graduated.pool);
    const [coins, quote] = [await keptCoins(coin.mint), await keptQuote(coin.mint)];
    expect(coins + quote).toBeGreaterThan(0n);
    expect(worthAt(pool, coins, quote)).toBeLessThan(minimum());
    // It waits for as long as that holds: a second run changes nothing.
    const still = await standing(graduated);
    expect((await engine()).liquidityAdded.filter((a) => a.mint === coin.mint)).toEqual([]);
    expect(await standing(graduated)).toEqual(still);
    expect([await keptCoins(coin.mint), await keptQuote(coin.mint)]).toEqual([coins, quote]);

    // A trade withholds more tax; the next run's harvest makes what is kept worth the minimum again, and it is added.
    const trader = await fundedWallet(10);
    await traded(trader, coin, "buy", SOL(0.5));
    const run = await engine();
    const [added] = run.liquidityAdded.filter((a) => a.mint === coin.mint);
    expect(added).toMatchObject({ outcome: "landed", position: graduated.position.toBase58() });
    expect(worthAt(pool, BigInt(added!.plannedFrom.coins), BigInt(added!.plannedFrom.quote))).toBeGreaterThanOrEqual(minimum());
    await expectLocked(added!.signature, graduated, still, (await standing(graduated)).locked - still.locked);
  });
});

describe("a Reward Launch's Reward Liquidity on Meteora, on a pool paired with USDC", () => {
  let coin: Coin;
  let graduated: Graduated;
  const [TAX, SHARE] = [300, 2500];
  const usdcKept = async () => heldAt((await rewardLiquidityQuoteAccount(ops(), new PublicKey(coin.mint), TOKEN_PROGRAM_ID)).address);

  onMeteora("keeps its share of every harvest apart before Graduation, and adds it to the coin's one locked position after, selling for USDC in the coin's own pool", async () => {
    coin = await coinOf({ rewardTax: String(TAX), rewardLiquidity: String(SHARE) }, USDC);
    expect((await summaryOf(coin.mint)).rewardTax).toMatchObject({ bps: TAX, liquidityBps: SHARE });
    const trader = await traderFor(coin, 80_000_000n);
    await traded(trader, coin, "buy", 40_000_000n);
    await traded(await traderFor(coin, 20_000_000n), coin, "buy", 20_000_000n);
    const first = await engine();
    const harvested = BigInt(first.collected.find((c) => c.mint === coin.mint)!.amount);
    // A quarter of the harvest is kept for the pool, and waits: the curve has none.
    expect(await keptCoins(coin.mint)).toBe((harvested * BigInt(SHARE)) / 10_000n);
    expect(first.liquidityWaiting.filter((w) => w.mint === coin.mint)).toEqual([{ mint: coin.mint, reason: expect.stringMatching(/^waits for Graduation/) }]);
    expect(await rewards(coin.mint)).toMatchObject({ liquidity: { bps: SHARE, waiting: (await keptCoins(coin.mint)).toString(), coinsAdded: "0", quoteAdded: "0", recent: [] } });

    graduated = await graduate(coin);
    const before = await standing(graduated);
    const pool = await poolOf(graduated.pool);
    const keptBefore = await keptCoins(coin.mint);
    const run = await engine();
    expect(run.problems.filter((p) => p.includes(coin.mint))).toEqual([]);
    expect(run.liquidityWaiting.filter((w) => w.mint === coin.mint)).toEqual([]);
    const [added] = run.liquidityAdded.filter((a) => a.mint === coin.mint);
    // What is kept now: the share waiting since before Graduation, and a quarter of this run's harvest.
    const onHand = keptBefore + (BigInt(run.collected.find((c) => c.mint === coin.mint)!.amount) * BigInt(SHARE)) / 10_000n;
    const plan = planAdditionWithCoins(pool, { coins: bn(onHand), quote: bn(0n), currentPoint: await chainNow(), tax: rewardTaxFee(TAX) })!;
    expect(added).toMatchObject({
      outcome: "landed", position: graduated.position.toBase58(), coinsSold: plan.sale!.coins.toString(), coinsAdded: plan.coins.added.toString(), quoteAdded: plan.quote.added.toString(),
      plannedFrom: { coins: onHand.toString(), quote: "0", coinReserve: pool.tokenAAmount.toString(), quoteReserve: pool.tokenBAmount.toString() },
    });
    await expectLocked(added!.signature, graduated, before, big(plan.liquidity));
    // The sale paid in USDC, into the Reward Liquidity's own account of it, which keeps what the deposit left.
    expect(await usdcKept()).toBe(big(plan.sale!.amountOut) - big(plan.quote.transfer));
    expect(await keptCoins(coin.mint)).toBe(onHand - big(plan.sale!.coins) - big(plan.coins.transfer));
    // The Ledger books both sides, the Quote Asset's in USDC, and nothing else on that transaction.
    expect((await ledgerOfTransaction(added!.signature)).map((e) => [e.kind, e.index, e.asset.mint, e.asset.decimals, e.amount, e.destination])).toEqual([
      ["reward_liquidity", 0, coin.mint, 6, plan.sale!.coins.toString(), graduated.pool.toBase58()],
      ["reward_liquidity", 1, coin.mint, 6, plan.coins.added.toString(), graduated.position.toBase58()],
      ["reward_liquidity", 2, USDC.toBase58(), 6, plan.quote.added.toString(), graduated.position.toBase58()],
    ]);
    expect(await rewards(coin.mint)).toMatchObject({
      liquidity: { bps: SHARE, coinsAdded: plan.coins.added.toString(), quoteAdded: plan.quote.added.toString(), recent: [{ signature: added!.signature, position: graduated.position.toBase58() }] },
    });
    // The holders' part is theirs all the same: the run opened a round on what the harvest left.
    expect(run.opened.filter((o) => o.mint === coin.mint)).toHaveLength(1);
    await expectNothingRemovable(coin, graduated, TOKEN_2022_PROGRAM_ID);
  });

  onMeteora("waits while the Quote Registry has no price for USDC, however much is kept, and adds once it has one again", async () => {
    // Enough new tax that the share kept is worth the minimum many times over.
    const trader = await traderFor(coin, 60_000_000n);
    await traded(trader, coin, "buy", 60_000_000n);
    await api.sql`update quote_assets set price_sol = null where mint = ${USDC.toBase58()}`;
    const before = await standing(graduated);
    const run = await engine();
    expect(run.liquidityAdded.filter((a) => a.mint === coin.mint)).toEqual([]);
    expect(run.liquidityWaiting.filter((w) => w.mint === coin.mint)).toEqual([{ mint: coin.mint, reason: expect.stringMatching(/^waits for a price of its Quote Asset/) }]);
    expect(await standing(graduated)).toEqual(before);
    // What is kept is far more than the minimum at the price the registry had: it is the missing price that holds it.
    const pool = await poolOf(graduated.pool);
    const kept = worthAt(pool, await keptCoins(coin.mint), await usdcKept());
    expect((kept * 1_000_000_000n) / 150_000_000n).toBeGreaterThan(minimum() * 5n);

    expect((await api.refreshQuotes()).ok).toBe(true);
    const [row] = await api.sql<{ price: string | null }[]>`select price_sol::text as price from quote_assets where mint = ${USDC.toBase58()}`;
    expect(row!.price).not.toBeNull();
    const next = await engine();
    const [added] = next.liquidityAdded.filter((a) => a.mint === coin.mint);
    expect(added).toMatchObject({ outcome: "landed", position: graduated.position.toBase58() });
    await expectLocked(added!.signature, graduated, before, (await standing(graduated)).locked - before.locked);
  });
});

describe("a Creator Earnings Destination of `liquidity` on Meteora", () => {
  // A standard coin's pool, one position over a price range, paired with SOL and with USDC; and a Reward Launch's
  // Compounding pool, whose coin withholds its tax from the coins the buy delivers and from the coins the deposit sends.
  for (const [name, quote, buys, taxBps] of [["SOL", WSOL_MINT, SOL(0.4), 0], ["USDC", USDC, 60_000_000n, 0], ["SOL, of a Reward Launch", WSOL_MINT, SOL(0.4), 300]] as const) {
    onMeteora(`a pool paired with ${name}: the pot waits for Graduation, then buys the coin and adds to the coin's one locked position, locked in the same transaction`, async () => {
      const coin = await coinOf({ earningsDestination: "liquidity", ...(taxBps ? { rewardTax: String(taxBps) } : {}) }, quote);
      const coinProgram = taxBps ? TOKEN_2022_PROGRAM_ID : TOKEN_PROGRAM_ID;
      const mine = <T extends { mint: string }>(list: T[]) => list.filter((x) => x.mint === coin.mint);
      await traded(await traderFor(coin, buys), coin, "buy", buys);
      await job("fee-collector");
      // Before Graduation the pot waits, whole: the curve has no pool.
      const early = await job<ForwardSummary>("creator-forward");
      expect(mine(early.rules.buybacks)).toEqual([]);
      expect(mine(early.rules.skipped)).toEqual([{ mint: coin.mint, reason: expect.stringMatching(/^waits for Graduation/) }]);
      expect(await coinEarnings(coin.mint)).toMatchObject({ destination: "liquidity", applied: "0", waitsForGraduation: true });

      const graduated = await graduate(coin);
      await job("fee-collector");
      const sol = quote.equals(WSOL_MINT);
      if (!sol) {
        // No price, no addition: the pot's worth cannot be held against the minimum, so it waits, and the summary says why.
        await api.sql`update quote_assets set price_sol = null where mint = ${quote.toBase58()}`;
        const standingBefore = await standing(graduated);
        const unpriced = await job<ForwardSummary>("creator-forward");
        expect(mine(unpriced.rules.buybacks)).toEqual([]);
        expect(mine(unpriced.rules.skipped)).toEqual([{ mint: coin.mint, reason: expect.stringMatching(/^waits for a price of its Quote Asset/) }]);
        expect(await standing(graduated)).toEqual(standingBefore);
        expect((await api.refreshQuotes()).ok).toBe(true);
      }

      const before = await standing(graduated);
      const pool = await poolOf(graduated.pool);
      const earnings = await coinEarnings(coin.mint);
      const waiting = BigInt(earnings.waiting!);
      // The Graduation Fee comes out of the pot first, in the run that adds (ADR 0015): its worth in the coin's Quote Asset.
      const [row] = await api.sql<{ price: string }[]>`select price_sol::text as price from quote_assets where mint = ${quote.toBase58()}`;
      const fee = BigInt(env().graduationFeeLamports);
      const feeInQuote = sol ? fee : BigInt(Math.ceil((Number(fee) / 1e9 / Number(row!.price)) * 1e6));
      const run = await job<ForwardSummary>("creator-forward");
      expect(run.rules.problems.filter((p) => p.includes(coin.mint))).toEqual([]);
      expect(mine(run.rules.skipped)).toEqual([]);
      const [buyback] = mine(run.rules.buybacks);
      expect(buyback).toMatchObject({ kind: "liquidity", venue: "pool", outcome: "landed" });
      const [bought] = await api.sql<{ budget: string; spent: string; coins: string; coins_added: string; quote_added: string; lp_amount: string; fee_key: string; locked_liquidity: string; market: string }[]>`
        select budget::text, spent::text, coins::text, coins_added::text, quote_added::text, lp_amount::text, fee_key, locked_liquidity, market from creator_buybacks where signature = ${buyback!.signature}`;
      // The position it was written down with is the coin's one, and what collects its fees is the NFT that position belongs to.
      expect(bought).toMatchObject({ fee_key: graduated.nftMint.toBase58(), locked_liquidity: graduated.position.toBase58(), market: graduated.pool.toBase58() });
      await expectLocked(buyback!.signature, graduated, before, BigInt(bought!.lp_amount));
      // Never more than the pot: the budget it was sent with, and what it spent of it.
      const pot = waiting - (await graduationFeeWithheld(coin.mint));
      expect(BigInt(bought!.budget)).toBeLessThanOrEqual(pot);
      expect(BigInt(bought!.spent)).toBeLessThanOrEqual(BigInt(bought!.budget));
      expect(BigInt(bought!.spent) * 100n).toBeGreaterThan(pot * 95n);
      if (sol) {
        // The pot less the fee is what the addition was planned with: the buy and the deposit are the plan's, to the raw unit.
        expect(pot).toBe(waiting - feeInQuote);
        const plan = planAdditionWithQuote(pool, { amount: bn(pot), held: bn(0n), currentPoint: await chainNow(), tax: rewardTaxFee(taxBps) })!;
        expect(bought).toMatchObject({
          budget: plan.budget.toString(), lp_amount: plan.liquidity.toString(), coins: plan.buy!.coins.toString(), coins_added: plan.coins.added.toString(), quote_added: plan.quote.added.toString(),
          spent: plan.buy!.amountIn.add(plan.quote.transfer).toString(),
        });
        // About half each way.
        expect(big(plan.buy!.amountIn) * 100n).toBeGreaterThan(pot * 45n);
        expect(big(plan.buy!.amountIn) * 100n).toBeLessThan(pot * 52n);
        const [swap] = await dammInstructions(buyback!.signature);
        // An exact-out buy: the coins it names, for no more than the plan's limit.
        expect([swap!.name, swap!.data.readBigUInt64LE(8), swap!.data.readBigUInt64LE(16)]).toEqual(["swap2", big(plan.buy!.coins), big(plan.buy!.maxAmountIn)]);
        expect(big(plan.buy!.maxAmountIn)).toBe(big(plan.buy!.amountIn) + (big(plan.buy!.amountIn) * BigInt(LIQUIDITY_BUY_SLIPPAGE_BPS) + 9_999n) / 10_000n);
      }
      // The coins the deposit left stay in the rule's own account of the coin, for the next addition.
      const kept = (await liquidityCoinAccount(ops(), new PublicKey(coin.mint), coinProgram)).address;
      const did = decodeLockedAddition(await rawTransaction(buyback!.signature), graduated.pool)!;
      expect(await heldAt(kept)).toBe(big(did.coinsBought) - big(did.coinsDeposited));
      expect([big(did.coinsBought), big(did.coinsAdded), big(did.quoteAdded)]).toEqual([BigInt(bought!.coins), BigInt(bought!.coins_added), BigInt(bought!.quote_added)]);
      expect(BigInt(bought!.spent)).toBe(big(did.quotePaid) + big(did.quoteAdded));
      // The Destination's own entries, both sides: the Quote Asset out of the wallet, the coins into the pool. No revenue.
      expect((await ledgerOfTransaction(buyback!.signature)).map((e) => [e.kind, e.index, e.asset.mint, e.amount, e.destination])).toEqual([
        ["creator_liquidity", 0, quote.toBase58(), bought!.spent, graduated.pool.toBase58()],
        ["creator_liquidity", 1, coin.mint, bought!.coins_added, graduated.pool.toBase58()],
      ]);
      expect(await coinEarnings(coin.mint)).toMatchObject({
        applied: bought!.spent, waiting: (pot - BigInt(bought!.spent)).toString(), waitsForGraduation: false,
        totals: { spent: bought!.spent, buybacks: 1, coinsAdded: bought!.coins_added, quoteAdded: bought!.quote_added },
      });
      // The buy is a trade of the coin like any other, by the operations wallet.
      expect((await trades(coin.mint)).find((t) => t.signature === buyback!.signature)).toMatchObject({ side: "buy", venue: "pool", trader: ops().toBase58() });
      await expectNothingRemovable(coin, graduated, coinProgram);
    });
  }
});

/** What a coin's Graduation Fee has withheld so far, in its Quote Asset, as the Ledger has it. */
async function graduationFeeWithheld(mint: string) {
  return (await ledgerOf("graduation_fee", mint)).reduce((sum, e) => sum + BigInt(e.amount), 0n);
}
