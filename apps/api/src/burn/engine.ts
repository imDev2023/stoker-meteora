// Burn and Flywheel (#18): on a public schedule, the Burn's row of the Budget Table (ADR 0019; 60% of the Platform Net
// in its first version) buys the Platform Token and burns it, and the Flywheel's row (5%) buys the top Launches by the
// published rule and burns them. Budgets come from the Ledger, so every SOL spent is accounted for against revenue
// already recorded, and every buy and burn goes on the Ledger with its transaction. The operator can point either
// budget at locked liquidity in the coin's own pool instead of a burn (#184, `./liquidity`).
import { Connection, PublicKey, type Keypair, type TransactionInstruction } from "@solana/web3.js";
import {
  createAssociatedTokenAccountIdempotentInstruction, createBurnCheckedInstruction, createCloseAccountInstruction, getAssociatedTokenAddressSync,
} from "@solana/spl-token";
import { desc, eq, sql } from "drizzle-orm";
import { signedTransaction, transferFeeBps, type SolSwap } from "@launchpad/chain";
import { graduations, launches, platformSettings, quoteAssets, trades, type Db } from "@launchpad/db";
import type { Config } from "../env";
import { JobFailure } from "../jobs";
import type { SolRoutes } from "../solRoutes";
import { budgets, type Budgets, type RowBudget } from "../fees/budget";
import { recordBurn } from "./decode";
import { LIQUIDITY_KIND } from "./kinds";
import { addLiquidity, budgetDestinations, recordAddition, type BuyingBudget, type Destinations } from "./liquidity";
import { sendWritten, settleSpends, type SettledSpend, type WrittenSpend } from "./sent";
import { venueOf } from "../venues";

export type BurnDeps = { db: Db; cfg: Config; operations: Keypair; routes: SolRoutes | null };

/** Budgets as a job summary carries them: strings, since a summary is stored and logged as JSON. */
export type BudgetsView = {
  revenueLamports: string;
  burn: { shareBps: number; spent: string; available: string };
  flywheel: { shareBps: number; spent: string; available: string };
};

export function budgetsView(b: Budgets): BudgetsView {
  const share = (s: RowBudget) => ({ shareBps: s.shareBps, spent: s.spent.toString(), available: s.available.toString() });
  return { revenueLamports: b.revenueLamports.toString(), burn: share(b.rows.burn), flywheel: share(b.rows.flywheel) };
}

export type BurnSummary = {
  platformToken: string | null;
  /** Transactions an earlier run sent and did not see through, as this run settled them before it read a budget. */
  settled: SettledSpend[];
  /** Where each budget's buys went this run. */
  destinations: Destinations;
  budgets: BudgetsView;
  /** The Platform Token burn this run, if any. */
  burned: { signature: string; lamports: string; amount: string } | null;
  /** The Platform Token added to its pool as locked liquidity this run, if any: `amount` is the coins that went in. */
  added: { signature: string; lamports: string; amount: string; position: string; feeKey: string } | null;
  /** The Flywheel buys this run, one per coin: burned, or added to the coin's pool where the Flywheel points at liquidity. */
  flywheel: { mint: string; signature: string; lamports: string; amount: string; destination: "burn" | "liquidity" }[];
  /**
   * Coins a budget would have bought but could not: no SOL route (paired with something else), too little budget, or,
   * for liquidity, a pool that cannot take an addition this run.
   */
  skipped: { mint: string; reason: string }[];
  problems: string[];
};

export const PLATFORM_TOKEN_SETTING = "platform_token_mint";
/** How much worse than quoted a buy may fill before it fails and nothing is spent. */
const SLIPPAGE_BPS = 100;

/** The Platform Token, once the operator has named it: Launch #1, fair-launched on our own platform. */
export async function platformToken(db: Db): Promise<PublicKey | null> {
  const [row] = await db.select().from(platformSettings).where(eq(platformSettings.key, PLATFORM_TOKEN_SETTING)).limit(1);
  return row?.value ? new PublicKey(row.value) : null;
}

/**
 * The Flywheel rule, published on the burns page: the top `n` graduated Launches by trading volume over the last 24
 * hours (in Quote Asset terms valued in SOL), each bought with an equal share of the Flywheel budget and burned.
 * Reproducible from indexed trades alone.
 */
