// The Indexer in full on Meteora (stoker-meteora #16, ADR 0031): a coin's whole life read from the chain however its
// transactions arrive. Nothing here goes through the API's prepare endpoints: a stranger launches on a config of the
// platform's by a call straight to DBC, wallets trade by calls straight to DBC and to DAMM v2, in legacy and in
// version 0 transactions, and another stranger sends the Graduation. The Indexer is handed some of it by the webhook,
// reads the rest itself with its poll, and what it stores is held to the API's own quotes and to the chain.
//
// The API under test has its keeper switched off and a poll that comes round in a second, so the test decides who
// graduates the coin and when an account is read again. A trade that reaches the programs through a router, and a
// version 1 transaction, cannot be made on the local chain: `packages/chain/test/meteora/decode.test.ts` holds the
// decoder to mainnet's own.
import { randomBytes } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  ComputeBudgetProgram, Keypair, PublicKey, SystemProgram, Transaction, TransactionMessage, VersionedTransaction, type TransactionInstruction,
} from "@solana/web3.js";
import { TOKEN_2022_PROGRAM_ID, TOKEN_PROGRAM_ID, getAccount, getAssociatedTokenAddressSync, getMint } from "@solana/spl-token";
import BN from "bn.js";
import { LAUNCH_SHAPE, REWARD_TAX_BPS, tradeAccounts, WSOL_MINT, type RawTransaction } from "@launchpad/chain";
import {
  buildConfig, createConfigIx, curveSwapIx, decodeCurve, decodeCurveConfig, decodeGraduatedPool, decodeMeteoraTransaction, graduatedPoolKeys, GRADUATION_COMPUTE_UNITS,
  graduationIx, graduationStep, launchCurve, launchCurveKeys, launchInstructions, launchIx, meteoraPdas, poolSwapIx, sqrtPriceToPrice,
  type CurveKeys, type LaunchKeys, type MeteoraGraduation,
} from "@launchpad/chain/meteora";
import { CandleList, HolderList, LaunchTrust, MarkList, OperatorAlertList, SolanaIndexerReplay, TradeQuote, type TradeSide } from "@launchpad/contract";
import {
  SOL, chainTimePasses, coinsOf, confirmOutcome, connection, deliverWebhook, env, fundedWallet, getLaunch, listLaunches, networkFee, prepare, quote, rawTransaction, solOf,
  tokenBalance, trades, uniqueTag,
} from "./client";
import { startMeteoraApi, type MeteoraApi } from "./meteora";

const WSOL = WSOL_MINT.toBase58();
const big = (v: { toString(): string }) => BigInt(v.toString());
const waitSeconds = (s: number) => new Promise((r) => setTimeout(r, s * 1000));
/** How long a sold-out curve waits on this API before the operator is alerted: long enough to look once before it has. */
const ALERT_AFTER_SECONDS = 12;
/** How long a followed account waits between two reads on this API. */
const POLL_SECONDS = 1;
/** A tax no launch form offers: two and a half percent, between two of the steps. */
const UNOFFERED_TAX_BPS = 250;

let api: MeteoraApi;
beforeAll(async () => {
  api = await startMeteoraApi({ GRADUATION_KEEPER: "off", INDEXER_POLL_SECONDS: String(POLL_SECONDS), GRADUATION_ALERT_AFTER_SECONDS: String(ALERT_AFTER_SECONDS) });
});
afterAll(async () => {
  await api?.stop();
});

type Version = "legacy" | 0;

/**
 * Sends instructions as a wallet would with no API in between: a legacy transaction, or a version 0 one whose
 * accounts come through the Platform Lookup Table where it holds them.
 */
async function send(payer: Keypair, instructions: TransactionInstruction[], signers: Keypair[] = [], version: Version = "legacy") {
  const conn = connection();
  const { blockhash, lastValidBlockHeight } = await conn.getLatestBlockhash("confirmed");
  let wire: Uint8Array;
  if (version === "legacy") {
    const tx = new Transaction({ feePayer: payer.publicKey, blockhash, lastValidBlockHeight }).add(...instructions);
    tx.sign(payer, ...signers);
    wire = tx.serialize();
  } else {
    const table = (await conn.getAddressLookupTable(new PublicKey(env().platform.lookupTable))).value!;
    const tx = new VersionedTransaction(new TransactionMessage({ payerKey: payer.publicKey, recentBlockhash: blockhash, instructions }).compileToV0Message([table]));
    tx.sign([payer, ...signers]);
    wire = tx.serialize();
  }
  const outcome = await confirmOutcome(conn, await conn.sendRawTransaction(wire, { skipPreflight: true }), blockhash, lastValidBlockHeight);
  if (outcome.err) throw new Error(`a transaction sent straight to the chain failed: ${JSON.stringify(outcome.err)}`);
  return outcome.signature;
}

const units = (n: number) => ComputeBudgetProgram.setComputeUnitLimit({ units: n });

/** A signature no transaction has: 64 bytes of chance, in base58 as the chain writes one. */
function unknownSignature() {
  const ALPHABET = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";
  const bytes = randomBytes(64);
  let n = BigInt(`0x${bytes.toString("hex")}`);
  let out = "";
  for (; n > 0n; n /= 58n) out = ALPHABET[Number(n % 58n)] + out;
  return "1".repeat(bytes.findIndex((b) => b !== 0)) + out;
}
const versionOf = async (signature: string) => ((await rawTransaction(signature)) as RawTransaction & { version: Version | 1 }).version;

const operator = () => ({ authorization: `Bearer ${env().operatorToken}`, "content-type": "application/json" });

