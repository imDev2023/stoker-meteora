// The Reward Engine (#17, amended by #43, ADR 0011 and #183): Reward Rounds that collect a Reward Launch's withheld Reward
// Tax, burn the share its Creator fixed at launch (the Reward Burn, `burns.ts`), and pay the rest to holders by their
// Weighted Holding (ADR 0022) in the Launch's Payout Asset: the coin itself, never sold, or its Quote Asset, bought with the tax through bounded Reward Sales (ADR 0006). Every run begins with the Holding
// Checks due (`checks.ts`), which keep the Holding Lots a round's snapshot weighs by. It also pays the rounds of the other source, `earnings`: a coin
// whose Creator Earnings go to its holders has rounds the Creator Forward job opens (`fees/rules/holders.ts`), paid here
// in the Quote Asset like any round, each landed payout transaction on the Ledger. A round is public from its snapshot
// to its last payout, resumable at any point, and never pays a holder twice: every payout is written down before it is
// sent, and a run that finds a payout in flight waits for its transaction to land or expire before sending another.
// One holder's account never holds a round up (stoker-meteora #62): a batch of payouts that cannot land is sent again
// one payout a transaction, and a payout its holder's own account refuses (`RECIPIENT_FAULTS`) is set aside, its amount
// back in the pot.
//
// A Liquidity Launch (#215) has a tax and no holders' share of it: the engine withdraws its whole tax straight into the
// account the Reward Liquidity keeps a coin's share in, and adds it to the coin's pool as locked liquidity once the coin
// has graduated (`liquidity.ts`). It never sells that tax, never opens a round for it and never pays anyone from it.
import {
  Connection, PACKET_DATA_SIZE, PublicKey, SystemProgram, TransactionMessage, VersionedTransaction, type AccountInfo, type Keypair, type TransactionError,
  type TransactionInstruction,
} from "@solana/web3.js";
import {
  createAssociatedTokenAccountIdempotentInstruction, createHarvestWithheldTokensToMintInstruction, createTransferCheckedInstruction,
  createWithdrawWithheldTokensFromMintInstruction, getAssociatedTokenAddressSync, getMemoTransfer, getMint, getTransferFeeAmount, getTransferFeeConfig,
  TOKEN_2022_PROGRAM_ID, unpackAccount, unpackMint, type Account,
} from "@solana/spl-token";
import { and, asc, desc, eq, inArray, isNotNull, isNull, lte, ne, sql } from "drizzle-orm";
import { signedTransaction, WSOL_MINT, type RawTransaction } from "@launchpad/chain";
import type { LaunchVenue } from "@launchpad/contract";
import { launches, ledgerEntries, operatorAlerts, rewardPayouts, rewardRounds, rewardRules, rewardSales, type Db } from "@launchpad/db";
import type { Config } from "../env";
import { fetchRawTransaction } from "../indexer";
import { JobFailure } from "../jobs";
import { holdingDay, runHoldingChecks, type HoldingChecksSummary } from "./checks";
import { readCoinAccounts } from "./holders";
import { snapshotRound } from "./snapshot";
import { quotePot, sellSlice, settlePendingSales, unassignedSales, type SaleReport } from "./sales";
import { liquidityAccount, rewardBurnShare, settlePendingBurns, withdrawalInstructions, withdrawAndBurn, type BurnReport } from "./burns";
import { addRewardLiquidity, type LiquidityReport } from "./liquidity";

export type RewardEngineDeps = { db: Db; cfg: Config; operations: Keypair; now?: Date };

export type RewardRoundsSummary = {
  /** The Holding Checks this run made (ADR 0022), before any round opened, and how many it left to later runs. */
  holdingChecks: HoldingChecksSummary;
  /**
   * Coins whose withheld tax was harvested and withdrawn, with how much, and the transactions that did it, the withdrawal
   * last: a Reward Launch's for its holders, a Liquidity Launch's (#215) for its pool.
   */
  collected: { mint: string; amount: string; transactions: string[] }[];
  /** Reward Burns this run made (#183): the share of a harvest burned in the transaction that withdrew it. */
  burned: BurnReport[];
  /** Coins not collected this run because a Reward Burn of an earlier run may still land. */
  burnWaiting: string[];
  /** Additions to a coin's pool this run made, one per coin at most: a Reward Launch's Reward Liquidity (#214) or a Liquidity Launch's tax (#215). */
  liquidityAdded: LiquidityReport[];
  /** Coins whose kept share, or a Liquidity Launch's kept tax, was not added this run, and why. */
  liquidityWaiting: { mint: string; reason: string }[];
  /** Reward Sales this run made, one slice per Quote Asset payout coin at most. */
  sold: SaleReport[];
  /** Coins whose slice was not sold this run, and why. */
  unsold: { mint: string; reason: string }[];
  /** Tax rounds opened this run, with their snapshot. An earnings round is opened by the Creator Forward job, and is in its summary. */
  opened: { mint: string; round: string; holders: number; amount: string }[];
  /** Payouts sent this run, per round, whatever the round pays out. */
  paid: { round: string; payouts: number }[];
  /** Payouts no transaction could land, back in the pot: SOL under the rent minimum to a wallet holding no SOL, and every one in `setAside`. */
  returned: { round: string; payouts: number }[];
  /** Token payouts this run set aside because the holder's own account refuses them (`RECIPIENT_FAULTS`), each with why; they are counted in `returned`. */
  setAside: { round: string; wallet: string; reason: string }[];
  /** Rounds that finished this run. */
  finished: string[];
  /** Payouts and sales of earlier runs found landed or expired, now settled. */
  settled: {
    landed: number; expired: number; sales: { landed: number; failed: number; expired: number }; burns: { landed: number; failed: number; expired: number };
    liquidity: { landed: number; failed: number; expired: number };
  };
  problems: string[];
};

/** A round still paying this long after it opened has stalled: something keeps its payouts from landing. */
const ROUND_STALL_SECONDS = 60 * 60;
/**
 * More accounts than one harvest transaction can name: the search for how many do fit starts here. A transaction is
 * 1,232 bytes and names each account in 33 of them, so 37 would not fit one that held nothing else.
 */
const HARVEST_MOST = 40;
/** Holders paid per transaction: a transfer and an idempotent account creation each. */
const PAYOUT_BATCH = 6;
const POLL_MS = 400;
const WSOL = WSOL_MINT.toBase58();

