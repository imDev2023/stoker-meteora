// A launch on LaunchLab: whether our curve rule on-chain admits it, what a first buy gets, and the launch transaction.
import { PublicKey, type Keypair } from "@solana/web3.js";
import BN from "bn.js";
import {
  CREATOR_LOCK, creatorLockProblem as lockProblem, curvePrice, firstBuyTakesCurve, LAUNCH_SHAPE, launchlabPdas, loadLookupTable, prepareLaunch as buildLaunch,
  quoteFirstBuy as priceFirstBuy, readCurveRules, readTransferFees, rewardTaxFee, supplyShare, type CreatorLock, type FirstBuyQuote,
} from "@launchpad/chain";
import type { TradeQuote } from "@launchpad/contract";
import type { Config } from "../../env";
import { quoteTicker } from "../../quotes/ticker";
import type { BuiltLaunch, CreatorLockChoice, FirstBuy, LaunchOptions, LaunchQuote, LaunchRequest, QuoteAssetRow, VenueContext } from "../venue";
import { bps } from "./rates";
import { bandOf, launchBlocker as blockerOf, lockCapOf } from "./rules";

/** A Creator Lock in the chain's terms: the coins it locks, raw units, of the launch shape's supply. */
const lockOf = (c: CreatorLockChoice): CreatorLock => ({ lockedAmount: supplyShare(c.bps), cliffSeconds: c.cliffSeconds, unlockSeconds: c.unlockSeconds });

/** The asset's GlobalConfig: the config every launch paired with it is made on, whatever the launch's options. */
function globalConfigOf(asset: QuoteAssetRow) {
  if (!asset.globalConfig) throw new Error(`the Quote Registry holds no GlobalConfig for ${asset.mint}: its rows are another venue's`);
  return new PublicKey(asset.globalConfig);
}

/**
 * Whether our curve rule on-chain accepts a launch against the asset at this Graduation Target, so the Creator is never
 * handed a transaction the chain will refuse, and the largest Creator Lock the rule admits.
 */
export async function launchTerms({ cfg, connection }: VenueContext, asset: QuoteAssetRow, target: bigint | null) {
  const globalConfig = globalConfigOf(asset);
  const rule = (await readCurveRules(connection, cfg.launchlab, cfg.platformConfig, [globalConfig])).get(globalConfig.toBase58());
  const blocked = blockerOf(quoteTicker(asset), target, bandOf(rule ?? null));
  // A launch carries the target it was priced at: the rule admits every target of its band. No blocker means there is one.
  return blocked ? { blocked } : { creatorLockCapBps: lockCapOf(rule ?? null), target: target! };
}

/** The same from the band the last Quote Registry refresh read back and stored. */
export function launchBlocker(asset: QuoteAssetRow) {
  const band = asset.ruleMin && asset.ruleMax ? { min: BigInt(asset.ruleMin), max: BigInt(asset.ruleMax) } : null;
  return blockerOf(quoteTicker(asset), asset.graduationTarget ? BigInt(asset.graduationTarget) : null, band);
}

/**
 * Checks a Creator Lock against our limits (ADR 0023) and the Quote Asset's cap, which is what our curve rule for it
 * admits on-chain: a lock above it would be refused by the chain.
 */
export function creatorLockProblem(_cfg: Config, quote: LaunchQuote, lock: CreatorLockChoice) {
  if (quote.creatorLockCapBps === 0) return `A coin paired with ${quote.ticker} can't have a Creator Lock. Launch without one.`;
  return lockProblem(lockOf(lock), quote.creatorLockCapBps);
}

/** A lock of this size with no cliff, unlocking over the shortest time our limits allow. */
export const shortestLock = (_cfg: Config, size: number): CreatorLockChoice => ({ bps: size, cliffSeconds: 0, unlockSeconds: CREATOR_LOCK.minSeconds });

/** LaunchLab takes any lock within the limits and the asset's cap (`CREATOR_LOCK`): it offers no steps. */
export const creatorLockSteps = () => null;