type Watch = {
  recovered: string[]; alerted: string[]; backfilled: { mint: string; trades: number }[];
  followed: { read: number; launched: number; traded: number; graduated: number }; unread: { address: string; error: string }[];
  keeper: { lamports: string; low: boolean };
};

/** One run of this API's graduation watch, once every followed account is due again, and what the run says it did. */
async function watch(): Promise<Watch> {
  await waitSeconds(POLL_SECONDS + 0.2);
  await api.watchGraduations();
  const res = await fetch(`${env().apiUrl}/v1/operator/jobs?job=graduation-watch`, { headers: operator() });
  const [run] = ((await res.json()) as { runs: { status: string; summary: Watch }[] }).runs;
  expect(run!.status).toBe("succeeded");
  return run!.summary;
}

const alerts = async () => OperatorAlertList.parse(await (await fetch(`${env().apiUrl}/v1/operator/alerts`, { headers: operator() })).json()).alerts;
const alertsSentFor = async (subject: string) =>
  ((await (await fetch(env().alertSinkUrl)).json()) as { text: string; alert: { kind: string; subject: string } }[]).filter((a) => a.alert.subject === subject);
const heliusWebhook = () => `${env().heliusApiUrl}/v0/webhooks/${env().heliusWebhookId}?api-key=${env().heliusApiKey}`;
const watched = async () => ((await (await fetch(heliusWebhook())).json()) as { accountAddresses: string[] }).accountAddresses;
/** Takes one address off the webhook's list, as an edit by hand or a webhook made anew would leave it. */
async function unwatch(address: string) {
  const webhook = (await (await fetch(heliusWebhook())).json()) as { accountAddresses: string[] };
  const put = await fetch(heliusWebhook(), {
    method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ ...webhook, accountAddresses: webhook.accountAddresses.filter((a) => a !== address) }),
  });
  expect(put.ok).toBe(true);
}

const quoted = async (mint: string, side: TradeSide, amount: bigint) => {
  const res = await quote(mint, { side, amount: amount.toString(), slippageBps: "100" });
  if (!res.ok) throw new Error(`quote failed: ${res.status} ${await res.text()}`);
  return TradeQuote.parse(await res.json());
};
const candles = async (mint: string) => CandleList.parse(await (await fetch(`${env().apiUrl}/v1/launches/${mint}/candles?interval=1m`)).json()).candles;
const holders = async (mint: string) => HolderList.parse(await (await fetch(`${env().apiUrl}/v1/launches/${mint}/holders`)).json());
const trust = async (mint: string) => LaunchTrust.parse(await (await fetch(`${env().apiUrl}/v1/launches/${mint}/trust`)).json());
const marks = async (mint: string) =>
  MarkList.parse(await (await fetch(`${env().apiUrl}/v1/launches/${mint}/marks?${new URLSearchParams({ interval: "1d", from: "0", to: String(Math.floor(Date.now() / 1000) + 86_400), trades: "all", mentions: "false" })}`)).json());
const replay = (transaction: string, headers: Record<string, string> = operator()) =>
  fetch(`${env().apiUrl}/v1/operator/indexer/replay`, { method: "POST", headers, body: JSON.stringify({ chain: "solana", transaction }) });

