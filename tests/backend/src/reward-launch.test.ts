// What a Reward Launch (#16) fixes at its launch beside its tax: the Payout Asset, which a retry keeps, a Quote Asset
// other than SOL, and a first buy that allows for the tax; and the rates there are, which are the only ones. That every
// rate is withheld on every trade and that nobody can ever change it is `meteora-reward.test.ts`'s.
import { describe, expect, it } from "vitest";
import { PublicKey } from "@solana/web3.js";
import { TOKEN_2022_PROGRAM_ID, getAssociatedTokenAddressSync } from "@solana/spl-token";
import { LaunchSummary, PreparedLaunch } from "@launchpad/contract";
import { LOCAL_QUOTES, mintLocalQuote } from "@launchpad/localnet";
import { connection, deliverWebhook, env, fundedWallet, getLaunch, prepare, signAndSend, tokenBalance } from "./client";

const rewardTaxOf = async (mint: string) => LaunchSummary.parse((await getLaunch(mint)).launch).rewardTax;

describe("a Reward Launch", () => {
  it("fixes the Payout Asset at launch: prepared, kept by a retry, shown on the Launch, and never for a standard coin", async () => {
    const creator = await fundedWallet(10);
    // The payout asset is a Reward Launch's choice alone.
    const standard = await prepare({ creator: creator.publicKey.toBase58(), rewardPayout: "quote" });
    expect(standard.status).toBe(400);
    expect(await standard.text()).toMatch(/only for a Reward Launch/);

    const res = await prepare({ creator: creator.publicKey.toBase58(), rewardTax: "300", rewardPayout: "quote", symbol: "RWQ" });
    expect(res.status, await res.clone().text()).toBe(200);
    const prepared = PreparedLaunch.parse(await res.json());
    expect(prepared.rewardTax).toEqual({ bps: 300, payout: "quote", burnBps: 0, liquidityBps: 0 });
    // A retry rebuilds the same launch with the same choice; nothing about it can be sent again differently.
    const again = PreparedLaunch.parse(await (await fetch(`${env().apiUrl}/v1/launches/${prepared.mint}/prepare`, { method: "POST" })).json());
    expect(again.mint).toBe(prepared.mint);
    expect(again.rewardTax).toEqual({ bps: 300, payout: "quote", burnBps: 0, liquidityBps: 0 });
    await deliverWebhook([await signAndSend(again, creator)]);
    expect(await rewardTaxOf(prepared.mint)).toEqual({ bps: 300, payout: "quote", burnBps: 0, liquidityBps: 0, locked: null });

    // Left out, a Reward Launch pays in the coin.
    const other = await fundedWallet(10);
    const coin = PreparedLaunch.parse(await (await prepare({ creator: other.publicKey.toBase58(), rewardTax: "100", symbol: "RWC" })).json());
    expect(coin.rewardTax).toEqual({ bps: 100, payout: "coin", burnBps: 0, liquidityBps: 0 });
    await deliverWebhook([await signAndSend(coin, other)]);
    expect(await rewardTaxOf(coin.mint)).toEqual({ bps: 100, payout: "coin", burnBps: 0, liquidityBps: 0, locked: null });
  });

  it("works on a Quote Asset other than SOL, with a first buy that allows for the tax", async () => {
    const creator = await fundedWallet();
    await mintLocalQuote(connection(), LOCAL_QUOTES.USDC, creator.publicKey, 50_000_000n);
    const res = await prepare({ creator: creator.publicKey.toBase58(), rewardTax: "500", quoteMint: LOCAL_QUOTES.USDC.toBase58(), firstBuy: "10000000" });
    expect(res.status, await res.clone().text()).toBe(200);
    const prepared = PreparedLaunch.parse(await res.json());
    expect(prepared.firstBuy!.transferFeeBps).toEqual({ quote: 0, base: 500 });
    await signAndSend(prepared, creator);
    // A Reward Launch's coin is a Token-2022 mint, so its accounts live under that program.
    const account = getAssociatedTokenAddressSync(new PublicKey(prepared.mint), creator.publicKey, false, TOKEN_2022_PROGRAM_ID);
    expect(await tokenBalance(account)).toBe(BigInt(prepared.firstBuy!.amountOut));
  });

  it("refuses a tax at any other rate", async () => {
    const creator = await fundedWallet();
    for (const rewardTax of ["250", "600", "abc"]) {
      const res = await prepare({ creator: creator.publicKey.toBase58(), rewardTax });
      expect(res.status, rewardTax).toBe(400);
    }
  });
});
