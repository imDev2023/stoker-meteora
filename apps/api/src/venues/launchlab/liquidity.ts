// Liquidity added to a graduated coin's Raydium CPMM pool and locked with Raydium's lock program in the same
// transaction, the operations wallet keeping the position's Fee Key: a Creator Earnings Destination's, the Burn's and
// the Flywheel's (ADR 0011, #184), and a coin's Reward Liquidity (#214).
import {
  AddressLookupTableProgram, Keypair, PACKET_DATA_SIZE, PublicKey, type AddressLookupTableAccount, type Connection,
  type TransactionInstruction,
} from "@solana/web3.js";
import { ACCOUNT_SIZE, TOKEN_2022_PROGRAM_ID, getAccountLenForMint, unpackAccount, unpackMint } from "@solana/spl-token";
import BN from "bn.js";
import {
  decodeLiquidityAddition, graduatedPool, liquidityAddInstructions, liquidityCoinAccount, liquidityLookupAddresses, loadLookupTable, loadPool,
  lockedPositionOf, openSeededTokenAccount, planLiquidityAddition, planRewardLiquidityAddition, poolSides, rewardLiquidityInstructions, signedTransaction,
  type Pool, type RawTransaction,
} from "@launchpad/chain";
import type { Config } from "../../env";
import { transactionBytes } from "../../transactions";
import type { CoinRef, LiquidityAdded, LiquidityPlan, RewardLiquidityAdded, RewardLiquidityKept, RewardLiquidityPlan, Skipped, VenueContext } from "../venue";

/**
 * Plans one liquidity addition for the coin with at most `amount` of its Quote Asset. Skipped, with the reason, before
 * Graduation (the share waits for the pool) and whenever the pool cannot take it right now.
 *
 * The transaction buys an exact number of coins into an account of the rule's own for this coin, deposits them with
 * the matching Quote Asset for an exact number of LP tokens, and locks exactly those. The deposit is sized with a small
 * slack, so a pool that moved a little since the plan does not fail it; the coins it leaves stay in the rule's account,
 * and the next addition reads them there and pairs them with what it buys. Nothing of the rule's ever sits in the
 * wallet's associated account of the coin, which holds a Reward Launch's harvested tax and the coins fee collections
 * bring in for the sweep.
 */
export async function planLiquidityAdd({ cfg, connection }: VenueContext, operations: Keypair, pot: CoinRef, amount: bigint): Promise<LiquidityPlan | Skipped> {
  const owner = operations.publicKey;
  const coin = new PublicKey(pot.mint);
  const market = await graduatedPool(connection, cfg, new PublicKey(pot.pool));
  if (!market) return { skipped: "waits for Graduation: the share is added to the coin's pool, and is never spent on the curve" };
  const pool = await loadPool(connection, market);
  if (!pool) return { skipped: "the coin's pool is not there yet" };
  if (!pool.swapEnabled || !pool.depositEnabled) return { skipped: "the pool is paused" };
  if (pool.chainTime < pool.openTime) return { skipped: "the pool is not open yet" };
  const { base } = poolSides(pool, coin);
  // The addition only fits a transaction through the Platform Lookup Table, with three addresses a launch never needed.
  const table = await loadLookupTable(connection, cfg.lookupTable);
  const waits = await lookupTableWaits(connection, operations, cfg, table, pool.ammConfig);
  if (waits) return { skipped: waits };

  const account = await liquidityCoinAccount(owner, coin, base.program);
  const [held = null, mint = null] = await connection.getMultipleAccountsInfo([account.address, coin], "confirmed");
  if (!mint) throw new Error(`the coin's mint ${pot.mint} does not exist`);
  // An address that holds lamports and nothing else is not an account yet: someone only sent it SOL.
  const opened = held !== null && held.data.length > 0;
  let onHand = 0n;
  if (held && opened) {
    const token = held.owner.equals(base.program) ? unpackAccount(account.address, held, base.program) : null;
    if (!token || !token.mint.equals(coin) || !token.owner.equals(owner))
      throw new Error(`the address of the rule's coin account, ${account.address.toBase58()}, is taken by something else`);
    onHand = token.amount;
  }

  const addition = planLiquidityAddition(pool, coin, new BN(amount.toString()), new BN(onHand.toString()));
  if (!addition) return { skipped: "the pot is too small to add any liquidity" };

  let open: TransactionInstruction[] = [];
  if (!opened) {
    const space = base.program.equals(TOKEN_2022_PROGRAM_ID) ? getAccountLenForMint(unpackMint(coin, mint, TOKEN_2022_PROGRAM_ID)) : ACCOUNT_SIZE;
    const rent = await connection.getMinimumBalanceForRentExemption(space, "confirmed");
    open = openSeededTokenAccount({ owner, address: account.address, seed: account.seed, mint: coin, tokenProgram: base.program, space, rent, lamports: held?.lamports ?? 0 });
  }
  const feeKey = Keypair.generate();
  const instructions = liquidityAddInstructions({ programs: cfg, pool, coin, owner, addition, coinAccount: { address: account.address, open }, feeKey: feeKey.publicKey });
  // Said here, in bytes, rather than as an encoding error when the transaction is signed.
  const bytes = transactionBytes(owner, instructions, [table]);
  if (bytes === null || bytes > PACKET_DATA_SIZE) throw new Error(`the transaction is ${bytes ?? "far over"} bytes, over the ${PACKET_DATA_SIZE}-byte limit`);
  return {
    venue: "pool",
    market,
    budget: BigInt(addition.budget.toString()),
    instructions,
    signers: [feeKey],
    lookupTables: [table],
    liquidity: {
      lpAmount: BigInt(addition.lpAmount.toString()),
      feeKey: feeKey.publicKey,
      lockedLiquidity: lockedPositionOf(cfg.lock, feeKey.publicKey, owner).lockedLiquidity,
    },
  };
}