/** A first buy quote in the contract's terms: amounts as decimal strings, prices in whole units. */
function firstBuyToContract(q: FirstBuyQuote, quoteDecimals: number, quoteTransferFeeBps: number, rewardTaxBps: number): TradeQuote {
  const t = q.quote;
  return {
    venue: "curve",
    side: "buy",
    amountIn: t.amountIn.toString(),
    amountOut: t.amountOut.toString(),
    // The first buy lands with the launch as the curve's first trade, so it fills exactly as quoted.
    minAmountOut: t.amountOut.toString(),
    slippageBps: 0,
    fees: { raydium: t.fees.protocol.toString(), platform: t.fees.platform.toString(), creator: t.fees.creator.toString() },
    feeBps: { raydium: bps(q.rates.protocol), platform: bps(q.rates.platform), creator: bps(q.rates.creator) },
    transferFees: { quote: t.transferFees.quote.toString(), base: t.transferFees.base.toString() },
    transferFeeBps: { quote: quoteTransferFeeBps, base: rewardTaxBps },
    priceBefore: curvePrice(q.start, LAUNCH_SHAPE.decimals, quoteDecimals),
    priceAfter: curvePrice(t.after, LAUNCH_SHAPE.decimals, quoteDecimals),
    completesCurve: firstBuyTakesCurve(t),
    // A first buy is paid in the Quote Asset: a SOL swap would not fit the launch transaction beside it.
    route: null,
    // Nobody refers a Creator's own first buy.
    referral: null,
  };
}

/** A first buy as LaunchLab priced it: the curve's own quote rides along for the launch transaction to be built from. */
type PricedFirstBuy = FirstBuy & { priced: FirstBuyQuote };
const isPriced = (b: FirstBuy): b is PricedFirstBuy => "priced" in b;

/**
 * Prices a first buy with the transfer fees it meets: the Quote Asset's, if it carries one, paid on the way in, and
 * the coin's Reward Tax on a Reward Launch, withheld from the coins on the way out. A Creator Lock's coins come out of
 * the sale, so with one the same amount buys fewer coins.
 */
export async function quoteFirstBuy({ cfg, connection }: VenueContext, quote: LaunchQuote, amount: BN, options: Pick<LaunchOptions, "rewardTaxBps" | "lock">) {
  const transferFee = (await readTransferFees(connection, [quote.mint])).get(quote.mint.toBase58()) ?? null;
  const q = await priceFirstBuy(
    connection,
    { globalConfig: globalConfigOf(quote.asset), platformConfig: cfg.platformConfig, graduationTargetRaw: new BN(quote.graduationTarget.raw), lock: options.lock && lockOf(options.lock) },
    amount,
    { quote: transferFee, base: rewardTaxFee(options.rewardTaxBps) },
  );
  const quoteTransferFeeBps = transferFee?.bps ?? 0;
  const rewardTaxBps = options.rewardTaxBps ?? 0;
  const firstBuy: PricedFirstBuy & { quoteTransferFeeBps: number; rewardTaxBps: number } = {
    amountIn: q.quote.amountIn,
    amountOut: q.quote.amountOut,
    takesCurve: firstBuyTakesCurve(q.quote),
    quote: firstBuyToContract(q, quote.decimals, quoteTransferFeeBps, rewardTaxBps),
    priced: q,
    quoteTransferFeeBps,
    rewardTaxBps,
  };
  return firstBuy;
}

/** On LaunchLab the Quote Asset alone decides the config: its GlobalConfig, whatever the coin's tax or lock. */
export const launchConfig = (_ctx: VenueContext, quote: LaunchQuote) => Promise.resolve(globalConfigOf(quote.asset));

/** All of them: a GlobalConfig is Raydium's, one for each Quote Asset, and the fees and the shape are not in it. */
export const offeredConfigs = (_ctx: Pick<VenueContext, "db" | "cfg">, _operations: Keypair, configs: string[]) => Promise.resolve(new Set(configs));

/** The curve a draft's launch creates, derived from its mint and Quote Asset. */
export const launchAddress = (cfg: Config, draft: { mint: string; quoteMint: string }) =>
  launchlabPdas(cfg.launchlab).pool(new PublicKey(draft.mint), new PublicKey(draft.quoteMint));

/** The launch transaction, signed by the mint's key: `initialize_v2`, or `initialize_with_token_2022` for a coin with a tax. */
export async function prepareLaunch({ cfg, connection }: VenueContext, r: LaunchRequest, mintKey: Keypair): Promise<BuiltLaunch> {
  if (r.firstBuy && !isPriced(r.firstBuy)) throw new Error("a first buy on LaunchLab is one LaunchLab priced");
  return buildLaunch(
    connection,
    {
      globalConfig: r.config,
      quoteMint: r.quote.mint,
      quoteTokenProgram: r.quote.tokenProgram,
      graduationTargetRaw: new BN(r.quote.graduationTarget.raw),
      program: cfg.launchlab,
      platformConfig: cfg.platformConfig,
      creator: r.creator,
      name: r.name,
      symbol: r.symbol,
      uri: r.uri,
      firstBuy: r.firstBuy?.priced.quote ?? null,
      lookupTable: await loadLookupTable(connection, cfg.lookupTable),
      rewardTaxBps: r.options.rewardTaxBps,
      lock: r.options.lock && lockOf(r.options.lock),
    },
    mintKey,
  );
}
