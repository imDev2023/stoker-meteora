import { PublicKey } from "@solana/web3.js";
import { METADATA_PROGRAM } from "./programs";

/** A mint's Metaplex metadata account; a venue's own addresses are its module's (`./meteora/pda`). */
export const metadataPda = (mint: PublicKey) =>
  PublicKey.findProgramAddressSync([Buffer.from("metadata"), METADATA_PROGRAM.toBuffer(), mint.toBuffer()], METADATA_PROGRAM)[0];
