// The SOL route source of the local chain: Raydium CPMM pools of SOL against Quote Assets, named in configuration.
import type { Connection, PublicKey } from "@solana/web3.js";
import { getAssociatedTokenAddressSync } from "@solana/spl-token";
import BN from "bn.js";
import { cpmmSolSwapIn, loadPool, poolSwap, ROUTE_TOLERANCE_BPS, WSOL_MINT } from "@launchpad/chain";
import type { Config } from "../../env";
import type { SolRoutes } from "../../solRoutes";
import { bps } from "./rates";

const BPS = 10_000;
const leastOf = (expected: BN) => expected.muln(BPS - ROUTE_TOLERANCE_BPS).divn(BPS);

/**
 * Raydium CPMM pools of SOL against Quote Assets, one per Quote Asset, named in configuration. The route's math is the
 * program's own (`swap_base_input`), so the quote is exact. Reads each pool once per request.
 */
export function solRoutes(connection: Connection, cfg: Config, pools: Map<string, PublicKey>): SolRoutes {
  const cpmm = cfg.cpmm;
  const loaded = new Map<string, ReturnType<typeof loadPool>>();
  const pool = async (quoteMint: PublicKey) => {
    const address = pools.get(quoteMint.toBase58());
    if (!address) return null;
    if (!loaded.has(address.toBase58())) loaded.set(address.toBase58(), loadPool(connection, address));
    const p = await loaded.get(address.toBase58())!;
    // A pool that is paused or not open yet is no route right now.
    if (!p || !p.swapEnabled || p.chainTime < p.openTime) return null;
    if (!p.tokens.some((t) => t.mint.equals(WSOL_MINT)) || !p.tokens.some((t) => t.mint.equals(quoteMint))) return null;
    return p;
  };
  return {
    source: "raydium-cpmm",
    async swapIn(quote, lamports, taker) {
      const p = await pool(quote.mint);
      if (!p) return null;
      const s = poolSwap(p, WSOL_MINT, lamports);
      const minOut = leastOf(s.amountOut);
      return {
        source: "raydium-cpmm",
        via: ["Raydium CPMM"],
        solIn: lamports,
        expectedOut: s.amountOut,
        minOut,
        fee: s.tradeFee.add(s.creatorFeeOnInput ? s.creatorFee : new BN(0)),
        feeBps: bps(p.rates.trade.add(s.creatorFeeOnInput ? p.rates.creator : new BN(0))),
        swap: () =>
          cpmmSolSwapIn(connection, { cpmm, pool: p, amountIn: lamports, minAmountOut: minOut })(
            taker, getAssociatedTokenAddressSync(quote.mint, taker, false, quote.tokenProgram),
          ),
      };
    },
  };
}
