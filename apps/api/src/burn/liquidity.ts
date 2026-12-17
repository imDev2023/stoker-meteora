// Protocol-owned liquidity (#184, ADR 0006 amended): where the operator points the Burn's or the Flywheel's budget at
// `liquidity`, a run adds what the budget buys to the coin's own graduated pool instead of burning it. One transaction
// per coin, the one the Creator's liquidity rule sends (ADR 0011), as the coin's venue builds it: it buys the coin in the
// pool with about half of the SOL, deposits what it bought with the matching SOL and locks what it added for good. On
// LaunchLab that is Raydium's lock program, which opens a position of its own and mints its Fee Key to the operations
// wallet, and the Fee Collector collects the position's fees as `fee_key` revenue from its next run. On Meteora it is
// more of the coin's one locked position (ADR 0031), whose fees are the pool's own.
import { PublicKey, type Connection, type Keypair } from "@solana/web3.js";
import { eq, inArray } from "drizzle-orm";
import { signedTransaction, WSOL_MINT, type RawTransaction } from "@launchpad/chain";
import type { BudgetDestination } from "@launchpad/contract";
import { launches, ledgerEntries, platformSettings, type Db } from "@launchpad/db";
import type { Config } from "../env";
import { fetchRawTransaction, indexTransactions } from "../indexer";
import { quoteSpent } from "../fees/rules/buyback";
import { planLiquidityAdd } from "../fees/rules/liquidity";
import { isSkipped } from "../fees/rules/types";
import { venueOf } from "../venues";
import { LIQUIDITY_KIND } from "./kinds";
import { sendWritten, type AdditionDetail } from "./sent";

export { LIQUIDITY_KIND };

const WSOL = WSOL_MINT.toBase58();

/** The budgets whose destination the operator sets, and the `platform_settings` key each is kept under. */
const DESTINATION_SETTING = { burn: "burn_destination", flywheel: "flywheel_destination" } as const;
export type BuyingBudget = keyof typeof DESTINATION_SETTING;
export type Destinations = Record<BuyingBudget, BudgetDestination>;

/** Where each budget's buys go right now: `burn` unless the operator has pointed it at `liquidity`. */
export async function budgetDestinations(db: Db): Promise<Destinations> {
  const rows = await db.select().from(platformSettings).where(inArray(platformSettings.key, Object.values(DESTINATION_SETTING)));
  const of = (budget: BuyingBudget): BudgetDestination => (rows.find((r) => r.key === DESTINATION_SETTING[budget])?.value === "liquidity" ? "liquidity" : "burn");
  return { burn: of("burn"), flywheel: of("flywheel") };
}

/** Points the named budgets at their destinations; the run after the change follows it. */
export async function setBudgetDestinations(db: Db, change: Partial<Destinations>): Promise<Destinations> {
  for (const budget of Object.keys(DESTINATION_SETTING) as BuyingBudget[]) {
    const value = change[budget];
    if (!value) continue;
    await db
      .insert(platformSettings)
      .values({ key: DESTINATION_SETTING[budget], value })
      .onConflictDoUpdate({ target: platformSettings.key, set: { value, updatedAt: new Date() } });
  }
  return budgetDestinations(db);
}

export type LiquidityAdded = { signature: string; lamports: string; amount: string; position: string; feeKey: string };

/**
 * Adds at most `lamports` of SOL to the coin's own pool as locked liquidity for `budget`, in one transaction, and puts
 * it on the Ledger. A reason in words when it cannot this run: the coin has not graduated, its pool is paused or not
 * open, the budget adds nothing, or the pool is paired with another Quote Asset. That last waits for a route: the
 * route's swap and the addition, which alone takes up to 1,226 of a transaction's 1,232 bytes, do not fit one
 * transaction, and a SOL route's surplus or an addition that fails after the route landed would leave the Quote Asset
 * in the operations wallet outside every budget.
 */
