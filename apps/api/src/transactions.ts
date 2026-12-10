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

/** Fetches one transaction in the same JSON shape Helius raw webhooks deliver. */
export async function fetchRawTransaction(rpcUrl: string, signature: string): Promise<RawTransaction | null> {
  const res = await fetch(rpcUrl, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: 1,
      method: "getTransaction",
      params: [signature, { encoding: "json", commitment: "confirmed", maxSupportedTransactionVersion: 0 }],
    }),
  });
  if (!res.ok) throw new Error(`RPC getTransaction failed: ${res.status}`);
  const body = (await res.json()) as { result: RawTransaction | null; error?: { message: string } };
  if (body.error) throw new Error(`RPC getTransaction failed: ${body.error.message}`);
  return body.result;
}
