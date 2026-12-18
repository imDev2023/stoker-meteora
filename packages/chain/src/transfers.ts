import { PublicKey, SystemProgram, type Connection, type TransactionInstruction } from "@solana/web3.js";
import {
  TOKEN_2022_PROGRAM_ID, TOKEN_PROGRAM_ID, createAssociatedTokenAccountIdempotentInstruction, createTransferCheckedInstruction, getAssociatedTokenAddressSync,
  unpackAccount, unpackMint,
} from "@solana/spl-token";
import bs58 from "bs58";
import BN from "bn.js";
import { WSOL_MINT } from "./programs";
import type { RawTransaction } from "./transaction";

// The plain transfers of the platform's own, the same whatever venue the revenue came from: the sweep to the treasury
// (ADR 0004) and the Creator Forward (ADR 0009), with what the operations wallet holds to make them from. What the
// platform claims, and how a claim is read back, is the venue's (`./meteora/claims`, `./meteora/revenue`).

const CHUNK = 100;
const chunks = <T>(items: T[]) => Array.from({ length: Math.ceil(items.length / CHUNK) }, (_, i) => items.slice(i * CHUNK, (i + 1) * CHUNK));
const TOKEN_PROGRAMS = new Set([TOKEN_PROGRAM_ID.toBase58(), TOKEN_2022_PROGRAM_ID.toBase58()]);

export type SweepToken = { mint: PublicKey; tokenProgram: PublicKey; decimals: number; amount: bigint };

/** What an owner's associated token accounts hold of the given mints, leaving out empty and missing ones. */
export async function readTokenHoldings(connection: Connection, owner: PublicKey, mints: PublicKey[]): Promise<SweepToken[]> {
  const out: SweepToken[] = [];
  for (const batch of chunks(mints)) {
    const mintInfos = await connection.getMultipleAccountsInfo(batch, "confirmed");
    const known = batch.flatMap((mint, i) => {
      const info = mintInfos[i];
      return info && TOKEN_PROGRAMS.has(info.owner.toBase58()) ? [{ mint, info, account: getAssociatedTokenAddressSync(mint, owner, true, info.owner) }] : [];
    });
    const accounts = await connection.getMultipleAccountsInfo(known.map((k) => k.account), "confirmed");
    known.forEach(({ mint, info, account }, i) => {
      const held = accounts[i];
      if (!held || !held.owner.equals(info.owner)) return;
      const amount = unpackAccount(account, held, held.owner).amount;
      if (amount > 0n) out.push({ mint, tokenProgram: info.owner, decimals: unpackMint(mint, info, info.owner).decimals, amount });
    });
  }
  return out;
}

/**
 * Moves revenue from the operations wallet to the treasury: `lamports` of SOL and the whole of each token listed, into
 * the treasury's associated token accounts (opened as needed, paid by the operations wallet). The treasury may be a
 * program-derived address such as a multisig vault.
 */
export function sweepInstructions(from: PublicKey, treasury: PublicKey, lamports: bigint, tokens: SweepToken[]) {
  const ixs: TransactionInstruction[] = [];
  if (lamports > 0n) ixs.push(SystemProgram.transfer({ fromPubkey: from, toPubkey: treasury, lamports }));
  for (const t of tokens) {
    const source = getAssociatedTokenAddressSync(t.mint, from, true, t.tokenProgram);
    const destination = getAssociatedTokenAddressSync(t.mint, treasury, true, t.tokenProgram);
    ixs.push(
      createAssociatedTokenAccountIdempotentInstruction(from, destination, treasury, t.mint, t.tokenProgram),
      createTransferCheckedInstruction(source, t.mint, destination, from, t.amount, t.decimals, [], t.tokenProgram),
    );
  }
  return ixs;
}

/**
 * A Creator Forward (ADR 0009): pays a Creator their share of platform revenue in one Quote Asset. SOL goes as plain SOL;
 * anything else into the Creator's associated token account, opened if needed and paid for by the sender.
 */
