// The Burn and the Flywheel on Meteora (stoker-meteora #17, ADR 0031, ADR 0006): through an API whose launches go to
// Meteora, the Platform Token launches with the mint key the operator chose, the Burn buys it on its DBC curve before
// Graduation and in its DAMM v2 pool after, the Flywheel buys the top graduated coins, one of them paired with another
// Quote Asset through the SOL route, and every buy and burn is on the Ledger as on LaunchLab. A run that dies between a
// landed transaction and its Ledger entry is settled by the next run, once (#31), and an EVM chain's Burn budget the
// owner carried over is the Burn's to spend here.
import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";
import { Keypair, PublicKey, SystemProgram, Transaction, sendAndConfirmTransaction } from "@solana/web3.js";
import { getAssociatedTokenAddressSync, getMint, TOKEN_PROGRAM_ID } from "@solana/spl-token";
import { WSOL_MINT } from "@launchpad/chain";
import { decodeCurve, decodeMeteoraTransaction, graduationStep, meteoraPdas } from "@launchpad/chain/meteora";
import { BurnsPage, ChosenMintKeys, LedgerPage, PreparedLaunch, type JobRun, type LedgerEntry } from "@launchpad/contract";
import { LOCAL_QUOTES, mintLocalQuote } from "@launchpad/localnet";
import { SOL, connection, deliverWebhook, env, fundedWallet, getLaunch, launch, prepare, rawTransaction, signAndSend, tokenBalance, trade, trades } from "./client";
import { clients, onFork } from "./evm";
import { failedOnChain, neverLanded, startMeteoraApi, type MeteoraApi } from "./meteora";
import { startPriceStandIn, type PriceStandIn } from "./priceStandIn";
import { startApiBehind, startSolanaRpcStandIn, type SolanaRpcStandIn } from "./solana-rpc";

const WSOL = WSOL_MINT.toBase58();
const { USDC } = LOCAL_QUOTES;
const SOL_USD = 150;
/** Where the Ledger says burned coins went: nowhere, the system program's address standing in. */
const BURNED = PublicKey.default.toBase58();
/** The suite's fork of Robinhood Chain, when it has one: the burn carry's test needs an EVM chain to carry from. */
const fork = inject("harness").evm;

let api: MeteoraApi;
let market: PriceStandIn;
let rpc: SolanaRpcStandIn;
beforeAll(async () => {
  // SOL at 150 USD and USDC at 1, and the chain's DAMM v2 pools as the SOL route, as #11's and #12's files set them.
  market = await startPriceStandIn();
  const verified = (liquidity: number) => ({ isVerified: true, liquidity, tags: ["verified"] });
  for (const [mint, usd, liquidity] of [[WSOL, SOL_USD, 2_500_000_000], [USDC.toBase58(), 1, 900_000_000]] as const) {
    market.tokens.set(mint, verified(liquidity));
    market.prices.set(mint, usd);
  }
  const suite = env();
  api = await startMeteoraApi({
    PRICE_SOURCE: "jupiter", JUPITER_API_URL: market.url, SOL_ROUTE_SOURCE: "meteora-damm-v2", SOL_ROUTE_POOLS: JSON.stringify(suite.meteoraSolRoutes.pools),
    // The carry is read from the EVM chain it left, so this API reads the suite's fork too; none of its EVM jobs is run.
    ...(fork ? { EVM_DEPLOYMENTS: suite.apiVars.EVM_DEPLOYMENTS!, ROBINHOOD_RPC_URL: suite.apiVars.ROBINHOOD_RPC_URL! } : {}),
  });
  rpc = await startSolanaRpcStandIn(suite.rpcUrl);
}, 240_000);
afterAll(async () => {
  await rpc?.stop();
  await api?.stop();
  await market?.stop();
});