/**
 * Slots after an extension of the Platform Lookup Table before a transaction relies on it again: a transaction through
 * a table is dropped until the table's last extension is rooted, about 32 slots, and twice that is no cost to a job
 * that runs hourly.
 */
const LOOKUP_SETTLE_SLOTS = 64;
const POLL_MS = 400;

/**
 * Makes sure the Platform Lookup Table holds what an addition names beyond a launch's accounts (the two programs'
 * authorities and the pool's CPMM config), and says why the addition waits when it must: the table was built before
 * there was a liquidity rule, on mainnet only the operations wallet can extend it, and that key lives in this Worker
 * alone, so the rule adds the addresses itself, once, rather than fail until somebody does it by hand. The addition
 * then runs on a later run, when the new entries can be relied on. Null when the table is ready.
 */
async function lookupTableWaits(
  connection: Connection, operations: Keypair, cfg: Config, table: AddressLookupTableAccount, cpswapConfig: PublicKey,
): Promise<string | null> {
  const owner = operations.publicKey;
  const known = new Set(table.state.addresses.map((a) => a.toBase58()));
  const missing = liquidityLookupAddresses({ cpmm: cfg.cpmm, lock: cfg.lock, cpswapConfig }).filter((a) => !known.has(a.toBase58()));
  if (missing.length) {
    const names = missing.map((a) => a.toBase58()).join(", ");
    if (!table.state.authority?.equals(owner))
      throw new Error(`the Platform Lookup Table ${cfg.lookupTable.toBase58()} lacks ${names}, and the operations wallet is not its authority, so it cannot add them`);
    const tx = await signedTransaction(connection, operations, [
      AddressLookupTableProgram.extendLookupTable({ payer: owner, authority: owner, lookupTable: cfg.lookupTable, addresses: missing }),
    ]);
    await connection.sendRawTransaction(tx.serialized, { preflightCommitment: "confirmed" });
    // Seen landing before the run goes on: the next coin of this run then finds the addresses there, and adds nothing twice.
    for (;;) {
      const { value: [status] } = await connection.getSignatureStatuses([tx.signature]);
      if (status?.err) throw new Error(`extending the Platform Lookup Table failed on-chain: ${JSON.stringify(status.err)}`);
      if (status?.confirmationStatus === "confirmed" || status?.confirmationStatus === "finalized") break;
      if ((await connection.getBlockHeight("confirmed")) > tx.lastValidBlockHeight) throw new Error("extending the Platform Lookup Table expired unlanded");
      await new Promise((r) => setTimeout(r, POLL_MS));
    }
    return `the Platform Lookup Table gained ${missing.length === 1 ? "an address" : `${missing.length} addresses`} an addition names (${names}); the addition runs once they have settled`;
  }
  if ((await connection.getSlot("confirmed")) < table.state.lastExtendedSlot + LOOKUP_SETTLE_SLOTS)
    return "the Platform Lookup Table was extended moments ago; the addition runs once its new entries have settled";
  return null;
}

/** What a landed addition to `pool` did, from the events CPMM wrote for its buy, its sale and its deposit. */
export function decodeLiquidityAdd(cfg: Config, tx: RawTransaction, pool: PublicKey, mint: PublicKey): LiquidityAdded | null {
  return decodeLiquidityAddition(tx, cfg.cpmm, pool, mint);
}

/** What kept coins and Quote Asset are worth in the Quote Asset at the pool's price, before any sale moves it. */
function worthInQuote(pool: Pool, coin: PublicKey, coins: bigint, quote: bigint) {
  const { base, quote: q } = poolSides(pool, coin);
  if (base.reserve.isZero()) return quote;
  return quote + BigInt(new BN(coins.toString()).mul(q.reserve).div(base.reserve).toString());
}

/**
 * One Reward Liquidity addition: adds what is kept when the coin has graduated, its pool can take it and it is worth
 * the minimum. A reason in words when it waits.
 */