export type RewardRule = typeof rewardRules.$inferSelect;
type Round = typeof rewardRounds.$inferSelect;

/**
 * A coin with a tax as the engine works on it. `kind` is what the tax is for: `reward`, a Reward Launch, with its Payout
 * Asset, its Reward Burn (`burnBps`, #183) and its Reward Liquidity (`liquidityBps`, #214), 0 for none; or `liquidity`, a
 * Liquidity Launch (#215), whose whole tax goes to its pool and which has none of the three.
 */
type Coin = {
  mint: string; symbol: string; decimals: number; pool: string; venue: LaunchVenue | null; quoteMint: string; kind: "reward" | "liquidity";
  payout: "coin" | "quote"; burnBps: number; liquidityBps: number;
};

/** The rules version in force at `now`: the newest whose effective time has passed. Announced ones wait their turn. */
export async function rulesInForce(db: Db, now = new Date()): Promise<RewardRule> {
  const [rule] = await db
    .select()
    .from(rewardRules)
    .where(lte(rewardRules.effectiveAt, now))
    .orderBy(desc(rewardRules.effectiveAt), desc(rewardRules.version))
    .limit(1);
  if (!rule) throw new Error("no Reward Round rules are in force; the first version is missing");
  return rule;
}

/**
 * One run of the Reward Engine. First the Holding Checks due (ADR 0022), a bounded number of them, so that a round
 * opened in this run weighs by lots no older than today's. Then, over every coin with a tax: a Liquidity
 * Launch (#215) has its whole tax withdrawn for its pool and added to it, and nothing else; for a Reward Launch: settle payouts and sales in flight, harvest and withdraw
 * withheld tax, sell one slice of it where the Payout Asset is the Quote Asset, open a round where enough has
 * collected (or been sold), and pay the open round. Then over every earnings round still paying (ADR 0011), of any
 * coin: settle its payouts in flight and pay it. At most `maxPayouts` payouts in all, so a run stays within a Cron
 * Trigger's time; the tax rounds come first, in launch order, then the earnings rounds, oldest first.
 *
 * A Reward Launch whose Creator Earnings go to its holders can have a round of each source paying at once. They are
 * told apart by `source` in every query here, and neither ever stands in for the other: an earnings round paying does
 * not keep the coin's tax from being collected, sold and paid out, and a tax round is never paid as a dividend.
 */
export async function runRewardRounds({ db, cfg, operations, now = new Date() }: RewardEngineDeps, maxPayouts = 200): Promise<RewardRoundsSummary> {
  const connection = new Connection(cfg.rpcUrl, "confirmed");
  const ops = operations.publicKey;
  const summary: RewardRoundsSummary = {
    holdingChecks: { day: holdingDay(now, cfg.holdingDaySeconds), checked: [], leftForLater: 0 }, collected: [], burned: [], burnWaiting: [], liquidityAdded: [], liquidityWaiting: [], sold: [], unsold: [], opened: [], paid: [],
    returned: [], setAside: [], finished: [], settled: { landed: 0, expired: 0, sales: { landed: 0, failed: 0, expired: 0 }, burns: { landed: 0, failed: 0, expired: 0 }, liquidity: { landed: 0, failed: 0, expired: 0 } },
    problems: [],
  };
  // A check that fails, one coin's or all of them, is a problem of the run and never keeps a round from being paid.
  try {
    summary.holdingChecks = await runHoldingChecks(db, connection, ops, cfg.holdingDaySeconds, now, summary.problems);
  } catch (e) {
    summary.problems.push(`Holding Checks: ${(e as Error).message}`);
  }
  const rules = await rulesInForce(db, now);
  const coins: Coin[] = (
    await db
      .select({
        mint: launches.mint, symbol: launches.symbol, decimals: launches.decimals, pool: launches.pool, venue: launches.venue, quoteMint: launches.quoteMint,
        kind: launches.taxKind,
        payout: launches.rewardPayout, burnBps: launches.rewardBurnBps, liquidityBps: launches.rewardLiquidityBps,
      })
      .from(launches)
      // Solana's coins alone: an EVM coin's tax goes to its chain's Tax Vault and Distributor (ADR 0029, #255).
      .where(and(eq(launches.chain, "solana"), isNotNull(launches.rewardTaxBps)))
      .orderBy(asc(launches.createdSlot))
  ).map((c) => ({ ...c, kind: c.kind ?? "reward", payout: c.payout ?? "coin", burnBps: c.burnBps ?? 0, liquidityBps: c.liquidityBps ?? 0 }));
  let budget = maxPayouts;
  /**
   * A paying round's turn: its payouts in flight are settled, as many of the rest are sent as the run's budget still
   * allows, and the round is closed once none is left. A round whose last payouts an earlier run sent closes here even
   * when the budget is spent. A payout that failed for a reason of ours is the run's problem only after that: what the
   * run did pay and set aside is in its summary and in the round's own figures first.
   */
  const advance = async (round: Round) => {
    const settled = await settlePayouts(db, connection, ops, round);
    summary.settled.landed += settled.landed;
    summary.settled.expired += settled.expired;
    let failure: Error | null = null;
    if (budget > 0) {
      const pay = await payRound(db, connection, operations, round, budget);
      budget -= pay.paid;
      if (pay.paid > 0) summary.paid.push({ round: round.id, payouts: pay.paid });
      if (pay.returned > 0) summary.returned.push({ round: round.id, payouts: pay.returned });
      summary.setAside.push(...pay.setAside.map((s) => ({ round: round.id, ...s })));
      failure = pay.failure;
    }
    if (await finishIfPaid(db, round.id, now)) summary.finished.push(round.id);
    if (failure) throw failure;
  };

  /** The coin's kept coins are added to its pool; a failure is a problem of the run and stops nothing else. */
  const addLiquidity = async (coin: Coin, what: string) => {
    try {
      const { added, settled, waits } = await addRewardLiquidity(db, cfg, connection, operations, coin);
      summary.settled.liquidity.landed += settled.landed;
      summary.settled.liquidity.failed += settled.failed;
      summary.settled.liquidity.expired += settled.expired;
      if (added) summary.liquidityAdded.push(added);
      if (waits) summary.liquidityWaiting.push({ mint: coin.mint, reason: waits });
    } catch (e) {
      summary.problems.push(`${what} of ${coin.symbol} (${coin.mint}): ${(e as Error).message}`);
    }
  };

  for (const coin of coins) {
    try {
      const mint = new PublicKey(coin.mint);
      // A Liquidity Launch (#215): its whole tax is the pool's. Nothing of it is sold for a payout, no round is opened
      // and nobody is paid, so the coin's turn ends here.
      if (coin.kind === "liquidity") {
        const { collected, transactions } = await collectLiquidityTax(connection, operations, mint);
        if (collected > 0n) summary.collected.push({ mint: coin.mint, amount: collected.toString(), transactions });
        await addLiquidity(coin, "The liquidity tax");
        continue;
      }
      if (coin.payout === "quote") {
        const sales = await settlePendingSales(db, cfg, connection, ops, coin);
        summary.settled.sales.landed += sales.landed;
        summary.settled.sales.failed += sales.failed;
        summary.settled.sales.expired += sales.expired;
      }
      // A Reward Burn an earlier run left in flight is settled first; while it may still land, nothing more is collected.
      const burns = await settlePendingBurns(db, connection, operations.publicKey, coin.mint);
      summary.settled.burns.landed += burns.landed;
      summary.settled.burns.failed += burns.failed;
      summary.settled.burns.expired += burns.expired;
      // The coin's tax round only: an earnings round of the same coin has its own turn below.
      let [round] = await payingRounds(db, "tax", coin.mint);
      if (!round) {
        // Selling and paying go on: a burn lands whole with its withdrawal, so the wallet holds either both or neither.
        if (burns.inFlight) summary.burnWaiting.push(coin.mint);
        else {
          const { collected, transactions, burn } = await collectTax(db, connection, operations, coin, mint);
          if (collected > 0n) summary.collected.push({ mint: coin.mint, amount: collected.toString(), transactions });
          if (burn) summary.burned.push(burn);
        }
        if (coin.payout === "quote") {
          const { sale, skipped } = await sellSlice(db, cfg, connection, operations, coin);
          if (sale) summary.sold.push(sale);
          if (skipped) summary.unsold.push({ mint: coin.mint, reason: skipped });
        }
        const opened = await openRound(db, cfg, connection, operations, coin, rules, now);
        if (opened) summary.opened.push({ mint: coin.mint, round: opened.id, holders: opened.holders, amount: opened.amount });
        [round] = await payingRounds(db, "tax", coin.mint);
      }
      // The Reward Liquidity's coins are its own account's, apart from the holders' pot: an addition that fails is a
      // problem of the run and never keeps the coin's round from being opened or paid.
      if (coin.liquidityBps > 0) await addLiquidity(coin, "Reward Liquidity");
      if (round) await advance(round);
    } catch (e) {
      summary.problems.push(`${coin.symbol} (${coin.mint}): ${(e as Error).message}`);
    }
  }

  for (const round of await payingRounds(db, "earnings")) {
    try {
      await advance(round);
    } catch (e) {
      summary.problems.push(`earnings round ${round.id} of ${round.mint}: ${(e as Error).message}`);
    }
  }
  await alertStalledRounds(db, now);
  if (summary.problems.length) throw new JobFailure(summary.problems.join("; "), summary);
  return summary;
}

