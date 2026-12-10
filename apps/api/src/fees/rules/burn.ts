// The `burn` rule (ADR 0011): a coin's Creator Earnings buy the coin in its own market, on the curve before
// Graduation and in its pool after, and burn every coin bought, in one transaction.
//
// The coins never touch the operations wallet's own account of the coin. That account is shared: it holds the Reward
// Tax harvested for a Reward Launch's holders, and a standard coin's pool fees waiting for the sweep, and a burn out of
// it that was one coin off would destroy money that is not the rule's. So the buy delivers into an account that lives
// only inside the transaction, the burn empties it and it is closed again, which the token program refuses unless it
// is empty: the transaction burns exactly what the buy delivered, or does nothing at all. That also covers the one case
// where an exact buy is not exact, a curve with fewer coins left than were asked for, which LaunchLab fills with what
// is left instead of failing.
//
// Where the coin trades and how a buy there is built is its venue's (`Venue.planExactBuy`).
import { PublicKey } from "@solana/web3.js";
import { createBurnCheckedInstruction, createHarvestWithheldTokensToMintInstruction } from "@solana/spl-token";
import BN from "bn.js";
import { temporaryTokenAccount, type RawTransaction } from "@launchpad/chain";
import { decodeBurn } from "../../burn/decode";
import { venueOf } from "../../venues";
import type { RulePot } from "../creatorShares";
import type { BuybackRow } from "./buyback";
import { isSkipped, type BuybackOutcome, type BuybackPlan, type RuleDeps, type Skipped } from "./types";

/** How much worse than priced a buy may fill before it fails and nothing is spent. */
const SLIPPAGE_BPS = 100;

/**
 * Plans one buyback and burn for the coin with at most `amount` of its Quote Asset, which the operations wallet holds
 * for it: an exact number of coins bought (what the amount buys at the current price, less the slippage allowance), so
 * the burn knows what to burn. Skipped, with the reason, when the market cannot take a buy right now.
 */
export async function planBurn({ db, cfg, operations, connection }: RuleDeps, pot: RulePot, amount: bigint): Promise<BuybackPlan | Skipped> {
  const ops = operations.publicKey;
  const mint = new PublicKey(pot.mint);
  const buy = await venueOf(pot.venue).planExactBuy({ db, cfg, connection }, { mint: pot.mint, pool: pot.curve }, ops, new BN(amount.toString()), SLIPPAGE_BPS);
  if (isSkipped(buy)) return buy;

  const account = await temporaryTokenAccount(connection, { owner: ops, mint, tokenProgram: buy.tokenProgram });
  return {
    venue: buy.venue,
    market: buy.market,
    // The buy's own limit: it fails on-chain rather than take more of the Quote Asset than the pot holds.
    budget: amount,
    instructions: [
      ...account.open,
      ...(await buy.instructions(account.address)),
      createBurnCheckedInstruction(account.address, mint, ops, BigInt(buy.coins.toString()), buy.decimals, [], buy.tokenProgram),
      // The buy's own Reward Tax is withheld in the account, which cannot close while it holds any. Harvesting moves it
      // to the mint, where the Reward Engine collects it for the holders with the tax of every other trade.
      ...(buy.taxed ? [createHarvestWithheldTokensToMintInstruction(mint, [account.address], buy.tokenProgram)] : []),
      account.close,
    ],
  };
}

/** What a landed burn did: the coins its burn instruction destroyed, which are all it bought. */
export function decodeBurnRun(raw: RawTransaction, operationsWallet: PublicKey, row: BuybackRow): BuybackOutcome {
  const burned = decodeBurn(raw, operationsWallet, new PublicKey(row.mint))?.amount ?? 0n;
  return { coins: burned, burned };
}
