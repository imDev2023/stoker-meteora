// A launch on Meteora: whether a pairing can launch, what a First Buy gets on a curve that does not exist yet, the
// config the launch is made on, and the launch transaction. The curve is a DBC pool on a config of ours (ADR 0031).
import { ComputeBudgetProgram, PACKET_DATA_SIZE, PublicKey, TransactionMessage, VersionedTransaction, type Keypair } from "@solana/web3.js";
import { TOKEN_2022_PROGRAM_ID, TOKEN_PROGRAM_ID } from "@solana/spl-token";
import BN from "bn.js";
import { HTTPException } from "hono/http-exception";
import { LAUNCH_SHAPE, loadLookupTable, tradeAccounts, TransactionTooLargeError, WSOL_MINT } from "@launchpad/chain";
import { curveFeeBps, launchInstructions, meteoraPdas, quoteFirstBuy as priceFirstBuy, sqrtPriceToPrice, type CurveQuote, type LaunchKeys } from "@launchpad/chain/meteora";
import type { Config } from "../../env";
import { quoteTicker } from "../../quotes/ticker";
import type { BuiltLaunch, FirstBuy, LaunchOptions, LaunchQuote, LaunchRequest, QuoteAssetRow, VenueContext } from "../venue";
import { chainTime } from "./chain";
import { builtConfig, configDay, configOptions, ensureConfig } from "./configs";
import { CREATOR_LOCK_CAP_BPS } from "./creatorLock";

const WSOL = WSOL_MINT.toBase58();

/**
 * Why a Quote Asset cannot be launched against here, in words for the Creator; null when it can. This slice pairs new
 * coins with SOL alone: the config registry's slice opens every asset the Quote Registry prices (ADR 0031).
 */
function blocker(asset: QuoteAssetRow, target: bigint | null): string | null {
  const ticker = quoteTicker(asset);
  if (asset.mint !== WSOL) return `New coins can't be paired with ${ticker} yet. Pair with SOL.`;
  if (target === null || target <= 0n) return `No reliable price for ${ticker} yet, so its Graduation Target can't be set.`;
  return null;
}

/**
 * Whether a coin can launch against the asset at this Graduation Target. Nothing on chain needs asking: a config is
 * made for exactly the target the launch carries, so no rule can have drifted from it. A Creator Lock is the config's
 * too, so every asset a coin can launch against admits the largest step.
 */
export function launchTerms(_ctx: VenueContext, asset: QuoteAssetRow, target: bigint | null) {
  const blocked = blocker(asset, target);
  return Promise.resolve(blocked ? { blocked } : { creatorLockCapBps: CREATOR_LOCK_CAP_BPS });
}

/** The same from the registry's row alone. */
export const launchBlocker = (asset: QuoteAssetRow) => blocker(asset, asset.graduationTarget ? BigInt(asset.graduationTarget) : null);

/** A First Buy as this venue priced it: the curve's own quote rides along for the launch transaction to be built from. */
type PricedFirstBuy = FirstBuy & { priced: CurveQuote };
const isPriced = (b: FirstBuy): b is PricedFirstBuy => "priced" in b;

/**
 * Prices a First Buy on the curve the launch will create. The config need not exist: a config of ours is made on first
 * use, and its curve follows from the Graduation Target and the launch options alone, so the quote is worked out from
 * what the config will be (`buildConfig`). It is exact: the buy is the curve's first trade, in the launch's own
 * transaction, at a flat fee that no clock moves. A Creator Lock's coins come out of the sale, so with one the same
 * amount buys fewer coins.
 */
export async function quoteFirstBuy({ cfg, connection }: VenueContext, quote: LaunchQuote, amount: BN, options: Pick<LaunchOptions, "rewardTaxBps" | "lock">) {
  const built = builtConfig({ target: BigInt(quote.graduationTarget.raw), options: configOptions(cfg, options), ...configDay(cfg) });
  const q = priceFirstBuy(built, { amountIn: amount, slippageBps: 0, currentPoint: await chainTime(connection) }, quote.tokenProgram);
  const fee = curveFeeBps(built.params.poolFees.baseFee.cliffFeeNumerator);
  const rewardTaxBps = built.transferFee?.transferFeeBasisPoints ?? 0;
  const start = sqrtPriceToPrice(built.params.sqrtStartPrice, LAUNCH_SHAPE.decimals, quote.decimals);
  const firstBuy: PricedFirstBuy & { quoteTransferFeeBps: number; rewardTaxBps: number } = {
    amountIn: q.amountIn,
    amountOut: q.amountOut,
    takesCurve: q.completes,
    quote: {
      venue: "curve",
      side: "buy",
      amountIn: q.amountIn.toString(),
      amountOut: q.amountOut.toString(),
      // The First Buy lands with the launch as the curve's first trade, so it fills exactly as quoted.
      minAmountOut: q.amountOut.toString(),
      slippageBps: 0,
      // Under the contract's names of today: `raydium` is the venue's own part of the fee, Meteora's here.
      fees: { raydium: q.fees.protocol.toString(), platform: q.fees.trading.toString(), creator: "0" },
      feeBps: { raydium: fee.venue, platform: fee.platform, creator: 0 },
      transferFees: { quote: q.transferFees.in.toString(), base: q.transferFees.out.toString() },
      transferFeeBps: { quote: 0, base: rewardTaxBps },
      priceBefore: start,
      priceAfter: sqrtPriceToPrice(q.nextSqrtPrice, LAUNCH_SHAPE.decimals, quote.decimals),
      completesCurve: q.completes,
      // A First Buy is paid in the Quote Asset, and nobody refers a Creator's own First Buy.
      route: null,
      referral: null,
    },
    priced: q,
    quoteTransferFeeBps: 0,
    rewardTaxBps,
  };
  return firstBuy;
}

