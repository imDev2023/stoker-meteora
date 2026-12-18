// What the venue's tests share: the spike's devnet transactions, read from the saved fixtures, and a `Connection`
// that answers from a recording, so the SDKs can build their own transactions with no chain in reach.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { Connection, PublicKey, type AccountMeta, type Transaction, type TransactionInstruction } from "@solana/web3.js";
import BN from "bn.js";
import bs58 from "bs58";
import { expect } from "vitest";
import type { RawTransaction } from "../../src/transaction";
import type { BuiltConfig } from "../../src/meteora/config";
import { DEVNET_TRANSACTIONS, MAINNET_TRANSACTIONS, type DevnetTransaction, type MainnetTransaction } from "../fixtures/transactions";

const FIXTURES = resolve(dirname(fileURLToPath(import.meta.url)), "..", "fixtures");

/** One of the spike's devnet transactions, as the RPC returned it. */
export function devnetTransaction(name: DevnetTransaction): RawTransaction {
  const raw = JSON.parse(readFileSync(resolve(FIXTURES, "devnet", `${name}.json`), "utf8")) as RawTransaction;
  if (raw.transaction.signatures[0] !== DEVNET_TRANSACTIONS[name]) throw new Error(`the fixture ${name} is not the transaction its name stands for`);
  return raw;
}

/**
 * The curve fee the spike's standard configs carry, 1.00% of DBC's denominator of 1e9: they were made before the
 * owner's verdict of 1.25% (#84), and a config never changes, so the recorded trades paid this and not our fee.
 */
export const SPIKE_CURVE_FEE = new BN(10_000_000);

/** A config of ours with the spike's curve fee in place of our own, to be held to what devnet recorded of the spike's. */
export function atSpikeCurveFee(built: BuiltConfig): BuiltConfig {
  const { params } = built;
  const baseFee = { ...params.poolFees.baseFee, cliffFeeNumerator: SPIKE_CURVE_FEE };
  return { ...built, params: { ...params, poolFees: { ...params.poolFees, baseFee } } };
}

/** A mainnet transaction of a router or of version 1, as the RPC returned it, with the version the RPC gave it. */
export function mainnetTransaction(name: MainnetTransaction): RawTransaction & { version: "legacy" | 0 | 1 } {
  const raw = JSON.parse(readFileSync(resolve(FIXTURES, "mainnet", `${name}.json`), "utf8")) as RawTransaction & { version: "legacy" | 0 | 1 };
  if (raw.transaction.signatures[0] !== MAINNET_TRANSACTIONS[name]) throw new Error(`the fixture ${name} is not the transaction its name stands for`);
  return raw;
}

export type PlainInstruction = { programId: string; keys: { pubkey: string; isSigner: boolean; isWritable: boolean }[]; data: string };

export const plain = (ix: TransactionInstruction): PlainInstruction => ({
  programId: ix.programId.toBase58(),
  keys: ix.keys.map((k: AccountMeta) => ({ pubkey: k.pubkey.toBase58(), isSigner: k.isSigner, isWritable: k.isWritable })),
  data: Buffer.from(ix.data).toString("hex"),
});

/** The instructions of one program in a transaction an SDK built, in order. */
export const builtFor = (tx: Transaction, program: PublicKey) => tx.instructions.filter((ix) => ix.programId.equals(program)).map(plain);

/**
 * The top-level instructions of one program in a landed transaction. A message keeps one pair of flags for each
 * account, the union of what every instruction asked for, so an account's flags here may say more than the
 * instruction itself did (the fee payer signs and is writable wherever it appears).
 */
export function landedFor(raw: RawTransaction, program: PublicKey): PlainInstruction[] {
  const { accountKeys, header, instructions } = raw.transaction.message;
  if (!header) throw new Error("the fixture has no message header");
  const signers = header.numRequiredSignatures;
  const writable = (i: number) => (i < signers ? i < signers - header.numReadonlySignedAccounts : i < accountKeys.length - header.numReadonlyUnsignedAccounts);
  return instructions
    .filter((ix) => accountKeys[ix.programIdIndex] === program.toBase58())
    .map((ix) => ({
      programId: program.toBase58(),
      keys: ix.accounts.map((i) => ({ pubkey: accountKeys[i]!, isSigner: i < signers, isWritable: writable(i) })),
      data: Buffer.from(bs58.decode(ix.data)).toString("hex"),
    }));
}

/** A builder's instruction is the one that landed: the same program, accounts in the same order, the same bytes, and no flag the message lacks. */
export function expectLanded(built: TransactionInstruction, landed: PlainInstruction | undefined) {
  const mine = plain(built);
  expect(landed, "the landed transaction has no such instruction").toBeDefined();
  expect(mine.programId).toBe(landed!.programId);
  expect(mine.keys.map((k) => k.pubkey)).toEqual(landed!.keys.map((k) => k.pubkey));
  expect(mine.data).toBe(landed!.data);
  mine.keys.forEach((k, i) => {
    if (k.isSigner) expect(landed!.keys[i]!.isSigner, `account ${i} signs`).toBe(true);
    if (k.isWritable) expect(landed!.keys[i]!.isWritable, `account ${i} is writable`).toBe(true);
  });
}

