import type { LaunchSummary, LaunchTrust } from "@launchpad/contract";
import { formatSupplyShare } from "./format";
import { venueOf } from "./venue";

/** The tax a coin withholds on every transfer, in basis points: a Reward Launch's Reward Tax or a Liquidity Launch's own; 0 for any other coin. */
export const coinTaxBps = (launch: Pick<LaunchSummary, "rewardTax" | "liquidityTax">) => launch.rewardTax?.bps ?? launch.liquidityTax?.bps ?? 0;

/**
 * The tax still to take off a coin amount the Indexer stored for a curve trade, to say what reached the wallet: the
 * coin's own where its venue's amounts are the curve's (LaunchLab), nothing where they are the wallet's already
 * (Meteora, whose First Buy read 2.64% of the supply for a promised 2.78% while the tax was taken off twice, #18).
 */
export const indexedTaxBps = (launch: Pick<LaunchSummary, "rewardTax" | "liquidityTax" | "venue">) => (venueOf(launch).curveAmounts === "wallet" ? 0 : coinTaxBps(launch));

/**
 * What reaches a wallet of `amount` raw coins sent to it, after the coin's tax. Token-2022 withholds the rate rounded up
 * to a whole unit, and a coin launched here sets no cap on it (`withheldFee` and `REWARD_TAX_MAXIMUM_FEE` in
 * `@launchpad/chain`, which the web never imports, ADR 0003).
 */
export function afterCoinTax(amount: bigint, taxBps: number) {
  if (taxBps === 0 || amount === 0n) return amount;
  return amount - (amount * BigInt(taxBps) + 9_999n) / 10_000n;
}

/**
 * The Creator's First Buy as a share of the supply, or null when the launch had none. On a venue whose trust figures
 * carry the curve's amount, a coin with a tax delivered less than it to the Creator's wallet: the launch summary
 * promised the wallet's share ("You get ..."), so the coin's page repeats that one, in the summary's own format (#221).
 * `taxBps` is what is still to come off the figure (`indexedTaxBps`).
 */
export function firstBuyShare(trust: LaunchTrust, taxBps: number) {
  const { firstBuy } = trust.creator;
  return firstBuy ? formatSupplyShare(afterCoinTax(BigInt(firstBuy.amount), taxBps), BigInt(trust.supply)) : null;
}
