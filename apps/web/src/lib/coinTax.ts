import type { LaunchTrust } from "@launchpad/contract";
import { formatSupplyShare } from "./format";

/**
 * The Creator's First Buy as a share of the supply, or null when the launch had none: the share that reached the wallet,
 * which is what the trust figures carry and what the launch summary promised ("You get ..."), in its own format (#221).
 */
export function firstBuyShare(trust: LaunchTrust) {
  const { firstBuy } = trust.creator;
  return firstBuy ? formatSupplyShare(BigInt(firstBuy.amount), BigInt(trust.supply)) : null;
}