const ops = () => api.operations.publicKey;
const call = (path: string, init?: RequestInit) => fetch(`${env().apiUrl}${path}`, init);
const operator = () => ({ authorization: `Bearer ${env().operatorToken}`, "content-type": "application/json" });
const burns = async () => BurnsPage.parse(await (await call("/v1/burns")).json());
const supplyOf = async (mint: string) => (await getMint(connection(), new PublicKey(mint), "confirmed", TOKEN_PROGRAM_ID)).supply;
const big = (v: string | null | undefined) => BigInt(v ?? "0");

type Bought = { signature: string; lamports: string; amount: string };
type Summary = {
  platformToken: string | null;
  settled: { signature: string; purpose: string; mint: string; outcome: string }[];
  burned: Bought | null;
  added: (Bought & { position: string; feeKey: string }) | null;
  flywheel: (Bought & { mint: string; destination: "burn" | "liquidity" })[];
  skipped: { mint: string; reason: string }[];
  problems: string[];
};

/** One run of this API's Burn and Flywheel, as the operator starts one; the run must have succeeded. */
async function burn() {
  const run: JobRun = await api.job("burn");
  if (run.status !== "succeeded") throw new Error(`the Burn failed: ${JSON.stringify(run)}`);
  return run.summary as Summary;
}

/** One run of this API's Fee Collector: the revenue the budgets are shares of. */
async function collect() {
  const run = await api.job("fee-collector");
  if (run.status !== "succeeded") throw new Error(`the Fee Collector failed: ${JSON.stringify(run)}`);
}

/** The Ledger's entries of one transaction, in order. */
const entriesOf = async (signature: string): Promise<LedgerEntry[]> =>
  LedgerPage.parse(await (await call("/v1/ledger?limit=100")).json()).entries.filter((e) => e.signature === signature).sort((a, b) => a.index - b.index);

/** A trade through the API, indexed. */
async function traded(trader: Keypair, mint: string, side: "buy" | "sell", amount: bigint) {
  const done = await trade(trader, mint, side, amount);
  await deliverWebhook([done.signature]);
  return done;
}

/** A coin launched through the API and indexed, paired with SOL unless an asset is named. */
async function coin(quoteMint?: PublicKey) {
  const creator = await fundedWallet(10);
  const { prepared, signature } = await launch(creator, quoteMint ? { quoteMint: quoteMint.toBase58() } : {});
  await deliverWebhook([signature]);
  return { mint: prepared.mint, curve: new PublicKey(prepared.pool) };
}

/** Sells a coin's curve out through the API and has the graduation watch move it to its pool. */
async function graduate(c: { mint: string; curve: PublicKey }, trader: Keypair) {
  const target = BigInt((await getLaunch(c.mint)).launch!.graduationTarget);
  const buyout = await traded(trader, c.mint, "buy", target * 2n);
  expect(buyout.quote.completesCurve).toBe(true);
  await api.watchGraduations();
  const l = (await getLaunch(c.mint)).launch!;
  expect(l.curve.status).toBe("graduated");
  return new PublicKey(l.graduation!.pool);
}

/** Where a transaction of ours traded: on a DBC curve, in a DAMM v2 pool, or both. */
const tradedOn = async (signature: string) => [...new Set(decodeMeteoraTransaction(await rawTransaction(signature)).map((e) => e.kind))].sort();

/** The two entries a buy that burns puts on the Ledger, as on LaunchLab: the SOL spent, to the coin's mint as the market, and the coins destroyed. */
const burnEntries = (kind: "burn" | "flywheel", mint: string, bought: Bought) => [
  { kind, index: 0, asset: { mint: WSOL, decimals: 9 }, amount: bought.lamports, source: ops().toBase58(), destination: mint, launch: kind === "flywheel" ? { mint } : null },
  { kind, index: 1, asset: { mint, decimals: 6 }, amount: bought.amount, source: ops().toBase58(), destination: BURNED, launch: kind === "flywheel" ? { mint } : null },
];

const written = async (signature: string) =>
  (await api.sql<{ job: string; purpose: string; subject: string; status: string }[]>`select job, purpose, subject, status from job_transactions where signature = ${signature}`)[0];

