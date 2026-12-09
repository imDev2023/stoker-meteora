// Shared by every step: the cluster, the spike's own keys, the state file a rerun resumes from, and the evidence log.
// CLUSTER=localnet (default; start ./localnet.sh first) or CLUSTER=devnet. Keys are made here, in the ignored .keys/,
// and are never copied from another project.
import { existsSync, mkdirSync, readFileSync, writeFileSync, appendFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  ComputeBudgetProgram,
  Connection,
  Keypair,
  LAMPORTS_PER_SOL,
  PublicKey,
  SendTransactionError,
  SystemProgram,
  Transaction,
  type Signer,
  type TransactionInstruction,
} from "@solana/web3.js";
import { DynamicBondingCurveClient, DynamicBondingCurveIdl } from "@meteora-ag/dynamic-bonding-curve-sdk";

export const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
export const CLUSTER = (process.env.CLUSTER ?? "localnet") as "localnet" | "devnet";
if (CLUSTER !== "localnet" && CLUSTER !== "devnet") throw new Error("CLUSTER is localnet or devnet; this spike never touches mainnet");

const RPC = {
  localnet: `http://127.0.0.1:${process.env.LOCALNET_PORT ?? "8896"}`,
  devnet: process.env.DEVNET_RPC_URL ?? "https://api.devnet.solana.com",
}[CLUSTER];

// The public devnet RPC limits requests and connections per address and answers 429 well before a suite's pace:
// on devnet every request waits its turn, a third of a second after the one before, and a 429 is waited out here
// (web3.js gives up after a few quick retries, which ended the first devnet run).
let turn: Promise<unknown> = Promise.resolve();
const pacedFetch = (async (input: any, init?: any) => {
  const run = async () => {
    for (let attempt = 0; ; attempt++) {
      const res = await fetch(input, init);
      if (res.status !== 429 || attempt >= 12) return res;
      await new Promise((r) => setTimeout(r, 1500 * (attempt + 1)));
    }
  };
  const mine = turn.then(run, run);
  turn = mine.then(() => new Promise((r) => setTimeout(r, 350)), () => undefined);
  return mine;
}) as typeof fetch;

export const connection = new Connection(RPC, CLUSTER === "devnet" ? { commitment: "confirmed", fetch: pacedFetch, disableRetryOnRateLimit: true } : "confirmed");
export const dbc = new DynamicBondingCurveClient(connection, "confirmed");

export const DBC_PROGRAM = new PublicKey("dbcij3LWUppWqq96dh6gJWwBifmcGfLSB5D4DuSMaqN");
export const DAMM_V2_PROGRAM = new PublicKey("cpamdpZCGKUy5JxQXB4dcpGPiikHawvSWAd6mEn1sGG");
export const WSOL = new PublicKey("So11111111111111111111111111111111111111112");

// ---- keys ----

const KEYS = resolve(ROOT, ".keys");
export function key(name: string): Keypair {
  const file = resolve(KEYS, `${name}.json`);
  if (!existsSync(file)) {
    mkdirSync(KEYS, { recursive: true });
    writeFileSync(file, JSON.stringify(Array.from(Keypair.generate().secretKey)), { mode: 0o600 });
  }
  return Keypair.fromSecretKey(Uint8Array.from(JSON.parse(readFileSync(file, "utf8"))));
}
/** The payer of everything, funded by `devnet-airdrop` on devnet and by the validator's faucet locally. */
export const admin = key("admin");
/** The platform: every config's `fee_claimer` and `leftover_receiver`. */
export const partner = key("partner");
export const creator = key("creator");
export const trader = key("trader");
/** Nobody in particular: the wallet that proves an instruction is permissionless. */
export const outsider = key("outsider");

// ---- state and evidence ----

