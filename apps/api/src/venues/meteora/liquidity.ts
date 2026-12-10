// Liquidity added to a graduated coin's DAMM v2 pool (ADR 0031, stoker-meteora #15): every addition joins the one
// position Graduation made, the platform's, and is locked for good by the same transaction (`add_liquidity`, then
// `permanent_lock_position` of exactly that much), so nothing of the platform's is ever unlocked and a coin never has a
// second position. Two additions, by what they start from:
// - a Creator Earnings Destination of `liquidity`, and a budget of the Burn or the Flywheel sent there (ADR 0011, #184):
//   the Quote Asset buys the coin, and what it bought is paired with the Quote Asset that is left;
// - a Reward Launch's Reward Liquidity and a Stoke Launch's whole tax (#214, #215): part of the coins kept is sold in the
//   coin's own pool, and what is left is paired with what the sale brought.
// A taxed coin's sale and deposit pay its tax, withheld on the pool's vault, where the Reward Engine's next harvest
// finds it. The plans are `@launchpad/chain/meteora`'s (`planAdditionWithQuote`, `planAdditionWithCoins`); this file
// reads the chain for them, builds the transaction and reads a landed one back.
import { ComputeBudgetProgram, PACKET_DATA_SIZE, PublicKey, type Keypair, type TransactionInstruction } from "@solana/web3.js";
import { ACCOUNT_SIZE, TOKEN_2022_PROGRAM_ID, TOKEN_PROGRAM_ID, getAccountLenForMint, unpackAccount, unpackMint } from "@solana/spl-token";
import BN from "bn.js";
import { liquidityCoinAccount, openSeededTokenAccount, rewardTaxFee, tradeAccounts, type RawTransaction } from "@launchpad/chain";
import {
  decodeLockedAddition, graduatedPoolKeys, graduationStep, lockedLiquidityInstructions, meteoraPdas, planAdditionWithCoins, planAdditionWithQuote, poolBuyExactOutIx,
  poolSwapIx, poolTakesSwaps, type GraduatedPoolKeys,
} from "@launchpad/chain/meteora";
import { feeKeys, graduations, launches, quoteAssets } from "@launchpad/db";
import { eq } from "drizzle-orm";
import type { Config } from "../../env";
import { transactionBytes } from "../../transactions";
import type { CoinRef, LiquidityAdded, LiquidityPlan, RewardLiquidityAdded, RewardLiquidityKept, RewardLiquidityPlan, Skipped, VenueContext } from "../venue";
import { chainTime, loadCurve, loadGraduatedPool, type GraduatedPoolAccount } from "./chain";
import { lockedPosition, type LockedPositionKeys } from "./position";

/**
 * The compute-unit limit of an addition. Devnet used 34,477 to 43,342 units for a swap on a graduated pool, 49,965 to
 * 55,331 for `add_liquidity` and 6,796 for the lock (the spike), about 105,000 together, and the Mac's local validator
 * meters half as much again; opening an account is a few thousand more. No transaction of ours sets a price, so the
 * room costs nothing.
 */
const ADDITION_COMPUTE_UNITS = 300_000;

/** A graduated coin's pool as an addition needs it: its keys, its account, the coin's tax, the chain's time, and the platform's one position on it. */
type Addable = {
  keys: GraduatedPoolKeys;
  state: GraduatedPoolAccount;
  taxBps: number;
  now: BN;
  position: LockedPositionKeys;
};

/**
 * The coin's graduated pool, ready to be added to, or why an addition waits. Everything is read from the chain but the
 * position, which is the one its Graduation made: an NFT minted for that transaction, kept once read (./position).
 */
