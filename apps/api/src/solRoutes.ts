import type { PublicKey } from "@solana/web3.js";
import type BN from "bn.js";
import { jupiterSwapIn, type SolSwap } from "@launchpad/chain";
import type { SolRouteSource } from "@launchpad/contract";

/**
 * Where a buy paid with SOL gets its Quote Asset. Like pricing (./quotes/pricing), the source is pluggable: Jupiter on
 * mainnet, and on the local chain a venue's own pools of SOL against the Quote Asset that we name in configuration
 * (`Venue.solRoutes`; LaunchLab's are Raydium CPMM pools, ./venues/launchlab/solRoute).
 * Every source swaps an exact amount of SOL and promises the least it will deliver, `ROUTE_TOLERANCE_BPS` under what
 * the current price gives, into the taker's own account for the Quote Asset. Jupiter's Swap API offers nothing else
 * (v2 has no exact-out), so the local source works the same way and the tests run what mainnet runs.
 */

/** Swapping exactly `solIn` lamports into a Quote Asset for one taker, as a source would do it right now. */
export type SolRoutePlan = {
  source: SolRouteSource;
  via: string[];
  solIn: BN;
  /** Quote Asset the swap delivers at the current price. */
  expectedOut: BN;
  /** The least it may deliver; under this the swap fails. */
  minOut: BN;
  /** The swap's fees in lamports and their rate in bps, when the source says. */
  fee: BN | null;
  feeBps: number | null;
  /** The swap's instructions, delivering into the taker's associated token account for the Quote Asset. */
  swap: () => Promise<SolSwap>;
};

export interface SolRoutes {
  source: SolRouteSource;
  /** How to swap `lamports` of SOL into the Quote Asset for `taker`; null when there is no route to it. */
  swapIn(quote: { mint: PublicKey; tokenProgram: PublicKey }, lamports: BN, taker: PublicKey): Promise<SolRoutePlan | null>;
}

/**
 * Jupiter's Swap API v2 (`jupiterSwapIn` in `packages/chain`). Unproven on the local chain, which has no Jupiter:
 * `tools/mainnet/jupiter-route.ts` simulates its swap on mainnet, and the local tests exercise a venue's own pools
 * through the same code.
 */
export function jupiterSolRoutes(apiKey: string | undefined, apiUrl?: string): SolRoutes {
  return {
    source: "jupiter",
    async swapIn(quote, lamports, taker) {
      const j = await jupiterSwapIn({ apiKey, apiUrl }, quote.mint, lamports, taker);
      return j && { source: "jupiter", via: j.via, solIn: j.solIn, expectedOut: j.expectedOut, minOut: j.minOut, fee: null, feeBps: null, swap: () => Promise.resolve(j.swap) };
    },
  };
}
