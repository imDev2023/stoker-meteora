import type { Connection, PublicKey, TransactionInstruction } from "@solana/web3.js";
import { TOKEN_2022_PROGRAM_ID, getAssociatedTokenAddressSync, getMint, getTransferFeeConfig } from "@solana/spl-token";

/**
 * Buying a Launch's coin with SOL when its Quote Asset is something else: one transaction that swaps an exact amount of
 * SOL for the Quote Asset, then trades it. A route can promise only the least it will deliver (Jupiter's Swap API has
 * no exact-out), so the swap delivers into the trader's own Quote Asset account and the trade spends that guaranteed
 * minimum: the transaction either does both or nothing, and whatever the swap delivered beyond the minimum stays in
 * the trader's wallet as the Quote Asset.
 */

/** The share of what a route expects to deliver that it may fall short by before the swap fails, in basis points. */
export const ROUTE_TOLERANCE_BPS = 30;

/** A swap of SOL into a token, delivered into `destination`, as instructions. */
export type SolSwap = {
  /** Wrapping SOL and opening accounts the swap needs. */
  setup: TransactionInstruction[];
  swap: TransactionInstruction[];
  /** Unwrapping what SOL the swap didn't use, back into the wallet. */
  cleanup: TransactionInstruction[];
  /** Address lookup tables the swap's accounts are in, if any. */
  lookupTables: PublicKey[];
  computeUnits: number;
};

/**
 * The highest Token-2022 transfer fee a mint is set to charge, now or from its next epoch, in basis points; 0 for SPL
 * Token mints and Token-2022 mints without one.
 * A buy paid with SOL can't route through such a mint yet: the fee is taken on the way into the wallet, so the trade
 * would have less to spend than the swap promised (issue #29).
 */
export async function transferFeeBps(connection: Connection, mint: PublicKey, tokenProgram: PublicKey) {
  if (!tokenProgram.equals(TOKEN_2022_PROGRAM_ID)) return 0;
  const config = getTransferFeeConfig(await getMint(connection, mint, "confirmed", TOKEN_2022_PROGRAM_ID));
  if (!config) return 0;
  return Math.max(config.olderTransferFee.transferFeeBasisPoints, config.newerTransferFee.transferFeeBasisPoints);
}

/** Where a buy paid with SOL has its swap deliver the Quote Asset: the trader's own associated token account for it. */
export function routedQuoteAccount(trader: PublicKey, quoteMint: PublicKey, quoteTokenProgram: PublicKey) {
  return getAssociatedTokenAddressSync(quoteMint, trader, false, quoteTokenProgram);
}
