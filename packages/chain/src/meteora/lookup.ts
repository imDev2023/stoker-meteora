// The Platform Lookup Table's addresses: what every launch, trade and liquidity addition of ours names, whatever the
// coin. Through the table each costs a transaction 1 byte in place of 32, which is what brings a launch with a First Buy,
// and a buy paid with SOL behind a route, within Solana's 1,232 bytes (`docs/features/keys-and-custody.md`).
import { ComputeBudgetProgram, SystemProgram, type PublicKey } from "@solana/web3.js";
import { ASSOCIATED_TOKEN_PROGRAM_ID, TOKEN_2022_PROGRAM_ID, TOKEN_PROGRAM_ID } from "@solana/spl-token";
import { METADATA_PROGRAM, WSOL_MINT } from "../programs";
import { meteoraPdas } from "./pda";
import { METEORA } from "./programs";

/**
 * The addresses the table holds for these Quote Assets: the programs and authorities every transaction of ours shares,
 * then SOL's mint and each Quote Asset's, once each. A coin's config is left out on purpose: it moves with the
 * Graduation Target, and a table can only grow.
 */
export function platformLookupAddresses(quoteMints: PublicKey[]): PublicKey[] {
  const shared = [
    METEORA.dbc, meteoraPdas.dbc.poolAuthority, meteoraPdas.dbc.eventAuthority,
    METEORA.dammV2, meteoraPdas.damm.poolAuthority, meteoraPdas.damm.eventAuthority,
    TOKEN_PROGRAM_ID, TOKEN_2022_PROGRAM_ID, ASSOCIATED_TOKEN_PROGRAM_ID, METADATA_PROGRAM, SystemProgram.programId, ComputeBudgetProgram.programId,
  ];
  const seen = new Set<string>();
  return [...shared, WSOL_MINT, ...quoteMints].filter((k) => !seen.has(k.toBase58()) && Boolean(seen.add(k.toBase58())));
}
