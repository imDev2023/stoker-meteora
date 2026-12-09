/** The spike's Graduation Target in lamports: small, so a Graduation costs little devnet SOL. Mainnet's is 85 SOL. */
export const TARGET = BigInt(process.env.TARGET_LAMPORTS ?? "200000000");
export const MAINNET_TARGET = 85_000_000_000n;
