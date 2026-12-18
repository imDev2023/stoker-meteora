// The Creator Lock on Meteora (stoker-meteora #13, ADR 0031): a standard coin launched with each of the lock's steps
// through the API, sold out, graduated by the graduation watch, and its lock found in the Locker's escrow in the
// Creator's name, to the raw unit. Then one lock through its whole life: refused while its cliff runs, claimed once it
// has passed, and refused again when nothing is left. The API of this file has a short day for a lock's cliff
// (`CREATOR_LOCK_DAY_SECONDS`), so a seven-day lock is released within the test.
import { writeFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Keypair, PublicKey, SYSVAR_CLOCK_PUBKEY } from "@solana/web3.js";
import { getAccount, getAssociatedTokenAddressSync } from "@solana/spl-token";
import { LAUNCH_SHAPE, WSOL_MINT } from "@launchpad/chain";
import {
  CREATOR_LOCK_STEPS, creatorLockAmount, decodeCurve, decodeCurveConfig, decodeGraduatedPool, decodeLockEscrow, graduationStep, launchCurve, launchOptionsKey,
  lockedAmount, meteoraPdas, METEORA, readLaunchConfig, type CreatorLockStep,
} from "@launchpad/chain/meteora";
import { CreatorLockStatus, FirstBuyQuote, HolderList, LaunchTrust, PreparedCreatorLockClaim, PreparedLaunch } from "@launchpad/contract";
import { accountAddressTries } from "@launchpad/localnet";
import {
  SOL, coinsOf, connection, deliverWebhook, env, fundedWallet, getLaunch, launch, listQuotes, mintWithUnluckyAccount, platformInfo, prepare, rawTransaction, signAndSend, tokenBalance, trade,
} from "./client";
import { startMeteoraApi, type MeteoraApi } from "./meteora";

/** A day of a lock's cliff on this file's API, in seconds: a seven-day lock is released 42 seconds after its curve sells out. */
const DAY = 6;
const WSOL = WSOL_MINT.toBase58();
const big = (v: { toString(): string }) => BigInt(v.toString());
const SUPPLY = big(LAUNCH_SHAPE.supply);
const SALE = big(LAUNCH_SHAPE.totalBaseSell);

let api: MeteoraApi;
beforeAll(async () => {
  api = await startMeteoraApi({ CREATOR_LOCK_DAY_SECONDS: String(DAY) });
});
afterAll(async () => {
  await api?.stop();
});

const get = (path: string) => fetch(`${env().apiUrl}${path}`);
const errorOf = async (res: Response) => ((await res.json()) as { error: string }).error;
const lockStatus = async (mint: string) => CreatorLockStatus.parse(await (await get(`/v1/launches/${mint}/lock`)).json());
const askClaim = (mint: string, wallet: PublicKey) =>
  fetch(`${env().apiUrl}/v1/launches/${mint}/lock/claim`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ wallet: wallet.toBase58() }) });
const holders = async (mint: string) => HolderList.parse(await (await get(`/v1/launches/${mint}/holders`)).json()).holders;
const seconds = (iso: string | null) => (iso === null ? null : Date.parse(iso) / 1000);
const blockTimeOf = async (signature: string) => (await rawTransaction(signature)).blockTime!;
const count = async (table: "launch_configs" | "launch_drafts") => Number((await api.sql.unsafe<{ n: string }[]>(`select count(*) as n from ${table}`))[0]!.n);
const configRows = () => api.sql<{ config: string; options: string }[]>`select config, options from launch_configs order by created_at`;

async function chainTime() {
  const clock = await connection().getAccountInfo(SYSVAR_CLOCK_PUBKEY, "confirmed");
  return Number(clock!.data.readBigInt64LE(32));
}
async function chainTimeReaches(time: number) {
  while ((await chainTime()) < time) await new Promise((r) => setTimeout(r, 250));
}
/**
 * Whether the program stamped `stamped` for a transaction whose block time is `blockTime`, plus `offset`: the program
 * reads its own clock, which a block's time can lead by a second.
 */