export async function flywheelPicks(db: Db, n: number) {
  const rows = await db
    .select({ mint: launches.mint, symbol: launches.symbol, quoteMint: launches.quoteMint })
    .from(graduations)
    .innerJoin(launches, eq(launches.mint, graduations.mint))
    .leftJoin(quoteAssets, eq(quoteAssets.mint, launches.quoteMint))
    // Solana's coins alone (#252): an EVM chain's are its own jobs' (#254).
    .where(eq(launches.chain, "solana"))
    .orderBy(
      desc(sql`coalesce((select sum(${trades.quoteAmount}) from ${trades} where ${trades.mint} = ${launches.mint} and ${trades.blockTime} > now() - interval '24 hours'), 0)
        * coalesce(${quoteAssets.priceSol}, 0) / power(10, ${quoteAssets.decimals})`),
      desc(graduations.slot),
    )
    .limit(n);
  return rows;
}

/** The budget a written-down transaction spent from, by the Ledger kind it is recorded under. */
const budgetOf = (purpose: WrittenSpend["purpose"]): BuyingBudget => (purpose === "burn" || purpose === LIQUIDITY_KIND.burn ? "burn" : "flywheel");

/** Puts a landed transaction of an earlier run on the Ledger, as the run that sent it would have. */
async function recordSpend(db: Db, cfg: Config, ops: PublicKey, spend: WrittenSpend) {
  const mint = new PublicKey(spend.subject);
  if (spend.purpose === "burn" || spend.purpose === "flywheel") return void (await recordBurn(db, cfg, spend.signature, spend.purpose, mint, ops));
  if (!spend.detail) throw new Error(`the liquidity addition ${spend.signature} was written down without its pool and position`);
  await recordAddition(db, cfg, spend.signature, budgetOf(spend.purpose), mint, spend.detail, ops);
}

/**
 * One run: settle what an earlier run left in flight, then burn the Platform Token with the burn budget, then run the
 * Flywheel with its budget. A budget one of whose transactions may still land is left alone this run: what that
 * transaction spent is not on the Ledger yet, so the row's remainder cannot be told.
 */
export async function runBurns({ db, cfg, operations, routes }: BurnDeps): Promise<BurnSummary> {
  const connection = new Connection(cfg.rpcUrl, "confirmed");
  const token = await platformToken(db);
  const earlier = await settleSpends(db, connection, (spend) => recordSpend(db, cfg, operations.publicKey, spend));
  const [before, destinations] = await Promise.all([budgets(db), budgetDestinations(db)]);
  const summary: BurnSummary = {
    platformToken: token?.toBase58() ?? null, settled: earlier.settled, destinations, budgets: budgetsView(before), burned: null, added: null, flywheel: [], skipped: [],
    problems: earlier.problems,
  };
  const waits = (budget: BuyingBudget) => {
    const inFlight = earlier.inFlight.filter((s) => budgetOf(s.purpose) === budget);
    for (const s of inFlight)
      summary.skipped.push({ mint: s.subject, reason: `the ${budget === "burn" ? "Burn" : "Flywheel"} waits: its transaction ${s.signature} of an earlier run may still land` });
    return inFlight.length > 0;
  };
  // Below the minimum a buy isn't worth its network fee, and an addition, a position of its own with its rent and its
  // collections, not worth keeping; the budget waits and grows.
  const minSpend = (budget: keyof Destinations) =>
    destinations[budget] === "liquidity" && cfg.liquidityAddMinLamports > cfg.burnMinSpendLamports ? cfg.liquidityAddMinLamports : cfg.burnMinSpendLamports;
  if (token && before.rows.burn.available >= minSpend("burn") && !waits("burn")) {
    try {
      if (destinations.burn === "liquidity") {
        const done = await addLiquidity(db, cfg, connection, operations, token, before.rows.burn.available, "burn");
        if ("skipped" in done) summary.skipped.push({ mint: token.toBase58(), reason: done.skipped });
        else summary.added = done;
      } else {
        const done = await buyAndBurn(db, cfg, connection, operations, routes, token, before.rows.burn.available, "burn");
        if (done && "skipped" in done) summary.skipped.push({ mint: token.toBase58(), reason: `the Platform Token: ${done.skipped}` });
        else if (done) summary.burned = done;
        else summary.skipped.push({ mint: token.toBase58(), reason: "no SOL route to the Platform Token" });
      }
    } catch (e) {
      summary.problems.push(`burn: ${(e as Error).message}`);
    }
  }
  const picks = await flywheelPicks(db, cfg.flywheelTopN);
  if (picks.length && before.rows.flywheel.available >= minSpend("flywheel") && !waits("flywheel")) {
    const each = before.rows.flywheel.available / BigInt(picks.length);
    for (const pick of picks) {
      if (each < minSpend("flywheel")) {
        summary.skipped.push({ mint: pick.mint, reason: "the Flywheel budget is too small to split this far" });
        continue;
      }
      try {
        if (destinations.flywheel === "liquidity") {
          const done = await addLiquidity(db, cfg, connection, operations, new PublicKey(pick.mint), each, "flywheel");
          if ("skipped" in done) summary.skipped.push({ mint: pick.mint, reason: `${pick.symbol}: ${done.skipped}` });
          else summary.flywheel.push({ mint: pick.mint, signature: done.signature, lamports: done.lamports, amount: done.amount, destination: "liquidity" });
        } else {
          const done = await buyAndBurn(db, cfg, connection, operations, routes, new PublicKey(pick.mint), each, "flywheel");
          if (done && "skipped" in done) summary.skipped.push({ mint: pick.mint, reason: `${pick.symbol}: ${done.skipped}` });
          else if (done) summary.flywheel.push({ mint: pick.mint, ...done, destination: "burn" });
          else summary.skipped.push({ mint: pick.mint, reason: `no SOL route to ${pick.symbol}` });
        }
      } catch (e) {
        summary.problems.push(`flywheel ${pick.symbol}: ${(e as Error).message}`);
      }
    }
  }
  summary.budgets = budgetsView(await budgets(db));
  if (summary.problems.length) throw new JobFailure(summary.problems.join("; "), summary);
  return summary;
}

