// What the platform claims on this venue (ADR 0031), read from the accounts and built as whole transactions:
// - a curve's trading fees, which DBC keeps for the config's fee claimer coin by coin (`claim_trading_fee`);
// - a Graduation's surplus, the platform's part of what a curve raised above its Graduation Target
//   (`partner_withdraw_surplus`), once per coin;
// - the fees of the one locked position a graduated pool's liquidity is, which DAMM v2 pays its holder
//   (`claim_position_fee`).
// Meteora's own fifth of every trading fee never reaches these: it stays with the programs for Meteora to claim.
//
// SOL arrives as wrapped SOL, in an account that lives inside the claim's transaction, so the wallet ends with plain
// SOL. Each program also wants a valid account for the coin when no coin is claimed (the spike, question 1); that one
// too lives inside the transaction, and costs the wallet nothing.
import BN from "bn.js";
import { ComputeBudgetProgram, type Connection, type PublicKey, type TransactionInstruction } from "@solana/web3.js";
import { createAssociatedTokenAccountIdempotentInstruction, getAssociatedTokenAddressSync } from "@solana/spl-token";
import { getSurplusBreakdown, type PoolConfig, type VirtualPool } from "@meteora-ag/dynamic-bonding-curve-sdk";
import { getUnClaimLpFee, type PoolState, type PositionState } from "@meteora-ag/cp-amm-sdk";
import { WSOL_MINT } from "../programs";
import { temporaryTokenAccount } from "../wallet";
import { claimPositionFeeIx, type GraduatedPoolKeys, type PositionKeys } from "./damm";
import { claimCurveFeeIx, withdrawSurplusIx, type CurveKeys } from "./instructions";

const U64_MAX = new BN("18446744073709551615");
const ZERO = new BN(0);

/** Fees that wait to be claimed, in raw units of the coin and of its Quote Asset. */
export type FeesWaiting = { base: BN; quote: BN };

/**
 * What a curve holds for its config's fee claimer: the trading fees not yet claimed, and the claimer's part of what
 * the curve raised above its Graduation Target, which is paid once and only after Graduation. A curve of ours ends at
 * its Graduation price, so the buy that completes it raises the target to within the raw unit DBC rounds by, and a buy
 * that asks for more is refused (`InsufficientLiquidity`, 6033): the surplus is 0 or 1 raw unit (devnet's three were
 * 0, 0 and 1). A config whose curve ran past its Graduation price could raise more, and this reads that too.
 */
export function curveClaimsWaiting(curve: VirtualPool, config: PoolConfig): { fees: FeesWaiting; surplus: BN } {
  const s = curve.poolState;
  const surplus = s.isMigrated && !s.isPartnerWithdrawSurplus
    ? getSurplusBreakdown(s.quoteReserve, config.migrationQuoteThreshold, config.creatorTradingFeePercentage).partner
    : ZERO;
  return { fees: { base: s.partnerBaseFee, quote: s.partnerQuoteFee }, surplus };
}

/** What a position has earned and not claimed, from the pool's fee counters and its own. */
export function positionFeesWaiting(pool: PoolState, position: PositionState): FeesWaiting {
  const fees = getUnClaimLpFee(pool, position);
  return { base: fees.feeTokenA, quote: fees.feeTokenB };
}

/**
 * The limit a claim asks for. A claim opens up to two accounts and checks them, and a program that derives an account's
 * address pays 1,500 units for every try (`docs/agents/traps/chain.md`): devnet used 31,668 units for a curve's claim,
 * 29,542 for a surplus and 43,931 for a position's (the spike), so this leaves room for well over forty more tries.
 */
export const CLAIM_COMPUTE_UNITS = 250_000;

type Receiving = { address: PublicKey; open: TransactionInstruction[]; close: TransactionInstruction[] };

/**
 * Where a claim's tokens arrive. Wrapped SOL, and a coin nobody claims any of, go through an account that lives inside
 * the transaction: closing it hands the SOL to the wallet as plain SOL, and fails if a coin did arrive after all.
 * Anything else arrives in the wallet's own account for it, opened when the wallet has none.
 */
async function receiving(connection: Connection, owner: PublicKey, mint: PublicKey, tokenProgram: PublicKey, inside: boolean): Promise<Receiving> {
  if (inside) {
    const account = await temporaryTokenAccount(connection, { owner, mint, tokenProgram });
    return { address: account.address, open: account.open, close: [account.close] };
  }
  const address = getAssociatedTokenAddressSync(mint, owner, true, tokenProgram);
  return { address, open: [createAssociatedTokenAccountIdempotentInstruction(owner, address, owner, mint, tokenProgram)], close: [] };
}

const limited = (open: Receiving[], claims: TransactionInstruction[]) => [
  ComputeBudgetProgram.setComputeUnitLimit({ units: CLAIM_COMPUTE_UNITS }),
  ...open.flatMap((r) => r.open),
  ...claims,
  ...open.flatMap((r) => r.close),
];

/**
 * One transaction that claims what a curve holds for the fee claimer: every trading fee it has earned by the time the
 * claim lands, and its surplus when `surplus` says one waits. `fees` is what was read from the curve: it decides only
 * which instructions go in and whether the wallet needs an account for the coin, never how much is taken.
 */
export async function curveClaimInstructions(
  connection: Connection, c: CurveKeys, a: { feeClaimer: PublicKey; fees: FeesWaiting; surplus: boolean },
): Promise<TransactionInstruction[]> {
  const claimsFees = !a.fees.base.isZero() || !a.fees.quote.isZero();
  if (!claimsFees && !a.surplus) throw new Error(`the curve ${c.pool.toBase58()} has nothing to claim`);
  const quote = await receiving(connection, a.feeClaimer, c.quoteMint, c.quoteTokenProgram, c.quoteMint.equals(WSOL_MINT));
  const coin = claimsFees ? await receiving(connection, a.feeClaimer, c.baseMint, c.baseTokenProgram, a.fees.base.isZero()) : null;
  return limited(coin ? [coin, quote] : [quote], [
    ...(coin
      ? [claimCurveFeeIx(c, { feeClaimer: a.feeClaimer, baseAccount: coin.address, quoteAccount: quote.address, maxBase: a.fees.base.isZero() ? ZERO : U64_MAX, maxQuote: U64_MAX })]
      : []),
    ...(a.surplus ? [withdrawSurplusIx(c, { feeClaimer: a.feeClaimer, quoteAccount: quote.address })] : []),
  ]);
}

/**
 * One transaction that claims everything a position has earned by the time it lands, to its owner. `coinFees` says
 * whether the position can be owed any of the coin: a pool that takes its fee in the Quote Asset never pays one.
 */
export async function positionClaimInstructions(connection: Connection, p: GraduatedPoolKeys, k: PositionKeys, coinFees: boolean): Promise<TransactionInstruction[]> {
  const quote = await receiving(connection, k.owner, p.quoteMint, p.quoteTokenProgram, p.quoteMint.equals(WSOL_MINT));
  const coin = await receiving(connection, k.owner, p.baseMint, p.baseTokenProgram, !coinFees);
  return limited([coin, quote], [claimPositionFeeIx(p, k, { baseAccount: coin.address, quoteAccount: quote.address })]);
}