const stampedAt = (stamped: number | null, blockTime: number, offset = 0) => stamped !== null && stamped - offset >= blockTime - 1 && stamped - offset <= blockTime;

async function curveOnChain(pool: string) {
  const curve = decodeCurve((await connection().getAccountInfo(new PublicKey(pool), "confirmed"))!.data);
  const config = decodeCurveConfig((await connection().getAccountInfo(curve.poolState.config, "confirmed"))!.data);
  return { curve, config };
}

const termsOf = (step: CreatorLockStep) => ({ bps: step.shareBps, amount: creatorLockAmount(step).toString(), cliffSeconds: step.cliffDays * DAY, unlockSeconds: 0 });
const formOf = (step: CreatorLockStep) => ({ lockBps: String(step.shareBps), lockCliffSeconds: String(step.cliffDays * DAY) });

/** A coin launched through the API with a lock step, by a fresh wallet unless one is given, and indexed. */
async function launchWithLock(step: CreatorLockStep, firstBuy?: bigint, as?: Keypair) {
  const creator = as ?? (await fundedWallet(10));
  const res = await prepare({ creator: creator.publicKey.toBase58(), ...formOf(step), ...(firstBuy ? { firstBuy: firstBuy.toString() } : {}) });
  expect(res.status, await res.clone().text()).toBe(200);
  const prepared = PreparedLaunch.parse(await res.json());
  const signature = await signAndSend(prepared, creator);
  expect(await (await deliverWebhook([signature])).json()).toMatchObject({ launched: 1 });
  return { creator, mint: prepared.mint, pool: prepared.pool, prepared };
}

/** A trader buys the curve out, and the buy is indexed; returns the buy's block time, when the lock's clock starts. */
async function sellOut(coin: { mint: string }) {
  const trader = await fundedWallet(10);
  const bought = await trade(trader, coin.mint, "buy", SOL(2));
  expect(bought.quote.completesCurve).toBe(true);
  await deliverWebhook([bought.signature]);
  return { trader, soldOutAt: await blockTimeOf(bought.signature) };
}

const escrowOf = (coin: { pool: string }) => meteoraPdas.locker.escrow(new PublicKey(coin.pool));
const escrowCoinsOf = (coin: { pool: string; mint: string }) => meteoraPdas.locker.escrowCoins(new PublicKey(coin.pool), new PublicKey(coin.mint), new PublicKey("TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA"));