/** The rounds of one source still paying, oldest first: every coin's, or one coin's. */
async function payingRounds(db: Db, source: Round["source"], mint?: string): Promise<Round[]> {
  return db
    .select()
    .from(rewardRounds)
    .where(and(eq(rewardRounds.source, source), eq(rewardRounds.status, "paying"), mint ? eq(rewardRounds.mint, mint) : undefined))
    .orderBy(asc(rewardRounds.startedAt), asc(rewardRounds.id));
}

/** Raises an alert for each round still paying long after it opened, and resolves the alerts of rounds since finished. */
async function alertStalledRounds(db: Db, now: Date) {
  const cutoff = new Date(now.getTime() - ROUND_STALL_SECONDS * 1000);
  const stalled = await db
    .select({ id: rewardRounds.id, mint: rewardRounds.mint, startedAt: rewardRounds.startedAt })
    .from(rewardRounds)
    .where(and(eq(rewardRounds.status, "paying"), lte(rewardRounds.startedAt, cutoff)));
  for (const r of stalled) {
    const minutes = Math.round((now.getTime() - r.startedAt.getTime()) / 60_000);
    await db
      .insert(operatorAlerts)
      .values({ kind: "reward_round_stalled", subject: r.id, message: `Reward Round ${r.id} on ${r.mint} opened ${minutes} min ago and is still paying. Check the operations wallet's SOL and the round's payouts.` })
      .onConflictDoNothing();
  }
  await db
    .update(operatorAlerts)
    .set({ resolvedAt: sql`now()` })
    .where(
      and(
        eq(operatorAlerts.kind, "reward_round_stalled"),
        isNull(operatorAlerts.resolvedAt),
        sql`${operatorAlerts.subject} in (select ${rewardRounds.id} from ${rewardRounds} where ${rewardRounds.status} <> 'paying')`,
      ),
    );
}

/** What a coin's collection did: the tax it moved as the run read it, and every transaction it sent, in order. */
type Collection = { collected: bigint; transactions: string[] };

/**
 * Collects a Reward Launch's withheld tax: harvests it from the coin's accounts to the mint and withdraws what the mint
 * holds to the operations wallet's account of the coin, in the fewest transactions the chain allows (`harvestFor`): one,
 * while the accounts fit it. Anyone may harvest; only the withdraw authority (ours from the launch) may withdraw. A
 * coin with a Reward Burn (#183) has its share of the withdrawal burned in the same transaction (`burns.ts`), before
 * any of it can be sold or paid, and a coin with a Reward Liquidity (#214) has its share moved to the Reward Liquidity's
 * own account there too, where no round or sale ever reaches it; what it burned and kept is returned with it.
 */
