// What the Meteora venue reads from the chain and sends to it. The modules of `@launchpad/chain/meteora` are pure: they
// decode an account's bytes and build an instruction, and never hold a connection. This file is where the two meet.
import { PublicKey, SYSVAR_CLOCK_PUBKEY, type Connection, type Keypair, type TransactionInstruction } from "@solana/web3.js";
import BN from "bn.js";
import { signedTransaction } from "@launchpad/chain";
import { decodeCurve, decodeCurveConfig, decodeGraduatedPool } from "@launchpad/chain/meteora";

type CurveAccount = ReturnType<typeof decodeCurve>;
export type ConfigAccount = ReturnType<typeof decodeCurveConfig>;
export type GraduatedPoolAccount = ReturnType<typeof decodeGraduatedPool>;

// A config can never be closed or changed (ADR 0031), so one read serves for as long as the Worker lives.
const configs = new Map<string, ConfigAccount>();

/** A DBC config's account, or null when there is none at the address. */
export async function loadConfig(connection: Connection, address: PublicKey): Promise<ConfigAccount | null> {
  const known = configs.get(address.toBase58());
  if (known) return known;
  const account = await connection.getAccountInfo(address, "confirmed");
  if (!account) return null;
  const config = decodeCurveConfig(account.data);
  configs.set(address.toBase58(), config);
  return config;
}

/** A coin's curve as it stands, with the config it launched on; null when there is no curve at the address. */
export async function loadCurve(connection: Connection, pool: PublicKey): Promise<{ curve: CurveAccount; config: ConfigAccount; configAddress: PublicKey } | null> {
  const account = await connection.getAccountInfo(pool, "confirmed");
  if (!account) return null;
  const curve = decodeCurve(account.data);
  const configAddress = curve.poolState.config;
  const config = await loadConfig(connection, configAddress);
  if (!config) throw new Error(`the curve ${pool.toBase58()} names a config that does not exist, ${configAddress.toBase58()}`);
  return { curve, config, configAddress };
}

/** A graduated coin's DAMM v2 pool as it stands; null when there is none at the address. */
export async function loadGraduatedPool(connection: Connection, address: PublicKey): Promise<GraduatedPoolAccount | null> {
  const account = await connection.getAccountInfo(address, "confirmed");
  return account ? decodeGraduatedPool(account.data) : null;
}

/** How many accounts one `getMultipleAccounts` call may ask for. */
const ACCOUNTS_PER_CALL = 100;

/** Many accounts as they stand, in the order asked, null where there is none. */
export async function loadAccounts(connection: Connection, addresses: PublicKey[]) {
  const pages = [];
  for (let i = 0; i < addresses.length; i += ACCOUNTS_PER_CALL) pages.push(connection.getMultipleAccountsInfo(addresses.slice(i, i + ACCOUNTS_PER_CALL), "confirmed"));
  return (await Promise.all(pages)).flat();
}

const CLOCK_UNIX_TIMESTAMP_OFFSET = 32;

/**
 * The chain's own time in Unix seconds, from its clock account: every config and pool of ours is activated by
 * timestamp, and a fee or an opening is judged by this clock, which lags the wall clock on a local validator.
 */
export async function chainTime(connection: Connection): Promise<BN> {
  const clock = await connection.getAccountInfo(SYSVAR_CLOCK_PUBKEY, "confirmed");
  if (!clock) throw new Error("the chain has no clock account");
  return new BN(clock.data.subarray(CLOCK_UNIX_TIMESTAMP_OFFSET, CLOCK_UNIX_TIMESTAMP_OFFSET + 8), "le");
}

const POLL_MS = 400;

/** A transaction that failed on chain, with the chain's own error, so a caller can tell it from one that never landed. */
export class LandedFailure extends Error {
  constructor(what: string, readonly signature: string, readonly reason: unknown) {
    super(`${what} failed on-chain: ${JSON.stringify(reason)}`);
  }
}

/**
 * Signs a transaction with the payer and any other keys it needs, sends it and waits for it to land. Throws
 * `LandedFailure` when it fails on chain, and a plain error when the node refuses it or its blockhash expires unlanded.
 * It polls, because a Worker cannot hold the websocket web3.js confirms over.
 */
export async function sendAndLand(connection: Connection, payer: Keypair, instructions: TransactionInstruction[], signers: Keypair[], what: string): Promise<string> {
  const tx = await signedTransaction(connection, payer, instructions, [], signers);
  await connection.sendRawTransaction(tx.serialized, { skipPreflight: true });
  for (;;) {
    const { value: [status] } = await connection.getSignatureStatuses([tx.signature]);
    if (status?.err) throw new LandedFailure(what, tx.signature, status.err);
    if (status?.confirmationStatus === "confirmed" || status?.confirmationStatus === "finalized") return tx.signature;
    if ((await connection.getBlockHeight("confirmed")) > tx.lastValidBlockHeight) throw new Error(`${what} expired unlanded`);
    await new Promise((r) => setTimeout(r, POLL_MS));
  }
}