describe("the Indexer on DBC and DAMM v2, with nothing sent through the API", () => {
  // One coin's whole life, in order: each test starts where the one before left it.
  const coin = {
    mint: "", keys: null as unknown as CurveKeys, config: new PublicKey(WSOL), creator: null as unknown as Keypair, launched: "", launchSlot: 0, migration: "",
    pool: new PublicKey(WSOL),
  };
  /** Every trade the test made on the coin, in order, as the chain has it: what the Indexer's figures are held to. */
  const made: { signature: string; trader: string; side: TradeSide; venue: "curve" | "pool"; coins: bigint; quote: bigint; slot: number }[] = [];
  let sniper: Keypair;
  let trader: Keypair;

  /** A trade sent straight to the program the coin trades on now, quoted by the API the moment before, with what it moved in the wallet. */
  async function direct(wallet: Keypair, side: TradeSide, amount: bigint, version: Version, venue: "curve" | "pool" = "curve") {
    const asked = await quoted(coin.mint, side, amount);
    expect(asked.venue).toBe(venue);
    const before = { sol: await solOf(wallet), coins: await coinsOf(coin.mint, wallet) };
    const amountIn = new BN(amount.toString());
    const accounts = await tradeAccounts(connection(), { ...coin.keys, trader: wallet.publicKey, side, amountIn });
    const [input, output] = side === "buy" ? [accounts.quote, accounts.base] : [accounts.base, accounts.quote];
    const swap = { trader: wallet.publicKey, inputTokenAccount: input, outputTokenAccount: output, amountIn, minimumAmountOut: new BN(asked.minAmountOut) };
    const ix = venue === "curve" ? curveSwapIx(coin.keys, { ...swap, side }) : poolSwapIx(graduatedPoolKeys(coin.keys), swap);
    const signature = await send(wallet, [units(300_000), ...accounts.setup, ix, ...accounts.cleanup], [], version);
    const after = { sol: await solOf(wallet), coins: await coinsOf(coin.mint, wallet) };
    const moved = { sol: after.sol - before.sol + (await networkFee(signature)), coins: after.coins - before.coins };
    made.push({
      signature, trader: wallet.publicKey.toBase58(), side, venue, coins: side === "buy" ? moved.coins : -moved.coins, quote: BigInt(side === "buy" ? asked.amountIn : asked.amountOut),
      slot: (await rawTransaction(signature)).slot,
    });
    return { signature, asked, ...moved };
  }

  /** A trade's row as the read API lists it, against the API's own quote for it. */
  const listed = async (signature: string) => {
    const t = (await trades(coin.mint)).filter((row) => row.signature === signature);
    expect(t, `the trade ${signature} is listed once`).toHaveLength(1);
    return { venue: t[0]!.venue, side: t[0]!.side, trader: t[0]!.trader, baseAmount: t[0]!.baseAmount, quoteAmount: t[0]!.quoteAmount, price: t[0]!.price, fees: t[0]!.fees };
  };
  const asQuoted = (wallet: Keypair, q: TradeQuote) => ({
    venue: q.venue, side: q.side, trader: wallet.publicKey.toBase58(), baseAmount: q.side === "buy" ? q.amountOut : q.amountIn,
    quoteAmount: q.side === "buy" ? q.amountIn : q.amountOut, price: q.priceAfter, fees: q.fees,
  });

  it("finds a coin a stranger launched on a config of ours by a call straight to DBC, with a First Buy, and lists it on the launch shape", () =>
    api.on(async () => {
      // A config exists once anyone has prepared a launch for its pairing through the API; nothing more of that draft is used.
      const drafted = await prepare({ creator: (await fundedWallet(1)).publicKey.toBase58() });
      expect(drafted.ok).toBe(true);
      const config = (await api.sql<{ config: string }[]>`select config from launch_configs`)[0]!.config;
      coin.config = new PublicKey(config);
      expect(await watched()).toContain(config);

      // The stranger's own transaction: DBC's launch and a buy by the Creator, version 0, signed by nobody of ours.
      coin.creator = await fundedWallet(10);
      const mint = Keypair.generate();
      const tag = uniqueTag();
      const named = { name: `Straight to DBC ${tag}`, symbol: `STR${tag}`.slice(0, 10), uri: "https://example.invalid/straight-to-dbc.json" };
      const keys: LaunchKeys = {
        config: coin.config, creator: coin.creator.publicKey, payer: coin.creator.publicKey, baseMint: mint.publicKey, quoteMint: WSOL_MINT, quoteTokenProgram: TOKEN_PROGRAM_ID,
        token2022: false,
      };
      coin.keys = launchCurveKeys(keys);
      coin.mint = mint.publicKey.toBase58();
      const firstBuy = new BN(SOL(0.05).toString());
      const accounts = await tradeAccounts(connection(), { ...coin.keys, trader: coin.creator.publicKey, side: "buy", amountIn: firstBuy });
      coin.launched = await send(
        coin.creator,
        [
          units(600_000),
          ...launchInstructions(keys, named, {
            accounts: accounts.setup,
            swap: { trader: coin.creator.publicKey, inputTokenAccount: accounts.quote, outputTokenAccount: accounts.base, amountIn: firstBuy, minimumAmountOut: new BN(0) },
          }),
          ...accounts.cleanup,
        ],
        [mint], 0,
      );
      expect(await versionOf(coin.launched)).toBe(0);
      coin.launchSlot = (await rawTransaction(coin.launched)).slot;
      made.push({
        signature: coin.launched, trader: coin.creator.publicKey.toBase58(), side: "buy", venue: "curve", coins: await coinsOf(coin.mint, coin.creator), quote: SOL(0.05),
        slot: coin.launchSlot,
      });
      // A wallet that buys in the coin's first slots, as a sniper does, before anyone has told the Indexer of the coin:
      // the API has no quote for a coin it has not seen, so this buy sets no floor.
      sniper = await fundedWallet(10);
      const sniped = new BN(SOL(0.2).toString());
      const snipe = await tradeAccounts(connection(), { ...coin.keys, trader: sniper.publicKey, side: "buy", amountIn: sniped });
      const sniping = await send(sniper, [
        units(300_000), ...snipe.setup,
        curveSwapIx(coin.keys, { trader: sniper.publicKey, inputTokenAccount: snipe.quote, outputTokenAccount: snipe.base, side: "buy", amountIn: sniped, minimumAmountOut: new BN(0) }),
        ...snipe.cleanup,
      ]);
      made.push({
        signature: sniping, trader: sniper.publicKey.toBase58(), side: "buy", venue: "curve", coins: await coinsOf(coin.mint, sniper), quote: SOL(0.2),
        slot: (await rawTransaction(sniping)).slot,
      });
      expect((await getLaunch(coin.mint)).status).toBe(404);
      await expect(quoted(coin.mint, "buy", SOL(0.1))).rejects.toThrow(/404/);

      // Nobody delivers anything: the poll reads the config's history and finds the launch, its First Buy and the snipe.
      const run = await watch();
      expect(run.followed).toMatchObject({ launched: 1, traded: 2, graduated: 0 });
      expect(run.unread).toEqual([]);
      const l = (await getLaunch(coin.mint)).launch!;
      const target = env().platform.graduationTargetLamports;
      expect(l).toMatchObject({
        chain: "solana", venue: "meteora", config, pool: coin.keys.pool.toBase58(), creator: coin.creator.publicKey.toBase58(), name: named.name, symbol: named.symbol,
        supply: LAUNCH_SHAPE.supply.toString(), graduationTarget: target, rewardTax: null, creatorLock: null, graduation: null,
      });
      expect((await listLaunches()).find((b) => b.mint === coin.mint)).toMatchObject({ venue: "meteora", config, curve: { status: "live" } });
      // The launch shape, as the config fixes it and as the chain holds it: 1 trillion at 6 decimals that nobody can
      // mint more of, and the sale the shape's curve gives at this target.
      const [row] = await api.sql<{ decimals: number; supply: string; total_base_sell: string; graduation_target: string }[]>`
        select decimals, supply, total_base_sell, graduation_target from launches where mint = ${coin.mint}`;
      expect(row).toEqual({ decimals: LAUNCH_SHAPE.decimals, supply: LAUNCH_SHAPE.supply.toString(), total_base_sell: launchCurve(BigInt(target)).swapBaseAmount.toString(), graduation_target: target });
      const onChain = await getMint(connection(), mint.publicKey, "confirmed");
      expect([onChain.supply, onChain.decimals, onChain.mintAuthority]).toEqual([big(LAUNCH_SHAPE.supply), LAUNCH_SHAPE.decimals, null]);
      const stored = decodeCurveConfig((await connection().getAccountInfo(coin.config, "confirmed"))!.data);
      expect(big(stored.swapBaseAmount).toString()).toBe(row!.total_base_sell);
      // Every coin is in the curve's vault but the two buys'.
      expect(await tokenBalance(meteoraPdas.dbc.vault(coin.keys.pool, mint.publicKey))).toBe(big(LAUNCH_SHAPE.supply) - made[0]!.coins - made[1]!.coins);
      // Delivered by the webhook after all, the launch and the two buys are still one of each.
      expect(await (await deliverWebhook([coin.launched, sniping])).json()).toEqual({ launched: 0, traded: 0, graduated: 0, airdropped: 0 });
      expect((await trades(coin.mint)).map((t) => t.signature).sort()).toEqual([coin.launched, sniping].sort());
    }), 180_000);

  it("indexes trades sent straight to DBC, in a legacy and in a version 0 transaction, with the amounts the API quotes for them", () =>
    api.on(async () => {
      const buy = await direct(sniper, "buy", SOL(0.2), "legacy");
      expect(await versionOf(buy.signature)).toBe("legacy");
      expect(buy.coins).toBe(BigInt(buy.asked.amountOut));
      const sell = await direct(sniper, "sell", buy.coins / 4n, 0);
      expect(await versionOf(sell.signature)).toBe(0);
      // Some of its accounts are named by the lookup table alone: the Indexer reads them from what the node loaded.
      const loaded = (await rawTransaction(sell.signature)).meta!.loadedAddresses;
      expect((loaded?.readonly.length ?? 0) + (loaded?.writable.length ?? 0)).toBeGreaterThan(0);
      expect(-sell.coins).toBe(buy.coins / 4n);
      expect(sell.sol).toBe(BigInt(sell.asked.amountOut));

      expect(await (await deliverWebhook([buy.signature, sell.signature])).json()).toEqual({ launched: 0, traded: 2, graduated: 0, airdropped: 0 });
      expect(await listed(buy.signature)).toEqual(asQuoted(sniper, buy.asked));
      expect(await listed(sell.signature)).toEqual(asQuoted(sniper, sell.asked));
      // The curve as the Indexer has it is the curve as the chain has it.
      const curve = decodeCurve((await connection().getAccountInfo(coin.keys.pool, "confirmed"))!.data);
      const l = (await getLaunch(coin.mint)).launch!;
      expect(l.curve).toEqual({ status: "live", raised: curve.poolState.quoteReserve.toString(), price: sqrtPriceToPrice(curve.poolState.sqrtPrice, 6, 9), completedAt: null });
      expect(l.market.price).toBe(sell.asked.priceAfter);
    }), 180_000);

  it("counts a trade once however it arrives, and restores by its poll every trade the webhook never delivered", () =>
    api.on(async () => {
      trader = await fundedWallet(10);
      const first = await direct(trader, "buy", SOL(0.1), 0);
      const second = await direct(trader, "buy", SOL(0.15), "legacy");
      const third = await direct(trader, "sell", first.coins, 0);
      // The first arrives twice by the webhook and once by the fast path; the other two never arrive.
      expect(await (await deliverWebhook([first.signature, first.signature])).json()).toEqual({ launched: 0, traded: 1, graduated: 0, airdropped: 0 });
      const reported = await fetch(`${env().apiUrl}/v1/transactions/${first.signature}`, { method: "POST" });
      expect(await reported.json()).toEqual({ launched: 0, traded: 0, graduated: 0, airdropped: 0 });
      const before = (await trades(coin.mint)).map((t) => t.signature);
      expect(before).toContain(first.signature);
      expect(before).not.toContain(second.signature);
      // And the webhook has lost the config's address, which is one way trades come to be undelivered.
      await unwatch(coin.config.toBase58());
      expect(await watched()).not.toContain(coin.config.toBase58());

      const run = await watch();
      expect(run.followed).toMatchObject({ launched: 0, traded: 2, graduated: 0 });
      expect(await listed(first.signature)).toEqual(asQuoted(trader, first.asked));
      expect(await listed(second.signature)).toEqual(asQuoted(trader, second.asked));
      expect(await listed(third.signature)).toEqual(asQuoted(trader, third.asked));
      // The poll has nothing left to find, and a late delivery of all three writes nothing.
      expect((await watch()).followed).toMatchObject({ launched: 0, traded: 0, graduated: 0 });
      expect(await (await deliverWebhook([first.signature, second.signature, third.signature])).json()).toEqual({ launched: 0, traded: 0, graduated: 0, airdropped: 0 });
      expect((await trades(coin.mint)).map((t) => t.signature).sort()).toEqual(made.map((m) => m.signature).sort());
      // What the poll found that the webhook had not delivered, it put to the webhook again: the config is watched once more.
      expect((await watched()).filter((a) => a === coin.config.toBase58())).toHaveLength(1);
    }), 180_000);

  /** The candles, the holders, the trust figures and the chart's marks of the coin, each against the chain and the trades the test made. */
  async function readsMatchTheChain(price: number, holding: { owner: PublicKey; kind: "curve" | "pool"; account: PublicKey }) {
    const supply = big(LAUNCH_SHAPE.supply);
    // Candles: every trade's Quote Asset in the volume, closing on the chain's price.
    const bars = await candles(coin.mint);
    expect(bars.at(-1)!.close).toBe(price);
    expect(bars.reduce((sum, b) => sum + BigInt(b.volume), 0n)).toBe(made.reduce((sum, m) => sum + m.quote, 0n));
    const config = decodeCurveConfig((await connection().getAccountInfo(coin.config, "confirmed"))!.data);
    expect(bars[0]!.open).toBe(sqrtPriceToPrice(config.sqrtStartPrice, 6, 9));

    // Holders: each wallet's coins as its own account holds them, and the venue's program labelled for what it is.
    const h = await holders(coin.mint);
    expect(h.supply).toBe(supply.toString());
    for (const wallet of [coin.creator, sniper, trader]) {
      const held = await coinsOf(coin.mint, wallet);
      const entry = h.holders.find((x) => x.owner === wallet.publicKey.toBase58());
      if (held === 0n) expect(entry).toBeUndefined();
      else expect(entry).toMatchObject({ kind: wallet === coin.creator ? "creator" : "holder", amount: held.toString() });
    }
    expect(h.holders.find((x) => x.owner === holding.owner.toBase58())).toMatchObject({ kind: holding.kind, amount: (await tokenBalance(holding.account)).toString() });
    expect(h.creator).toMatchObject({ address: coin.creator.publicKey.toBase58(), amount: (await coinsOf(coin.mint, coin.creator)).toString(), status: "holding" });
    expect(h.holders.reduce((sum, x) => sum + BigInt(x.amount), 0n)).toBe(supply);

    // The trust figures: the Snipe Window by the chain's own slots, the Creator's buys never a snipe.
    const t = await trust(coin.mint);
    const window = t.snipers.windowSlots;
    const sniped = made.filter((m) => m.side === "buy" && m.trader !== coin.creator.publicKey.toBase58() && m.slot <= coin.launchSlot + window);
    const wallets = [...new Set(sniped.map((m) => m.trader))];
    expect(wallets).toContain(sniper.publicKey.toBase58());
    const expected = wallets.map((wallet) => {
      const bought = sniped.filter((m) => m.trader === wallet).reduce((sum, m) => sum + m.coins, 0n);
      const held = made.filter((m) => m.trader === wallet).reduce((sum, m) => sum + (m.side === "buy" ? m.coins : -m.coins), 0n);
      return { wallet, bought: bought.toString(), held: (held < 0n ? 0n : held).toString() };
    });
    expect(t.snipers.wallets.map((w) => ({ wallet: w.wallet, bought: w.bought, held: w.held })).sort((a, b) => a.wallet.localeCompare(b.wallet)))
      .toEqual(expected.sort((a, b) => a.wallet.localeCompare(b.wallet)));
    // A wallet that only ever traded holds what its trades say, to the raw unit.
    expect(t.snipers.wallets.find((w) => w.wallet === sniper.publicKey.toBase58())!.held).toBe((await coinsOf(coin.mint, sniper)).toString());
    expect(t.creator).toMatchObject({ address: coin.creator.publicKey.toBase58(), firstBuy: { amount: made[0]!.coins.toString() } });

    // The chart's marks: every wallet's trades on each side, summed, with the role each wallet has.
    const m = await marks(coin.mint);
    for (const wallet of [coin.creator, sniper, trader]) {
      for (const side of ["buy", "sell"] as const) {
        const own = made.filter((x) => x.trader === wallet.publicKey.toBase58() && x.side === side);
        const marked = m.trades.filter((x) => x.wallet === wallet.publicKey.toBase58() && x.side === side);
        expect(marked.reduce((sum, x) => sum + x.trades, 0)).toBe(own.length);
        expect(marked.reduce((sum, x) => sum + BigInt(x.baseAmount), 0n)).toBe(own.reduce((sum, x) => sum + x.coins, 0n));
        expect(marked.reduce((sum, x) => sum + BigInt(x.quoteAmount), 0n)).toBe(own.reduce((sum, x) => sum + x.quote, 0n));
      }
    }
    expect(m.trades.find((x) => x.wallet === coin.creator.publicKey.toBase58())!.roles).toContain("creator");
    expect(m.trades.find((x) => x.wallet === sniper.publicKey.toBase58())!.roles).toContain("sniper");
  }

  it("answers the candles, the holders, the trust figures and the chart's marks of a coin on its curve as the chain has them", () =>
    api.on(async () => {
      const curve = decodeCurve((await connection().getAccountInfo(coin.keys.pool, "confirmed"))!.data);
      await readsMatchTheChain(sqrtPriceToPrice(curve.poolState.sqrtPrice, 6, 9), {
        owner: meteoraPdas.dbc.poolAuthority, kind: "curve", account: meteoraPdas.dbc.vault(coin.keys.pool, coin.keys.baseMint),
      });
    }), 180_000);

  it("alerts once a sold-out curve has waited the configured time with the keeper stopped, and closes the alert when anyone graduates the coin", () =>
    api.on(async () => {
      const buyout = await direct(trader, "buy", SOL(2), "legacy");
      expect(buyout.asked.completesCurve).toBe(true);
      expect(-buyout.sol).toBe(BigInt(buyout.asked.amountIn));
      await deliverWebhook([buyout.signature]);
      expect(await listed(buyout.signature)).toEqual(asQuoted(trader, buyout.asked));
      expect((await getLaunch(coin.mint)).launch!.curve.status).toBe("graduating");

      // The keeper is switched off, so the watch sends nothing; inside the configured time it says nothing either.
      const early = await watch();
      expect(early.alerted).toEqual([]);
      expect((await alerts()).filter((a) => a.subject === coin.mint)).toEqual([]);
      const curve = decodeCurve((await connection().getAccountInfo(coin.keys.pool, "confirmed"))!.data);
      expect(graduationStep(curve)).toBe("migration");

      await chainTimePasses(Date.parse((await getLaunch(coin.mint)).launch!.curve.completedAt!) + ALERT_AFTER_SECONDS * 1000);
      expect((await watch()).alerted).toEqual([coin.mint]);
      await watch();
      const raised = (await alerts()).filter((a) => a.subject === coin.mint);
      expect(raised).toEqual([
        { kind: "graduation_stuck", subject: coin.mint, message: expect.stringContaining("keeper is switched off"), raisedAt: expect.any(String), resolvedAt: null },
      ]);
      const sent = await alertsSentFor(coin.mint);
      expect(sent).toHaveLength(1);
      expect(sent[0]!.text).toBe(raised[0]!.message);
      expect((await quote(coin.mint, { side: "buy", amount: SOL(0.01).toString() })).status).toBe(409);

      // Any wallet may graduate a sold-out curve: a stranger does, and nobody tells the Indexer.
      const stranger = await fundedWallet(5);
      const [first, second] = [Keypair.generate(), Keypair.generate()];
      coin.migration = await send(
        stranger,
        [units(GRADUATION_COMPUTE_UNITS), graduationIx(coin.keys, { payer: stranger.publicKey, firstPositionNft: first.publicKey, secondPositionNft: second.publicKey })],
        [first, second],
      );
      coin.pool = meteoraPdas.damm.pool(coin.keys.baseMint, WSOL_MINT);
      const found = await watch();
      expect(found.followed.graduated + found.recovered.length).toBe(1);
      const migration = await rawTransaction(coin.migration);
      const l = (await getLaunch(coin.mint)).launch!;
      expect(l.curve.status).toBe("graduated");
      // The Graduation with its time and its sender, which here is nobody of ours.
      expect(l.graduation).toMatchObject({
        pool: coin.pool.toBase58(), signature: coin.migration, graduatedAt: new Date(migration.blockTime! * 1000).toISOString(), sender: stranger.publicKey.toBase58(), price: null,
      });
      // Whoever sends it, the graduated liquidity is the platform's: one position, its NFT in the operations wallet's account.
      const decoded = decodeMeteoraTransaction(migration).find((e): e is MeteoraGraduation => e.kind === "meteora_graduated")!;
      expect(decoded.positionOwner!.toBase58()).toBe(env().platform.operationsWallet);
      const nft = await getAccount(connection(), meteoraPdas.damm.positionNftAccount(decoded.positionNftMint), "confirmed", TOKEN_2022_PROGRAM_ID);
      expect(nft.owner.toBase58()).toBe(env().platform.operationsWallet);

      const [resolved] = (await alerts()).filter((a) => a.subject === coin.mint);
      expect(resolved).toMatchObject({ kind: "graduation_stuck", resolvedAt: expect.any(String) });
      await watch();
      expect(await alertsSentFor(coin.mint)).toHaveLength(1);
      // The graduated pool joined the webhook's addresses, beside the config.
      expect(await watched()).toEqual(expect.arrayContaining([coin.config.toBase58(), coin.pool.toBase58()]));
    }), 240_000);

  it("indexes swaps sent straight to DAMM v2 with the amounts the API quotes, by the webhook, by the pool backfill, and by the poll once that has closed", () =>
    api.on(async () => {
      const buy = await direct(sniper, "buy", SOL(0.05), "legacy", "pool");
      expect(buy.coins).toBe(BigInt(buy.asked.amountOut));
      expect(-buy.sol).toBe(SOL(0.05));
      const sell = await direct(sniper, "sell", buy.coins / 2n, 0, "pool");
      expect(await versionOf(sell.signature)).toBe(0);
      expect(sell.sol).toBe(BigInt(sell.asked.amountOut));
      // The webhook delivers the buy; the sell is left to the pool backfill, which reads a new pool on every run.
      expect(await (await deliverWebhook([buy.signature])).json()).toEqual({ launched: 0, traded: 1, graduated: 0, airdropped: 0 });
      const run = await watch();
      expect(run.backfilled).toContainEqual({ mint: coin.mint, trades: 1 });
      expect(await listed(buy.signature)).toEqual(asQuoted(sniper, buy.asked));
      expect(await listed(sell.signature)).toEqual(asQuoted(sniper, sell.asked));

      // Past the backfill's window the pool is one of the followed accounts, read again from the same cursor.
      await waitSeconds(env().poolBackfillSeconds + 1);
      await watch();
      const [closed] = await api.sql<{ backfill_closed_at: Date | null }[]>`select backfill_closed_at from graduations where mint = ${coin.mint}`;
      expect(closed!.backfill_closed_at).toBeInstanceOf(Date);
      expect([...(await api.sql<{ address: string; kind: string }[]>`select address, kind from followed_accounts order by kind`)]).toEqual([
        { address: coin.config.toBase58(), kind: "config" },
        { address: coin.pool.toBase58(), kind: "pool" },
      ]);
      const late = await direct(trader, "sell", (await coinsOf(coin.mint, trader)) / 3n, "legacy", "pool");
      expect((await trades(coin.mint)).map((t) => t.signature)).not.toContain(late.signature);
      const swept = await watch();
      expect(swept.backfilled).toEqual([]);
      expect(swept.followed).toMatchObject({ launched: 0, traded: 1, graduated: 0 });
      expect(await listed(late.signature)).toEqual(asQuoted(trader, late.asked));
      expect(await (await deliverWebhook(made.map((m) => m.signature))).json()).toEqual({ launched: 0, traded: 0, graduated: 0, airdropped: 0 });
      expect((await trades(coin.mint)).map((t) => t.signature).sort()).toEqual(made.map((m) => m.signature).sort());

      const l = (await getLaunch(coin.mint)).launch!;
      expect(l.graduation!.price).toBe(late.asked.priceAfter);
      expect(l.market.price).toBe(late.asked.priceAfter);
    }), 240_000);

  it("answers the candles, the holders, the trust figures and the chart's marks of a graduated coin as the chain has them", () =>
    api.on(async () => {
      const pool = decodeGraduatedPool((await connection().getAccountInfo(coin.pool, "confirmed"))!.data);
      await readsMatchTheChain(sqrtPriceToPrice(pool.sqrtPrice, 6, 9), { owner: meteoraPdas.damm.poolAuthority, kind: "pool", account: meteoraPdas.damm.vault(coin.pool, coin.keys.baseMint) });
    }), 180_000);

  it("sets a row to what the decoder gives now when the operator replays its transaction, and never touches the Ledger", () =>
    api.on(async () => {
      const newest = made.at(-1)!;
      const row = async <T extends object>(query: Promise<T[]>) => (await query)[0]!;
      const rows = async () => ({
        trade: await row(api.sql`select * from trades where signature = ${newest.signature}`),
        launch: await row(api.sql`select * from launches where mint = ${coin.mint}`),
        graduation: await row(api.sql`select * from graduations where mint = ${coin.mint}`),
        market: await row(api.sql`select price, price_slot from launch_markets where mint = ${coin.mint}`),
        curve: await row(api.sql`select * from curves where mint = ${coin.mint}`),
      });
      const ledger = async () => [...(await api.sql`select * from ledger_entries order by signature, event_index`)];
      const right = await rows();
      // Nothing has been collected or paid on this API, so its Ledger holds only what its one launch config cost
      // (stoker-meteora #11); an entry stands in for a Creator's share forwarded on the figures as they were, which no
      // correction of a trade may touch or add to.
      await api.sql`
        insert into ledger_entries (signature, event_index, kind, asset_mint, asset_decimals, amount, source, destination, launch_mint, slot, block_time)
        values (${unknownSignature()}, 0, 'creator_forward', ${WSOL}, 9, 1000, ${env().platform.operationsWallet}, ${coin.creator.publicKey.toBase58()}, ${coin.mint}, ${newest.slot}, now())`;
      const ledgerBefore = await ledger();
      expect(ledgerBefore.map((e) => e.kind as string).sort()).toEqual(["creator_forward", "launch_config"]);

      // As if an earlier decoder had got each of these wrong: a trade's amount, trader and price, and with it the coin's
      // price everywhere; the Graduation's sender and pool price; the Launch's creator and name.
      await api.sql`update trades set base_amount = base_amount + 7, trader = ${WSOL}, price_after = price_after * 2 where signature = ${newest.signature}`;
      await api.sql`update launch_markets set price = price * 2 where mint = ${coin.mint}`;
      await api.sql`update graduations set price = price * 2, sender = ${WSOL} where mint = ${coin.mint}`;
      await api.sql`update launches set creator = ${WSOL}, name = 'Somebody else' where mint = ${coin.mint}`;
      expect((await getLaunch(coin.mint)).launch!.market.price).toBe(Number(right.market.price) * 2);

      // A delivery leaves a row it finds written alone, as it always has.
      expect(await (await deliverWebhook([newest.signature, coin.migration, coin.launched])).json()).toEqual({ launched: 0, traded: 0, graduated: 0, airdropped: 0 });
      expect((await rows()).trade).not.toEqual(right.trade);

      const replayed = async (transaction: string) => {
        const res = await replay(transaction);
        expect(res.status).toBe(200);
        return SolanaIndexerReplay.parse(await res.json());
      };
      const none = { launched: 0, traded: 0, graduated: 0, airdropped: 0 };
      // The trade: its row, and the coin's price on the board and in its pool, which followed the wrong figure.
      expect(await replayed(newest.signature)).toEqual({ chain: "solana", transaction: newest.signature, ...none, corrected: 1 });
      expect((await rows()).trade).toEqual(right.trade);
      expect((await rows()).market).toEqual(right.market);
      expect(Number((await rows()).graduation.price)).toBe(Number(right.graduation.price));
      // The Graduation: its sender. The Graduation Fee, fixed when it was first indexed, and the backfill's cursor stay.
      expect(await replayed(coin.migration)).toEqual({ chain: "solana", transaction: coin.migration, ...none, corrected: 1 });
      expect((await rows()).graduation).toEqual(right.graduation);
      // The launch, whose transaction also holds the First Buy: the Launch's row is corrected, the trade was right.
      expect(await replayed(coin.launched)).toEqual({ chain: "solana", transaction: coin.launched, ...none, corrected: 1 });
      expect(await rows()).toEqual(right);
      // Replayed again, each is as the decoder gives it: nothing is written.
      for (const signature of [newest.signature, coin.migration, coin.launched]) expect((await replayed(signature)).corrected).toBe(0);
      expect(await ledger()).toEqual(ledgerBefore);
      expect((await getLaunch(coin.mint)).launch!).toMatchObject({ creator: coin.creator.publicKey.toBase58(), market: { price: Number(right.market.price) } });

      // The operator's alone, by a signature the chain knows.
      expect((await replay(newest.signature, { "content-type": "application/json" })).status).toBe(401);
      expect((await fetch(`${env().apiUrl}/v1/operator/indexer/replay`, { method: "POST", headers: operator(), body: JSON.stringify({ chain: "solana", transaction: "not-a-signature" }) })).status).toBe(400);
      expect((await replay(unknownSignature())).status).toBe(404);
    }), 180_000);

  it("ignores a coin on a config that is not the registry's: a taxed coin at a rate we do not offer, though the config names our wallet", () =>
    api.on(async () => {
      const wallet = await fundedWallet(10);
      const operations = new PublicKey(env().platform.operationsWallet);
      // The builder refuses a tax that is not a step, so this config starts as the 3% one and is given 2.5%: what a
      // stranger can put on chain with our wallet named as its fee claimer, which costs them nothing and asks nobody.
      const offered = buildConfig({ target: BigInt(env().platform.graduationTargetLamports), taxBps: 300 });
      const built = { ...offered, transferFee: { ...offered.transferFee!, transferFeeBasisPoints: UNOFFERED_TAX_BPS } };
      const config = Keypair.generate();
      const mint = Keypair.generate();
      const created = await send(wallet, [createConfigIx(built, { config: config.publicKey, feeClaimer: operations, leftoverReceiver: operations, quoteMint: WSOL_MINT, payer: wallet.publicKey })], [config]);
      const stored = decodeCurveConfig((await connection().getAccountInfo(config.publicKey, "confirmed"))!.data);
      expect([stored.feeClaimer.toBase58(), stored.transferFeeBasisPoints]).toEqual([operations.toBase58(), UNOFFERED_TAX_BPS]);
      expect(REWARD_TAX_BPS as readonly number[]).not.toContain(UNOFFERED_TAX_BPS);
      const keys: LaunchKeys = {
        config: config.publicKey, creator: wallet.publicKey, payer: wallet.publicKey, baseMint: mint.publicKey, quoteMint: WSOL_MINT, quoteTokenProgram: TOKEN_PROGRAM_ID, token2022: true,
      };
      const launched = await send(wallet, [units(400_000), launchIx(keys, { name: `Odd tax ${uniqueTag()}`, symbol: "ODDTAX", uri: "https://example.invalid/odd-tax.json" })], [mint]);
      const curve = launchCurveKeys(keys);
      const amountIn = new BN(SOL(0.1).toString());
      const accounts = await tradeAccounts(connection(), { ...curve, trader: wallet.publicKey, side: "buy", amountIn });
      const bought = await send(wallet, [
        units(300_000), ...accounts.setup,
        curveSwapIx(curve, { trader: wallet.publicKey, inputTokenAccount: accounts.quote, outputTokenAccount: accounts.base, side: "buy", amountIn, minimumAmountOut: new BN(0) }),
        ...accounts.cleanup,
      ]);
      expect(await tokenBalance(getAssociatedTokenAddressSync(mint.publicKey, wallet.publicKey, false, TOKEN_2022_PROGRAM_ID))).toBeGreaterThan(0n);

      // Delivered whole, the coin is nobody's here: no Launch, no trade, and the poll follows no such config.
      expect(await (await deliverWebhook([created, launched, bought])).json()).toEqual({ launched: 0, traded: 0, graduated: 0, airdropped: 0 });
      expect((await watch()).followed).toMatchObject({ launched: 0, traded: 0, graduated: 0 });
      expect((await getLaunch(mint.publicKey.toBase58())).status).toBe(404);
      expect((await listLaunches()).map((l) => l.mint)).not.toContain(mint.publicKey.toBase58());
      expect([...(await api.sql<{ config: string }[]>`select config from launch_configs`)].map((r) => r.config)).toEqual([coin.config.toBase58()]);
      expect(await watched()).not.toContain(config.publicKey.toBase58());
    }), 180_000);

  it("alerts once when the keeper's wallet falls under its least, and closes the alert when the wallet is funded again", () =>
    api.on(async () => {
      const low = () => alerts().then((all) => all.filter((a) => a.kind === "keeper_low" && a.subject === "solana"));
      const posted = async () => (await alertsSentFor("solana")).filter((a) => a.alert.kind === "keeper_low" && a.text.includes(api.operations.publicKey.toBase58()));
      const healthy = await watch();
      expect(healthy.keeper).toEqual({ lamports: (await solOf(api.operations)).toString(), low: false });
      expect(await low()).toEqual([]);

      // The wallet is drained to a tenth of a SOL, under the quarter it is alerted at.
      const sink = Keypair.generate().publicKey;
      await send(api.operations, [SystemProgram.transfer({ fromPubkey: api.operations.publicKey, toPubkey: sink, lamports: (await solOf(api.operations)) - SOL(0.1) })]);
      const left = await solOf(api.operations);
      expect(left).toBeLessThan(SOL(0.1) + 1n);
      expect((await watch()).keeper).toEqual({ lamports: left.toString(), low: true });
      const [raised] = await low();
      expect(raised).toMatchObject({ resolvedAt: null, message: expect.stringContaining(`The operations wallet ${api.operations.publicKey.toBase58()} holds ${left} lamports`) });
      expect(await posted()).toHaveLength(1);
      // Still low a run later: the same alert, posted once.
      await watch();
      expect(await low()).toEqual([raised]);
      expect(await posted()).toHaveLength(1);

      const conn = connection();
      const funded = await conn.requestAirdrop(api.operations.publicKey, Number(SOL(5)));
      await conn.confirmTransaction({ signature: funded, ...(await conn.getLatestBlockhash("confirmed")) }, "confirmed");
      expect((await watch()).keeper.low).toBe(false);
      expect(await low()).toEqual([{ ...raised, resolvedAt: expect.any(String) }]);
      expect(await posted()).toHaveLength(1);
    }), 180_000);
});