describe("the Burn and the Flywheel on Meteora", () => {
  // One Platform Token through its life, in order: each test starts where the one before left it.
  const token = { mint: "", curve: new PublicKey(WSOL) };
  const hot = { mint: "", curve: new PublicKey(WSOL) };
  const paired = { mint: "", curve: new PublicKey(WSOL) };
  let trader: Keypair;

  it("launches the Platform Token on the venue with the mint key the operator chose", () =>
    api.on(async () => {
      const creator = await fundedWallet(10);
      const chosen = Keypair.generate();
      const mint = chosen.publicKey.toBase58();
      const stored = await call("/v1/operator/mint-keys", {
        method: "POST", headers: operator(), body: JSON.stringify({ creator: creator.publicKey.toBase58(), secretKey: Array.from(chosen.secretKey) }),
      });
      expect(stored.status).toBe(200);
      expect(ChosenMintKeys.parse(await stored.json()).keys.find((k) => k.mint === mint)).toMatchObject({ creator: creator.publicKey.toBase58(), drafted: false });

      // The Creator's next launch takes the chosen address, and a retry rebuilds the same one.
      const first = PreparedLaunch.parse(await (await prepare({ creator: creator.publicKey.toBase58(), name: "Stoker", symbol: "STOKER" })).json());
      expect(first.mint).toBe(mint);
      const retried = PreparedLaunch.parse(await (await call(`/v1/launches/${mint}/prepare`, { method: "POST" })).json());
      expect(retried.mint).toBe(mint);
      const signature = await signAndSend(retried, creator);
      await deliverWebhook([signature]);

      // It is a coin of this venue: a DBC curve at the address DBC derives for the chosen mint, on a config of ours.
      const l = (await getLaunch(mint)).launch!;
      expect(l).toMatchObject({ mint, venue: "meteora", symbol: expect.stringMatching(/^STOKER/) });
      expect(retried.pool).toBe(meteoraPdas.dbc.pool(new PublicKey(l.config!), chosen.publicKey, WSOL_MINT).toBase58());
      const curve = decodeCurve((await connection().getAccountInfo(new PublicKey(retried.pool), "confirmed"))!.data);
      expect(curve.poolState.baseMint.toBase58()).toBe(mint);
      expect(graduationStep(curve)).toBe("selling");
      // The wallet's launch after it derives its address as every other launch does.
      const next = PreparedLaunch.parse(await (await prepare({ creator: creator.publicKey.toBase58() })).json());
      expect(next.mint).not.toBe(mint);

      // Named as the Platform Token; a mint that is no coin here is refused, as on every venue.
      expect((await call("/v1/operator/platform-token", { method: "PUT", headers: operator(), body: JSON.stringify({ mint: PublicKey.unique().toBase58() }) })).status).toBe(422);
      expect((await call("/v1/operator/platform-token", { method: "PUT", headers: operator(), body: JSON.stringify({ mint }) })).status).toBe(200);
      expect((await burns()).platformToken).toBe(mint);
      Object.assign(token, { mint, curve: new PublicKey(retried.pool) });
    }), 180_000);

  it("buys the Platform Token on its curve before Graduation and burns exactly what it bought", () =>
    api.on(async () => {
      trader = await fundedWallet(40);
      await traded(trader, token.mint, "buy", SOL(0.3));
      await collect();
      const before = await burns();
      const revenue = big(before.budgets.revenueLamports);
      expect(revenue).toBeGreaterThan(0n);
      const share = (revenue * 6000n) / 10_000n;
      expect(before.budgets.burn).toEqual({ spent: "0", available: share.toString() });
      // No coin has graduated, so the Flywheel has no pick: its rule is the top graduated coins, on every venue.
      expect(before.nextFlywheel).toEqual([]);
      const supply = await supplyOf(token.mint);

      const run = await burn();
      expect(run).toMatchObject({ platformToken: token.mint, settled: [], flywheel: [], skipped: [], problems: [] });
      const bought = run.burned!;
      expect(bought).not.toBeNull();
      // On the curve: the transaction is one DBC trade, and no pool exists yet to trade in.
      expect(await tradedOn(bought.signature)).toEqual(["meteora_trade"]);
      expect(graduationStep(decodeCurve((await connection().getAccountInfo(token.curve, "confirmed"))!.data))).toBe("selling");
      expect(supply - (await supplyOf(token.mint))).toBe(big(bought.amount));
      expect(big(bought.amount)).toBeGreaterThan(0n);
      // The wallet keeps none of the coin: its account was opened for the buy and closed after the burn.
      expect(await connection().getAccountInfo(getAssociatedTokenAddressSync(new PublicKey(token.mint), ops()), "confirmed")).toBeNull();

      // On the Ledger as on LaunchLab, and spent out of the row: at most the share, and all but the slippage allowance.
      expect(await entriesOf(bought.signature)).toMatchObject(burnEntries("burn", token.mint, bought));
      const after = await burns();
      const spent = big(after.budgets.burn.spent);
      expect(spent).toBe(big(bought.lamports));
      expect(spent).toBeLessThanOrEqual(share);
      expect(spent).toBeGreaterThan((share * 98n) / 100n);
      expect(big(after.budgets.burn.available)).toBe(share - spent);
      expect(after.events).toMatchObject([{ kind: "burn", signature: bought.signature, coin: { mint: token.mint }, lamports: bought.lamports, amount: bought.amount }]);
      expect(after.burned).toMatchObject([{ coin: { mint: token.mint }, amount: bought.amount }]);
      // Written down before it was sent, and closed once it was on the Ledger (#31).
      expect(await written(bought.signature)).toEqual({ job: "burn", purpose: "burn", subject: token.mint, status: "landed" });
      // The buy is a trade of the coin like any other.
      await deliverWebhook([bought.signature]);
      expect((await trades(token.mint)).find((t) => t.signature === bought.signature)).toMatchObject({ side: "buy", trader: ops().toBase58(), baseAmount: bought.amount });
    }), 240_000);

  it("buys in the pool after Graduation, and the Flywheel buys the top graduated coins, one of them through the SOL route", () =>
    api.on(async () => {
      await graduate(token, trader);
      // A coin traded more than the Platform Token today, which the rule picks first, and one paired with USDC.
      Object.assign(hot, await coin());
      await graduate(hot, trader);
      await traded(trader, hot.mint, "buy", SOL(6));
      await traded(trader, token.mint, "buy", SOL(3));
      Object.assign(paired, await coin(USDC));
      const target = BigInt((await getLaunch(paired.mint)).launch!.graduationTarget);
      await mintLocalQuote(connection(), USDC, trader.publicKey, target * 3n);
      await graduate(paired, trader);

      await collect();
      const before = await burns();
      const picks = before.nextFlywheel.map((p) => p.mint);
      expect(picks.slice().sort()).toEqual([token.mint, hot.mint, paired.mint].sort());
      expect(picks.indexOf(hot.mint)).toBeLessThan(picks.indexOf(token.mint));
      const each = big(before.budgets.flywheel.available) / 3n;
      const supply = { token: await supplyOf(token.mint), hot: await supplyOf(hot.mint), paired: await supplyOf(paired.mint) };
      const usdcHeld = await tokenBalance(getAssociatedTokenAddressSync(USDC, ops()));

      const run = await burn();
      expect(run).toMatchObject({ settled: [], skipped: [], problems: [] });
      const bought = run.burned!;
      expect(bought).not.toBeNull();
      // In the pool now: one DAMM v2 swap, and nothing on the curve, which sold out.
      expect(await tradedOn(bought.signature)).toEqual(["meteora_pool_swap"]);
      expect(big(bought.lamports)).toBeLessThanOrEqual(big(before.budgets.burn.available));
      expect(big(bought.lamports)).toBeGreaterThan((big(before.budgets.burn.available) * 98n) / 100n);
      expect(await entriesOf(bought.signature)).toMatchObject(burnEntries("burn", token.mint, bought));

      // The Flywheel: an equal share for each pick, burned, and on the Ledger under the coin.
      expect(run.flywheel.map((f) => f.mint).sort()).toEqual(picks.slice().sort());
      const of = (mint: string) => run.flywheel.find((f) => f.mint === mint)!;
      for (const mint of picks) {
        expect(of(mint).destination).toBe("burn");
        expect(big(of(mint).lamports)).toBeLessThanOrEqual(each);
        expect(big(of(mint).lamports)).toBeGreaterThan((each * 98n) / 100n);
        expect(await entriesOf(of(mint).signature)).toMatchObject(burnEntries("flywheel", mint, of(mint)));
        expect(await written(of(mint).signature)).toEqual({ job: "burn", purpose: "flywheel", subject: mint, status: "landed" });
      }
      expect(supply.token - (await supplyOf(token.mint))).toBe(big(bought.amount) + big(of(token.mint).amount));
      expect(supply.hot - (await supplyOf(hot.mint))).toBe(big(of(hot.mint).amount));
      expect(supply.paired - (await supplyOf(paired.mint))).toBe(big(of(paired.mint).amount));

      // The coin paired with USDC, in two steps in one transaction: the route swaps the whole share into USDC in a
      // DAMM v2 pool of SOL against it, and the coin's own pool sells the coins for no more than the route's least.
      expect(await tradedOn(of(paired.mint).signature)).toEqual(["meteora_pool_swap"]);
      expect(decodeMeteoraTransaction(await rawTransaction(of(paired.mint).signature)).filter((e) => e.kind === "meteora_pool_swap")).toHaveLength(2);
      expect(big(of(paired.mint).lamports)).toBe(each);
      // What the route delivered beyond its least stays in the wallet as USDC; none the wallet held was spent.
      expect(await tokenBalance(getAssociatedTokenAddressSync(USDC, ops()))).toBeGreaterThanOrEqual(usdcHeld);

      const after = await burns();
      expect(big(after.budgets.flywheel.spent)).toBe(picks.reduce((sum, mint) => sum + big(of(mint).lamports), 0n));
      expect(big(after.budgets.flywheel.available)).toBe(big(before.budgets.flywheel.available) - big(after.budgets.flywheel.spent));
    }), 400_000);

  it("settles a run that died between its landed buy and the Ledger, once, and spends nothing twice (#31)", () =>
    api.on(async () => {
      // Revenue for another buy, then a second API on this one's database whose transactions go through the stand-in.
      await traded(trader, token.mint, "buy", SOL(4));
      await collect();
      const before = await burns();
      const row = { spent: big(before.budgets.burn.spent), available: big(before.budgets.burn.available) };
      expect(row.available).toBeGreaterThan(big(api.stack.apiVars.BURN_MIN_SPEND_LAMPORTS));
      const supply = await supplyOf(token.mint);
      const doomed = await startApiBehind(rpc, api.stack);
      let died: string | null = null;
      try {
        // The run's first transaction is the Burn's buy. It reaches the chain and lands, and the API dies before it can
        // read it back: nothing of the run is left but what it wrote down before sending.
        rpc.beforeSend = async (tx) => {
          const conn = connection();
          const signature = await conn.sendRawTransaction(tx.serialize());
          await conn.confirmTransaction({ signature, ...(await conn.getLatestBlockhash("confirmed")) }, "confirmed");
          died = signature;
          await doomed.stop();
          throw new Error("the API died");
        };
        await fetch(`${doomed.url}/v1/operator/jobs/burn`, { method: "POST", headers: operator() }).catch(() => null);
      } finally {
        rpc.beforeSend = null;
        await doomed.stop();
      }
      expect(died).not.toBeNull();
      const signature = died!;
      // The spend is on the chain and not on the Ledger, and the row reads as it did before the run.
      const lost = supply - (await supplyOf(token.mint));
      expect(lost).toBeGreaterThan(0n);
      expect(await entriesOf(signature)).toEqual([]);
      expect((await burns()).budgets.burn).toEqual(before.budgets.burn);
      expect(await written(signature)).toEqual({ job: "burn", purpose: "burn", subject: token.mint, status: "pending" });

      // The dead run still holds the job's lease, which runs out fifteen minutes on; the test takes it away as time would.
      await api.sql`delete from job_locks where job = 'burn'`;
      const next = await burn();
      expect(next.settled).toEqual([{ signature, purpose: "burn", mint: token.mint, outcome: "landed" }]);
      const entries = await entriesOf(signature);
      expect(entries).toMatchObject(burnEntries("burn", token.mint, { signature, lamports: entries[0]!.amount, amount: lost.toString() }));
      expect(await written(signature)).toMatchObject({ status: "landed" });
      const deadSpend = big(entries[0]!.amount);
      expect(deadSpend).toBeGreaterThan((row.available * 98n) / 100n);

      // Nothing was spent twice: the run that settled it had only what the dead run left, and the two together spent
      // no more than the row had.
      const again = big(next.burned?.lamports);
      expect(again).toBeLessThanOrEqual(row.available - deadSpend);
      const after = await burns();
      expect(big(after.budgets.burn.spent)).toBe(row.spent + deadSpend + again);
      expect(big(after.budgets.burn.spent)).toBeLessThanOrEqual(row.spent + row.available);
      // And every coin that left the supply is on the Ledger: the dead run's, this run's, and the Flywheel's share.
      const flywheel = big(next.flywheel.find((f) => f.mint === token.mint)?.amount);
      expect(supply - (await supplyOf(token.mint))).toBe(lost + big(next.burned?.amount) + flywheel);
      // Once: the run after has nothing left to settle and writes nothing more for it.
      expect((await burn()).settled).toEqual([]);
      expect(await entriesOf(signature)).toHaveLength(2);
    }), 400_000);

  it("closes a transaction that failed or never landed, and leaves a budget alone while one of its transactions may still land", () =>
    api.on(async () => {
      const writeDown = (t: { signature: string; lastValidBlockHeight: number }, purpose: string, subject: string) =>
        api.sql`insert into job_transactions (signature, job, purpose, subject, last_valid_block_height) values (${t.signature}, 'burn', ${purpose}, ${subject}, ${t.lastValidBlockHeight})`;
      const [lostOnItsWay, failed] = [neverLanded(), await failedOnChain()];
      await writeDown(lostOnItsWay, "burn", token.mint);
      await writeDown(failed, "flywheel", hot.mint);
      const first = await burn();
      expect(first.settled.slice().sort((a, b) => a.outcome.localeCompare(b.outcome))).toEqual([
        { signature: lostOnItsWay.signature, purpose: "burn", mint: token.mint, outcome: "expired" },
        { signature: failed.signature, purpose: "flywheel", mint: hot.mint, outcome: "failed" },
      ]);
      expect(await entriesOf(lostOnItsWay.signature)).toEqual([]);
      expect(await entriesOf(failed.signature)).toEqual([]);

      // A buy of the Burn's still in flight: sent, not seen yet, and able to land for many blocks.
      await traded(trader, token.mint, "buy", SOL(4));
      await collect();
      const before = await burns();
      expect(big(before.budgets.burn.available)).toBeGreaterThan(big(api.stack.apiVars.BURN_MIN_SPEND_LAMPORTS));
      const inFlight = { signature: neverLanded().signature, lastValidBlockHeight: (await connection().getBlockHeight("confirmed")) + 100_000 };
      await writeDown(inFlight, "burn", token.mint);
      try {
        const waiting = await burn();
        // The Burn spends nothing: what that transaction spent, if it lands, is not on the Ledger yet. The Flywheel's
        // row has no transaction in flight and is spent as on any run.
        expect(waiting.settled).toEqual([]);
        expect(waiting.burned).toBeNull();
        expect(waiting.skipped).toEqual([{ mint: token.mint, reason: `the Burn waits: its transaction ${inFlight.signature} of an earlier run may still land` }]);
        expect((await burns()).budgets.burn).toEqual(before.budgets.burn);
        expect(waiting.flywheel.length).toBeGreaterThan(0);
        expect(await written(inFlight.signature)).toMatchObject({ status: "pending" });
      } finally {
        await api.sql`delete from job_transactions where signature = ${inFlight.signature}`;
      }
      // With it gone the row is spent again.
      expect((await burn()).burned).not.toBeNull();
    }), 400_000);

  it.skipIf(!fork)("spends what the owner carried over from an EVM chain's Burn budget, recorded by POST /v1/operator/burn-carries", () =>
    api.on(async () => {
      // The owner's two payments: ether out of the Admin's address on the EVM chain, and SOL into the operations wallet.
      const amount = 10n ** 16n;
      const lamports = SOL(0.25);
      const evm = await onFork(fork!, async () => {
        const { wallet, public: chain } = clients();
        const hash = await wallet(fork!.admin.key).sendTransaction({ to: fork!.admin.address, value: amount });
        const receipt = await chain.waitForTransactionReceipt({ hash });
        expect(receipt.status).toBe("success");
        return hash;
      });
      const owner = await fundedWallet(1);
      const paid = await sendAndConfirmTransaction(
        connection(), new Transaction().add(SystemProgram.transfer({ fromPubkey: owner.publicKey, toPubkey: ops(), lamports })), [owner], { commitment: "confirmed" },
      );
      const carry = { chain: fork!.chain, evmTransaction: evm, amount: amount.toString(), solanaSignature: paid, lamports: lamports.toString() };
      const record = (body: object, headers: Record<string, string> = operator()) => call("/v1/operator/burn-carries", { method: "POST", headers, body: JSON.stringify(body) });
      const before = await burns();

      // The operator's alone, and held to both chains: a figure the Solana transaction did not pay is refused.
      expect((await record(carry, { "content-type": "application/json" })).status).toBe(401);
      const wrong = await record({ ...carry, lamports: (lamports + 1n).toString() });
      expect(wrong.status).toBe(400);
      expect(((await wrong.json()) as { error: string }).error).toBe(`${paid} paid the operations wallet ${lamports} lamports, not ${lamports + 1n}`);
      expect(big((await burns()).budgets.burn.available)).toBe(big(before.budgets.burn.available));

      // Recorded: one entry on each chain, once however often it is sent.
      const recorded = await record(carry);
      expect(recorded.status).toBe(200);
      expect(await recorded.json()).toEqual({ recorded: 2 });
      expect(await (await record(carry)).json()).toEqual({ recorded: 0 });
      expect(await entriesOf(paid)).toMatchObject([
        { chain: "solana", kind: "burn_carry", index: 0, asset: { mint: WSOL, decimals: 9 }, amount: lamports.toString(), source: fork!.admin.address, destination: ops().toBase58(), launch: null },
      ]);
      expect(LedgerPage.parse(await (await call(`/v1/ledger?chain=${fork!.chain}&kind=burn_carry`)).json()).entries).toMatchObject([
        { chain: fork!.chain, kind: "burn_carry", signature: evm, amount: amount.toString(), source: fork!.admin.address },
      ]);

      // What arrived is the Burn's to spend, beside its share of the net, and the next run buys the Platform Token with it.
      const carried = await burns();
      expect(big(carried.budgets.burn.available)).toBe(big(before.budgets.burn.available) + lamports);
      expect(carried.budgets.burn.spent).toBe(before.budgets.burn.spent);
      const supply = await supplyOf(token.mint);
      const run = await burn();
      const bought = run.burned!;
      expect(bought).not.toBeNull();
      expect(big(bought.lamports)).toBeGreaterThan((lamports * 98n) / 100n);
      expect(big(bought.lamports)).toBeLessThanOrEqual(big(carried.budgets.burn.available));
      expect(await tradedOn(bought.signature)).toEqual(["meteora_pool_swap"]);
      expect(supply - (await supplyOf(token.mint))).toBe(big(bought.amount) + big(run.flywheel.find((f) => f.mint === token.mint)?.amount));
      expect(await entriesOf(bought.signature)).toMatchObject(burnEntries("burn", token.mint, bought));
    }), 300_000);
});
