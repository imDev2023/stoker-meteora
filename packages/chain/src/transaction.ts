import {
  PACKET_DATA_SIZE, TransactionMessage, VersionedTransaction, type AddressLookupTableAccount, type Connection, type Keypair, type TransactionInstruction,
} from "@solana/web3.js";
import bs58 from "bs58";

type RawInstruction = { programIdIndex: number; accounts: number[]; data: string };

/**
 * The transaction shape Helius delivers in "raw" webhooks, which is the RPC `getTransaction` JSON encoding.
 * Only the fields the decoder reads are typed.
 */
export type RawTransaction = {
  slot: number;
  blockTime: number | null;
  transaction: {
    signatures: string[];
    message: {
      accountKeys: string[];
      /** Which of the static keys are signers and which read-only; the rest are writable. */
      header?: { numRequiredSignatures: number; numReadonlySignedAccounts: number; numReadonlyUnsignedAccounts: number };
      instructions: RawInstruction[];
    };
  };
  meta: {
    err: unknown;
    loadedAddresses?: { writable: string[]; readonly: string[] };
    innerInstructions?: { index: number; instructions: RawInstruction[] }[];
    preTokenBalances?: RawTokenBalance[];
    postTokenBalances?: RawTokenBalance[];
    logMessages?: string[] | null;
  } | null;
};

type RawTokenBalance = { accountIndex?: number; mint: string; owner?: string; uiTokenAmount: { amount: string; decimals: number } };


/**
 * The accounts a confirmed transaction may have written: the static keys its header marks writable, and the writable
 * ones it loaded through lookup tables. What only changes a mint's settings (an authority, a fee, a pause) names the
 * mint writable, while a transfer or trade names it read-only, so this tells the Indexer which Quote Assets to re-read.
 */
export function writableAccounts(raw: RawTransaction): string[] {
  const { accountKeys, header } = raw.transaction.message;
  const loaded = raw.meta?.loadedAddresses?.writable ?? [];
  if (!header) return [...accountKeys, ...loaded];
  const signers = header.numRequiredSignatures;
  const writable = accountKeys.filter((_, i) =>
    i < signers ? i < signers - header.numReadonlySignedAccounts : i < accountKeys.length - header.numReadonlyUnsignedAccounts,
  );
  return [...writable, ...loaded];
}

/** A transaction signed by one key, ready to send, and its signature, known before it is sent. */
export async function signedTransaction(
  connection: Connection, signer: Keypair, instructions: TransactionInstruction[], lookupTables: AddressLookupTableAccount[] = [],
  /** Keys that sign beside the payer, such as the mint of an account the transaction creates. */
  extraSigners: Keypair[] = [],
) {
  const { blockhash, lastValidBlockHeight } = await connection.getLatestBlockhash("confirmed");
  const message = new TransactionMessage({ payerKey: signer.publicKey, recentBlockhash: blockhash, instructions }).compileToV0Message(lookupTables);
  const tx = new VersionedTransaction(message);
  tx.sign([signer, ...extraSigners]);
  return { serialized: tx.serialize(), signature: bs58.encode(tx.signatures[0]!), lastValidBlockHeight };
}

/** Serializes a transaction, failing with a clear message if it is larger than Solana allows. */
export function serialized(tx: VersionedTransaction) {
  let bytes: Uint8Array;
  try {
    bytes = tx.serialize();
  } catch {
    throw new Error(`transaction is larger than the ${PACKET_DATA_SIZE} bytes Solana allows`);
  }
  if (bytes.length > PACKET_DATA_SIZE) throw new Error(`transaction is ${bytes.length} bytes, over the ${PACKET_DATA_SIZE} Solana allows`);
  return bytes;
}
