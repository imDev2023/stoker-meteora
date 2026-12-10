// DAMM v2's instructions for a graduated coin's pool: a swap, an addition to the platform's locked position with the
// lock that follows it, and the position's fee claim. As in `instructions.ts`, each is the program's own instruction
// alone; `test/meteora/instructions.test.ts` holds every one to the SDK's transaction and to devnet's.
import type BN from "bn.js";
import type { PublicKey, TransactionInstruction } from "@solana/web3.js";
import { SwapMode } from "@meteora-ag/cp-amm-sdk";
import { programInstruction } from "./ix";
import { meteoraPdas } from "./pda";
import { dammProgram } from "./programs";

/** What an instruction needs to know of a graduated pool: the coin is its token A and the Quote Asset its token B. */
export type GraduatedPoolKeys = {
  pool: PublicKey;
  baseMint: PublicKey;
  quoteMint: PublicKey;
  baseTokenProgram: PublicKey;
  quoteTokenProgram: PublicKey;
};

/** A coin's graduated pool, from the same keys its curve had: the address is derived, never looked up. */
export const graduatedPoolKeys = (c: Omit<GraduatedPoolKeys, "pool">): GraduatedPoolKeys => ({ ...c, pool: meteoraPdas.damm.pool(c.baseMint, c.quoteMint) });

const poolAccounts = (p: GraduatedPoolKeys) => ({
  pool: p.pool,
  tokenAVault: meteoraPdas.damm.vault(p.pool, p.baseMint),
  tokenBVault: meteoraPdas.damm.vault(p.pool, p.quoteMint),
  tokenAMint: p.baseMint,
  tokenBMint: p.quoteMint,
  tokenAProgram: p.baseTokenProgram,
  tokenBProgram: p.quoteTokenProgram,
});

export type PoolSwap = {
  trader: PublicKey;
  /** The trader's account for what they pay with; which of the pool's two tokens it holds decides the direction. */
  inputTokenAccount: PublicKey;
  outputTokenAccount: PublicKey;
  amountIn: BN;
  /** The least that must reach the trader's account, after the coin's tax: a quote's `minimumAmountOut`. */
  minimumAmountOut: BN;
  referralTokenAccount?: PublicKey | null;
};

/** One exact-in swap on a graduated pool: `swap2`. */
export function poolSwapIx(p: GraduatedPoolKeys, s: PoolSwap): TransactionInstruction {
  return programInstruction(
    dammProgram(),
    "swap2",
    { params: { amount0: s.amountIn, amount1: s.minimumAmountOut, swapMode: SwapMode.ExactIn } },
    {
      ...poolAccounts(p),
      inputTokenAccount: s.inputTokenAccount,
      outputTokenAccount: s.outputTokenAccount,
      payer: s.trader,
      referralTokenAccount: s.referralTokenAccount ?? null,
    },
  );
}

/**
 * A buy of an exact number of coins on a graduated pool: `swap2` in exact-out mode, paid from the buyer's Quote Asset
 * account, which takes no more than `maximumAmountIn`. Quote it with `quotePoolBuyExactOut`.
 */
export function poolBuyExactOutIx(
  p: GraduatedPoolKeys, s: Pick<PoolSwap, "trader" | "inputTokenAccount" | "outputTokenAccount"> & { amountOut: BN; maximumAmountIn: BN },
): TransactionInstruction {
  return programInstruction(
    dammProgram(),
    "swap2",
    { params: { amount0: s.amountOut, amount1: s.maximumAmountIn, swapMode: SwapMode.ExactOut } },
    { ...poolAccounts(p), inputTokenAccount: s.inputTokenAccount, outputTokenAccount: s.outputTokenAccount, payer: s.trader, referralTokenAccount: null },
  );
}

/** A position, by the mint of the NFT that owns it: the account and the token account the NFT sits in are derived. */
export type PositionKeys = { nftMint: PublicKey; owner: PublicKey };

const positionAccounts = (k: PositionKeys) => ({
  position: meteoraPdas.damm.position(k.nftMint),
  positionNftAccount: meteoraPdas.damm.positionNftAccount(k.nftMint),
  signer: k.owner,
});

export type LiquidityAddition = {
  /** The owner's accounts for the coin and the Quote Asset. */
  baseAccount: PublicKey;
  quoteAccount: PublicKey;
  /** The liquidity to add, from a deposit quote. */
  liquidity: BN;
  /** The most of each side the addition may take, the coin's tax included: it fails rather than take more. */
  maxBase: BN;
  maxQuote: BN;
};

/**
 * An addition to the platform's permanently locked position and the lock of what was added, to be sent in one
 * transaction: `add_liquidity` leaves the addition unlocked, and `permanent_lock_position` locks exactly that much, so
 * nothing of the platform's is ever unlocked between two transactions and a coin keeps one position (ADR 0031).
 */
export function lockedLiquidityInstructions(p: GraduatedPoolKeys, k: PositionKeys, a: LiquidityAddition): TransactionInstruction[] {
  return [addLiquidityIx(p, k, a), permanentLockIx(p.pool, k, a.liquidity)];
}

/** `add_liquidity` to a position its owner holds, whatever is locked in it already. What it adds arrives unlocked. */
export function addLiquidityIx(p: GraduatedPoolKeys, k: PositionKeys, a: LiquidityAddition): TransactionInstruction {
  return programInstruction(
    dammProgram(),
    "addLiquidity",
    { params: { liquidityDelta: a.liquidity, tokenAAmountThreshold: a.maxBase, tokenBAmountThreshold: a.maxQuote } },
    { ...poolAccounts(p), ...positionAccounts(k), tokenAAccount: a.baseAccount, tokenBAccount: a.quoteAccount },
  );
}

/** `permanent_lock_position`: moves `liquidity` of a position's unlocked liquidity into its permanent lock, for good. */
export function permanentLockIx(pool: PublicKey, k: PositionKeys, liquidity: BN): TransactionInstruction {
  return programInstruction(dammProgram(), "permanentLockPosition", { permanentLockLiquidity: liquidity }, { pool, ...positionAccounts(k) });
}

/** The fees a position has earned, to its owner's two accounts: `claim_position_fee`. A locked position still earns. */
export function claimPositionFeeIx(p: GraduatedPoolKeys, k: PositionKeys, a: { baseAccount: PublicKey; quoteAccount: PublicKey }): TransactionInstruction {
  return programInstruction(dammProgram(), "claimPositionFee", {}, { ...poolAccounts(p), ...positionAccounts(k), tokenAAccount: a.baseAccount, tokenBAccount: a.quoteAccount });
}
