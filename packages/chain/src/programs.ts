import { PublicKey } from "@solana/web3.js";

/** The Solana cluster a deployment runs on; the local chain runs devnet's programs under their own ids. */
export type Cluster = "localnet" | "devnet" | "mainnet";

export const METADATA_PROGRAM = new PublicKey("metaqbxxUerdq28cj1RbAWkYQm3ybzjb6a8bt518x1s");
export const WSOL_MINT = new PublicKey("So11111111111111111111111111111111111111112");