/**
 * The config a launch with these choices is made on: the registry's, made now if this is the first launch to ask for it.
 * A Reward Launch's tax is harvested and paid by the Reward Engine as on any venue (stoker-meteora #14). A Stoke Launch
 * is refused until the slice that adds a tax to a coin's one locked position on DAMM v2 (ADR 0031): its config would be
 * the same one, but its whole tax would wait with nothing to add it, so the launch type is not offered before then.
 */
export function launchConfig(ctx: VenueContext, quote: LaunchQuote, options: LaunchOptions, operations: Keypair): Promise<PublicKey> {
  if (options.rewardTaxBps && options.taxKind === "liquidity")
    throw new HTTPException(422, { message: "Stoke Launches aren't open for new coins yet. Launch a Reward Launch or a standard coin." });
  return ensureConfig(ctx, operations, { quoteMint: quote.mint, target: BigInt(quote.graduationTarget.raw), options: configOptions(ctx.cfg, options), ...configDay(ctx.cfg) });
}

/** The curve a draft's launch creates: DBC derives it from the config, the coin and the Quote Asset. */
export const launchAddress = (_cfg: Config, draft: { mint: string; quoteMint: string; config: string }) =>
  meteoraPdas.dbc.pool(new PublicKey(draft.config), new PublicKey(draft.mint), new PublicKey(draft.quoteMint));

/**
 * Compute-unit limits. Devnet used 98,141 to 113,276 units for a launch and 65,017 for a curve buy (the spike), and the
 * Mac's local validator meters half as much again; a launch derives five addresses on chain, 1,500 units a try, so the
 * limits leave room for well over forty more tries each (`docs/agents/traps/chain.md`). No transaction of ours sets a
 * price, so the room costs nothing.
 */
const LAUNCH_COMPUTE_UNITS = 400_000;
const FIRST_BUY_COMPUTE_UNITS = 200_000;

/**
 * The launch transaction, signed by the mint's key: DBC creates the coin with its whole supply in the curve's vault and
 * gives up the mint authority, and a First Buy follows it in the same transaction, so no trade can come between them.
 * The Creator pays and is the only other signer.
 */
export async function prepareLaunch({ cfg, connection }: VenueContext, r: LaunchRequest, mintKey: Keypair): Promise<BuiltLaunch> {
  if (r.firstBuy && !isPriced(r.firstBuy)) throw new Error("a First Buy on Meteora is one Meteora priced");
  const firstBuy = r.firstBuy;
  if (firstBuy?.takesCurve) throw new Error("a First Buy must leave coins on the curve");
  const token2022 = Boolean(configOptions(cfg, r.options).taxBps);
  const keys: LaunchKeys = {
    config: r.config, creator: r.creator, payer: r.creator, baseMint: mintKey.publicKey, quoteMint: r.quote.mint, quoteTokenProgram: r.quote.tokenProgram, token2022,
  };
  const coin = { name: r.name, symbol: r.symbol, uri: r.uri };
  const instructions = [ComputeBudgetProgram.setComputeUnitLimit({ units: LAUNCH_COMPUTE_UNITS + (firstBuy ? FIRST_BUY_COMPUTE_UNITS : 0) })];
  if (firstBuy) {
    // SOL goes through a wrapped-SOL account that lives inside the transaction; the coin's account can only be opened
    // once the launch has made the mint, which is the order `launchInstructions` keeps.
    const accounts = await tradeAccounts(connection, {
      trader: r.creator, baseMint: mintKey.publicKey, baseTokenProgram: token2022 ? TOKEN_2022_PROGRAM_ID : TOKEN_PROGRAM_ID, quoteMint: r.quote.mint,
      quoteTokenProgram: r.quote.tokenProgram, side: "buy", amountIn: firstBuy.amountIn,
    });
    instructions.push(
      ...launchInstructions(keys, coin, {
        accounts: accounts.setup,
        // Exact: the First Buy is the curve's first trade, so it gets what it was quoted or the launch fails whole.
        swap: { trader: r.creator, inputTokenAccount: accounts.quote, outputTokenAccount: accounts.base, amountIn: firstBuy.amountIn, minimumAmountOut: firstBuy.amountOut },
      }),
      ...accounts.cleanup,
    );
  } else {
    instructions.push(...launchInstructions(keys, coin));
  }
  const [{ blockhash, lastValidBlockHeight }, table] = await Promise.all([connection.getLatestBlockhash("confirmed"), loadLookupTable(connection, cfg.lookupTable)]);
  // Through the Platform Lookup Table, which holds the programs and mints every launch names; whatever of this launch's
  // accounts it holds costs a byte each, not thirty-two.
  const message = new TransactionMessage({ payerKey: r.creator, recentBlockhash: blockhash, instructions }).compileToV0Message([table]);
  const tx = new VersionedTransaction(message);
  tx.sign([mintKey]);
  let bytes: Uint8Array;
  try {
    bytes = tx.serialize();
  } catch {
    throw new TransactionTooLargeError(null);
  }
  if (bytes.length > PACKET_DATA_SIZE) throw new TransactionTooLargeError(bytes.length);
  return {
    transaction: Buffer.from(bytes).toString("base64"),
    mint: mintKey.publicKey,
    pool: meteoraPdas.dbc.pool(r.config, mintKey.publicKey, r.quote.mint),
    lastValidBlockHeight,
  };
}
