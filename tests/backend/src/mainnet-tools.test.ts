// The go-live scripts (tools/mainnet, the runbook's Solana sections), proven against the local chain: each builds its
// transaction, runs it in a simulation that spends nothing, and lands it when asked to send. The first launch configs
// are made at the very address the API uses, so the API takes one it finds there for its own; the keeper graduates a
// curve by hand; the platform's wallet is checked for what it has to pay; the Platform Lookup Table is created and then
// extended; and a fee change is announced. None of them acts on a chain other than the one it is told it is on.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { execFile } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { Keypair, LAMPORTS_PER_SOL, PublicKey } from "@solana/web3.js";
import { WSOL_MINT } from "@launchpad/chain";
import { decodeCurve, decodeGraduatedPool, LAUNCH_OPTIONS, launchOptionsKey, platformLookupAddresses } from "@launchpad/chain/meteora";
import { LOCAL_QUOTES } from "@launchpad/localnet";
import { assertCluster } from "@launchpad/mainnet/args";
import { announceFeeChange, listFeeChanges } from "@launchpad/mainnet/fee-change";
import { graduateCurve, simulateGraduation } from "@launchpad/mainnet/keeper";
import {
  buildLaunchConfig, checkLaunchConfig, launchOptionsArg, offeredBy, sendLaunchConfig, simulateLaunchConfig, type LaunchConfigArgs,
} from "@launchpad/mainnet/launch-config";
import { ensurePlatformLookupTable, platformLookupTableAddresses } from "@launchpad/mainnet/lookup-table";
import { checkPlatformWallet, LAUNCH_CONFIG_BYTES } from "@launchpad/mainnet/platform-wallet";
import { graduationTransaction } from "@launchpad/localnet";
import { connection, deliverWebhook, env, fundedWallet, getLaunch, launch, platformInfo, trade } from "./client";
import { startMeteoraApi, type MeteoraApi } from "./meteora";

const WSOL = WSOL_MINT.toBase58();
const TOOLS = fileURLToPath(new URL("../../../tools/mainnet/", import.meta.url));

// An API of its own, whose keeper is off: a config made ahead must be one no launch has made, and the curve is graduated by hand.
let api: MeteoraApi;
let keys: string;
beforeAll(async () => {
  api = await startMeteoraApi({ GRADUATION_KEEPER: "off" });
  keys = mkdtempSync(join(tmpdir(), "stoker-go-live-"));
});
afterAll(async () => {
  if (keys) rmSync(keys, { recursive: true, force: true });
  await api?.stop();
});

const keyFile = (name: string, key: Keypair) => {
  const path = join(keys, `${name}.json`);
  writeFileSync(path, JSON.stringify(Array.from(key.secretKey)), { mode: 0o600 });
  return path;
};

/** Runs a script as the owner would, from the command line, and answers how it ended and what it said. */
async function script(name: string, ...args: string[]) {
  const ran = promisify(execFile)("pnpm", ["exec", "tsx", `${name}.ts`, ...args], { cwd: TOOLS });
  return ran.then((r) => ({ code: 0, said: r.stdout + r.stderr }), (e: { code: number; stdout: string; stderr: string }) => ({ code: e.code, said: e.stdout + e.stderr }));
}
const lamports = (key: PublicKey) => connection().getBalance(key, "confirmed");

describe("every go-live script", () => {
  it("refuses an RPC that serves another cluster than the one it is told", async () => {
    await expect(assertCluster(connection(), "localnet")).resolves.toBeUndefined();
    await expect(assertCluster(connection(), "mainnet")).rejects.toThrow(/the RPC serves localnet .* not mainnet/);
    const operations = keyFile("cluster", Keypair.generate());
    for (const [name, ...rest] of [
      ["platform-wallet", "--operations", operations, "--treasury", operations],
      ["launch-config", "build", "--operations", operations, "--quote", WSOL, "--target", "1000000000", "--send"],
      ["keeper", "--curve", WSOL, "--payer", operations, "--send"],
      ["lookup-table", "--operations", operations, "--send"],
    ] as const) {
      const command = name === "launch-config" ? [rest[0]!, ...["--rpc", env().rpcUrl, "--cluster", "mainnet"], ...rest.slice(1)] : ["--rpc", env().rpcUrl, "--cluster", "mainnet", ...rest];
      const ran = await script(name, ...command);
      expect(ran.said, name).toMatch(/the RPC serves localnet/);
      expect(ran.code, name).toBe(1);
    }
  }, 120_000);
});

