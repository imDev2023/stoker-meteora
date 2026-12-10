// The claim decoder, held to the spike's recorded devnet claims and the amounts its README states for them
// (`spike/meteora-dbc-devnet/README.md`): a curve's trading fees, a Graduation's surplus and a locked position's fees.
import { describe, expect, it } from "vitest";
import { decodeMeteoraClaims, type MeteoraClaim } from "../../src/meteora/revenue";
import { WSOL_MINT } from "../../src/programs";
import { DEVNET_TRANSACTIONS, type DevnetTransaction } from "../fixtures/transactions";
import { devnetTransaction } from "./helpers";

const PLATFORM = "FAvoMQT2JXoeos64VUpJEHUG1yoJqfn6gsJgADZcDJ7W";
const STANDARD = { curve: "F71frqQpm5YKNTVMbmrXTMD5KaZuKeRcQLJkFqQcAmzf", mint: "H3Z7Y6pBztGdJU251hfutUGrBx9xuMDtrYgch5reHiz2", pool: "2CCLQugrjgNKJc5EXqz1Sux2495jKvwnoVxXUBhRkgCV" };
const TAXED = { curve: "RSAR2UbzNYJ3U9YHqBU3Cr4JPUkQw14fySU9mEBPeah", mint: "Bboto3QN3GpQ2oaLxaZnWT3dtCM1pHDvsTegkPUBY924", pool: "JA3GpprMp6jpdYXo1Vuz9WDDEYTqBs64jCBFJXiJv2J1" };

const one = (name: DevnetTransaction): MeteoraClaim => {
  const claims = decodeMeteoraClaims(devnetTransaction(name));
  expect(claims, name).toHaveLength(1);
  expect(claims[0]!.signature).toBe(DEVNET_TRANSACTIONS[name]);
  return claims[0]!;
};
const read = (c: MeteoraClaim) => ({
  kind: c.kind, claimer: c.claimer.toBase58(), market: c.market.toBase58(), baseMint: c.baseMint?.toBase58() ?? null, quoteMint: c.quoteMint.toBase58(),
  base: BigInt(c.base.toString()), quote: BigInt(c.quote.toString()),
});
const WSOL = WSOL_MINT.toBase58();

describe("a claim read back from its transaction", () => {
  it("a curve's trading fees: what the fee claimer was paid of two trades' 311,177 lamports, Meteora's fifth left behind", () => {
    const c = one("standard-fee-claim");
    expect(read(c)).toEqual({ kind: "curve_fee", claimer: PLATFORM, market: STANDARD.curve, baseMint: STANDARD.mint, quoteMint: WSOL, base: 0n, quote: 248_942n });
    expect(c.position).toBeNull();
    // 80% of the two trades' fees, each trade's fifth rounded Meteora's way.
    expect(311_177n - 248_942n).toBe(62_235n);
  });

  it("a Graduation's surplus: nothing to speak of after a partial fill, which completes a curve at its target", () => {
    expect(read(one("standard-surplus"))).toEqual({ kind: "surplus", claimer: PLATFORM, market: STANDARD.curve, baseMint: null, quoteMint: WSOL, base: 0n, quote: 0n });
    expect(read(one("taxed-surplus"))).toMatchObject({ kind: "surplus", market: TAXED.curve, quote: 1n });
    expect(read(one("locked-surplus"))).toMatchObject({ kind: "surplus", quote: 0n });
  });

  it("a locked position's fees, paid in the Quote Asset alone on a standard coin's pool and on a taxed coin's", () => {
    const standard = one("standard-position-fee-claim");
    expect(read(standard)).toEqual({ kind: "position_fee", claimer: PLATFORM, market: STANDARD.pool, baseMint: STANDARD.mint, quoteMint: WSOL, base: 0n, quote: 1_698_157n });
    expect(standard.position?.toBase58()).toBe("3nCRbb6VH8Z9jarYGBPmCtYySecdSQMrtEaUAH6CTADH");
    expect(read(one("taxed-position-fee-claim"))).toEqual({ kind: "position_fee", claimer: PLATFORM, market: TAXED.pool, baseMint: TAXED.mint, quoteMint: WSOL, base: 0n, quote: 1_638_640n });
  });

  it("finds no claim in a trade, a launch or a Graduation", () => {
    for (const name of ["standard-buy", "standard-launch", "standard-migration", "standard-pool-sell"] as const) expect(decodeMeteoraClaims(devnetTransaction(name)), name).toEqual([]);
  });
});