const OUT = resolve(ROOT, "out", CLUSTER);
mkdirSync(OUT, { recursive: true });
const STATE = resolve(OUT, "state.json");
export type State = Record<string, any>;
export function loadState(): State {
  return existsSync(STATE) ? JSON.parse(readFileSync(STATE, "utf8")) : {};
}
export function saveState(patch: State): State {
  const next = { ...loadState(), ...patch };
  writeFileSync(STATE, JSON.stringify(next, null, 2) + "\n");
  return next;
}
export function writeOut(name: string, value: unknown) {
  writeFileSync(resolve(OUT, name), JSON.stringify(value, (_, v) => (typeof v === "bigint" ? v.toString() : v), 2) + "\n");
}

const EVIDENCE = resolve(OUT, "evidence.md");
// A local validator started with --reset is a new chain: the state and evidence of the one before it are dropped.
if (CLUSTER === "localnet") {
  const genesis = await connection.getGenesisHash();
  if (loadState().genesis !== genesis) {
    writeFileSync(STATE, JSON.stringify({ genesis }, null, 2) + "\n");
    writeFileSync(EVIDENCE, "");
  }
}
export function note(line: string) {
  console.log(line);
  appendFileSync(EVIDENCE, line + "\n");
}
export function link(signature: string): string {
  return CLUSTER === "devnet" ? `[tx](https://explorer.solana.com/tx/${signature}?cluster=devnet)` : `\`${signature}\``;
}
export function addr(a: PublicKey | string): string {
  const s = a.toString();
  return CLUSTER === "devnet" ? `[\`${s}\`](https://explorer.solana.com/address/${s}?cluster=devnet)` : `\`${s}\``;
}

// ---- sending ----

export type Sent = { signature: string; units: number; fee: number; slot: number; logs: string[] };

/** DBC's error names by code, from the IDL its SDK ships; an Anchor log line, which names the error itself, wins. */
const ERRORS = new Map<number, string>();
for (const e of (DynamicBondingCurveIdl as any).errors ?? []) ERRORS.set(e.code, `dbc.${e.name}`);

async function build(ixs: TransactionInstruction[], payer: PublicKey, units?: number): Promise<Transaction> {
  const tx = new Transaction();
  tx.add(ComputeBudgetProgram.setComputeUnitLimit({ units: units ?? 600_000 }));
  for (const ix of ixs) tx.add(ix);
  tx.feePayer = payer;
  tx.recentBlockhash = (await connection.getLatestBlockhash("confirmed")).blockhash;
  return tx;
}

/** Sign, send and confirm; returns the compute units and fee the transaction really used. */
export async function send(label: string, ixs: TransactionInstruction[] | Transaction, signers: Signer[], opts: { units?: number; quiet?: boolean } = {}): Promise<Sent> {
  const instructions = Array.isArray(ixs) ? ixs : ixs.instructions.filter((ix) => !ix.programId.equals(ComputeBudgetProgram.programId));
  const tx = await build(instructions, signers[0].publicKey, opts.units);
  tx.sign(...signers);
  const raw = tx.serialize();
  let signature: string;
  try {
    signature = await connection.sendRawTransaction(raw, { skipPreflight: false, preflightCommitment: "confirmed", maxRetries: 0 });
  } catch (e) {
    // The preflight simulation's answer, cut down to the program's own error and the last lines of its log.
    if (e instanceof SendTransactionError) {
      const logs = e.logs ?? [];
      const brief = new Error(`${label}: ${describeError(e.transactionError?.message ?? e.message, logs)}\n    ${logs.slice(-6).join("\n    ")}`);
      brief.stack = undefined;
      throw brief;
    }
    throw e;
  }
  // Confirmation by polling, with the transaction sent again every two seconds: no websocket, which the public devnet
  // RPC drops, and no reliance on one node's retries.
  const { lastValidBlockHeight } = await connection.getLatestBlockhash("confirmed");
  for (let i = 0; ; i++) {
    const status = (await connection.getSignatureStatuses([signature])).value[0];
    if (status?.err) throw new Error(`${label}: ${JSON.stringify(status.err)}`);
    if (status?.confirmationStatus === "confirmed" || status?.confirmationStatus === "finalized") break;
    if (i % 4 === 2 && (await connection.getBlockHeight("confirmed")) > lastValidBlockHeight) throw new Error(`${label}: the blockhash expired before ${signature} confirmed`);
    if (i % 4 === 3) await connection.sendRawTransaction(raw, { skipPreflight: true, maxRetries: 0 }).catch(() => {});
    await sleep(CLUSTER === "devnet" ? 1500 : 500);
  }
  let meta: Sent = { signature, units: 0, fee: 0, slot: 0, logs: [] };
  for (let i = 0; i < 20; i++) {
    const got = await connection.getTransaction(signature, { commitment: "confirmed", maxSupportedTransactionVersion: 0 });
    if (got?.meta) {
      meta = { signature, units: got.meta.computeUnitsConsumed ?? 0, fee: got.meta.fee, slot: got.slot, logs: got.meta.logMessages ?? [] };
      break;
    }
    await sleep(500);
  }
  if (!opts.quiet) note(`- OK: ${label}: ${link(signature)} (${meta.units.toLocaleString("en-US")} CU, ${raw.length} bytes, slot ${meta.slot})`);
  return meta;
}

