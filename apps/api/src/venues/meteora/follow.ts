// What the Indexer's poll follows on Meteora (stoker-meteora #16): the registry's configs. A launch, a curve trade and a
// Graduation each name the coin's config among their accounts, whoever sent them and through whatever program, so a
// config's history is the history of every curve on it, and a coin launched on a config of ours by a call straight to
// DBC is found there like any other. A config is followed for good: one the API no longer offers still has coins.
import { eq } from "drizzle-orm";
import { launchConfigs } from "@launchpad/db";
import type { VenueContext } from "../venue";

export async function followedAccounts({ db }: Pick<VenueContext, "db">): Promise<string[]> {
  const rows = await db.select({ config: launchConfigs.config }).from(launchConfigs).where(eq(launchConfigs.venue, "meteora"));
  return rows.map((r) => r.config);
}