/** The account at a position of a landed instruction. */
export const landedKey = (ix: PlainInstruction, position: number) => new PublicKey(ix.keys[position]!.pubkey);

// ---- a recorded RPC ----

type Recording = Record<string, unknown>;
type RpcRequest = { id: unknown; method: string; params?: unknown };

/**
 * A `Connection` to devnet as it answered once. With `RECORD_FIXTURES=1` every request goes to the public devnet RPC
 * (free, read-only, one at a time) and its answer is saved under `fixtures/rpc/<name>.json`; otherwise the saved
 * answers are all there is, and a request that was never recorded fails by name. One recording to a test file, so
 * files never write the same one.
 */
export function recordedConnection(name: string): Connection {
  const file = resolve(FIXTURES, "rpc", `${name}.json`);
  const recording: Recording = existsSync(file) ? (JSON.parse(readFileSync(file, "utf8")) as Recording) : {};
  const live = process.env.RECORD_FIXTURES === "1";
  const url = process.env.DEVNET_RPC_URL ?? "https://api.devnet.solana.com";
  let turn: Promise<unknown> = Promise.resolve();

  const answer = async (request: RpcRequest): Promise<unknown> => {
    const key = `${request.method} ${JSON.stringify(request.params ?? [])}`;
    if (key in recording) return recording[key];
    if (!live) throw new Error(`no recorded answer for ${key}; record it with RECORD_FIXTURES=1 pnpm --filter @launchpad/chain test`);
    const ask = async () => {
      for (let attempt = 0; ; attempt++) {
        const res = await fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: request.method, params: request.params ?? [] }) });
        if (res.status === 429 && attempt < 10) {
          await new Promise((r) => setTimeout(r, 2000 * (attempt + 1)));
          continue;
        }
        const body = (await res.json()) as { result?: unknown; error?: unknown };
        if (body.error) throw new Error(`${key}: ${JSON.stringify(body.error)}`);
        return body.result;
      }
    };
    const mine = turn.then(ask, ask);
    turn = mine.then(() => new Promise((r) => setTimeout(r, 400)), () => undefined);
    const result = await mine;
    recording[key] = result;
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, JSON.stringify(recording, null, 1) + "\n");
    return result;
  };

  const replay = (async (_input: unknown, init?: { body?: unknown }) => {
    const body = JSON.parse(String(init?.body)) as RpcRequest | RpcRequest[];
    const one = async (request: RpcRequest) => ({ jsonrpc: "2.0", id: request.id, result: await answer(request) });
    const payload = Array.isArray(body) ? await Promise.all(body.map(one)) : await one(body);
    return new Response(JSON.stringify(payload), { status: 200, headers: { "content-type": "application/json" } });
  }) as unknown as typeof fetch;

  return new Connection("http://devnet.recorded.invalid", { commitment: "confirmed", fetch: replay, disableRetryOnRateLimit: true });
}

// ---- events ----

const EVENT_IX_TAG = Buffer.from("e445a52e51cb9a1d", "hex");

/** An event as a program's coder decodes it: its amounts are BNs and its addresses PublicKeys, read here by their text. */
export type EmittedEvent = { name: string; data: Record<string, { toString(): string }> };

/** Every event one program emitted in a landed transaction, in order, as its coder decodes them. */
export function emittedEvents(raw: RawTransaction, program: { programId: PublicKey; coder: { events: { decode(log: string): { name: string; data: unknown } | null } } }) {
  const keys = raw.transaction.message.accountKeys;
  const out: EmittedEvent[] = [];
  for (const group of raw.meta?.innerInstructions ?? []) {
    for (const ix of group.instructions) {
      if (keys[ix.programIdIndex] !== program.programId.toBase58()) continue;
      const bytes = Buffer.from(bs58.decode(ix.data));
      if (!bytes.subarray(0, 8).equals(EVENT_IX_TAG)) continue;
      const event = program.coder.events.decode(bytes.subarray(8).toString("base64"));
      if (event) out.push(event as EmittedEvent);
    }
  }
  return out;
}

/** How much one owner's balance of a mint changed in a landed transaction, in raw units. */
export function balanceChange(raw: RawTransaction, mint: PublicKey, owner: PublicKey): bigint {
  const of = (list: NonNullable<RawTransaction["meta"]>["postTokenBalances"]) =>
    (list ?? []).filter((b) => b.mint === mint.toBase58() && b.owner === owner.toBase58()).reduce((sum, b) => sum + BigInt(b.uiTokenAmount.amount), 0n);
  return of(raw.meta?.postTokenBalances) - of(raw.meta?.preTokenBalances);
}