describe("tools/mainnet/launch-config", () => {
  it("makes the config a first launch needs at the address the API uses, for the cost it said, and the API launches on it without paying again", () =>
    api.on(async () => {
      const { target, launchConfig } = await offeredBy(env().apiUrl, WSOL_MINT);
      expect(target.toString()).toBe((await platformInfo()).graduationTargetLamports);
      const a: LaunchConfigArgs = { operations: api.operations, quoteMint: WSOL_MINT, target, options: {} };
      const built = await buildLaunchConfig(connection(), a);
      // The address the API names for the next launch, though neither has made the config yet.
      expect(built.address.toBase58()).toBe(launchConfig);
      expect(await checkLaunchConfig(connection(), a)).toBeNull();

      // Built and looked at, from the command line too: nothing was spent and nothing is there.
      const before = await lamports(api.operations.publicKey);
      const { costLamports } = await simulateLaunchConfig(connection(), built);
      const operations = keyFile("operations", api.operations);
      const common = ["--rpc", env().rpcUrl, "--cluster", "localnet", "--operations", operations, "--quote", WSOL, "--api", env().apiUrl];
      const looked = await script("launch-config", "build", ...common);
      expect(looked).toMatchObject({ code: 0 });
      expect(looked.said).toContain(built.address.toBase58());
      expect(looked.said).toMatch(/Nothing was sent/);
      expect(await lamports(api.operations.publicKey)).toBe(before);
      expect(await checkLaunchConfig(connection(), a)).toBeNull();
      expect((await script("launch-config", "check", ...common)).said).toMatch(/not on the chain yet/);
      // Another wallet's key, or a checkout with other fees, would make a config the API never uses: refused for any options.
      const stranger = keyFile("stranger", await fundedWallet(1));
      const wrong = await script("launch-config", "build", ...common.map((v) => (v === operations ? stranger : v)), "--tax-bps", "300", "--send");
      expect(wrong).toMatchObject({ code: 1 });
      expect(wrong.said).toMatch(/its operations wallet or its fees are not the ones used here/);

      await sendLaunchConfig(connection(), built);
      expect(before - (await lamports(api.operations.publicKey))).toBe(costLamports);
      expect((await connection().getAccountInfo(built.address, "confirmed"))!.data.length).toBe(LAUNCH_CONFIG_BYTES);
      expect(await checkLaunchConfig(connection(), a)).toEqual([]);
      expect((await script("launch-config", "check", ...common)).said).toMatch(/is what was asked for/);
      // Run again with --send, it finds the config there and sends nothing.
      const paid = await lamports(api.operations.publicKey);
      expect((await script("launch-config", "build", ...common, "--send")).said).toMatch(/Nothing to send/);
      expect(await lamports(api.operations.publicKey)).toBe(paid);

      // The first launch lands on it, and the API books what the script paid.
      const creator = await fundedWallet();
      const { prepared, signature } = await launch(creator);
      await deliverWebhook([signature]);
      const curve = decodeCurve((await connection().getAccountInfo(new PublicKey(prepared.pool), "confirmed"))!.data);
      expect(curve.poolState.config.toBase58()).toBe(built.address.toBase58());
      expect(await lamports(api.operations.publicKey)).toBe(paid);
      const booked = await api.sql`select amount::text as amount from ledger_entries where kind = 'launch_config' and destination = ${built.address.toBase58()}`;
      expect(booked.map((r) => r.amount)).toEqual([String(costLamports)]);
    }), 180_000);

  it("builds every set of launch options the API offers, each at an address of its own, and no other", async () => {
    const operations = await fundedWallet(1);
    const built = await Promise.all(LAUNCH_OPTIONS.map((options) => buildLaunchConfig(connection(), { operations, quoteMint: LOCAL_QUOTES.USDC, target: 12_000_000_000n, options })));
    expect(new Set(built.map((b) => b.address.toBase58())).size).toBe(LAUNCH_OPTIONS.length);
    for (const b of built) expect((await simulateLaunchConfig(connection(), b)).costLamports).toBeGreaterThan(0);

    const named = (flags: Record<string, string>) => launchOptionsKey(launchOptionsArg({ get: (name) => flags[name] }));
    expect(named({})).toBe("standard");
    expect(named({ "tax-bps": "300" })).toBe("tax-300");
    expect(named({ "lock-bps": "1000", "lock-days": "30" })).toBe("lock-1000-30d");
    expect(() => named({ "tax-bps": "250" })).toThrow(/no config has these options/);
    expect(() => named({ "lock-bps": "700", "lock-days": "30" })).toThrow(/no config has these options/);
    expect(() => named({ "tax-bps": "300", "lock-bps": "1000", "lock-days": "30" })).toThrow(/no config has these options/);
  }, 60_000);
});