describe("the Creator Lock's steps on Meteora", () => {
  it("are offered by the API as sizes and lock times, and every Quote Asset admits the largest", () =>
    api.on(async () => {
      const p = await platformInfo();
      expect(p.creatorLockSteps).toEqual({ sizesBps: [500, 1_000, 2_000], cliffSeconds: [7 * DAY, 30 * DAY] });
      expect((await listQuotes()).find((q) => q.mint === WSOL)).toMatchObject({ launchable: true, creatorLockCapBps: 2_000 });
    }));

  it("refuses a lock outside the steps, and any lock on a coin with a tax, before anything is priced, stored or made", () =>
    api.on(async () => {
      const creator = (await fundedWallet(1)).publicKey.toBase58();
      const before = { configs: await count("launch_configs"), drafts: await count("launch_drafts") };
      const refused = async (form: Parameters<typeof prepare>[0], why: RegExp) => {
        const res = await prepare(form);
        expect(res.status, JSON.stringify(form)).toBe(400);
        expect(await errorOf(res)).toMatch(why);
      };
      const steps = /A Creator Lock is 5%, 10% or 20% of the supply, released all at once 7 or 30 days after the curve sells out/;
      const week = String(7 * DAY);
      // A size between the steps, a lock time between them, a gradual unlock, and no lock time at all.
      await refused({ creator, lockBps: "1500", lockCliffSeconds: week }, steps);
      await refused({ creator, lockBps: "1", lockCliffSeconds: week }, steps);
      await refused({ creator, lockBps: "2001", lockCliffSeconds: week }, steps);
      await refused({ creator, lockBps: "1000", lockCliffSeconds: String(14 * DAY) }, steps);
      await refused({ creator, lockBps: "1000", lockCliffSeconds: week, lockUnlockSeconds: week }, steps);
      await refused({ creator, lockBps: "1000" }, steps);
      await refused({ creator, lockCliffSeconds: week }, /schedule needs coins to lock/);
      // A size that is no number.
      expect((await prepare({ creator, lockBps: "ten", lockCliffSeconds: week })).status).toBe(400);
      // A coin with a tax has no lock: a Reward Launch and a Stoke Launch alike, a step or not.
      const taxed = /A coin with a tax can't have a Creator Lock/;
      await refused({ creator, rewardTax: "300", lockBps: "1000", lockCliffSeconds: week }, taxed);
      await refused({ creator, liquidityTax: "300", lockBps: "1000", lockCliffSeconds: week }, taxed);
      await refused({ creator, liquidityTax: "500", lockBps: "1500", lockCliffSeconds: week }, taxed);
      // The launch quote, which names a lock by its size alone, refuses the same.
      const quoteOf = (query: string) => get(`/v1/launch-quote?quoteMint=${WSOL}&firstBuy=100000000${query}`);
      for (const [query, why] of [["&lockBps=1500", steps], ["&lockBps=1000&rewardTax=300", taxed], ["&lockBps=1000&liquidityTax=300", taxed]] as const) {
        const res = await quoteOf(query);
        expect(res.status, query).toBe(400);
        expect(await errorOf(res)).toMatch(why);
      }
      expect({ configs: await count("launch_configs"), drafts: await count("launch_drafts") }).toEqual(before);
    }));

  it("prices a First Buy on the smaller sale: the same SOL buys fewer coins at a higher opening price", () =>
    api.on(async () => {
      const quoteOf = async (query: string) => FirstBuyQuote.parse(await (await get(`/v1/launch-quote?quoteMint=${WSOL}&firstBuy=100000000${query}`)).json()).firstBuy;
      const [plain, tenth, fifth] = [await quoteOf(""), await quoteOf("&lockBps=1000"), await quoteOf("&lockBps=2000")];
      expect(BigInt(tenth.amountOut)).toBeLessThan(BigInt(plain.amountOut));
      expect(BigInt(fifth.amountOut)).toBeLessThan(BigInt(tenth.amountOut));
      expect(tenth.priceBefore).toBeGreaterThan(plain.priceBefore);
      expect(fifth.priceBefore).toBeGreaterThan(tenth.priceBefore);
      // The First Buy lands in the launch at exactly that quote.
      const step = { shareBps: 1_000, cliffDays: 30 } as const;
      const coin = await launchWithLock(step, 100_000_000n);
      expect(coin.prepared.firstBuy?.amountOut).toBe(tenth.amountOut);
      expect(await coinsOf(coin.mint, coin.creator)).toBe(BigInt(tenth.amountOut));
    }), 120_000);

  it("answers 404 for the lock of a coin launched without one", () =>
    api.on(async () => {
      const { prepared, signature } = await launch(await fundedWallet());
      await deliverWebhook([signature]);
      expect((await getLaunch(prepared.mint)).launch!.creatorLock).toBeNull();
      expect((await get(`/v1/launches/${prepared.mint}/lock`)).status).toBe(404);
    }));
});