async function collectTax(
  db: Db, connection: Connection, operations: Keypair, coin: Coin, mint: PublicKey,
): Promise<Collection & { burn: BurnReport | null }> {
  const ops = operations.publicKey;
  // Whether the withdrawal burns or keeps a share decides how much room it leaves for accounts, not how much of either.
  const room = [coin.burnBps > 0 ? 1n : 0n, coin.liquidityBps > 0 ? 1n : 0n] as const;
  const withdrawal = await withdrawalInstructions(connection, ops, coin, [], ...room);
  const harvest = await harvestFor(connection, operations, mint, (riding) => [withdrawal[0]!, ...riding, ...withdrawal.slice(1)]);
  if (harvest.withheld === 0n) return { collected: 0n, transactions: harvest.transactions, burn: null };
  const share = rewardBurnShare(harvest.withheld, coin.burnBps);
  const keep = rewardBurnShare(harvest.withheld, coin.liquidityBps);
  if (share > 0n || keep > 0n) {
    const burn = await withdrawAndBurn(db, connection, operations, coin, share, keep, harvest.riding);
    return { collected: burn.outcome === "landed" ? harvest.withheld : 0n, transactions: [...harvest.transactions, burn.signature], burn };
  }
  const signature = await sendAndWait(connection, operations, await withdrawalInstructions(connection, ops, coin, harvest.riding, 0n, 0n));
  return { collected: harvest.withheld, transactions: [...harvest.transactions, signature], burn: null };
}

/** Whether a transaction of these instructions, paid and signed by `payer` alone, is within the size the chain takes. */
function fitsOneTransaction(payer: PublicKey, instructions: TransactionInstruction[]) {
  try {
    // The size is the same on any blockhash: the all-zero one stands in.
    const message = new TransactionMessage({ payerKey: payer, recentBlockhash: PublicKey.default.toBase58(), instructions }).compileToV0Message();
    return new VersionedTransaction(message).serialize().length <= PACKET_DATA_SIZE;
  } catch {
    return false;
  }
}

/** The largest `count` up to `most` that `fits`, where anything that fits also fits with fewer. */
function largestThatFits(most: number, fits: (count: number) => boolean) {
  let [low, high] = [0, most];
  while (low < high) {
    const middle = Math.ceil((low + high) / 2);
    if (fits(middle)) low = middle;
    else high = middle - 1;
  }
  return low;
}

/**
 * Harvests a coin's withheld tax to its mint in the fewest transactions the chain allows, ahead of the withdrawal that
 * `withdrawal` builds around a harvest instruction. The tax sits wherever a transfer of the coin arrived: holders'
 * accounts, the curve's own coin vault (every sell) and, after Graduation, the pool's (every sell, and the coins
 * Graduation moved in), whatever the venue; all are read as the coin's accounts. One instruction harvests any number of
 * accounts, and a transaction's size is what bounds it, so the withdrawal takes as many accounts with it as its own
 * transaction still has room for (`riding`, for the caller to send), and only the accounts beyond that are harvested
 * before it, a full transaction at a time: one transaction in all while the accounts fit it, and never one more than
 * the accounts need. A harvest only moves tax to the mint, which anyone may do, so a run that dies between two of
 * these transactions has lost nothing. `withheld` is what the withdrawal will move, as read once the earlier
 * transactions have landed: what the mint holds and what is withheld in the accounts that ride with it.
 */
async function harvestFor(
  connection: Connection, operations: Keypair, mint: PublicKey, withdrawal: (harvest: TransactionInstruction[]) => TransactionInstruction[],
): Promise<{ riding: TransactionInstruction[]; withheld: bigint; transactions: string[] }> {
  const ops = operations.publicKey;
  const accounts = (await readCoinAccounts(connection, mint, TOKEN_2022_PROGRAM_ID)).filter((a) => a.withheld > 0n).map((a) => a.address);
  const harvestOf = (batch: PublicKey[]) => (batch.length ? [createHarvestWithheldTokensToMintInstruction(mint, batch, TOKEN_2022_PROGRAM_ID)] : []);
  const most = Math.min(accounts.length, HARVEST_MOST);
  const withIt = largestThatFits(most, (n) => fitsOneTransaction(ops, withdrawal(harvestOf(accounts.slice(0, n)))));
  const riding = accounts.slice(accounts.length - withIt);
  const before = accounts.slice(0, accounts.length - withIt);
  const alone = largestThatFits(Math.min(before.length, HARVEST_MOST), (n) => fitsOneTransaction(ops, harvestOf(before.slice(0, n))));
  if (before.length && alone === 0) throw new Error(`no account of ${mint.toBase58()} fits a harvest transaction`);
  const transactions: string[] = [];
  for (let i = 0; i < before.length; i += alone) transactions.push(await sendAndWait(connection, operations, harvestOf(before.slice(i, i + alone))));
  // Read together, after the harvests before it have landed: tax someone else harvested from a riding account meanwhile
  // is in the mint by now and is counted once.
  const [mintAccount, ...ridingAccounts] = await getMultipleAccountsInfoChunked(connection, [mint, ...riding]);
  if (!mintAccount) throw new Error(`the coin's mint ${mint.toBase58()} does not exist`);
  let withheld = getTransferFeeConfig(unpackMint(mint, mintAccount, TOKEN_2022_PROGRAM_ID))?.withheldAmount ?? 0n;
  for (const [i, account] of ridingAccounts.entries()) {
    if (account) withheld += getTransferFeeAmount(unpackAccount(riding[i]!, account, TOKEN_2022_PROGRAM_ID))?.withheldAmount ?? 0n;
  }
  return { riding: harvestOf(riding), withheld, transactions };
}

/** `getMultipleAccountsInfo` for any number of addresses: a node answers a hundred at a time. */
async function getMultipleAccountsInfoChunked(connection: Connection, addresses: PublicKey[]) {
  const infos = [];
  for (let i = 0; i < addresses.length; i += 100) infos.push(...(await connection.getMultipleAccountsInfo(addresses.slice(i, i + 100), "confirmed")));
  return infos;
}

/**
 * A Liquidity Launch's collection (#215): harvests the withheld tax to the mint and withdraws all the mint holds
 * straight into the account the coin's tax is kept in for its pool (`liquidityAccount`), opening it first when it is not
 * there yet, in the fewest transactions the chain allows (`harvestFor`). A withdrawal is no transfer, so nothing is
 * withheld on the way, and the tax never passes through the wallet's associated account, where a Reward Launch's
 * holders' pot and the pool fees collected in the coin sit: every coin of it, whatever was harvested by the time the
 * withdrawal lands, is the pool's. Returns what the run read as withheld. Withdrawing twice moves nothing twice, so the
 * transaction needs no record of its own.
 */
