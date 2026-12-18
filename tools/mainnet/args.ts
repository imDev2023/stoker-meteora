// What the go-live scripts share: their command-line arguments, the check that an RPC is the cluster it is said to be,
// and how a transaction is looked at and, only when asked, sent. Read-only on secrets: a keypair file signs or lends its
// public key, and is never printed.
import { readFileSync } from "node:fs";
import {
  Connection, Keypair, LAMPORTS_PER_SOL, PublicKey, sendAndConfirmTransaction, Transaction, TransactionMessage, VersionedTransaction, type TransactionInstruction,
} from "@solana/web3.js";
import type { Cluster } from "@launchpad/chain";

/** A public key from a base58 address or a keypair file, which lends only its public half. */
export function publicKeyArg(value: string): PublicKey {
  if (/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(value)) return new PublicKey(value);
  return keypairArg(value).publicKey;
}

export function keypairArg(path: string): Keypair {
  return Keypair.fromSecretKey(Uint8Array.from(JSON.parse(readFileSync(path, "utf8")) as number[]));
}

/** The command line as `--flag value` pairs. A flag followed by another flag, or by nothing, is a switch: its value is "". */
export function flags(argv: string[]) {
  const given = new Map<string, string>();
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]!;
    if (!arg.startsWith("--")) continue;
    const value = argv[i + 1];
    given.set(arg.slice(2), value === undefined || value.startsWith("--") ? "" : value);
    if (value !== undefined && !value.startsWith("--")) i++;
  }
  return {
    has: (name: string) => given.has(name),
    get: (name: string) => given.get(name) || undefined,
    need: (name: string) => {
      const value = given.get(name);
      if (!value) throw new Error(`--${name} is required`);
      return value;
    },
  };
}
export type Flags = ReturnType<typeof flags>;

export function clusterArg(value: string | undefined): Cluster {
  if (value === "mainnet" || value === "devnet" || value === "localnet") return value;
  throw new Error(`--cluster must be mainnet, devnet or localnet (got ${value ?? "nothing"})`);
}

const GENESIS: Record<string, Cluster> = {
  "5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d": "mainnet",
  EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG: "devnet",
};

/** Throws unless the RPC serves the cluster named, by its first block, so no script can act on a chain nobody meant. */
export async function assertCluster(connection: Connection, cluster: Cluster) {
  const genesis = await connection.getGenesisHash();
  // A chain with neither's first block is the local one only on this machine; anywhere else it is a chain nobody named.
  const local = ["127.0.0.1", "localhost", "[::1]"].includes(new URL(connection.rpcEndpoint).hostname);
  const serves = GENESIS[genesis] ?? (local ? "localnet" : "a chain that is neither mainnet nor devnet");
  if (serves !== cluster) throw new Error(`the RPC serves ${serves} (its genesis hash is ${genesis}), not ${cluster}`);
}

/** The connection a script works on: `--rpc`, checked to be `--cluster`. */
export async function connectionArg(f: Flags) {
  const connection = new Connection(f.need("rpc"), "confirmed");
  await assertCluster(connection, clusterArg(f.get("cluster")));
  return connection;
}

/** What every signature on a transaction costs its fee payer. */
export const LAMPORTS_PER_SIGNATURE = 5_000;

/** What a simulation of a transaction said: its compute units, and what each account asked about would hold afterwards. */
export type Simulated = { units: number; lamports: number[] };

/** Runs the instructions against the chain's state with nothing signed and nothing sent; throws with the programs' logs when they would fail. */
export async function simulate(connection: Connection, instructions: TransactionInstruction[], payer: PublicKey, watch: PublicKey[]): Promise<Simulated> {
  const { blockhash } = await connection.getLatestBlockhash("confirmed");
  const tx = new VersionedTransaction(new TransactionMessage({ payerKey: payer, recentBlockhash: blockhash, instructions }).compileToV0Message());
  const { value } = await connection.simulateTransaction(tx, { sigVerify: false, commitment: "confirmed", accounts: { encoding: "base64", addresses: watch.map((k) => k.toBase58()) } });
  if (value.err) throw new Error(`the transaction would fail: ${JSON.stringify(value.err)}\n${(value.logs ?? []).join("\n")}`);
  return { units: value.unitsConsumed ?? 0, lamports: watch.map((_, i) => value.accounts?.[i]?.lamports ?? 0) };
}

/** Signs and sends one transaction, its first signer paying, and waits until it is confirmed. */
export const sendSigned = (connection: Connection, instructions: TransactionInstruction[], signers: Keypair[]) =>
  sendAndConfirmTransaction(connection, new Transaction().add(...instructions), signers, { commitment: "confirmed" });

export const sol = (lamports: number) => `${(lamports / LAMPORTS_PER_SOL).toFixed(6)} SOL`;

/** Runs a script's `main` when the file is the one called, and ends the process: web3.js keeps a websocket open after a confirmation. */
export function run(file: string, main: () => Promise<void>) {
  if (!process.argv[1]?.endsWith(`/${file}`)) return;
  main()
    .then(() => process.exit(process.exitCode ?? 0))
    .catch((e: Error) => {
      console.error(e.message);
      process.exit(1);
    });
}