describe("a coin launched with each step of the lock", () => {
  const steps: CreatorLockStep[] = CREATOR_LOCK_STEPS.shareBps.flatMap((shareBps) => CREATOR_LOCK_STEPS.cliffDays.map((cliffDays) => ({ shareBps, cliffDays })));
  // What a coin with no lock graduates at: a lock must leave it where it is.
  const standard = () => launchCurve(BigInt(env().platform.graduationTargetLamports));

  for (const step of steps) {
    const name = `${step.shareBps / 100}% for ${step.cliffDays} days`;
    it(`${name}: the sale and the lock are the launch shape's sale, it graduates at a standard coin's price, and the escrow holds exactly the step's coins in the Creator's name`, () =>
      api.on(async () => {
        const terms = termsOf(step);
        const locked = BigInt(terms.amount);
        expect(locked).toBe((SUPPLY * BigInt(step.shareBps)) / 10_000n);
        const coin = await launchWithLock(step);
        const creator = coin.creator.publicKey;
        expect(coin.prepared.creatorLock).toEqual(terms);

        // The step's own config, made on first use, which reads back as the step in this deployment's days.
        const row = (await configRows()).find((r) => r.options === launchOptionsKey({ creatorLock: step }))!;
        const { curve: launched, config } = await curveOnChain(coin.pool);
        expect(launched.poolState.config.toBase58()).toBe(row.config);
        const target = BigInt(env().platform.graduationTargetLamports);
        expect(readLaunchConfig(config, DAY)).toEqual({ target, options: { creatorLock: step } });
        // The lock comes out of the sale (ADR 0023): what the curve sells and what it locks add up to 79.31% of the
        // supply, to within what pairing the target in a DAMM v2 pool takes, and the pool's coins are a standard coin's.
        const sells = big(config.swapBaseAmount);
        expect(SALE - (sells + locked)).toBeGreaterThanOrEqual(0n);
        expect(SALE - (sells + locked)).toBeLessThan(SALE / 100_000n);
        expect(big(config.migrationBaseThreshold)).toBe(standard().migrationBaseAmount);
        expect(big(config.migrationSqrtPrice)).toBe(standard().migrationSqrtPrice);

        const l = (await getLaunch(coin.mint)).launch!;
        expect(l).toMatchObject({ venue: "meteora", config: row.config, creatorLock: terms, rewardTax: null });
        // While the curve sells the whole lock is the Creator's, nothing has a release time, and nothing can be claimed.
        expect(await lockStatus(coin.mint)).toEqual({
          mint: coin.mint, creator: creator.toBase58(), terms, curve: "live", unlockStartsAt: null, unlockEndsAt: null, asOf: expect.any(String),
          creatorShare: { amount: terms.amount, unlocked: "0", claimed: "0", claimable: "0" }, stillLocked: terms.amount, rewardTaxBps: null,
        });
        const early = await askClaim(coin.mint, creator);
        expect(early.status).toBe(409);
        expect(await errorOf(early)).toMatch(/once the coin has graduated/);
        expect((await askClaim(coin.mint, Keypair.generate().publicKey)).status).toBe(403);
        // The curve's vault holds the sale, the pool's coins and the lock together, labelled as the curve.
        expect((await holders(coin.mint)).find((h) => h.owner === meteoraPdas.dbc.poolAuthority.toBase58())).toMatchObject({ kind: "curve", amount: SUPPLY.toString() });

        // Sold out: every coin the curve sells is sold, to the few raw units DBC's rounding keeps, and the lock is owed its escrow.
        const { soldOutAt } = await sellOut(coin);
        const vault = meteoraPdas.dbc.vault(new PublicKey(coin.pool), new PublicKey(coin.mint));
        const sold = SUPPLY - (await tokenBalance(vault));
        expect(sells - sold).toBeGreaterThanOrEqual(0n);
        expect(sells - sold).toBeLessThan(10_000n);
        expect(graduationStep((await curveOnChain(coin.pool)).curve)).toBe("locker");
        expect(await connection().getAccountInfo(escrowOf(coin), "confirmed")).toBeNull();
        // The lock's clock starts at that buy, so the release is known before the keeper has made the escrow.
        const waiting = await lockStatus(coin.mint);
        expect(waiting).toMatchObject({ curve: "graduating", creatorShare: { amount: terms.amount, unlocked: "0", claimable: "0" }, stillLocked: terms.amount });
        expect(waiting.unlockEndsAt).toBe(waiting.unlockStartsAt);
        expect(stampedAt(seconds(waiting.unlockStartsAt), soldOutAt, terms.cliffSeconds + 1)).toBe(true);

        // The graduation watch is the keeper: it makes the lock's escrow, then graduates the coin.
        await api.watchGraduations();
        expect((await getLaunch(coin.mint)).launch!.curve.status).toBe("graduated");
        const { curve } = await curveOnChain(coin.pool);
        expect(graduationStep(curve)).toBe("done");
        const escrowAccount = (await connection().getAccountInfo(escrowOf(coin), "confirmed"))!;
        expect(escrowAccount.owner.equals(METEORA.locker)).toBe(true);
        const escrow = decodeLockEscrow(escrowAccount.data);
        expect(escrow.recipient.equals(creator)).toBe(true);
        expect(escrow.tokenMint.toBase58()).toBe(coin.mint);
        expect(big(lockedAmount(escrow))).toBe(locked);
        expect(escrow.totalClaimedAmount.isZero()).toBe(true);
        expect(await tokenBalance(escrowCoinsOf(coin))).toBe(locked);
        // The Creator's own wallet holds none of it, and nothing but the lock left the curve's vault for the escrow.
        expect(await connection().getAccountInfo(getAssociatedTokenAddressSync(new PublicKey(coin.mint), creator), "confirmed")).toBeNull();
        expect(stampedAt(escrow.vestingStartTime.toNumber(), soldOutAt)).toBe(true);
        expect(escrow.cliffTime.toNumber()).toBe(escrow.vestingStartTime.toNumber() + terms.cliffSeconds);

        // The pool opened at the price a standard coin graduates at, with a standard coin's coins.
        const pool = meteoraPdas.damm.pool(new PublicKey(coin.mint), WSOL_MINT);
        const state = decodeGraduatedPool((await connection().getAccountInfo(pool, "confirmed"))!.data);
        expect(big(state.sqrtPrice)).toBe(big(curve.poolState.sqrtPrice));
        expect(big(state.sqrtPrice)).toBeGreaterThanOrEqual(standard().migrationSqrtPrice);

        // The read API says the same from the escrow, and the release it named before the escrow existed has not moved.
        const status = await lockStatus(coin.mint);
        expect(status).toEqual({
          mint: coin.mint, creator: creator.toBase58(), terms, curve: "graduated", unlockStartsAt: waiting.unlockStartsAt, unlockEndsAt: waiting.unlockStartsAt,
          asOf: expect.any(String), creatorShare: { amount: terms.amount, unlocked: expect.any(String), claimed: "0", claimable: expect.any(String) },
          stillLocked: terms.amount, rewardTaxBps: null,
        });
        expect(seconds(status.unlockStartsAt)).toBe(escrow.cliffTime.toNumber() + 1);
        // The escrow is the lock among the coin's holders; the curve's vault keeps nothing of it.
        const list = await holders(coin.mint);
        expect(list.find((h) => h.owner === escrowOf(coin).toBase58())).toMatchObject({ kind: "lock", amount: terms.amount });
        expect(list.find((h) => h.owner === meteoraPdas.damm.poolAuthority.toBase58())).toMatchObject({ kind: "pool" });
      }), 240_000);
  }
});

