import { PublicKey, TransactionMessage, VersionedTransaction, type AddressLookupTableAccount, type TransactionInstruction } from "@solana/web3.js";

/** The size of the transaction these instructions make, signatures included; null when it is too large to encode at all. */
export function transactionBytes(payer: PublicKey, instructions: TransactionInstruction[], tables: AddressLookupTableAccount[] | undefined) {
  const message = new TransactionMessage({ payerKey: payer, recentBlockhash: PublicKey.default.toBase58(), instructions }).compileToV0Message(tables);
  try {
    return new VersionedTransaction(message).serialize().length;
  } catch {
    return null;
  }
}