async function collectLiquidityTax(connection: Connection, operations: Keypair, mint: PublicKey): Promise<Collection> {
  const ops = operations.publicKey;
  const account = await liquidityAccount(connection, ops, mint);
  const withdrawal = (harvest: TransactionInstruction[]) => [
    ...account.open, ...harvest, createWithdrawWithheldTokensFromMintInstruction(mint, account.address, ops, [], TOKEN_2022_PROGRAM_ID),
  ];
  const harvest = await harvestFor(connection, operations, mint, withdrawal);
  if (harvest.withheld === 0n) return { collected: 0n, transactions: harvest.transactions };
  const signature = await sendAndWait(connection, operations, withdrawal(harvest.riding));
  return { collected: harvest.withheld, transactions: [...harvest.transactions, signature] };
}

/**
 * Opens a tax round when enough tax has collected under the rules' threshold, in coins either way: for a coin payout the
 * operations wallet holds at least that much of the coin, for a Quote Asset payout at least that many coins were sold
 * since the last round. Snapshots every eligible holder and writes each one's share of the pot (the collected coins, or
 * what the sales brought in and no tax round has paid) by its Weighted Holding, all in one transaction so a round is
 * never half written.
 */
async function openRound(db: Db, cfg: Config, connection: Connection, operations: Keypair, coin: Coin, rules: RewardRule, now: Date) {
  const ops = operations.publicKey;
  const mint = new PublicKey(coin.mint);
  let pot: bigint;
  let payout: { mint: string; decimals: number; sold: string | null };
  if (coin.payout === "coin") {
    const source = getAssociatedTokenAddressSync(mint, ops, false, TOKEN_2022_PROGRAM_ID);
    pot = BigInt((await connection.getTokenAccountBalance(source, "confirmed").catch(() => null))?.value.amount ?? 0);
    if (pot < BigInt(rules.roundThreshold)) return null;
    payout = { mint: coin.mint, decimals: coin.decimals, sold: null };
  } else {
    const sales = await unassignedSales(db, coin.mint);
    if (sales.count === 0 || sales.coins < BigInt(rules.roundThreshold)) return null;
    pot = await quotePot(db, coin.mint);
    if (pot === 0n) return null;
    const [sale] = await db.select({ decimals: rewardSales.quoteDecimals }).from(rewardSales).where(and(eq(rewardSales.mint, coin.mint), eq(rewardSales.status, "landed"))).limit(1);
    payout = { mint: coin.quoteMint, decimals: sale!.decimals, sold: sales.coins.toString() };
  }
  const snapshot = await snapshotRound({ db, connection, cfg, operationsWallet: ops }, mint, TOKEN_2022_PROGRAM_ID, rules, pot, now);
  if (snapshot.eligible === 0) return null;
  const id = crypto.randomUUID();
  const payouts = snapshot.payouts.map((p) => ({ roundId: id, ...p }));
  const { slot, distributable, weightedTotal } = snapshot;
  await db.transaction(async (tx) => {
    await tx.insert(rewardRounds).values({
      id, mint: coin.mint, rulesVersion: rules.version, status: "paying", source: "tax", snapshotSlot: slot, payoutMint: payout.mint, payoutDecimals: payout.decimals,
      pot: pot.toString(), sold: payout.sold, eligibleHolders: payouts.length, distributable: distributable.toString(), weightedTotal: weightedTotal.toString(), startedAt: now,
    });
    if (payouts.length) await tx.insert(rewardPayouts).values(payouts);
    // The sales this round pays out are its own from here; the next round counts from the next sale.
    if (coin.payout === "quote")
      await tx.update(rewardSales).set({ roundId: id }).where(and(eq(rewardSales.mint, coin.mint), eq(rewardSales.status, "landed"), isNull(rewardSales.roundId)));
  });
  return { id, holders: payouts.length, amount: distributable.toString() };
}

export type Payout = typeof rewardPayouts.$inferSelect;

/** The token a round pays in: its mint, its token program and the operations wallet's account of it. A round that pays SOL has none. */
export type PayoutToken = { mint: PublicKey; program: PublicKey; source: PublicKey; decimals: number };

/**
 * A token payout's two instructions, in this order in every payout transaction: the holder's account is opened if it
 * is not there, then the transfer. `RECIPIENT_FAULTS` names a failure by which of the two raised it.
 */
const PAYOUT_STEPS = ["open", "transfer"] as const;

/** A failed token payout's two accounts as the chain has them after the failure: ours, which pays, and the one at the holder's address; null where there is none. */
type PayoutAccounts = { wallet: PublicKey; ours: Account | null; theirs: Account | null };

/**
 * The failures a payout is set aside for (stoker-meteora #62), named here and nowhere else: the ones that are the
 * holder's own account's, which no later run of ours could mend. Each is the error the payout's own transaction ended
 * with, by the instruction that raised it and the program's error code, and what the two accounts must show for that
 * error to be the holder's side of it: a code alone can be either side's (a frozen account fails a transfer the same
 * way whether it pays or receives), or another program's under the same number.
 *
 * Everything else is ours or the network's: our balance, our own account frozen, a blockhash, a node. Such a payout
 * stays unpaid, the run fails, and the next run tries it again. An error left off this list costs a round its progress
 * until somebody adds it, loudly; one wrongly on it would leave holders unpaid in silence, so add one only with the
 * check that tells the holder's account from ours.
 */
const RECIPIENT_FAULTS: { step: (typeof PAYOUT_STEPS)[number]; code: number; reason: string; holds: (accounts: PayoutAccounts) => boolean }[] = [
  // The associated token program's InvalidOwner, "Associated token account owner does not match address derivation":
  // the account at the holder's address is no longer the holder's. A classic SPL Token account can be handed to another
  // key by its owner, for one transaction's fee; a Token-2022 account opened at that address never can.
  {
    step: "open", code: 0, reason: "the account at the holder's address belongs to another key",
    holds: ({ wallet, theirs }) => theirs !== null && !theirs.owner.equals(wallet),
  },
  // The token program's AccountFrozen, both programs': the asset's issuer froze the holder's account, or the mint
  // opens every new account frozen. The same error is raised when the paying account is the frozen one, which is ours.
  { step: "transfer", code: 17, reason: "the holder's account is frozen", holds: ({ ours }) => ours !== null && !ours.isFrozen },
  // Token-2022's NoMemo: the holder asked its account to refuse a transfer that carries no memo, and a payout carries none.
  {
    step: "transfer", code: 36, reason: "the holder's account takes no transfer without a memo",
    holds: ({ theirs }) => theirs !== null && getMemoTransfer(theirs)?.requireIncomingTransferMemos === true,
  },
];