export function creatorForwardInstructions(from: PublicKey, creator: PublicKey, asset: SweepToken) {
  if (asset.mint.equals(WSOL_MINT)) return [SystemProgram.transfer({ fromPubkey: from, toPubkey: creator, lamports: asset.amount })];
  const source = getAssociatedTokenAddressSync(asset.mint, from, true, asset.tokenProgram);
  const destination = getAssociatedTokenAddressSync(asset.mint, creator, true, asset.tokenProgram);
  return [
    createAssociatedTokenAccountIdempotentInstruction(from, destination, creator, asset.mint, asset.tokenProgram),
    createTransferCheckedInstruction(source, asset.mint, destination, from, asset.amount, asset.decimals, [], asset.tokenProgram),
  ];
}

// ---------------------------------------------------------------------------------------------------------------------
// Reading a sweep back from its confirmed transaction, for the Ledger.

/** One asset a sweep moved from the operations wallet to the treasury. */
export type Swept = {
  signature: string;
  slot: number;
  blockTime: number | null;
  /** Position among what this transaction swept. */
  index: number;
  /** What moved; SOL as the wrapped-SOL mint. */
  mint: PublicKey;
  /**
   * What left the operations wallet, raw units, whatever Token-2022 transfer fee is then withheld on the way to the
   * treasury: collected less swept is then what the wallet still holds, and a sweep never reaches into anything else.
   */
  amount: BN;
  decimals: number;
};

const TOKEN_TRANSFER = 3;
const TOKEN_TRANSFER_CHECKED = 12;
const SYSTEM_TRANSFER = 2;

/** What a confirmed transaction swept from the operations wallet to the treasury; nothing for a failed transaction or one that is no sweep. */
export function decodeSweep(raw: RawTransaction, from: PublicKey, treasury: PublicKey): Swept[] {
  const meta = raw.meta;
  if (!meta || meta.err) return [];
  const keys = [...raw.transaction.message.accountKeys, ...(meta.loadedAddresses?.writable ?? []), ...(meta.loadedAddresses?.readonly ?? [])];
  const balances = [...(meta.postTokenBalances ?? []), ...(meta.preTokenBalances ?? [])];
  const balanceOf = (account: string) => balances.find((b) => b.accountIndex !== undefined && keys[b.accountIndex] === account);
  const landed = { signature: raw.transaction.signatures[0]!, slot: raw.slot, blockTime: raw.blockTime };
  const out: Swept[] = [];
  const push = (mint: PublicKey, amount: BN, decimals: number) => {
    if (!amount.isZero()) out.push({ ...landed, index: out.length, mint, amount, decimals });
  };
  for (const ix of raw.transaction.message.instructions) {
    const program = keys[ix.programIdIndex]!;
    const key = (i: number) => keys[ix.accounts[i]!]!;
    const data = Buffer.from(bs58.decode(ix.data));
    if (program === SystemProgram.programId.toBase58()) {
      if (data.length < 12 || data.readUInt32LE(0) !== SYSTEM_TRANSFER || key(0) !== from.toBase58() || key(1) !== treasury.toBase58()) continue;
      push(WSOL_MINT, new BN(data.subarray(4, 12), "le"), 9);
      continue;
    }
    if (!TOKEN_PROGRAMS.has(program) || data.length < 9 || (data[0] !== TOKEN_TRANSFER && data[0] !== TOKEN_TRANSFER_CHECKED)) continue;
    // A checked transfer names the mint between the source and the destination.
    const at = data[0] === TOKEN_TRANSFER_CHECKED ? { destination: 2, authority: 3 } : { destination: 1, authority: 2 };
    const received = balanceOf(key(at.destination));
    if (key(at.authority) !== from.toBase58() || received?.owner !== treasury.toBase58()) continue;
    push(new PublicKey(received.mint), new BN(data.subarray(1, 9), "le"), received.uiTokenAmount.decimals);
  }
  return out;
}
