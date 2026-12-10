import { PublicKey, TransactionMessage, VersionedTransaction, type AddressLookupTableAccount, type TransactionInstruction } from "@solana/web3.js";
import type { RawTransaction } from "@launchpad/chain";

/** The size of the transaction these instructions make, signatures included; null when it is too large to encode at all. */
export function transactionBytes(payer: PublicKey, instructions: TransactionInstruction[], tables: AddressLookupTableAccount[] | undefined) {
  const message = new TransactionMessage({ payerKey: payer, recentBlockhash: PublicKey.default.toBase58(), instructions }).compileToV0Message(tables);
  try {
    return new VersionedTransaction(message).serialize().length;
  } catch {
    return null;
  }
}

/** The newest transaction version the Indexer reads: legacy, 0 and 1 all decode from the same JSON. */
export const MAX_TRANSACTION_VERSION = 1;

/**
 * Fetches one transaction in the same JSON shape Helius raw webhooks deliver. It asks for transactions up to version 1:
 * a node answers a version 1 transaction only to a caller that names it, and with an error to one that names 0
 * (routers send a share of mainnet's trades that way since 2026-10), while legacy and version 0 are served the same.
 * It lives here, not in the Indexer, so that a venue can read a transaction back without importing the Indexer, which
 * imports the venues.
 */
export async function fetchRawTransaction(rpcUrl: string, signature: string): Promise<RawTransaction | null> {
  const res = await fetch(rpcUrl, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: 1,
      method: "getTransaction",
      params: [signature, { encoding: "json", commitment: "confirmed", maxSupportedTransactionVersion: MAX_TRANSACTION_VERSION }],
    }),
  });
  if (!res.ok) throw new Error(`RPC getTransaction failed: ${res.status}`);
  const body = (await res.json()) as { result: RawTransaction | null; error?: { message: string } };
  if (body.error) throw new Error(`RPC getTransaction failed: ${body.error.message}`);
  return body.result;
}