/** The token a round pays in, or null for a round that pays in SOL. */
async function payoutToken(connection: Connection, ops: PublicKey, round: Round): Promise<PayoutToken | null> {
  if (round.payoutMint === WSOL) return null;
  const mint = new PublicKey(round.payoutMint);
  const program = (await connection.getAccountInfo(mint, "confirmed"))?.owner;
  if (!program) throw new Error(`payout mint ${round.payoutMint} does not exist`);
  return { mint, program, source: getAssociatedTokenAddressSync(mint, ops, false, program), decimals: round.payoutDecimals };
}

/** One payout's instructions: plain SOL in one, a token in the two of `PAYOUT_STEPS`. */
function payoutInstructions(ops: PublicKey, token: PayoutToken | null, payout: Payout): TransactionInstruction[] {
  const wallet = new PublicKey(payout.wallet);
  if (!token) return [SystemProgram.transfer({ fromPubkey: ops, toPubkey: wallet, lamports: BigInt(payout.amount) })];
  const destination = getAssociatedTokenAddressSync(token.mint, wallet, false, token.program);
  return [
    createAssociatedTokenAccountIdempotentInstruction(ops, destination, wallet, token.mint, token.program),
    createTransferCheckedInstruction(token.source, token.mint, destination, ops, BigInt(payout.amount), token.decimals, [], token.program),
  ];
}

/**
 * Why a payout whose own transaction ended with `error` failed on its holder's own account, one of `RECIPIENT_FAULTS`,
 * or null when it did not: then the failure is ours or the network's, and the payout stays owed.
 */
export async function recipientFault(connection: Connection, token: PayoutToken, payout: Payout, error: TransactionError): Promise<string | null> {
  if (typeof error !== "object" || !("InstructionError" in error)) return null;
  const [index, raised] = error.InstructionError as [number, unknown];
  const code = typeof raised === "object" && raised !== null && "Custom" in raised ? raised.Custom : null;
  const named = RECIPIENT_FAULTS.filter((f) => f.step === PAYOUT_STEPS[index] && f.code === code);
  if (!named.length) return null;
  const wallet = new PublicKey(payout.wallet);
  const destination = getAssociatedTokenAddressSync(token.mint, wallet, false, token.program);
  const [ours, theirs] = await connection.getMultipleAccountsInfo([token.source, destination], "confirmed");
  const read = (address: PublicKey, info: AccountInfo<Buffer> | null | undefined) => (info?.owner.equals(token.program) ? unpackAccount(address, info, token.program) : null);
  const accounts = { wallet, ours: read(token.source, ours), theirs: read(destination, theirs) };
  return named.find((f) => f.holds(accounts))?.reason ?? null;
}

/**
 * Sets payouts of a round aside, only ones still unpaid, and returns how many. A payout set aside is `returned`: no
 * transaction carries it, the round finishes without it, and its amount is in the pot again for the next round to share
 * out, since a pot counts only what is paid, in flight or still to be sent (`quotePot`, and `rulePots` for an earnings
 * round; a coin payout's pot is what the wallet holds).
 */
async function setAsideUnpaid(db: Db, round: Round, wallets: string[]) {
  const set = await db
    .update(rewardPayouts)
    .set({ status: "returned" })
    .where(and(eq(rewardPayouts.roundId, round.id), eq(rewardPayouts.status, "unpaid"), inArray(rewardPayouts.wallet, wallets)))
    .returning({ wallet: rewardPayouts.wallet });
  return set.length;
}

/**
 * Pays a round's unpaid holders, at most `budget` of them, a few per transaction, in the round's Payout Asset: the coin
 * or any other token into the holder's account (opened by the operations wallet if need be), SOL as plain SOL.
 *
 * One holder's account never holds up the others (stoker-meteora #62). A SOL payout under the rent-exempt minimum to a
 * wallet holding no SOL can never land, and is set aside before anything is sent. A batch that cannot land as one
 * transaction, refused in its simulation or failed on chain, is sent again one payout a transaction in the same run:
 * the payouts that can land are paid, and one that fails on its holder's own account (`RECIPIENT_FAULTS`) is set aside
 * (`setAsideUnpaid`). A payout that fails for any other reason stays unpaid for the next run to try again, and is the
 * `failure` returned beside what was paid and set aside, which the caller throws once it has recorded both.
 */
async function payRound(db: Db, connection: Connection, operations: Keypair, round: Round, budget: number) {
  const token = await payoutToken(connection, operations.publicKey, round);
  let unpaid = await db
    .select()
    .from(rewardPayouts)
    .where(and(eq(rewardPayouts.roundId, round.id), eq(rewardPayouts.status, "unpaid")))
    .orderBy(asc(rewardPayouts.wallet))
    .limit(budget);
  let returned = 0;
  if (!token && unpaid.length) {
    const rentMinimum = BigInt(await connection.getMinimumBalanceForRentExemption(0, "confirmed"));
    const infos = await connection.getMultipleAccountsInfo(unpaid.map((p) => new PublicKey(p.wallet)), "confirmed");
    const unpayable = unpaid.filter((p, i) => BigInt(infos[i]?.lamports ?? 0) + BigInt(p.amount) < rentMinimum).map((p) => p.wallet);
    if (unpayable.length) {
      returned = await setAsideUnpaid(db, round, unpayable);
      unpaid = unpaid.filter((p) => !unpayable.includes(p.wallet));
    }
  }
  const send = (payouts: Payout[]) => sendPayouts(db, connection, operations, round, token, payouts);
  let paid = 0;
  const setAside: { wallet: string; reason: string }[] = [];
  let failure: Error | null = null;
  try {
    for (let i = 0; i < unpaid.length; i += PAYOUT_BATCH) {
      const batch = unpaid.slice(i, i + PAYOUT_BATCH);
      const sent = await send(batch);
      // Another round's transaction would be this one's twin: the rest of the round waits for the next run's blockhash.
      if (sent.outcome === "twin") break;
      if (sent.outcome === "landed") paid += sent.paid;
      // Landed, or still in flight for the next run to settle.
      if (sent.outcome !== "failed") continue;
      // The batch cannot land as one transaction, so each of its payouts goes in one of its own.
      const failures: string[] = [];
      let twin = false;
      for (const payout of batch) {
        const one = batch.length === 1 ? sent : await send([payout]);
        if (one.outcome === "twin") {
          twin = true;
          break;
        }
        if (one.outcome === "landed") paid += one.paid;
        if (one.outcome !== "failed") continue;
        const reason = token ? await recipientFault(connection, token, payout, one.error) : null;
        if (reason) {
          returned += await setAsideUnpaid(db, round, [payout.wallet]);
          setAside.push({ wallet: payout.wallet, reason });
        } else {
          const what = one.signature ? `payout transaction ${one.signature} failed on-chain` : `the payout to ${payout.wallet} would fail`;
          failures.push(`${what}: ${JSON.stringify(one.error)}`);
        }
      }
      if (failures.length) throw new Error(failures.join("; "));
      if (twin) break;
    }
  } catch (e) {
    failure = e instanceof Error ? e : new Error(String(e));
  }
  return { paid, returned, setAside, failure };
}