async function addable({ db, cfg, connection }: VenueContext, operationsWallet: PublicKey, coin: CoinRef, share: string): Promise<Addable | { waits: string }> {
  const loaded = await loadCurve(connection, new PublicKey(coin.pool));
  if (!loaded) throw new Error(`launch ${coin.mint} has no curve account at ${coin.pool}`);
  const { curve, config } = loaded;
  if (graduationStep(curve) !== "done") return { waits: `waits for Graduation: ${share} is added to the coin's pool, and the curve has none` };
  const [row] = await db
    .select({ tokenProgram: quoteAssets.tokenProgram, graduatedPool: graduations.pool, graduation: graduations.signature })
    .from(launches)
    .innerJoin(quoteAssets, eq(quoteAssets.mint, launches.quoteMint))
    .leftJoin(graduations, eq(graduations.mint, launches.mint))
    .where(eq(launches.mint, coin.mint))
    .limit(1);
  if (!row) throw new Error(`launch ${coin.mint} is paired with ${config.quoteMint.toBase58()}, which is not in the Quote Registry`);
  const keys = graduatedPoolKeys({
    baseMint: curve.poolState.baseMint, quoteMint: config.quoteMint,
    // DBC's token type 1 is Token-2022, a taxed coin's.
    baseTokenProgram: config.tokenType === 1 ? TOKEN_2022_PROGRAM_ID : TOKEN_PROGRAM_ID, quoteTokenProgram: new PublicKey(row.tokenProgram),
  });
  // The position is found through the Graduation the Indexer stored, which follows the chain by a webhook or a poll.
  if (!row.graduatedPool || !row.graduation) return { waits: "the coin's Graduation is not indexed yet" };
  if (row.graduatedPool !== keys.pool.toBase58()) throw new Error(`launch ${coin.mint} is indexed as graduated into ${row.graduatedPool}, and its curve graduates into ${keys.pool.toBase58()}`);
  const state = await loadGraduatedPool(connection, keys.pool);
  if (!state) throw new Error(`launch ${coin.mint} is graduated but has no pool at ${keys.pool.toBase58()}`);
  const now = await chainTime(connection);
  if (!poolTakesSwaps(state, now)) return { waits: "the pool is not open for trading right now" };
  const position = await lockedPosition({ db, cfg }, operationsWallet, { pool: row.graduatedPool, signature: row.graduation });
  if (!position) return { waits: `the platform's locked position was not found in the coin's Graduation ${row.graduation}` };
  return { keys, state, taxBps: config.transferFeeFlag === 1 ? config.transferFeeBasisPoints : 0, now, position };
}

/** Refuses a transaction that would not fit a packet in words, rather than as an encoding error when it is signed. */
function fits(owner: PublicKey, instructions: TransactionInstruction[]) {
  const bytes = transactionBytes(owner, instructions, []);
  if (bytes === null || bytes > PACKET_DATA_SIZE) throw new Error(`the addition is ${bytes ?? "far over"} bytes, over the ${PACKET_DATA_SIZE}-byte limit`);
}

/** The pool's own count of its two sides, which a plan is made from: a taxed coin's vault also holds withheld tax, which is no reserve. */
const reservesOf = (state: GraduatedPoolAccount) => ({ coinReserve: state.tokenAAmount.toString(), quoteReserve: state.tokenBAmount.toString() });

/**
 * Plans one liquidity addition for the coin with at most `amount` of its Quote Asset. Skipped, with the reason, before
 * Graduation (the share waits for the pool) and whenever the pool cannot take it right now.
 *
 * The transaction buys an exact number of coins into an account of the rule's own for this coin, adds them to the
 * platform's locked position with the matching Quote Asset, and locks exactly what it added. The deposit is sized with
 * a small slack, so a pool that moved a little since the plan does not fail it; the coins it leaves stay in the rule's
 * account, and the next addition reads them there and pairs them with what it buys. The Quote Asset comes from the
 * operations wallet's own account of it; SOL is wrapped for the transaction, as much as it may take, and what it leaves
 * is unwrapped at the end. The rule's account is the one LaunchLab's additions use, at the same address.
 */
