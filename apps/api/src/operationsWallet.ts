// The Operations Wallet's balance (stoker-meteora #39). The wallet pays the network fee of every transaction a job
// sends and, on Meteora, the rent of every Launch Config it makes and of every pool it graduates (ADR 0031). Until
// this watch a short wallet showed only as a job that failed; now it is an alert of its own while there is still SOL
// to work with: raised once the balance is under the floor (`OPERATIONS_FLOOR_LAMPORTS`), and resolved by the run
// that finds it at or above the floor again.
import { Connection, type PublicKey } from "@solana/web3.js";
import { and, eq, isNull, sql } from "drizzle-orm";
import { operatorAlerts, type Db } from "@launchpad/db";
import type { Config } from "./env";

/** The alert's subject: the one Operations Wallet of this API, whose address the message carries, so a new key takes the same alert over. */
const SUBJECT = "solana";

export type OperationsWalletWatch = { wallet: string; lamports: string; floorLamports: string; low: boolean };

const sol = (lamports: bigint) => `${lamports / 1_000_000_000n}.${String(lamports % 1_000_000_000n).padStart(9, "0")} SOL`;

/**
 * Reads what the Operations Wallet holds and keeps its one alert in step: open, with the message current, while the
 * balance is under the floor; resolved once it is not. It follows `keeper_low`'s model: while open neither `raised_at`
 * nor `notified_at` moves, so it is posted once, and a wallet that runs short again after a resolution raises it anew.
 */
export async function watchOperationsWallet(db: Db, cfg: Config, wallet: PublicKey, connection = new Connection(cfg.rpcUrl, "confirmed")): Promise<OperationsWalletWatch> {
  const lamports = BigInt(await connection.getBalance(wallet, "confirmed"));
  const floor = cfg.operationsFloorLamports;
  const low = lamports < floor;
  const alert = and(eq(operatorAlerts.kind, "operations_low"), eq(operatorAlerts.subject, SUBJECT));
  if (!low) {
    await db.update(operatorAlerts).set({ resolvedAt: sql`now()` }).where(and(alert, isNull(operatorAlerts.resolvedAt)));
  } else {
    const message =
      `The Operations Wallet ${wallet.toBase58()} holds ${sol(lamports)}, under its floor of ${sol(floor)}: ` +
      "it pays for every Graduation and every job's transactions, which fail once it runs out. Send it SOL.";
    await db
      .insert(operatorAlerts)
      .values({ kind: "operations_low", subject: SUBJECT, message })
      .onConflictDoUpdate({
        target: [operatorAlerts.kind, operatorAlerts.subject],
        set: {
          message,
          raisedAt: sql`case when ${operatorAlerts.resolvedAt} is null then ${operatorAlerts.raisedAt} else now() end`,
          notifiedAt: sql`case when ${operatorAlerts.resolvedAt} is null then ${operatorAlerts.notifiedAt} else null end`,
          resolvedAt: null,
        },
      });
  }
  return { wallet: wallet.toBase58(), lamports: lamports.toString(), floorLamports: floor.toString(), low };
}