describe("a Creator Lock's claim on Meteora, through the API", () => {
  it("is refused while the cliff runs, pays the whole lock once it has passed, and is refused again when nothing is left", () =>
    api.on(async () => {
      const step = { shareBps: 500, cliffDays: 7 } as const;
      const terms = termsOf(step);
      const coin = await launchWithLock(step);
      const creator = coin.creator.publicKey;
      const { trader, soldOutAt } = await sellOut(coin);
      await api.watchGraduations();

      // Graduated, and the cliff still runs: the refusal names the moment the lock is released.
      const running = await lockStatus(coin.mint);
      expect(running).toMatchObject({ curve: "graduated", creatorShare: { unlocked: "0", claimed: "0", claimable: "0" }, stillLocked: terms.amount });
      expect(stampedAt(seconds(running.unlockStartsAt), soldOutAt, terms.cliffSeconds + 1)).toBe(true);
      expect(seconds(running.asOf)!).toBeLessThan(seconds(running.unlockStartsAt)!);
      const early = await askClaim(coin.mint, creator);
      expect(early.status).toBe(409);
      expect(await errorOf(early)).toBe(`Nothing unlocks until ${running.unlockStartsAt}.`);

      // Released: the whole lock is claimable, by the Creator's wallet and no other.
      await chainTimeReaches(seconds(running.unlockStartsAt)! + 1);
      expect(await lockStatus(coin.mint)).toMatchObject({ creatorShare: { amount: terms.amount, unlocked: terms.amount, claimed: "0", claimable: terms.amount }, stillLocked: terms.amount });
      const stranger = await askClaim(coin.mint, (await fundedWallet(1)).publicKey);
      expect(stranger.status).toBe(403);
      expect(await errorOf(stranger)).toMatch(/no share of the coin's Creator Lock/);

      const res = await askClaim(coin.mint, creator);
      expect(res.status, await res.clone().text()).toBe(200);
      const claim = PreparedCreatorLockClaim.parse(await res.json());
      expect(claim).toMatchObject({ amount: terms.amount, received: terms.amount });
      // The Creator never held the coin, so the claim opens their account for it, and they sign and pay for it alone.
      const signature = await signAndSend(claim, coin.creator);
      expect(await coinsOf(coin.mint, coin.creator)).toBe(BigInt(terms.amount));
      expect(await tokenBalance(escrowCoinsOf(coin))).toBe(0n);
      const landed = await connection().getTransaction(signature, { commitment: "confirmed", maxSupportedTransactionVersion: 0 });
      expect(landed!.transaction.message.staticAccountKeys[0]!.equals(creator)).toBe(true);
      expect(landed!.transaction.signatures).toHaveLength(1);
      // `LOCK_REPORT=<file>` writes what the claim used of its compute-unit limit.
      if (process.env.LOCK_REPORT) writeFileSync(process.env.LOCK_REPORT, JSON.stringify({ claimOpeningTheAccountUnits: landed!.meta!.computeUnitsConsumed }));
      expect(landed!.meta!.computeUnitsConsumed!).toBeLessThan(100_000);

      // Nothing is left: the read says so, and a second claim is refused before any transaction is built.
      expect(await lockStatus(coin.mint)).toMatchObject({ creatorShare: { amount: terms.amount, unlocked: terms.amount, claimed: terms.amount, claimable: "0" }, stillLocked: "0" });
      const again = await askClaim(coin.mint, creator);
      expect(again.status).toBe(409);
      expect(await errorOf(again)).toMatch(/Nothing new has unlocked since the last claim/);
      // The claim is no trade: the coin's holders now count the Creator, and the escrow holds nothing.
      const list = await holders(coin.mint);
      expect(list.find((h) => h.owner === creator.toBase58())).toMatchObject({ kind: "creator", amount: terms.amount });
      expect(list.find((h) => h.owner === escrowOf(coin).toBase58())).toBeUndefined();
      // The board counts holders by their trades, so neither the Creator's claim nor the escrow is one: the trader alone.
      // And neither the escrow nor the Creator bought anything the trust figures would name.
      expect((await getLaunch(coin.mint)).launch!.market.holders).toBe(1);
      const trust = LaunchTrust.parse(await (await get(`/v1/launches/${coin.mint}/trust`)).json());
      expect(trust.snipers.wallets.map((w) => w.wallet).filter((w) => w !== trader.publicKey.toBase58())).toEqual([]);
      expect(trust.creator.firstBuy).toBeNull();
      expect((await getAccount(connection(), escrowCoinsOf(coin), "confirmed")).amount).toBe(0n);
    }), 300_000);

  it("pays a Creator whose account for the coin has an unlucky address, opening the account in the claim", () =>
    api.on(async () => {
      // A Creator who never bought their own coin has no account for it, so the claim opens one, and whatever derives its
      // address on chain searches for it at 1,500 compute units a try. Half of all accounts take one try; one in 4,000
      // takes 13, and under a limit with no room for them that Creator could never claim (#282). The operator's chosen
      // mint key is how the coin gets such an address here.
      const creator = await fundedWallet(10);
      const chosen = mintWithUnluckyAccount(creator.publicKey, 13);
      const stored = await fetch(`${env().apiUrl}/v1/operator/mint-keys`, {
        method: "POST", headers: { authorization: `Bearer ${env().operatorToken}`, "content-type": "application/json" },
        body: JSON.stringify({ creator: creator.publicKey.toBase58(), secretKey: Array.from(chosen.secretKey) }),
      });
      expect(stored.status).toBe(200);
      const step = { shareBps: 500, cliffDays: 7 } as const;
      const coin = await launchWithLock(step, undefined, creator);
      expect(coin.mint).toBe(chosen.publicKey.toBase58());
      expect(accountAddressTries(creator.publicKey, chosen.publicKey)).toBeGreaterThanOrEqual(13);
      await sellOut(coin);
      await api.watchGraduations();
      await chainTimeReaches(seconds((await lockStatus(coin.mint)).unlockStartsAt)! + 1);
      expect(await connection().getAccountInfo(getAssociatedTokenAddressSync(chosen.publicKey, creator.publicKey), "confirmed")).toBeNull();

      const res = await askClaim(coin.mint, creator.publicKey);
      expect(res.status, await res.clone().text()).toBe(200);
      await signAndSend(PreparedCreatorLockClaim.parse(await res.json()), creator);
      expect(await coinsOf(coin.mint, creator)).toBe(BigInt(termsOf(step).amount));
      expect(await tokenBalance(escrowCoinsOf(coin))).toBe(0n);
    }), 300_000);
});

describe("a retry of a launch with a Creator Lock, before the coin has landed", () => {
  it("rebuilds the same coin with the same lock on the same config, which then launches with it", () =>
    api.on(async () => {
      const step = { shareBps: 2_000, cliffDays: 30 } as const;
      const terms = termsOf(step);
      const creator = await fundedWallet(10);
      const first = PreparedLaunch.parse(await (await prepare({ creator: creator.publicKey.toBase58(), ...formOf(step), firstBuy: "50000000" })).json());
      expect(first.creatorLock).toEqual(terms);
      const drafts = await count("launch_drafts");
      // The first transaction is never sent. The retry is asked for by the coin's address alone.
      const res = await fetch(`${env().apiUrl}/v1/launches/${first.mint}/prepare`, { method: "POST" });
      expect(res.status, await res.clone().text()).toBe(200);
      const retry = PreparedLaunch.parse(await res.json());
      expect(retry).toMatchObject({ mint: first.mint, pool: first.pool, metadataUri: first.metadataUri, creatorLock: terms });
      expect(retry.firstBuy).toEqual(first.firstBuy);
      expect(await count("launch_drafts")).toBe(drafts);

      const signature = await signAndSend(retry, creator);
      expect(await (await deliverWebhook([signature])).json()).toMatchObject({ launched: 1, traded: 1 });
      const row = (await configRows()).find((r) => r.options === launchOptionsKey({ creatorLock: step }))!;
      expect((await getLaunch(first.mint)).launch).toMatchObject({ venue: "meteora", config: row.config, pool: first.pool, creatorLock: terms });
      expect((await curveOnChain(first.pool)).curve.poolState.config.toBase58()).toBe(row.config);
      expect(await coinsOf(first.mint, creator)).toBe(BigInt(first.firstBuy!.amountOut));
      // Now it has landed, a retry builds nothing more.
      expect((await fetch(`${env().apiUrl}/v1/launches/${first.mint}/prepare`, { method: "POST" })).status).toBe(409);
    }), 120_000);
});