/** How a payout transaction ended: `failed` with no signature was refused in its simulation and never sent. */
type Sent = { outcome: "landed"; paid: number } | { outcome: "pending" | "twin" } | { outcome: "failed"; error: TransactionError; signature: string | null };

/**
 * Sends one transaction that pays `payouts`, all still unpaid, and says how it ended. Each payout is marked as sent with
 * the transaction and the block height it can still land at before the transaction goes out, so a run that dies here
 * leaves nothing that the next run could pay twice.
 *
 * The transaction is simulated before any of that, and one that would fail is never sent: its payouts are still unpaid
 * with no transaction to their name, so the caller can send them again at once, one by one. One that passed and then
 * failed on chain has its payouts put back to unpaid the same.
 */
async function sendPayouts(db: Db, connection: Connection, operations: Keypair, round: Round, token: PayoutToken | null, payouts: Payout[]): Promise<Sent> {
  const ops = operations.publicKey;
  const wallets = payouts.map((p) => p.wallet);
  const tx = await signedTransaction(connection, operations, payouts.flatMap((p) => payoutInstructions(ops, token, p)));
  const { signature, lastValidBlockHeight } = tx;
  // The same transfers on the same blockhash sign to the same signature, and a payout is settled by its signature.
  // Two rounds that owe the same wallets the same amounts, as a coin's tax round and its earnings round can in one
  // run, must never share one: the second would be marked paid by the first one's transaction and never be sent.
  // It waits for the next run and its blockhash. Such a twin pays the same wallets, which is how it is looked up.
  const [twin] = await db
    .select({ roundId: rewardPayouts.roundId })
    .from(rewardPayouts)
    .where(and(inArray(rewardPayouts.wallet, wallets), eq(rewardPayouts.signature, signature), ne(rewardPayouts.roundId, round.id)))
    .limit(1);
  if (twin) return { outcome: "twin" };
  const simulated = await connection.simulateTransaction(VersionedTransaction.deserialize(tx.serialized), { commitment: "confirmed" });
  if (simulated.value.err) return { outcome: "failed", error: simulated.value.err, signature: null };
  // Claimed before sending: only rows still unpaid are taken, so a concurrent run can't send the same payout.
  const claimed = await db
    .update(rewardPayouts)
    .set({ status: "sending", signature, sendableUntil: lastValidBlockHeight })
    .where(and(eq(rewardPayouts.roundId, round.id), eq(rewardPayouts.status, "unpaid"), inArray(rewardPayouts.wallet, wallets)))
    .returning({ wallet: rewardPayouts.wallet });
  if (claimed.length !== payouts.length) throw new Error("another run is paying this round");
  await connection.sendRawTransaction(tx.serialized, { preflightCommitment: "confirmed" });
  const landing = await waitFor(connection, signature, lastValidBlockHeight);
  if (landing.outcome === "failed") {
    await db.update(rewardPayouts).set({ status: "unpaid", signature: null, sendableUntil: null }).where(and(eq(rewardPayouts.roundId, round.id), eq(rewardPayouts.signature, signature)));
    return { outcome: "failed", error: landing.error, signature };
  }
  if (landing.outcome === "landed") return { outcome: "landed", paid: await markPaid(db, connection, ops, round, signature) };
  // Still in flight: the next run settles it.
  return { outcome: "pending" };
}

/** How often, a poll apart, a landed transaction is asked for before it is left for the next run to record. */
const LANDED_READS = 8;

/**
 * Marks the payouts a landed transaction carried as paid, and returns how many it marked.
 *
 * For an earnings round (ADR 0011) the transaction goes on the Ledger first, as one `holder_dividend` entry: the Quote
 * Asset it sent, from the operations wallet to the holders of the coin, whose mint stands for them as the destination.
 * That entry is what tells the sweep and the Budget Table that this much of a Creator's share has left the wallet, so
 * it is exactly the sum of the payouts this transaction carried, the ones written down with its signature before it
 * went out. The entry is written before the payouts are marked: a run that dies between the two finds them still in
 * flight, and redoes both, the entry already there. Until the node serves the transaction, nothing is written and the
 * payouts stay in flight, for this run's later tries or the next run's.
 *
 * A tax round pays holders their own money, which was never revenue: it writes nothing on the Ledger.
 */
async function markPaid(db: Db, connection: Connection, ops: PublicKey, round: Round, signature: string): Promise<number> {
  const carried = and(eq(rewardPayouts.roundId, round.id), eq(rewardPayouts.signature, signature));
  if (round.source === "earnings") {
    const raw = await landedTransaction(connection, signature);
    if (!raw) return 0;
    // The Ledger is append-only, so nothing goes on it that the transaction itself contradicts.
    if (raw.meta?.err) throw new Error(`payout transaction ${signature} is reported landed, but carries an error: ${JSON.stringify(raw.meta.err)}`);
    const [sent] = await db.select({ amount: sql<string>`coalesce(sum(${rewardPayouts.amount}), 0)::text` }).from(rewardPayouts).where(carried);
    await db
      .insert(ledgerEntries)
      .values({
        signature, eventIndex: 0, kind: "holder_dividend", assetMint: round.payoutMint, assetDecimals: round.payoutDecimals, amount: sent!.amount,
        source: ops.toBase58(), destination: round.mint, launchMint: round.mint, slot: raw.slot,
        blockTime: new Date((raw.blockTime ?? Math.floor(Date.now() / 1000)) * 1000),
      })
      .onConflictDoNothing();
  }
  const marked = await db.update(rewardPayouts).set({ status: "paid", paidAt: sql`now()` }).where(and(carried, eq(rewardPayouts.status, "sending"))).returning({ wallet: rewardPayouts.wallet });
  return marked.length;
}