/** A transaction that must fail: simulated, never sent, and the program's own error reported. */
export async function expectFailure(label: string, ixs: TransactionInstruction[] | Transaction, signers: Signer[]): Promise<string> {
  const instructions = Array.isArray(ixs) ? ixs : ixs.instructions.filter((ix) => !ix.programId.equals(ComputeBudgetProgram.programId));
  const tx = await build(instructions, signers[0].publicKey);
  tx.sign(...signers);
  const sim = await connection.simulateTransaction(tx);
  if (!sim.value.err) throw new Error(`${label}: expected a failure, and the simulation passed`);
  const reason = describeError(sim.value.err, sim.value.logs ?? []);
  note(`- Expected failure: ${label}: ${reason}`);
  return reason;
}

export function describeError(err: unknown, logs: string[]): string {
  const custom = (err as any)?.InstructionError?.[1]?.Custom;
  const anchor = logs.find((l) => l.includes("AnchorError") || l.includes("Error Code:"));
  if (anchor) {
    const m = anchor.match(/Error Code: (\w+)\. Error Number: (\d+)\. Error Message: (.*?)\.?$/);
    if (m) return `${m[1]} (${m[2]}): ${m[3]}`;
  }
  if (typeof custom === "number") return `${ERRORS.get(custom) ?? "custom"} (${custom})`;
  const tokenError = logs.find((l) => l.startsWith("Program log: Error:"));
  if (tokenError) return tokenError.replace("Program log: Error: ", "");
  return typeof err === "string" ? err : JSON.stringify(err);
}

export async function tryCatch<T>(fn: () => Promise<T>): Promise<{ ok: true; value: T } | { ok: false; error: string }> {
  try {
    return { ok: true, value: await fn() };
  } catch (e) {
    return { ok: false, error: (e instanceof Error ? e.message : String(e)).split("\n")[0] };
  }
}

export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
export const sol = (lamports: number | bigint) => (Number(lamports) / LAMPORTS_PER_SOL).toFixed(9).replace(/0+$/, "").replace(/\.$/, "");

/** Top a wallet up from the admin to at least `lamports`. */
export async function fund(who: Keypair, lamports: number) {
  const have = await connection.getBalance(who.publicKey, "confirmed");
  if (have >= lamports) return;
  await send(`fund ${who.publicKey.toBase58().slice(0, 6)} with ${sol(lamports - have)} SOL`, [SystemProgram.transfer({ fromPubkey: admin.publicKey, toPubkey: who.publicKey, lamports: lamports - have })], [admin], { quiet: true });
}

export async function balance(who: PublicKey): Promise<number> {
  return connection.getBalance(who, "confirmed");
}