export async function planLiquidityAdd(ctx: VenueContext, operations: Keypair, pot: CoinRef, amount: bigint): Promise<LiquidityPlan | Skipped> {
  const { connection } = ctx;
  const owner = operations.publicKey;
  const pool = await addable(ctx, owner, pot, "the share");
  if ("waits" in pool) return { skipped: pool.waits };
  const { keys, state, position } = pool;
  const coin = keys.baseMint;

  const account = await liquidityCoinAccount(owner, coin, keys.baseTokenProgram);
  const [held = null, mint = null] = await connection.getMultipleAccountsInfo([account.address, coin], "confirmed");
  if (!mint) throw new Error(`the coin's mint ${pot.mint} does not exist`);
  // An address that holds lamports and nothing else is not an account yet: someone only sent it SOL.
  const opened = held !== null && held.data.length > 0;
  let onHand = 0n;
  if (held && opened) {
    const token = held.owner.equals(keys.baseTokenProgram) ? unpackAccount(account.address, held, keys.baseTokenProgram) : null;
    if (!token || !token.mint.equals(coin) || !token.owner.equals(owner))
      throw new Error(`the address of the rule's coin account, ${account.address.toBase58()}, is taken by something else`);
    onHand = token.amount;
  }

  const addition = planAdditionWithQuote(state, { amount: new BN(amount.toString()), held: new BN(onHand.toString()), currentPoint: pool.now, tax: rewardTaxFee(pool.taxBps) });
  if (!addition) return { skipped: "the pot is too small to add any liquidity" };

  let open: TransactionInstruction[] = [];
  if (!opened) {
    const space = keys.baseTokenProgram.equals(TOKEN_2022_PROGRAM_ID) ? getAccountLenForMint(unpackMint(coin, mint, TOKEN_2022_PROGRAM_ID)) : ACCOUNT_SIZE;
    const rent = await connection.getMinimumBalanceForRentExemption(space, "confirmed");
    open = openSeededTokenAccount({ owner, address: account.address, seed: account.seed, mint: coin, tokenProgram: keys.baseTokenProgram, space, rent, lamports: held?.lamports ?? 0 });
  }
  // Funded with the whole budget, the buy's limit and the deposit's: closing it hands back what the two did not take.
  const paid = await tradeAccounts(connection, { ...keys, trader: owner, side: "buy", amountIn: addition.budget, baseAccount: account.address });
  const instructions = [
    ComputeBudgetProgram.setComputeUnitLimit({ units: ADDITION_COMPUTE_UNITS }),
    ...open,
    ...paid.setup,
    ...(addition.buy
      ? [poolBuyExactOutIx(keys, { trader: owner, inputTokenAccount: paid.quote, outputTokenAccount: account.address, amountOut: addition.buy.coins, maximumAmountIn: addition.buy.maxAmountIn })]
      : []),
    ...lockedLiquidityInstructions(keys, { nftMint: position.nftMint, owner }, {
      baseAccount: account.address, quoteAccount: paid.quote, liquidity: addition.liquidity, maxBase: addition.coins.maximum, maxQuote: addition.quote.maximum,
    }),
    ...paid.cleanup,
  ];
  fits(owner, instructions);
  return {
    venue: "pool",
    market: keys.pool,
    budget: BigInt(addition.budget.toString()),
    instructions,
    signers: [],
    lookupTables: [],
    // The position is the coin's one, and what collects its fees is the NFT it belongs to: nothing new is made.
    liquidity: { lpAmount: BigInt(addition.liquidity.toString()), feeKey: position.nftMint, lockedLiquidity: position.position },
  };
}

/** What a landed addition to `pool` did, from the events DAMM v2 wrote for its buy or its sale, its deposit and its lock. */
export function decodeLiquidityAdd(_cfg: Config, tx: RawTransaction, pool: PublicKey, mint: PublicKey): LiquidityAdded | null {
  const did = decodeLockedAddition(tx, pool);
  if (!did) return null;
  if (!did.baseMint.equals(mint)) throw new Error(`transaction ${tx.transaction.signatures[0]} adds to pool ${pool.toBase58()}, whose coin is ${did.baseMint.toBase58()}, not ${mint.toBase58()}`);
  return { coinsBought: did.coinsBought, coinsSold: did.coinsSold, coinsAdded: did.coinsAdded, quoteAdded: did.quoteAdded };
}

/**
 * Puts the position an addition joined on record. It is the coin's one locked position, which the Fee Collector has
 * known since it first claimed from it or will find in the coin's Graduation (./position), so this writes a row only
 * when an addition is the first to name it, and never a second one.
 */
export async function recordPosition({ db }: Pick<VenueContext, "db">, _operationsWallet: PublicKey, position: { feeKey: string; lockedLiquidity: string; pool: string }) {
  await db
    .insert(feeKeys)
    .values({
      nftMint: position.feeKey, nftAccount: meteoraPdas.damm.positionNftAccount(new PublicKey(position.feeKey)).toBase58(), lockedLiquidity: position.lockedLiquidity, pool: position.pool,
    })
    .onConflictDoNothing();
}

const Q64 = new BN(1).shln(64);

/** What kept coins and Quote Asset are worth in the Quote Asset at the pool's price, before any sale moves it. */
function worthInQuote(state: GraduatedPoolAccount, coins: bigint, quote: bigint) {
  // The price of a raw unit of the coin in raw units of the Quote Asset is the square of the pool's Q64 square-root price.
  return quote + BigInt(new BN(coins.toString()).mul(state.sqrtPrice).div(Q64).mul(state.sqrtPrice).div(Q64).toString());
}

/**
 * One addition of the coins kept for a coin's pool, a Reward Liquidity share or a Stoke Launch's whole tax: adds what is
 * kept when the coin has graduated, its pool takes swaps and what is kept is worth the minimum. A reason in words when
 * it waits.
 *
 * The transaction sells part of the kept coins in the coin's own pool, for at least the plan's floor, into the Reward
 * Liquidity's own account of the Quote Asset (opened by the first addition and kept), adds what is then in the two
 * accounts to the platform's locked position, and locks exactly what it added. What the deposit leaves of either side
 * stays in the two accounts for the next addition, so the holders' tax never mixes with the platform's money.
 */
