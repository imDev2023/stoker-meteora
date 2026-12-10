// A DAMM v2 pool of SOL against a Quote Asset, as anyone may open one: what a chain without Jupiter gives a buy paid
// with SOL to route through (the API's "meteora-damm-v2" SOL route source). The local chain seeds a few at start
// (`tools/localnet/src/routes.ts`); nothing of the product opens one. Unlike the rest of this folder it reads a chain,
// through the SDK's own client, for the creator's token accounts.
import { ActivationType, BaseFeeMode, CollectFeeMode, CpAmm, deriveCustomizablePoolAddress, getBaseFeeParams, MAX_SQRT_PRICE, MIN_SQRT_PRICE } from "@meteora-ag/cp-amm-sdk";
import type { Connection, PublicKey, TransactionInstruction } from "@solana/web3.js";
import { TOKEN_PROGRAM_ID } from "@solana/spl-token";
import type BN from "bn.js";
import { WSOL_MINT } from "../programs";
import { meteoraPdas } from "./pda";
import { METEORA } from "./programs";

/** Where the pool of SOL against a Quote Asset stands: DAMM v2 derives a pool with a fee of its creator's choosing from its two mints alone. */
export const routePoolAddress = (quoteMint: PublicKey) => deriveCustomizablePoolAddress(quoteMint, WSOL_MINT);

/** The accounts a swap through the pool names beside the trader's own, for a lookup table. */
export const routePoolAccounts = (quoteMint: PublicKey): PublicKey[] => {
  const pool = routePoolAddress(quoteMint);
  return [METEORA.dammV2, meteoraPdas.damm.poolAuthority, meteoraPdas.damm.eventAuthority, pool, meteoraPdas.damm.vault(pool, quoteMint), meteoraPdas.damm.vault(pool, WSOL_MINT)];
};

/**
 * Opens the pool with its creator's first liquidity, over the whole price range, at the price the two amounts make.
 * The Quote Asset is the pool's token A and SOL its token B, and the fee is collected in SOL alone, so a swap of SOL in
 * pays its fee in SOL. The creator signs with `positionNft`, a new keypair, and must hold `quoteAmount` of the asset;
 * the SOL is wrapped inside the transaction.
 */
export async function openRoutePool(
  connection: Connection,
  p: { creator: PublicKey; positionNft: PublicKey; quoteMint: PublicKey; quoteTokenProgram: PublicKey; quoteAmount: BN; lamports: BN; feeBps: number },
): Promise<{ pool: PublicKey; instructions: TransactionInstruction[] }> {
  const amm = new CpAmm(connection);
  const range = { sqrtMinPrice: MIN_SQRT_PRICE, sqrtMaxPrice: MAX_SQRT_PRICE };
  const { initSqrtPrice, liquidityDelta } = amm.preparePoolCreationParams({
    tokenAAmount: p.quoteAmount, tokenBAmount: p.lamports, minSqrtPrice: range.sqrtMinPrice, maxSqrtPrice: range.sqrtMaxPrice, collectFeeMode: CollectFeeMode.OnlyB,
  });
  const { tx, pool } = await amm.createCustomPool({
    payer: p.creator, creator: p.creator, positionNft: p.positionNft, tokenAMint: p.quoteMint, tokenBMint: WSOL_MINT, tokenAAmount: p.quoteAmount, tokenBAmount: p.lamports,
    ...range, liquidityDelta, initSqrtPrice,
    // A flat fee: a scheduler that starts and ends at the same rate.
    poolFees: {
      baseFee: getBaseFeeParams({ baseFeeMode: BaseFeeMode.FeeTimeSchedulerLinear, feeTimeSchedulerParam: { startingFeeBps: p.feeBps, endingFeeBps: p.feeBps, numberOfPeriod: 0, totalDuration: 0 } }),
      compoundingFeeBps: 0, padding: 0, dynamicFee: null,
    },
    hasAlphaVault: false, activationType: ActivationType.Timestamp, collectFeeMode: CollectFeeMode.OnlyB, activationPoint: null,
    tokenAProgram: p.quoteTokenProgram, tokenBProgram: TOKEN_PROGRAM_ID,
  });
  return { pool, instructions: tx.instructions };
}
