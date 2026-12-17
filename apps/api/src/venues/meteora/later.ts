// What is not built on Meteora yet, each answered as the interface asks: a job
// is told, in words its summary shows, that there is nothing it can do for the coin now, and never fails on one. A
// trader's own path (launch, trade, Graduation, the Indexer) is in the files beside this one. Each answer names the
// slice of ADR 0031 that replaces it; the slice deletes its lines here.
import type { SolBuy } from "../venue";

/** The Burn's and the Flywheel's slice. */
export const planSolBuy = (): Promise<SolBuy | null> => Promise.resolve(null);
