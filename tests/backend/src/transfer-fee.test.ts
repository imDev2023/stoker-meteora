// Quote Assets whose issuer withholds a Token-2022 transfer fee on every transfer (issue #29): 33 of mainnet's Quote
// Assets do, PreStocks at 3%. The local chain's TAXQ charges 1%. The Dynamic Bonding Curve takes such an asset on no
// config of a standard coin's, so no coin is paired with one: it is listed with the reason, its fee stays on show in its
// Quote Risk Labels (`labels.test.ts`), and nothing is quoted or prepared against it. Which mints can be paired at all is
// `meteora-quotes.test.ts`.
import { describe, expect, it } from "vitest";
import { TOKEN_2022_PROGRAM_ID } from "@solana/spl-token";
import { LOCAL_QUOTES } from "@launchpad/localnet";
import { env, fundedWallet, listQuotes, prepare } from "./client";

const TAXQ = LOCAL_QUOTES.TAXQ.toBase58();
const TEN = "10000000";

describe("a Quote Asset with a transfer fee", () => {
  it("is listed with its price and the reason no coin can be paired with it, and with no Graduation Target", async () => {
    const q = (await listQuotes()).find((q) => q.mint === TAXQ)!;
    expect(q).toMatchObject({ symbol: "TAXQ", decimals: 6, tokenProgram: TOKEN_2022_PROGRAM_ID.toBase58(), launchable: false, launchConfig: null, graduationTarget: null });
    // It is priced all the same: the mint is what stands in the way, not the market.
    expect(q.price).not.toBeNull();
    expect(q.reason).toMatch(/^TAXQ is a Token-2022 asset whose features Meteora has to approve/);
  });

  it("is refused in the same words when a First Buy is quoted and when a launch is prepared, with a tax or without", async () => {
    const { reason } = (await listQuotes()).find((q) => q.mint === TAXQ)!;
    const creator = (await fundedWallet(1)).publicKey.toBase58();
    const taxes: Record<string, string>[] = [{}, { rewardTax: "300" }];
    for (const tax of taxes) {
      const quoted = await fetch(`${env().apiUrl}/v1/launch-quote?${new URLSearchParams({ quoteMint: TAXQ, firstBuy: TEN, ...tax })}`);
      expect([quoted.status, await quoted.json()]).toEqual([422, { error: reason }]);
      const launched = await prepare({ creator, quoteMint: TAXQ, firstBuy: TEN, ...tax });
      expect([launched.status, await launched.json()]).toEqual([422, { error: reason }]);
    }
  });
});
