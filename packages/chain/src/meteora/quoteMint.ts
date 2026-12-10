// Which mints the Dynamic Bonding Curve takes as a Quote Asset, as Meteora documents the rule of program 0.2.2
// ("DBC Token 2022 Support", the knowledge base's mirror of 2026-11-19): an SPL Token mint always; a Token-2022 mint by
// itself only when every extension of it is harmless to a pool; any other Token-2022 mint only with a token badge, an
// account that Meteora alone creates and can close. Nothing here reads a chain: a caller hands in the accounts it read.
import { ExtensionType, getExtensionTypes, getTransferFeeConfig, TOKEN_2022_PROGRAM_ID, TOKEN_PROGRAM_ID, unpackMint } from "@solana/spl-token";
import { PublicKey, type AccountInfo } from "@solana/web3.js";
import { METEORA, dbcProgram } from "./programs";

/** Token-2022's own wrapped SOL, which DBC refuses outright: SOL is paired as the SPL Token program's wrapped SOL. */
const NATIVE_MINT_2022 = new PublicKey("9pan9bMn5HatX4EJdBwg9VgCa7Uz5HL8N1m5D3NdXejP");

/** The extensions a Token-2022 mint may carry and still be paired with nobody's leave; a transfer fee joins them only while it is zero for good. */
const FREE_EXTENSIONS = new Set<ExtensionType>([ExtensionType.MetadataPointer, ExtensionType.TokenMetadata]);

/**
 * How a mint stands with DBC as a Quote Asset.
 * - `free`: any config and any curve may name it.
 * - `badge`: only with Meteora's token badge for it. `transferFee` says the mint charges a fee on transfers, or still
 *   can: with a badge DBC then takes it only on a config whose graduated pool is Compounding and that has no Creator
 *   Lock, which no standard coin's config of ours is.
 * - `never`: no config can name it.
 */
export type QuoteMintStanding = { pairs: "free" } | { pairs: "badge"; transferFee: boolean } | { pairs: "never" };

/**
 * A mint's standing, from its account and the epoch it was read at. A transfer fee counts as zero for good when the
 * authority that could change it is gone and the fee in force is zero: both the older and the newer fee while the newer
 * has not started, the newer alone once it has, and a fee whose maximum is zero is zero.
 */
export function quoteMintStanding(address: PublicKey, account: Pick<AccountInfo<Buffer>, "owner" | "data">, epoch: number): QuoteMintStanding {
  if (account.owner.equals(TOKEN_PROGRAM_ID)) return { pairs: "free" };
  if (!account.owner.equals(TOKEN_2022_PROGRAM_ID) || address.equals(NATIVE_MINT_2022)) return { pairs: "never" };
  const mint = unpackMint(address, { ...account, executable: false, lamports: 0 } as AccountInfo<Buffer>, TOKEN_2022_PROGRAM_ID);
  const fee = getTransferFeeConfig(mint);
  const zero = (f: { transferFeeBasisPoints: number; maximumFee: bigint }) => f.transferFeeBasisPoints === 0 || f.maximumFee === 0n;
  const feeFree =
    !fee ||
    ((!fee.transferFeeConfigAuthority || fee.transferFeeConfigAuthority.equals(PublicKey.default)) &&
      zero(fee.newerTransferFee) &&
      (BigInt(epoch) >= fee.newerTransferFee.epoch || zero(fee.olderTransferFee)));
  const others = getExtensionTypes(mint.tlvData).filter((e) => e !== ExtensionType.TransferFeeConfig && !FREE_EXTENSIONS.has(e));
  return feeFree && others.length === 0 ? { pairs: "free" } : { pairs: "badge", transferFee: !feeFree };
}

/** Whether an account is DBC's token badge for a mint: the program's own account of that kind, naming the mint. */
export function isTokenBadge(account: Pick<AccountInfo<Buffer>, "owner" | "data"> | null, mint: PublicKey): boolean {
  if (!account || !account.owner.equals(METEORA.dbc)) return false;
  try {
    return (dbcProgram().coder.accounts.decode("tokenBadge", account.data) as { tokenMint: PublicKey }).tokenMint.equals(mint);
  } catch {
    return false;
  }
}

const TOKEN_BADGE_PADDING = 128;

/**
 * A token badge's account data for a mint, as DBC stores one: the account's discriminator, the mint, and padding. For a
 * local chain, where nobody but the chain itself can stand in for Meteora's operator.
 */
export function tokenBadgeData(mint: PublicKey): Buffer {
  const discriminator = dbcProgram().idl.accounts?.find((a) => a.name === "tokenBadge")?.discriminator;
  if (!discriminator) throw new Error("the DBC IDL names no token badge account");
  return Buffer.concat([Buffer.from(discriminator), mint.toBuffer(), Buffer.alloc(TOKEN_BADGE_PADDING)]);
}
