// A SOL route source of this venue's own (stoker-meteora #11): DAMM v2 pools of SOL against Quote Assets, named in
// configuration. It is what a buy paid with SOL routes through on the local chain and on devnet, where there is no
// Jupiter, and it runs the same code path Jupiter's swap does on mainnet (`apps/api/src/solRoutes.ts`).
import { createAssociatedTokenAccountIdempotentInstruction, getAssociatedTokenAddressSync, TOKEN_2022_PROGRAM_ID, TOKEN_PROGRAM_ID } from "@solana/spl-token";
import type { Connection, PublicKey } from "@solana/web3.js";
import BN from "bn.js";
import { ROUTE_TOLERANCE_BPS, temporaryTokenAccount, WSOL_MINT } from "@launchpad/chain";
import { poolSwapIx, poolTakesSwaps, quotePoolSwap, type GraduatedPoolKeys } from "@launchpad/chain/meteora";
import type { Config } from "../../env";
import type { SolRoutes } from "../../solRoutes";
import { chainTime, loadGraduatedPool, type GraduatedPoolAccount } from "./chain";

const BPS = 10_000;
const leastOf = (expected: BN) => expected.muln(BPS - ROUTE_TOLERANCE_BPS).divn(BPS);

/** What a swap through one DAMM v2 pool uses: devnet's swaps on a graduated pool took 34,477 to 43,342 units (the spike), and the local validator meters half as much again. */
const ROUTE_COMPUTE_UNITS = 100_000;

/** DAMM v2's flag for a pool token's program: 0 is SPL Token, 1 Token-2022. */
const programOf = (flag: number) => (flag === 1 ? TOKEN_2022_PROGRAM_ID : TOKEN_PROGRAM_ID);

/**
 * DAMM v2 pools of SOL against Quote Assets, one per Quote Asset. The quote is the program's own arithmetic, so it is
 * exact for the moment it was read. Each pool is read once per request.
 */
export function solRoutes(connection: Connection, _cfg: Config, pools: Map<string, PublicKey>): SolRoutes {
  const loaded = new Map<string, Promise<{ keys: GraduatedPoolKeys; state: GraduatedPoolAccount; now: BN } | null>>();
  const read = async (address: PublicKey, quoteMint: PublicKey) => {
    const [state, now] = await Promise.all([loadGraduatedPool(connection, address), chainTime(connection)]);
    // A pool that is paused or not open yet is no route right now; nor is one that does not trade SOL against the asset.
    if (!state || !poolTakesSwaps(state, now)) return null;
    const mints = [state.tokenAMint, state.tokenBMint];
    if (!mints.some((m) => m.equals(WSOL_MINT)) || !mints.some((m) => m.equals(quoteMint))) return null;
    const keys: GraduatedPoolKeys = {
      pool: address, baseMint: state.tokenAMint, quoteMint: state.tokenBMint, baseTokenProgram: programOf(state.tokenAFlag), quoteTokenProgram: programOf(state.tokenBFlag),
    };
    return { keys, state, now };
  };
  const pool = (quoteMint: PublicKey) => {
    const address = pools.get(quoteMint.toBase58());
    if (!address) return null;
    if (!loaded.has(address.toBase58())) loaded.set(address.toBase58(), read(address, quoteMint));
    return loaded.get(address.toBase58())!;
  };
  return {
    source: "meteora-damm-v2",
    async swapIn(quote, lamports, taker) {
      const p = await pool(quote.mint);
      if (!p) return null;
      // The pool names its two tokens A and B; paying with B for A is what its arithmetic calls a buy.
      const side = p.keys.quoteMint.equals(WSOL_MINT) ? "buy" : "sell";
      const q = quotePoolSwap(p.state, { side, amountIn: lamports, slippageBps: 0, currentPoint: p.now });
      const minOut = leastOf(q.amountOut);
      // The pool's fee is in SOL when it is taken from what is paid in; a pool that takes it from what it pays out says none here.
      const feeInSol = q.amountIn.gt(q.fee) && side === "buy";
      return {
        source: "meteora-damm-v2",
        via: ["Meteora DAMM v2"],
        solIn: lamports,
        expectedOut: q.amountOut,
        minOut,
        fee: feeInSol ? q.fee : null,
        feeBps: feeInSol ? Math.round((Number(q.fee.toString()) * BPS) / Number(lamports.toString())) : null,
        swap: async () => {
          const source = await temporaryTokenAccount(connection, { owner: taker, mint: WSOL_MINT, tokenProgram: TOKEN_PROGRAM_ID, lamports });
          const destination = getAssociatedTokenAddressSync(quote.mint, taker, false, quote.tokenProgram);
          return {
            setup: [...source.open, createAssociatedTokenAccountIdempotentInstruction(taker, destination, taker, quote.mint, quote.tokenProgram)],
            swap: [poolSwapIx(p.keys, { trader: taker, inputTokenAccount: source.address, outputTokenAccount: destination, amountIn: lamports, minimumAmountOut: minOut })],
            cleanup: [source.close],
            lookupTables: [],
            computeUnits: ROUTE_COMPUTE_UNITS,
          };
        },
      };
    },
  };
}