export async function addLiquidity(
  db: Db, cfg: Config, connection: Connection, operations: Keypair, mint: PublicKey, lamports: bigint, budget: BuyingBudget,
): Promise<LiquidityAdded | { skipped: string }> {
  const [launch] = await db.select({ curve: launches.pool, venue: launches.venue, quoteMint: launches.quoteMint }).from(launches).where(eq(launches.mint, mint.toBase58())).limit(1);
  if (!launch) return { skipped: "not a coin launched here" };
  if (launch.quoteMint !== WSOL) return { skipped: "liquidity is added only to a pool paired with SOL; a coin paired with another Quote Asset waits" };
  const plan = await planLiquidityAdd({ db, cfg, operations, connection }, { mint: mint.toBase58(), curve: launch.curve, venue: launch.venue }, lamports);
  if (isSkipped(plan)) return plan;
  const what = `the ${budget === "burn" ? "Burn's" : "Flywheel's"} liquidity addition to ${mint.toBase58()}`;
  const tx = await signedTransaction(connection, operations, plan.instructions, plan.lookupTables ?? [], plan.signers ?? []);
  // Written down with what its settlement needs, before it is sent (stoker-meteora #31, `./sent`).
  const detail: AdditionDetail = { pool: plan.market.toBase58(), feeKey: plan.liquidity!.feeKey.toBase58(), lockedLiquidity: plan.liquidity!.lockedLiquidity.toBase58() };
  return sendWritten(db, connection, tx, { purpose: LIQUIDITY_KIND[budget], subject: mint.toBase58(), detail }, what, () =>
    recordAddition(db, cfg, tx.signature, budget, mint, detail, operations.publicKey));
}

/**
 * Records a landed addition: on the Ledger, the SOL that went into the pool (what its WSOL vault gained: the buy and
 * the half paired with it; the position's rent and the network fee are the platform's, as for a Creator's addition)
 * and the coins that went in, to the locked position; then the Fee Key, so the Fee Collector collects the position's
 * fees from its next run; then the buy as the trade of the coin it is.
 */
export async function recordAddition(db: Db, cfg: Config, signature: string, budget: BuyingBudget, mint: PublicKey, at: AdditionDetail, ops: PublicKey): Promise<LiquidityAdded> {
  const [launch] = await db.select({ venue: launches.venue }).from(launches).where(eq(launches.mint, mint.toBase58())).limit(1);
  if (!launch) throw new Error(`liquidity addition ${signature} is to ${mint.toBase58()}, which is not a coin launched here`);
  const venue = venueOf(launch.venue);
  const pool = new PublicKey(at.pool);
  const raw = await fetchRawTransaction(cfg.rpcUrl, signature);
  if (!raw) throw new Error(`liquidity addition ${signature} not found after confirmation`);
  const did = venue.decodeLiquidityAdd(cfg, raw, pool, mint);
  if (!did) throw new Error(`transaction ${signature} is not a liquidity addition to pool ${pool.toBase58()}`);
  const spent = quoteSpent(raw, ops, WSOL);
  const time = new Date((raw.blockTime ?? Math.floor(Date.now() / 1000)) * 1000);
  const entry = { signature, kind: LIQUIDITY_KIND[budget], source: ops.toBase58(), launchMint: mint.toBase58(), slot: raw.slot, blockTime: time };
  await db
    .insert(ledgerEntries)
    .values([
      { ...entry, eventIndex: 0, assetMint: WSOL, assetDecimals: 9, amount: spent.toString(), destination: pool.toBase58() },
      {
        ...entry, eventIndex: 1, assetMint: mint.toBase58(), assetDecimals: coinDecimals(raw, mint), amount: did.coinsAdded.toString(),
        destination: at.lockedLiquidity,
      },
    ])
    .onConflictDoNothing();
  // The lock put the Fee Key's NFT in the wallet's associated account of it. The Fee Collector may have found the key
  // on-chain already, so a second registration changes nothing.
  await venue.recordPosition({ db }, ops, { feeKey: at.feeKey, lockedLiquidity: at.lockedLiquidity, pool: at.pool });
  // On the chart and in the coin's history without waiting for the webhook.
  await indexTransactions(db, cfg, [raw]).catch((e) => console.error(`indexing liquidity addition ${signature} failed`, e));
  return {
    signature, lamports: spent.toString(), amount: did.coinsAdded.toString(), position: at.lockedLiquidity, feeKey: at.feeKey,
  };
}

function coinDecimals(raw: RawTransaction, mint: PublicKey) {
  const meta = raw.meta as { postTokenBalances?: { mint: string; uiTokenAmount: { decimals: number } }[] } | null;
  return meta?.postTokenBalances?.find((b) => b.mint === mint.toBase58())?.uiTokenAmount.decimals ?? 6;
}
