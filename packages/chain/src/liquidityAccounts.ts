import { PublicKey, SystemProgram } from "@solana/web3.js";
import { createInitializeAccountInstruction } from "@solana/spl-token";

// The operations wallet's own accounts for a coin's liquidity additions, apart from everything else it holds. How an
// addition is planned, made and locked is the venue's (`./meteora/liquidity`).

/**
 * Whose coins a seeded liquidity account keeps: the Creator Earnings `liquidity` rule's (ADR 0011), or a Reward Launch's
 * Reward Liquidity (#214), the holders' tax kept for the pool. The two never share an account, so neither ever adds the
 * other's coins and each one's Ledger entries are exactly its own.
 */
export type LiquidityKeeper = "earnings" | "reward";

/**
 * Where the liquidity rule keeps a coin between its additions: a token account of the owner at an address derived from
 * the owner, the coin and the coin's token program, so it is the same for every addition and is never the owner's
 * associated account of the coin, which holds other things. The seed is sixteen characters from the middle of the
 * coin's address, clear of any vanity prefix or suffix; that is 93 bits, and a transaction has no room for more.
 * The Reward Liquidity's account (#214) takes two letters and fourteen of those characters, so it is another address.
 */
export async function liquidityCoinAccount(owner: PublicKey, coin: PublicKey, tokenProgram: PublicKey, keeper: LiquidityKeeper = "earnings") {
  const seed = keeper === "earnings" ? coin.toBase58().slice(12, 28) : `rc${coin.toBase58().slice(12, 26)}`;
  return { seed, address: await PublicKey.createWithSeed(owner, seed, tokenProgram) };
}

/**
 * Where a Reward Launch's Reward Liquidity (#214) keeps the Quote Asset an addition's sale brought in beyond what its
 * deposit took: a token account of the Quote Asset at an address derived from the owner, the coin and the Quote Asset's
 * token program, opened by the first addition and kept, so the next addition pairs it and none of the holders' tax ever
 * joins the owner's own money. For SOL it holds wrapped SOL.
 */
export async function rewardLiquidityQuoteAccount(owner: PublicKey, coin: PublicKey, quoteTokenProgram: PublicKey) {
  const seed = `rq${coin.toBase58().slice(12, 26)}`;
  return { seed, address: await PublicKey.createWithSeed(owner, seed, quoteTokenProgram) };
}

/**
 * Opens a token account at an address derived from its owner and a seed. The address is funded and then allocated,
 * rather than created in one step: creating fails once an address holds any lamports, and anyone can send some to an
 * address they can work out. `lamports` is what the address holds now, `rent` what an account of `space` bytes must.
 */
export function openSeededTokenAccount(p: {
  owner: PublicKey; address: PublicKey; seed: string; mint: PublicKey; tokenProgram: PublicKey; space: number; rent: number; lamports: number;
}) {
  return [
    ...(p.lamports < p.rent ? [SystemProgram.transfer({ fromPubkey: p.owner, toPubkey: p.address, lamports: p.rent - p.lamports })] : []),
    SystemProgram.allocate({ accountPubkey: p.address, basePubkey: p.owner, seed: p.seed, space: p.space, programId: p.tokenProgram }),
    // The first initialize instruction takes the owner as an account the transaction already names, where the later
    // ones spend 32 bytes on it.
    createInitializeAccountInstruction(p.address, p.mint, p.owner, p.tokenProgram),
  ];
}
