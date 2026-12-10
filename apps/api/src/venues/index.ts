// Which venue a coin is reached through. A Launch records the venue it launched on (`launches.venue`), fixed for good;
// new launches use the one the deployment's `LAUNCH_VENUE` setting names (`cfg.launchVenue`). A second venue is one
// more entry in `VENUES`, one more name in the contract's `LAUNCH_VENUES`, and nothing else here.
import { eq } from "drizzle-orm";
import { LAUNCH_VENUES, type LaunchVenue } from "@launchpad/contract";
import { launches, type Db } from "@launchpad/db";
import { launchlab } from "./launchlab";
import { meteora } from "./meteora";
import type { Venue } from "./venue";

export type * from "./venue";

const VENUES: Record<LaunchVenue, Venue> = { launchlab, meteora };

/** Every venue, in the contract's order: what a job that reads the whole chain goes through (the Indexer, the Fee Collector, the Quote Registry). */
export const allVenues = (): Venue[] => LAUNCH_VENUES.map((name) => VENUES[name]);

/** The venue a Launch's row names. A Solana coin always has one (`launches_venue`), so anything else is a row from an EVM chain, asked of the wrong code. */
export function venueOf(name: LaunchVenue | null): Venue {
  if (name === null || !(name in VENUES)) throw new Error(`no Solana venue is called ${String(name)}: an EVM coin is reached through its chain's own modules`);
  return VENUES[name];
}

/** The venue new launches are prepared on: the deployment's `LAUNCH_VENUE`. */
export const newLaunchVenue = (cfg: { launchVenue: LaunchVenue }): Venue => VENUES[cfg.launchVenue];

/** The venue named in a setting, or null when no venue has that name. */
export const venueNamed = (name: string): Venue | null => ((LAUNCH_VENUES as readonly string[]).includes(name) ? VENUES[name as LaunchVenue] : null);

/** The venue of a coin known only by its mint, for a job that settles an earlier run's transaction: read from the Launch. */
export async function venueOfCoin(db: Db, mint: string): Promise<Venue> {
  const [launch] = await db.select({ venue: launches.venue }).from(launches).where(eq(launches.mint, mint)).limit(1);
  if (!launch) throw new Error(`no coin ${mint} was launched here`);
  return venueOf(launch.venue);
}
