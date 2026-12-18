import type { LaunchSummary, LaunchTrust } from "@launchpad/contract";
import { formatSupplyShare } from "./format";

/** The tax a coin withholds on every transfer, in basis points: a Reward Launch's Reward Tax or a Liquidity Launch's own; 0 for any other coin. */
export const coinTaxBps = (launch: Pick<LaunchSummary, "rewardTax" | "liquidityTax">) => launch.rewardTax?.bps ?? launch.liquidityTax?.bps ?? 0;

/**
 * What reaches a wallet of `amount` raw coins sent to it, after the coin's tax. Token-2022 withholds the rate rounded up
 * to a whole unit, and a coin launched here sets no cap on it (`withheldFee` and `rewardTaxFee` in
 * `@launchpad/chain`, which the web never imports, ADR 0003).
 */
export function afterCoinTax(amount: bigint, taxBps: number) {
  if (taxBps === 0 || amount === 0n) return amount;
  return amount - (amount * BigInt(taxBps) + 9_999n) / 10_000n;
}

/**
 * The Creator's First Buy as a share of the supply, or null when the launch had none: the share that reached the wallet,
 * which is what the trust figures carry and what the launch summary promised ("You get ..."), in its own format (#221).
 */
export function firstBuyShare(trust: LaunchTrust) {
  const { firstBuy } = trust.creator;
  return firstBuy ? formatSupplyShare(BigInt(firstBuy.amount), BigInt(trust.supply)) : null;
}
