import { z } from "zod";

/**
 * The venues a Solana coin can launch on: where its curve lives, and the pool it graduates into. Every coin so far
 * launched on `launchlab`, Raydium LaunchLab graduating into a Raydium CPMM pool. A Launch keeps the venue it launched
 * on for good, and the API reaches the chain for it through that venue (`docs/features/venue-seam.md`).
 * Not to be confused with `TradeVenue`, which says whether a trade ran on the coin's curve or in its pool.
 */
export const LAUNCH_VENUES = ["launchlab"] as const;
export const LaunchVenue = z.enum(LAUNCH_VENUES);
export type LaunchVenue = z.infer<typeof LaunchVenue>;