export async function planRewardLiquidity(
  ctx: VenueContext, operations: Keypair, coin: CoinRef & { quoteMint: string }, kept: RewardLiquidityKept, waitsOn: (quoteMint: string, amount: bigint) => Promise<string | null>,
): Promise<RewardLiquidityPlan | { waits: string }> {
  const { connection } = ctx;
  const ops = operations.publicKey;
  const pool = await addable(ctx, ops, coin, "the share");
  if ("waits" in pool) return pool;
  const { keys, state, position } = pool;
  const unworthy = await waitsOn(coin.quoteMint, worthInQuote(state, kept.coinAccount.amount, kept.quoteAccount.amount));
  if (unworthy) return { waits: unworthy };

  const addition = planAdditionWithCoins(state, {
    coins: new BN(kept.coinAccount.amount.toString()), quote: new BN(kept.quoteAccount.amount.toString()), currentPoint: pool.now, tax: rewardTaxFee(pool.taxBps),
  });
  if (!addition) return { waits: "what is kept adds no liquidity yet" };

  let open: TransactionInstruction[] = [];
  if (!kept.quoteAccount.opened) {
    const program = kept.quoteAccount.program;
    let space = ACCOUNT_SIZE;
    if (program.equals(TOKEN_2022_PROGRAM_ID)) {
      const info = await connection.getAccountInfo(keys.quoteMint, "confirmed");
      space = getAccountLenForMint(unpackMint(keys.quoteMint, info, TOKEN_2022_PROGRAM_ID));
    }
    const rent = await connection.getMinimumBalanceForRentExemption(space, "confirmed");
    open = openSeededTokenAccount({
      owner: ops, address: kept.quoteAccount.address, seed: kept.quoteAccount.seed, mint: keys.quoteMint, tokenProgram: program, space, rent, lamports: kept.quoteAccount.lamports,
    });
  }
  const instructions = [
    ComputeBudgetProgram.setComputeUnitLimit({ units: ADDITION_COMPUTE_UNITS }),
    ...open,
    ...(addition.sale
      ? [
          poolSwapIx(keys, {
            trader: ops, inputTokenAccount: kept.coinAccount.address, outputTokenAccount: kept.quoteAccount.address, amountIn: addition.sale.coins, minimumAmountOut: addition.sale.minAmountOut,
          }),
        ]
      : []),
    ...lockedLiquidityInstructions(keys, { nftMint: position.nftMint, owner: ops }, {
      baseAccount: kept.coinAccount.address, quoteAccount: kept.quoteAccount.address, liquidity: addition.liquidity, maxBase: addition.coins.maximum, maxQuote: addition.quote.maximum,
    }),
  ];
  fits(ops, instructions);
  return {
    instructions, signers: [], lookupTables: [], position: position.position.toBase58(),
    plannedFrom: { coins: kept.coinAccount.amount.toString(), quote: kept.quoteAccount.amount.toString(), ...reservesOf(state) },
  };
}

/**
 * A landed addition of kept coins, read back from its transaction: the coin's pool, the position it joined and the NFT
 * that collects its fees, what its sale and its deposit moved, and the pool's Quote Asset. Throws when the transaction
 * is no addition to the coin's pool, or locked anything but what it added.
 */
export async function readRewardLiquidity({ db }: VenueContext, _ops: PublicKey, raw: RawTransaction, mint: PublicKey): Promise<RewardLiquidityAdded> {
  const signature = raw.transaction.signatures[0]!;
  const [launch] = await db
    .select({ quoteMint: launches.quoteMint, quoteDecimals: quoteAssets.decimals })
    .from(launches)
    .innerJoin(quoteAssets, eq(quoteAssets.mint, launches.quoteMint))
    .where(eq(launches.mint, mint.toBase58()))
    .limit(1);
  if (!launch) throw new Error(`transaction ${signature} is an addition for ${mint.toBase58()}, which is no Launch with a Quote Asset of the Quote Registry`);
  const quoteMint = new PublicKey(launch.quoteMint);
  const pool = meteoraPdas.damm.pool(mint, quoteMint);
  const did = decodeLockedAddition(raw, pool);
  if (!did) throw new Error(`transaction ${signature} is not a liquidity addition to pool ${pool.toBase58()}`);
  return {
    coinsBought: did.coinsBought, coinsSold: did.coinsSold, coinsAdded: did.coinsAdded, quoteAdded: did.quoteAdded, pool,
    position: { feeKey: did.positionNftMint, lockedLiquidity: did.position }, quoteMint, quoteDecimals: launch.quoteDecimals,
  };
}
