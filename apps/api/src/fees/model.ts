// The fee model as the read API states it (`feeModel` on `GET /v1/platform`): what a trader pays where a coin trades, who
// gets which part, and what the venue keeps beside its part of each trade. The venue reads it from the chain
// (`Venue.feeModel`); this module keeps it in the database as last read, so every page shows it without an RPC call.
// Nothing here is a rate of its own. `docs/features/fee-model.md` is the record.
import { Connection, type Keypair } from "@solana/web3.js";
import { and, eq, isNull, lte } from "drizzle-orm";
import { FeeModel } from "@launchpad/contract";
import { feeAnnouncements, platformSettings, type Db } from "@launchpad/db";
import type { Config } from "../env";
import { newLaunchVenue } from "../venues";

const SETTING = "fee_model";

/** Reads the fee model from the chain and keeps it; the Quote Registry refresh does this every run. */
export async function refreshFeeModel(db: Db, cfg: Config, connection: Connection, operations: Keypair): Promise<FeeModel> {
  const model = await newLaunchVenue.feeModel({ db, cfg, connection }, operations);
  const value = JSON.stringify(model);
  const now = new Date();
  await db.insert(platformSettings).values({ key: SETTING, value }).onConflictDoUpdate({ target: platformSettings.key, set: { value, updatedAt: now } });
  // An announced change whose time has come and whose fees these are has been made, whatever the fees are later.
  await db
    .update(feeAnnouncements)
    .set({ inForceAt: now })
    .where(and(
      isNull(feeAnnouncements.inForceAt), lte(feeAnnouncements.effectiveAt, now),
      eq(feeAnnouncements.curveBps, model.curve.traderBps), eq(feeAnnouncements.poolBps, model.pool.traderBps),
    ));
  return model;
}

/** The fee model as last read from the chain; the chain is asked only when no refresh has kept one yet. */
export async function feeModel(db: Db, cfg: Config, operations: () => Keypair): Promise<FeeModel> {
  const [row] = await db.select({ value: platformSettings.value }).from(platformSettings).where(eq(platformSettings.key, SETTING)).limit(1);
  const kept = row && FeeModel.safeParse(JSON.parse(row.value));
  return kept?.success ? kept.data : refreshFeeModel(db, cfg, new Connection(cfg.rpcUrl, "confirmed"), operations());
}
