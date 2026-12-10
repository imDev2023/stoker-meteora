// One instruction of an Anchor program, built from its IDL: the account order, the writable and signer flags and the
// fixed addresses all come from the IDL the SDK ships, so a builder names its accounts and never counts positions.
import type { Program } from "@coral-xyz/anchor";
import { PublicKey, TransactionInstruction, type AccountMeta } from "@solana/web3.js";

const EVENT_AUTHORITY_SEED = Buffer.from("__event_authority", "utf8");

/**
 * `name` is the instruction's camelCase name and `args` its arguments by their camelCase names. `accounts` gives every
 * account the IDL does not fix: an optional account may be null (Anchor's convention then passes the program's own id),
 * `eventAuthority` and `program` are filled in, and a missing or misspelt account throws rather than shifting the rest.
 */
export function programInstruction(
  program: Program,
  name: string,
  args: Record<string, unknown>,
  accounts: Record<string, PublicKey | null>,
  remaining: AccountMeta[] = [],
): TransactionInstruction {
  const definition = program.idl.instructions.find((i) => i.name === name);
  if (!definition) throw new Error(`${program.idl.metadata.name} has no instruction ${name}`);
  const known = new Set<string>();
  const keys = definition.accounts.map((account): AccountMeta => {
    if ("accounts" in account) throw new Error(`${name}: nested account groups are not supported`);
    known.add(account.name);
    const given = accounts[account.name];
    const pubkey =
      given ??
      (account.address
        ? new PublicKey(account.address)
        : account.name === "program"
          ? program.programId
          : account.name === "eventAuthority"
            ? PublicKey.findProgramAddressSync([EVENT_AUTHORITY_SEED], program.programId)[0]
            : null);
    if (!pubkey) {
      if (account.optional && given === null) return { pubkey: program.programId, isSigner: false, isWritable: false };
      throw new Error(`${name}: account ${account.name} is missing`);
    }
    return { pubkey, isSigner: Boolean(account.signer), isWritable: Boolean(account.writable) };
  });
  const unknown = Object.keys(accounts).filter((k) => !known.has(k));
  if (unknown.length) throw new Error(`${name} has no account ${unknown.join(", ")}`);
  return new TransactionInstruction({ programId: program.programId, keys: [...keys, ...remaining], data: program.coder.instruction.encode(name, args) });
}