/** A transaction known to have landed, as the node has it; null if the node still does not serve it after a few tries. */
async function landedTransaction(connection: Connection, signature: string): Promise<RawTransaction | null> {
  for (let i = 0; i < LANDED_READS; i++) {
    const raw = await fetchRawTransaction(connection.rpcEndpoint, signature);
    if (raw) return raw;
    await new Promise((r) => setTimeout(r, POLL_MS));
  }
  return null;
}

/**
 * Brings a round's `paid` up to what has reached its holders so far, and marks the round paid once every payout is paid
 * or returned; returns whether this call closed it. The figure is kept while the round is still paying, not only at its
 * end: a round can take several runs, and what the coin's page says was paid then agrees at every moment with the
 * payouts marked paid and, for an earnings round, with the Ledger.
 */
async function finishIfPaid(db: Db, roundId: string, now: Date) {
  const [tally] = await db
    .select({
      paid: sql<string>`coalesce(sum(${rewardPayouts.amount}) filter (where ${rewardPayouts.status} = 'paid'), 0)::text`,
      left: sql<number>`(count(*) filter (where ${rewardPayouts.status} not in ('paid', 'returned')))::int`,
    })
    .from(rewardPayouts)
    .where(eq(rewardPayouts.roundId, roundId));
  const done = tally!.left === 0;
  const updated = await db
    .update(rewardRounds)
    .set(done ? { status: "paid", paid: tally!.paid, finishedAt: now } : { paid: tally!.paid })
    .where(and(eq(rewardRounds.id, roundId), eq(rewardRounds.status, "paying")))
    .returning({ id: rewardRounds.id });
  return done && updated.length > 0;
}

/**
 * A round's payouts sent by earlier runs: landed ones are marked paid, an earnings round's going on the Ledger as they
 * are, and expired ones go back to unpaid to be sent again.
 */
async function settlePayouts(db: Db, connection: Connection, ops: PublicKey, round: Round) {
  const inFlight = await db
    .select({ signature: rewardPayouts.signature, sendableUntil: rewardPayouts.sendableUntil })
    .from(rewardPayouts)
    .where(and(eq(rewardPayouts.roundId, round.id), eq(rewardPayouts.status, "sending"), isNotNull(rewardPayouts.signature)))
    .groupBy(rewardPayouts.signature, rewardPayouts.sendableUntil);
  const out = { landed: 0, expired: 0 };
  if (!inFlight.length) return out;
  const height = await connection.getBlockHeight("confirmed");
  for (const f of inFlight) {
    const { value: [status] } = await connection.getSignatureStatuses([f.signature!], { searchTransactionHistory: true });
    if (status && !status.err && (status.confirmationStatus === "confirmed" || status.confirmationStatus === "finalized")) {
      out.landed += await markPaid(db, connection, ops, round, f.signature!);
    } else if (status?.err || (!status && f.sendableUntil !== null && height > f.sendableUntil)) {
      const where = and(eq(rewardPayouts.roundId, round.id), eq(rewardPayouts.signature, f.signature!), eq(rewardPayouts.status, "sending"));
      out.expired += (await db.update(rewardPayouts).set({ status: "unpaid", signature: null, sendableUntil: null }).where(where).returning({ wallet: rewardPayouts.wallet })).length;
    }
  }
  return out;
}

/** Waits for a sent transaction to land, to fail on chain (with the chain's error) or to outlive its blockhash, still `pending` then. */
async function waitFor(
  connection: Connection, signature: string, lastValidBlockHeight: number,
): Promise<{ outcome: "landed" | "pending" } | { outcome: "failed"; error: TransactionError }> {
  for (;;) {
    const { value: [status] } = await connection.getSignatureStatuses([signature]);
    if (status?.err) return { outcome: "failed", error: status.err };
    if (status?.confirmationStatus === "confirmed" || status?.confirmationStatus === "finalized") return { outcome: "landed" };
    if ((await connection.getBlockHeight("confirmed")) > lastValidBlockHeight) return { outcome: "pending" };
    await new Promise((r) => setTimeout(r, POLL_MS));
  }
}

async function sendAndWait(connection: Connection, signer: Keypair, instructions: TransactionInstruction[]) {
  const tx = await signedTransaction(connection, signer, instructions);
  await connection.sendRawTransaction(tx.serialized, { preflightCommitment: "confirmed" });
  const { outcome } = await waitFor(connection, tx.signature, tx.lastValidBlockHeight);
  if (outcome !== "landed") throw new Error(`transaction ${tx.signature} ${outcome === "failed" ? "failed on-chain" : "expired unlanded"}`);
  return tx.signature;
}

/** What is waiting to be paid on a coin: tax withheld in its accounts and its mint, plus what the operations wallet holds of it. */
export async function taxWaiting(connection: Connection, operationsWallet: PublicKey, mint: PublicKey) {
  const accounts = await readCoinAccounts(connection, mint, TOKEN_2022_PROGRAM_ID);
  const inAccounts = accounts.reduce((s, a) => s + a.withheld, 0n);
  const inMint = getTransferFeeConfig(await getMint(connection, mint, "confirmed", TOKEN_2022_PROGRAM_ID))?.withheldAmount ?? 0n;
  // The wallet's associated account, where the tax is withdrawn to. The wallet can own a second account of the coin,
  // the liquidity rule's own (ADR 0011), and the coins waiting there for the next addition are no tax.
  const collected = getAssociatedTokenAddressSync(mint, operationsWallet, false, TOKEN_2022_PROGRAM_ID);
  const held = accounts.find((a) => a.address.equals(collected))?.amount ?? 0n;
  return { inAccounts, inMint, held, total: inAccounts + inMint + held };
}

/** The rules a Reward Round follows, as published: the version in force and any announced for later. */
export async function publishedRules(db: Db, now = new Date()) {
  const all = await db.select().from(rewardRules).orderBy(asc(rewardRules.effectiveAt), asc(rewardRules.version));
  const inForce = all.filter((r) => r.effectiveAt <= now).at(-1) ?? null;
  return { inForce, upcoming: all.filter((r) => r.effectiveAt > now) };
}