describe("tools/mainnet/keeper", () => {
  it("graduates a sold-out curve by hand, the escrow of a Creator Lock first, from a wallet that is not the platform's", () =>
    api.on(async () => {
      const creator = await fundedWallet(5);
      const launched = await launch(creator, { lockBps: "1000", lockCliffSeconds: String(7 * 86_400) });
      await deliverWebhook([launched.signature]);
      const curve = new PublicKey(launched.prepared.pool);
      const payer = await fundedWallet(1);
      const looking = ["--rpc", env().rpcUrl, "--cluster", "localnet", "--curve", curve.toBase58(), "--payer"];
      expect((await script("keeper", ...looking, payer.publicKey.toBase58())).said).toMatch(/waits for no Graduation/);
      await expect(graduateCurve(connection(), curve, payer)).rejects.toThrow(/waits for no Graduation/);

      const buyer = await fundedWallet(200);
      const { signature } = await trade(buyer, launched.prepared.mint, "buy", (BigInt((await platformInfo()).graduationTargetLamports) * 12n) / 10n);
      await deliverWebhook([signature]);

      const next = (await graduationTransaction(connection(), curve, payer.publicKey))!;
      expect(next).toMatchObject({ step: "locker" });
      const before = await lamports(payer.publicKey);
      expect((await simulateGraduation(connection(), next, payer.publicKey)).costLamports).toBeGreaterThan(5_000);
      const looked = await script("keeper", ...looking, payer.publicKey.toBase58());
      expect(looked.said).toMatch(/Creator Lock's escrow/);
      expect(looked.said).toMatch(/Nothing was sent/);
      expect(await lamports(payer.publicKey)).toBe(before);

      const sent = await script("keeper", ...looking, keyFile("keeper", payer), "--send");
      expect(sent).toMatchObject({ code: 0 });
      const pool = decodeGraduatedPool((await connection().getAccountInfo(next.pool, "confirmed"))!.data);
      expect([pool.tokenAMint.toBase58(), pool.tokenBMint.toBase58()]).toEqual([launched.prepared.mint, WSOL]);
      const signatures = sent.said.match(/: ([1-9A-HJ-NP-Za-km-z]{60,90}), ([1-9A-HJ-NP-Za-km-z]{60,90})/)!.slice(1);
      await deliverWebhook(signatures);
      expect((await getLaunch(launched.prepared.mint)).launch).toMatchObject({ graduation: { pool: next.pool.toBase58(), signature: signatures[1], sender: payer.publicKey.toBase58() } });
    }), 180_000);
});

describe("tools/mainnet/platform-wallet", () => {
  it("says what the operations wallet has to pay for, and names what is wrong with either wallet", async () => {
    const [operations, treasury] = [(await fundedWallet(1)).publicKey, Keypair.generate().publicKey];
    const rent = await connection().getMinimumBalanceForRentExemption(LAUNCH_CONFIG_BYTES);
    const plan = { operations, treasury, configs: 2, graduations: 3, floatLamports: LAMPORTS_PER_SOL / 2 };
    const good = await checkPlatformWallet(connection(), plan);
    expect(good).toMatchObject({ balance: LAMPORTS_PER_SOL, needs: { configs: 2 * (rent + 10_000), graduations: 75_000_000, float: LAMPORTS_PER_SOL / 2 }, problems: [] });
    expect((await checkPlatformWallet(connection(), { ...plan, floatLamports: LAMPORTS_PER_SOL })).problems).toEqual([expect.stringMatching(/holds 1\.000000 SOL and needs 1\./)]);
    expect((await checkPlatformWallet(connection(), { ...plan, treasury: operations })).problems).toEqual([expect.stringMatching(/the treasury is the operations wallet/)]);
    expect((await checkPlatformWallet(connection(), { ...plan, treasury: WSOL_MINT })).problems).toEqual([expect.stringMatching(/the treasury .* is not a wallet/)]);
  }, 60_000);
});

describe("tools/mainnet/lookup-table", () => {
  it("creates the Platform Lookup Table from a list of quote mints, SOL always included, and extends it later", async () => {
    // A fresh operations keypair, so the stack's own table is left alone.
    const operations = await fundedWallet(1);
    const file = keyFile("table", operations);
    const asked = ["--rpc", env().rpcUrl, "--cluster", "localnet", "--operations", file, "--quotes", LOCAL_QUOTES.USDC.toBase58()];
    const shared = platformLookupAddresses([]).length;
    expect(platformLookupAddresses([]).map((a) => a.toBase58())).toContain(WSOL);
    expect((await script("lookup-table", ...asked)).said).toMatch(/Nothing was sent/);
    expect(await lamports(operations.publicKey)).toBe(LAMPORTS_PER_SOL);

    const first = await ensurePlatformLookupTable(connection(), operations, [LOCAL_QUOTES.USDC]);
    expect(first.addresses).toBe(shared + 1);
    const created = (await connection().getAddressLookupTable(first.table, { commitment: "confirmed" })).value!;
    expect(created.state.authority!.toBase58()).toBe(operations.publicKey.toBase58());
    expect(created.state.addresses.map((a) => a.toBase58())).toEqual(platformLookupAddresses([LOCAL_QUOTES.USDC]).map((a) => a.toBase58()));

    // Listing another Quote Asset extends the same table with its mint; nothing already there is added twice.
    const second = await ensurePlatformLookupTable(connection(), operations, [LOCAL_QUOTES.USDC, LOCAL_QUOTES.JTO]);
    expect(second).toMatchObject({ addresses: shared + 2 });
    expect(second.table.toBase58()).toBe(first.table.toBase58());
    const extended = (await connection().getAddressLookupTable(second.table, { commitment: "confirmed" })).value!;
    expect(extended.state.addresses.map((a) => a.toBase58())).toEqual([...created.state.addresses, LOCAL_QUOTES.JTO].map((a) => a.toBase58()));
  }, 120_000);

  it("refuses more Quote Assets than a table holds", () => {
    const room = 256 - platformLookupAddresses([]).length;
    const many = Array.from({ length: room + 1 }, () => Keypair.generate().publicKey);
    expect(() => platformLookupTableAddresses(many)).toThrow(/a lookup table holds 256/);
    expect(platformLookupTableAddresses(many.slice(0, room))).toHaveLength(256);
  });
});

describe("tools/mainnet/fee-change", () => {
  it("announces new fees as the operator, no sooner than the lead time, and lists where each announcement stands", () =>
    api.on(async () => {
      const operator = { url: env().apiUrl, token: env().operatorToken };
      const lead = env().feeChangeLeadSeconds * 1000;
      const soon = { curveBps: 100, poolBps: 110, effectiveAt: new Date(Date.now() + lead + 30_000), note: "rehearsal" };
      await expect(announceFeeChange(operator, { ...soon, effectiveAt: new Date() })).rejects.toThrow(/422/);
      await expect(announceFeeChange({ ...operator, token: "wrong" }, soon)).rejects.toThrow(/401/);
      const announced = await announceFeeChange(operator, soon);
      expect(announced).toMatchObject({ curveBps: 100, poolBps: 110, note: "rehearsal", state: "announced" });
      expect(await listFeeChanges(env().apiUrl)).toEqual([announced]);
      expect((await script("fee-change", "list", "--api", env().apiUrl)).said).toContain(`${announced.id}: 1% on the curve and 1.1% in the pool`);
    }), 60_000);
});