export async function planRewardLiquidity(
  { cfg, connection }: VenueContext, operations: Keypair, coin: CoinRef & { quoteMint: string }, kept: RewardLiquidityKept,
  worth: (quoteMint: string, amount: bigint) => Promise<boolean>,
): Promise<RewardLiquidityPlan | { waits: string }> {
  const ops = operations.publicKey;
  const mint = new PublicKey(coin.mint);
  const market = await graduatedPool(connection, cfg, new PublicKey(coin.pool));
  if (!market) return { waits: "waits for Graduation: the share is added to the coin's pool, and the curve has none" };
  const pool = await loadPool(connection, market);
  if (!pool) return { waits: "the coin's pool is not there yet" };
  if (!pool.swapEnabled || !pool.depositEnabled) return { waits: "the pool is paused" };
  if (pool.chainTime < pool.openTime) return { waits: "the pool is not open yet" };
  if (!(await worth(coin.quoteMint, worthInQuote(pool, mint, kept.coinAccount.amount, kept.quoteAccount.amount))))
    return { waits: "waits until what is kept is worth a locked position of its own" };
  const table = await loadLookupTable(connection, cfg.lookupTable);
  const tableWaits = await lookupTableWaits(connection, operations, cfg, table, pool.ammConfig);
  if (tableWaits) return { waits: tableWaits };

  const addition = planRewardLiquidityAddition(pool, mint, new BN(kept.coinAccount.amount.toString()), new BN(kept.quoteAccount.amount.toString()));
  if (!addition) return { waits: "what is kept adds no liquidity yet" };
  const reserves = poolSides(pool, mint);
  const plannedFrom = {
    coins: kept.coinAccount.amount.toString(), quote: kept.quoteAccount.amount.toString(),
    coinReserve: reserves.base.reserve.toString(), quoteReserve: reserves.quote.reserve.toString(),
  };
  const quoteMint = new PublicKey(coin.quoteMint);
  let open: ReturnType<typeof openSeededTokenAccount> = [];
  if (!kept.quoteAccount.opened) {
    const program = kept.quoteAccount.program;
    let space = ACCOUNT_SIZE;
    if (program.equals(TOKEN_2022_PROGRAM_ID)) {
      const info = await connection.getAccountInfo(quoteMint, "confirmed");
      space = getAccountLenForMint(unpackMint(quoteMint, info, TOKEN_2022_PROGRAM_ID));
    }
    const rent = await connection.getMinimumBalanceForRentExemption(space, "confirmed");
    open = openSeededTokenAccount({
      owner: ops, address: kept.quoteAccount.address, seed: kept.quoteAccount.seed, mint: quoteMint, tokenProgram: program, space, rent, lamports: kept.quoteAccount.lamports,
    });
  }
  const feeKey = Keypair.generate();
  const instructions = rewardLiquidityInstructions({
    programs: cfg, pool, coin: mint, owner: ops, addition, coinAccount: kept.coinAccount.address, quoteAccount: { address: kept.quoteAccount.address, open },
    feeKey: feeKey.publicKey,
  });
  const bytes = transactionBytes(ops, instructions, [table]);
  if (bytes === null || bytes > PACKET_DATA_SIZE) throw new Error(`the addition is ${bytes ?? "far over"} bytes, over the ${PACKET_DATA_SIZE}-byte limit`);
  return {
    instructions, signers: [feeKey], lookupTables: [table], position: lockedPositionOf(cfg.lock, feeKey.publicKey, ops).lockedLiquidity.toBase58(), plannedFrom,
  };
}

/** Account positions in `lock_cp_liquidity`: the Fee Key's mint, which signs, and the pool. */
const LOCK = { feeKey: 4, pool: 6 } as const;

/**
 * A landed Reward Liquidity addition, read back from its transaction: the pool and the Fee Key its `lock_cp_liquidity`
 * names, what its sale and its deposit moved, and the pool's Quote Asset.
 */
export async function readRewardLiquidity({ cfg, connection }: VenueContext, ops: PublicKey, raw: RawTransaction, mint: PublicKey): Promise<RewardLiquidityAdded> {
  const signature = raw.transaction.signatures[0]!;
  const meta = raw.meta;
  const keys = [...raw.transaction.message.accountKeys, ...(meta?.loadedAddresses?.writable ?? []), ...(meta?.loadedAddresses?.readonly ?? [])];
  const lock = raw.transaction.message.instructions.find((ix) => keys[ix.programIdIndex] === cfg.lock.toBase58());
  if (!lock) throw new Error(`transaction ${signature} locks nothing, so it is not a Reward Liquidity addition`);
  const feeKey = new PublicKey(keys[lock.accounts[LOCK.feeKey]!]!);
  const pool = new PublicKey(keys[lock.accounts[LOCK.pool]!]!);
  const did = decodeLiquidityAddition(raw, cfg.cpmm, pool, mint);
  if (!did) throw new Error(`transaction ${signature} is not a liquidity addition to pool ${pool.toBase58()}`);
  const { lockedLiquidity } = lockedPositionOf(cfg.lock, feeKey, ops);
  const loaded = await loadPool(connection, pool);
  if (!loaded) throw new Error(`pool ${pool.toBase58()} is gone`);
  const quote = poolSides(loaded, mint).quote;
  return { ...did, pool, position: { feeKey, lockedLiquidity }, quoteMint: quote.mint, quoteDecimals: quote.decimals };
}