/**
 * Buys a coin with at most `lamports` of SOL and burns every coin bought, in one transaction: the swap buys an exact
 * number of coins (what the budget buys at the current price, less the slippage allowance), so the burn knows what to
 * burn, and SOL the swap doesn't need goes back to the wallet. Where the coin is bought is its venue's to say
 * (`Venue.planSolBuy`): LaunchLab in the graduated pool alone, Meteora on the curve before Graduation too. Answers the
 * venue's reason when it cannot buy the coin right now, or null from a venue that only says there is no route.
 */
async function buyAndBurn(
  db: Db, cfg: Config, connection: Connection, operations: Keypair, routes: SolRoutes | null, mint: PublicKey, lamports: bigint, kind: "burn" | "flywheel",
) {
  const ops = operations.publicKey;
  const [launch] = await db.select({ pool: launches.pool, venue: launches.venue }).from(launches).where(eq(launches.mint, mint.toBase58())).limit(1);
  // Always in the coin's own market, as its venue builds the buy (`Venue.planSolBuy`).
  const swap = launch ? await venueOf(launch.venue).planSolBuy({ db, cfg, connection }, routes, { mint: mint.toBase58(), pool: launch.pool }, ops, lamports, SLIPPAGE_BPS) : null;
  if (!swap || "skipped" in swap) return swap;
  const { amount, decimals, tokenProgram, build } = swap;
  const account = getAssociatedTokenAddressSync(mint, ops, false, tokenProgram);
  const s: SolSwap = await build(ops, account);
  // A Reward Launch's coin account stays open: the buy's own Reward Tax is withheld in it, which stops it closing, and
  // it is where the Reward Engine keeps the tax it has harvested for the holders. The burn takes only what was bought.
  const taxed = (await transferFeeBps(connection, mint, tokenProgram)) > 0;
  // So does an account that already holds some of the coin (stoker-meteora #52): a Creator's share of fees collected in
  // it, revenue not swept yet, or a unit anyone sent the wallet. An account with a balance cannot be closed, so closing
  // it would fail the whole buy, run after run; the burn takes what was bought and leaves the rest where it was.
  const held = BigInt((await connection.getTokenAccountBalance(account, "confirmed").catch(() => null))?.value.amount ?? 0);
  const instructions: TransactionInstruction[] = [
    ...s.setup,
    createAssociatedTokenAccountIdempotentInstruction(ops, account, ops, mint, tokenProgram),
    ...s.swap,
    createBurnCheckedInstruction(account, mint, ops, BigInt(amount.toString()), decimals, [], tokenProgram),
    // Otherwise the wallet keeps none of the coin: the account is empty again after the burn and closes, giving its rent back.
    ...(taxed || held > 0n ? [] : [createCloseAccountInstruction(account, ops, ops, [], tokenProgram)]),
    ...s.cleanup,
  ];
  const tx = await signedTransaction(connection, operations, instructions, s.lookupTables.length ? await lookupTables(connection, s.lookupTables) : []);
  // Written down before it is sent, and on the Ledger before its row is closed (stoker-meteora #31, `./sent`).
  const recorded = await sendWritten(db, connection, tx, { purpose: kind, subject: mint.toBase58(), detail: null }, `${kind} of ${mint.toBase58()}`, () =>
    recordBurn(db, cfg, tx.signature, kind, mint, ops));
  return { signature: tx.signature, lamports: recorded.lamports.toString(), amount: recorded.amount.toString() };
}

async function lookupTables(connection: Connection, addresses: PublicKey[]) {
  const tables = await Promise.all(addresses.map((a) => connection.getAddressLookupTable(a, { commitment: "confirmed" })));
  return tables.flatMap((t) => (t.value ? [t.value] : []));
}
