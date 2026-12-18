// The venue seam (stoker-meteora #21, ADR 0031): the one interface through which the API reaches the chain for a
// Solana coin. A venue is where a coin's curve lives and the pool it graduates into; a Launch records the venue it
// launched on (`launches.venue`), and every endpoint and job asks `venueOf` (./index) for that venue instead of calling
// a DEX's modules of `packages/chain` itself. There are two: LaunchLab (./launchlab) and Meteora (./meteora, ADR 0031).
//
// The interface speaks the product's words (`CONTEXT.md`) and the contract's types, never a DEX's: an address, a raw
// amount, a price in whole Quote Asset units per whole coin, a fee in basis points, a reason in words. What only one DEX
// has (a GlobalConfig, a curve rule, a Fee Key's NFT) stays behind its implementation. `pnpm lint` holds the boundary:
// outside a venue's own folder, a file of `apps/api` may import only the venue-neutral names of `@launchpad/chain`
// (`eslint.config.js`). The feature record is `docs/features/venue-seam.md`.
import type { AddressLookupTableAccount, Connection, Keypair, PublicKey, TransactionInstruction } from "@solana/web3.js";
import type BN from "bn.js";
import type { CreatorLock, PreparedTrade, RawTransaction, SolSwap } from "@launchpad/chain";
import type {
  CurveStatus, GraduationTarget, HolderKind, LaunchVenue, Referral, RewardTaxBps, SolRouteSource, TaxKind, TradeQuote, TradeSide, TradeVenue,
} from "@launchpad/contract";
import type { Db, quoteAssets } from "@launchpad/db";
import type { Config } from "../env";
import type { QuoteMarket } from "../quotes/pricing";
import type { SolRoutes } from "../solRoutes";

/** What every call to a venue is handed: the database, the deployment's settings and a connection to the chain. */
export type VenueContext = { db: Db; cfg: Config; connection: Connection };

/** A coin as a venue finds it: its mint, and the address it has traded at since launch (`launches.pool`, its curve). */
export type CoinRef = { mint: string; pool: string };

/** Something a job could not do for a coin right now, and why, in words an operator reads in the job's summary. */
export type Skipped = { skipped: string };

// ---------------------------------------------------------------------------------------------------------------------
// Prepare a launch
// ---------------------------------------------------------------------------------------------------------------------

/** A Quote Asset a launch pairs with, at the Graduation Target the launch will carry, with the largest Creator Lock the venue admits for it now. */
export type LaunchQuote = {
  /** The Quote Registry's row for the asset, as it stood when the launch was priced. */
  asset: QuoteAssetRow;
  mint: PublicKey; tokenProgram: PublicKey; decimals: number; ticker: string; graduationTarget: GraduationTarget;
  /** In basis points of the supply; 0 when a coin paired with this asset can have no Creator Lock. */
  creatorLockCapBps: number;
};

/** A Creator Lock as the Creator asks for it: its size in basis points of the supply and its schedule in seconds. */
export type CreatorLockChoice = { bps: number; cliffSeconds: number; unlockSeconds: number };

/**
 * The Creator Locks a venue offers as steps and nothing between: the sizes in basis points of the supply (`lockBps`) and
 * how long after the curve sells out a lock is released, in seconds (`lockCliffSeconds`). A launch names one of each.
 */
export type CreatorLockSteps = { sizesBps: number[]; cliffSeconds: number[] };

/** The Creator's choices that shape the coin on-chain: its tax and what the tax is for, and its Creator Lock. */
export type LaunchOptions = { rewardTaxBps: RewardTaxBps | null; taxKind: TaxKind | null; lock: CreatorLockChoice | null };

/**
 * A first buy priced for a launch that does not exist yet: what the Creator pays and gets, raw units, and the same as
 * the contract answers it. The venue that priced it builds the launch from it; it keeps its own pricing inside.
 */
export type FirstBuy = {
  amountIn: BN;
  amountOut: BN;
  /** Whether the buy would take every coin on the curve, which a first buy never may. */
  takesCurve: boolean;
  quote: TradeQuote;
};

/** What a launch transaction is built from. */
export type LaunchRequest = {
  quote: LaunchQuote;
  /** The on-chain config the draft was prepared on (`launchConfig`). */
  config: PublicKey;
  creator: PublicKey;
  name: string;
  symbol: string;
  uri: string;
  firstBuy: FirstBuy | null;
  options: LaunchOptions;
};

/** A launch transaction, signed by the new mint's key, for the Creator's wallet to sign and send. */
export type BuiltLaunch = { transaction: string; mint: PublicKey; pool: PublicKey; lastValidBlockHeight: number };

// ---------------------------------------------------------------------------------------------------------------------
// Quote and prepare a trade; read a pool
// ---------------------------------------------------------------------------------------------------------------------

/** The referral a quote was asked for with, resolved against where the coin trades: what the trade pays, if anything. `rate` is the venue's own figure, which only it reads back. */
export type ReferralPlan = { referrer: PublicKey; rate: BN; referral: Referral };

/** A trade priced where the coin trades now, before any slippage limit is put on it. */
export type MarketQuote = {
  priced: Omit<TradeQuote, "minAmountOut" | "slippageBps" | "route">;
  /** The figure the program checks the slippage limit against: what the trader actually receives. */
  limitFrom: BN;
  /** Builds the trade on its own, paid from and to the trader's wallet. */
  prepare: (trader: PublicKey, amountIn: BN, minAmountOut: BN) => Promise<PreparedTrade>;
};

/** A buy of the coin behind a swap of SOL into its Quote Asset, in one transaction. */
export type RoutedBuy = {
  trader: PublicKey; quoteAmount: BN; minAmountOut: BN; swap: SolSwap; lookupTables: PublicKey[]; referral: ReferralPlan | null;
};

/** Where a coin trades now, read from the chain: its curve before Graduation, its pool after. Prices a trade of any size there. */
export type TradeMarket = {
  quoteMint: PublicKey;
  quoteTokenProgram: PublicKey;
  /** What a referral would pay here. */
  referral: (referrer: PublicKey) => ReferralPlan;
  price: (side: TradeSide, amount: BN, referral: ReferralPlan | null) => MarketQuote;
  /** Throws `TransactionTooLargeError` when the swap and the buy do not fit one transaction. */
  prepareRoutedBuy: (buy: RoutedBuy) => Promise<PreparedTrade>;
};

/**
 * A buy of an exact number of coins by a wallet of ours, priced and ready to be built once it knows where the coins
 * arrive: what a Creator Earnings Destination's burn buys.
 */
export type ExactBuy = {
  venue: TradeVenue;
  /** The curve's or the pool's address. */
  market: PublicKey;
  /** Coins that reach the account the buy delivers into, any tax already withheld. */
  coins: BN;
  decimals: number;
  tokenProgram: PublicKey;
  /** The coin carries a tax, so the buy leaves a withheld share of it in the account it delivers into. */
  taxed: boolean;
  instructions: (destination: PublicKey) => Promise<TransactionInstruction[]>;
};

/** A buy of an exact number of coins paid in SOL, through a SOL route where the coin is paired with anything else: what the Burn and the Flywheel buy. */
export type SolBuy = {
  /** Coins the swap buys exactly. */
  amount: BN;
  decimals: number;
  tokenProgram: PublicKey;
  build: (trader: PublicKey, destination: PublicKey) => Promise<SolSwap>;
};

/** A sale of coins a wallet of ours holds, priced and built: what a Reward Sale sells. */
export type PlannedSale = {
  venue: TradeVenue; market: PublicKey; coins: BN; quoteOut: BN; quoteDecimals: number; instructions: TransactionInstruction[];
};

// ---------------------------------------------------------------------------------------------------------------------
// Decode a transaction for the Indexer
// ---------------------------------------------------------------------------------------------------------------------

type Landed = { signature: string; slot: number; blockTime: number | null };

/** A coin launched on this platform, on the launch shape, as its launch transaction set it. */
export type LaunchIndexed = Landed & {
  kind: "launch";
  mint: PublicKey;
  /** Where the coin trades from launch: its curve. */
  pool: PublicKey;
  creator: PublicKey;
  quoteMint: PublicKey;
  /** The on-chain config the launch was made on. */
  config: PublicKey;
  name: string;
  symbol: string;
  uri: string;
  decimals: number;
  supply: BN;
  totalBaseSell: BN;
  graduationTarget: BN;
  /** The coin's tax in basis points; null for a standard coin. */
  rewardTaxBps: number | null;
  lock: CreatorLock | null;
  /** The price of one whole coin in whole Quote Asset units before any trade. */
  openingPrice: number;
};

/** One trade on a curve of this platform. */
export type CurveTradeIndexed = Landed & {
  kind: "curve_trade";
  /** Position among the events in the transaction. */
  index: number;
  mint: PublicKey;
  trader: PublicKey;
  side: TradeSide;
  baseAmount: BN;
  quoteAmount: BN;
  fees: { protocol: BN; platform: BN; creator: BN; share: BN };
  /** The referrer of a referred trade; null otherwise. */
  referrer: PublicKey | null;
  priceBefore: number;
  priceAfter: number;
  /** The curve after the trade, and what it held before, which is how a trade is put in order within one slot. */
  curve: { realQuote: BN; realBase: BN; status: CurveStatus; before: { realQuote: BN; realBase: BN } };
};

/** A sold-out curve of this platform moved into its pool, by the wallet that sent the Graduation. */
export type GraduationIndexed = Landed & {
  kind: "graduation";
  mint: PublicKey;
  pool: PublicKey;
  sender: PublicKey;
  /**
   * What the venue itself kept of the raise as it moved the curve into the pool, raw units of the Quote Asset: the part
   * of the Graduation Target that did not reach the pool. Null where the venue's migration reports no such figure.
   */
  venueKept: BN | null;
};

/**
 * One swap in a pool of this venue, whoever's pool it is: the Indexer keeps those in pools our Launches graduated into,
 * and tells `priced` which of the two mints is the Quote Asset.
 */
export type PoolTradeIndexed = Landed & {
  kind: "pool_trade";
  index: number;
  pool: PublicKey;
  trader: PublicKey;
  /** The venue's own fee and the platform's, in the token each was taken in. */
  protocolFee: BN;
  platformFee: BN;
  priced: (quoteMint: string) => { side: TradeSide; baseAmount: BN; quoteAmount: BN; priceBefore: number; priceAfter: number };
};

/** The platform's admin changed the fees traders pay on this venue's curves. */
export type PlatformFeesChanged = Landed & { kind: "platform_fees"; platformFeeBps: number; creatorFeeBps: number };

export type IndexEvent = LaunchIndexed | CurveTradeIndexed | GraduationIndexed | PoolTradeIndexed | PlatformFeesChanged;

// ---------------------------------------------------------------------------------------------------------------------
// Graduate
// ---------------------------------------------------------------------------------------------------------------------

/** Where a sold-out curve stands after the venue did what is its to do. */
export type GraduationState = {
  graduated: boolean;
  /** While it has not: what it waits on, as the end of the operator's alert ("... sold out its curve 12 min ago and <stuck>"). */
  stuck: string;
};

// ---------------------------------------------------------------------------------------------------------------------
// Collect fees
// ---------------------------------------------------------------------------------------------------------------------

/**
 * The Ledger's revenue kinds a venue's claims and the sweep are recorded under: the Platform Fee of curve trades, a
 * graduated pool's fees that the Creator has a share of, a locked position's fees that are the platform's alone, and
 * the platform's part of what a curve raised above its Graduation Target.
 */
export type RevenueKind = "platform_fee" | "pool_fee" | "fee_key" | "graduation_surplus" | "sweep";

/** One claim of platform revenue the Fee Collector can send now. */
export type FeeClaim = {
  purpose: Exclude<RevenueKind, "sweep">;
  /** What the claim is written down under: a second one for the same subject waits while the first may still land. */
  subject: string;
  /** What it would bring in of the coin's Quote Asset, raw units: under the collection minimum it is left to grow. */
  quoteMint: string;
  amount: bigint;
  /** Whether anything at all waits to be claimed, the Quote Asset or the coin. */
  waiting: boolean;
  instructions: TransactionInstruction[];
  /**
   * For a claim the venue takes turns over (a locked position's): told once the collector is done with it, with whether
   * it was seen through (collected, or left to grow), so the venue moves on to the positions it has not looked at.
   */
  done?: (seenThrough: boolean) => void;
};

/** One movement of platform revenue in a confirmed transaction. */
export type RevenueMovement = Landed & {
  kind: RevenueKind;
  /** Position among the movements in the transaction. */
  index: number;
  /** What moved; SOL as the wrapped-SOL mint. */
  mint: PublicKey;
  amount: BN;
  decimals: number;
  source: PublicKey;
  destination: PublicKey;
  /** The graduated pool that paid it, for a pool's fees. */
  pool: PublicKey | null;
  /**
   * The curve that paid it, on a venue whose curves are claimed from one by one: the Ledger then names the coin, and a
   * curve trade's fee counts as collected by its own coin's claims. Absent where one vault serves every coin of a Quote Asset.
   */
  curve?: PublicKey | null;
};

/**
 * The fees as the chain has them, in basis points: what `GET /v1/platform` answers and `/fees` shows. The first seven
 * names are the contract's oldest, written for LaunchLab and CPMM, and each venue fills them with its own figures; the
 * read API also states them in words no venue owns (`feeModel`, `fees/model.ts`). What a venue keeps beside its part of
 * each trade follows them.
 */
export type PlatformFees = {
  platformFeeBps: number;
  /** The on-chain Creator Fee on curve trades: 0 on our platform (ADR 0009). */
  creatorFeeBps: number;
  /** The creator fee of the config graduated pools use, which the platform collects. */
  poolCreatorFeeBps: number;
  /** The share of that creator fee the venue keeps for itself when it is collected, in basis points of the fee. */
  poolCreatorFeeShareBps: number;
  /** The venue's own fee on a curve trade. */
  raydiumCurveFeeBps: number;
  /** The venue's own fee on a pool trade. */
  raydiumPoolFeeBps: number;
  /** The share of that pool fee the liquidity providers keep, in basis points of the fee, which reaches the platform through its locked positions. */
  raydiumPoolLpShareBps: number;
  /**
   * The venue's part of every trading fee, in basis points of the fee, where that is one figure for every trade
   * (Meteora's fifth, ADR 0031); null where the venue's fee is a rate of its own beside the platform's (LaunchLab).
   */
  venueFeeShareBps: number | null;
  /** The venue's part of the liquidity a Graduation moves into the pool, both sides, in basis points; 0 where it takes none. */
  graduationLiquidityFeeBps: number;
  /** The venue's part of what a curve raised above its Graduation Target, in basis points of that surplus; 0 where there is no surplus. */
  graduationSurplusShareBps: number;
  /** Whether, on a taxed coin, the venue keeps the tax rate's share of the raise at Graduation. */
  taxedRaiseShare: boolean;
  /** What a referred curve trade pays its referrer, in basis points of the trade, where the Quote Asset allows one. */
  referralBps: number;
  /** Who gives the referral up: the trader pays it on top (LaunchLab's share fee), or the venue pays it out of its own part (Meteora). */
  referralPaidBy: "trader" | "venue";
};

// ---------------------------------------------------------------------------------------------------------------------
// Add liquidity
// ---------------------------------------------------------------------------------------------------------------------

/**
 * The locked position a liquidity addition goes to, as the venue names it: its address, and the key that collects its
 * fees. On LaunchLab every addition makes a position of its own with a new Fee Key; on Meteora it is the coin's one
 * position, the same for every addition, and the key is the NFT that position belongs to (ADR 0031).
 */
export type LockedPosition = { feeKey: PublicKey; lockedLiquidity: PublicKey };

/** A buy of the coin and a deposit of what it bought beside the Quote Asset, locked for good, in one transaction. */
export type LiquidityPlan = {
  venue: "pool";
  /** The pool's address. */
  market: PublicKey;
  /** The most Quote Asset the transaction can take out of the wallet, raw units. */
  budget: bigint;
  instructions: TransactionInstruction[];
  signers: Keypair[];
  lookupTables: AddressLookupTableAccount[];
  liquidity: LockedPosition & { lpAmount: bigint };
};

/** What a landed liquidity addition did, read back from its transaction; raw units. */
export type LiquidityAdded = { coinsBought: BN; coinsSold: BN; coinsAdded: BN; quoteAdded: BN };

/** The Reward Liquidity's own two accounts for a coin, and what each holds. */
export type RewardLiquidityKept = {
  coinAccount: { address: PublicKey; amount: bigint };
  quoteAccount: { address: PublicKey; seed: string; opened: boolean; amount: bigint; program: PublicKey; lamports: number };
};

/** A Reward Liquidity addition, built: part of the kept coins sold for the Quote Asset half, the pair added and locked. */
export type RewardLiquidityPlan = {
  instructions: TransactionInstruction[];
  signers: Keypair[];
  lookupTables: AddressLookupTableAccount[];
  /** The locked position the addition goes to. */
  position: string;
  /** What it was planned from: the coins and Quote Asset kept, and the pool's two reserves at that moment. */
  plannedFrom: { coins: string; quote: string; coinReserve: string; quoteReserve: string };
};

/** A landed Reward Liquidity addition, read back from its transaction. */
export type RewardLiquidityAdded = LiquidityAdded & {
  pool: PublicKey;
  position: LockedPosition;
  quoteMint: PublicKey;
  quoteDecimals: number;
};

// ---------------------------------------------------------------------------------------------------------------------
// The Quote Registry
// ---------------------------------------------------------------------------------------------------------------------

/** A Quote Asset a venue can launch against, before it is priced: its mint and the venue's own facts about it. */
export type VenueQuoteAsset = {
  mint: PublicKey;
  /**
   * The venue's one config for the asset, kept on the registry's row (`quote_assets.global_config`); null on a venue
   * whose config follows from the Graduation Target, which answers it with the asset's launch rule instead.
   */
  config: PublicKey | null;
  /** The largest referral share fee a trade paired with it may pay, in the venue's rate (`quote_assets.max_share_fee_rate`). */
  maxShareFeeRate: number;
  /** The largest Creator Lock the venue leaves room for, in basis points of the supply. */
  creatorLockCapBps: number;
};

/** What the venue admits for a Quote Asset after a refresh: the Graduation Targets it accepts, and the Creator Lock cap. */
export type LaunchRule = {
  band: { min: bigint; max: bigint } | null;
  creatorLockCapBps: number;
  /**
   * The Graduation Target new launches paired with the asset carry, on a venue whose config pins one: it stays as it is
   * while the target at the latest price keeps within `band`, and null means no coin can be paired with the asset now.
   * Absent on a venue where each launch takes the target at the live price.
   */
  target?: bigint | null;
  /** The config kept on the registry's row, where it follows from `target`; absent where the asset's own stands. */
  config?: PublicKey | null;
  /** Why the venue cannot pair a coin with the asset whatever its price, in words for the Creator; null or absent when nothing stands in the way. */
  blocked?: string | null;
};

/** The registry's stored row of a Quote Asset. */
export type QuoteAssetRow = typeof quoteAssets.$inferSelect;

// ---------------------------------------------------------------------------------------------------------------------
// The Creator Lock
// ---------------------------------------------------------------------------------------------------------------------

/** A coin's Creator Lock as the chain holds it, and one wallet's share of it. */
export type CreatorLockRead = {
  status: CurveStatus;
  lockedAmount: BN;
  /** When the cliff ends and the coins start to unlock, and when the last one has, in Unix seconds; null while the curve still sells. */
  unlockStartsAt: number | null;
  unlockEndsAt: number | null;
  /** The wallet's own share, what it has claimed of it, and what has unlocked of it by `now`; null for a wallet given none. */
  share: { amount: BN; claimed: BN; unlockedAt: (now: number) => BN } | null;
  /** What every wallet has claimed of the lock together, where the venue's lock keeps that; otherwise the asked wallet's own claims are all that is known. */
  claimed?: BN;
};

// ---------------------------------------------------------------------------------------------------------------------
// The interface
// ---------------------------------------------------------------------------------------------------------------------

/**
 * A venue: where a Solana coin's curve lives and the pool it graduates into. One object per venue, with no state of its
 * own; every method takes what it needs. Methods are grouped as the ticket names them: prepare a launch, quote and
 * prepare a trade, read a pool, decode its transactions for the Indexer, graduate, collect fees, harvest a tax, add
 * liquidity; then the Quote Registry, the Creator Lock and the deployment's own settings.
 *
 * A second venue implements every method. Where it has nothing to do (a tax that is fixed at launch has nothing to
 * lock) it answers so; it never throws "not supported" for a coin that launched on it.
 */
export interface Venue {
  readonly name: LaunchVenue;

  // -- The deployment --------------------------------------------------------------------------------------------------

  /** Throws when the deployment's settings for this venue contradict each other; run once per configuration. */
  checkConfig(cfg: Config): void;

  /** The SOL route source this venue's own pools serve (`SOL_ROUTE_SOURCE`), or null when it serves none. */
  readonly solRouteSource: SolRouteSource | null;
  /** That source: pools of SOL against Quote Assets, by quote mint, as the deployment names them. */
  solRoutes(connection: Connection, cfg: Config, pools: Map<string, PublicKey>): SolRoutes;

  /** The venue's own programs on this deployment's cluster: where a coin's curve lives, and where it trades after Graduation. */
  programs(cfg: Config): { curve: PublicKey; pool: PublicKey };

  /**
   * The fees new coins launch with, as the chain has them now. `operations` is the wallet a venue's own configs belong
   * to, for a venue whose fees are its configs'.
   */
  platformFees(ctx: VenueContext, operations: Keypair): Promise<PlatformFees>;
  /** The transaction that sets the fees traders pay on the venue's curves, for the platform's admin to sign. */
  prepareFeeChange(ctx: VenueContext, fees: { platformFeeBps: number; creatorFeeBps: number }): Promise<{ transaction: string; lastValidBlockHeight: number }>;

  // -- Prepare a launch -----------------------------------------------------------------------------------------------

  /**
   * Whether a coin can launch against a Quote Asset, read from the chain: the reason it cannot, in words for the
   * Creator, or the Graduation Target the launch carries and the largest Creator Lock it may have. `target` is the
   * target at the live price (null without a reliable price), which a venue whose config pins a target answers with the
   * target it offers for the asset while the two are within its band. With `built` it is the target a draft was
   * prepared at, which is kept exactly or refused. Never writes anything.
   */
  launchTerms(ctx: VenueContext, asset: QuoteAssetRow, target: bigint | null, built: boolean): Promise<{ blocked: string } | { creatorLockCapBps: number; target: bigint }>;
  /** The same from what the last Quote Registry refresh stored, without asking the chain: why the asset cannot be launched against, or null. */
  launchBlocker(asset: QuoteAssetRow): string | null;
  /**
   * What is wrong with a Creator Lock on a coin paired with this asset, in words for the Creator; null when it may
   * launch. `coin` says whether the coin carries a tax, which on some venues rules a lock out.
   */
  creatorLockProblem(cfg: Config, quote: LaunchQuote, lock: CreatorLockChoice, coin: Pick<LaunchOptions, "rewardTaxBps">): string | null;
  /** The shortest schedule a lock of this size may have, for a quote that names only the size. */
  shortestLock(cfg: Config, bps: number): CreatorLockChoice;
  /** The Creator Locks a launch may ask for, where the venue offers steps; null where it takes any lock within its limits. */
  creatorLockSteps(cfg: Config): CreatorLockSteps | null;
  /** Prices a first buy on a coin that does not exist yet. */
  quoteFirstBuy(ctx: VenueContext, quote: LaunchQuote, amount: BN, options: Pick<LaunchOptions, "rewardTaxBps" | "lock">): Promise<FirstBuy & { quoteTransferFeeBps: number; rewardTaxBps: number }>;
  /**
   * The on-chain config a launch with these choices is made on, kept on the draft and then on the Launch. A venue whose
   * configs are its own makes one here the first time a pairing and its options are asked for, paid by the operations
   * wallet; it refuses, with the reason in words for the Creator, the choices it cannot carry.
   */
  launchConfig(ctx: VenueContext, quote: LaunchQuote, options: LaunchOptions, operations: Keypair): Promise<PublicKey>;
  /**
   * Which of these on-chain configs of the venue new launches are still made on. A draft whose config is no longer one
   * of them is not prepared again: it would launch with the fees, the shape or the target of before a change.
   */
  offeredConfigs(ctx: Pick<VenueContext, "db" | "cfg">, operations: Keypair, configs: string[]): Promise<Set<string>>;
  /** Where a draft's coin will trade once it has launched, on the config the draft was prepared on: the address whose existence says it already has. */
  launchAddress(cfg: Config, draft: { mint: string; quoteMint: string; config: string }): PublicKey;
  /** Builds the launch transaction, signed by the mint's key. */
  prepareLaunch(ctx: VenueContext, request: LaunchRequest, mintKey: Keypair): Promise<BuiltLaunch>;

  // -- Quote and prepare a trade; read a pool ---------------------------------------------------------------------------

  /**
   * Where the coin trades now, for a trader: read from the chain rather than the index, so a lagging webhook never sends
   * a trade to the wrong place. Throws an `HTTPException` with the reason, in words for the trader, while the coin cannot
   * be traded (its curve sold out and the pool not open yet, a paused pool).
   */
  tradeMarket(ctx: VenueContext, coin: CoinRef, quoteSymbol: string): Promise<TradeMarket>;
  /** A buy of what `budget` of the Quote Asset buys, as an exact number of coins, by a wallet of ours. */
  planExactBuy(ctx: VenueContext, coin: CoinRef, buyer: PublicKey, budget: BN, slippageBps: number): Promise<ExactBuy | Skipped>;
  /**
   * A buy of what `lamports` of SOL buy where the venue has the Burn and the Flywheel buy the coin, as an exact number of
   * coins: LaunchLab in the coin's graduated pool alone, Meteora on its curve before Graduation and in its pool after.
   * A reason in words when there is no way to right now, or null from a venue that can only say there is none.
   */
  planSolBuy(ctx: VenueContext, routes: SolRoutes | null, coin: CoinRef, buyer: PublicKey, lamports: bigint, slippageBps: number): Promise<SolBuy | Skipped | null>;
  /** A sale of at most `held` coins, and at most `maxReserveBps` of the coins the market holds against the Quote Asset. */
  planSale(ctx: VenueContext, coin: CoinRef, seller: PublicKey, held: BN, limits: { maxReserveBps: number; slippageBps: number }): Promise<PlannedSale | Skipped>;
  /** Who holds a coin when the holder is the venue's own program: each such owner's address and what the holder list calls it. */
  holderKinds(cfg: Config, coin: { pool: string; locked: boolean; graduated: boolean }): [string, HolderKind][];

  // -- Decode a transaction for the Indexer -----------------------------------------------------------------------------

  /**
   * What a confirmed transaction did on this venue, in the order it did it: launches, curve trades and Graduations of
   * this platform alone, on the launch shape alone, and every swap in a pool of the venue. Nothing for a transaction
   * that is not the venue's. A venue whose configs are its own tells the platform's coins by its config registry, and
   * reads what a coin launched with from its config, which is why it is handed the database and the chain.
   */
  decode(ctx: VenueContext, tx: RawTransaction): Promise<IndexEvent[]>;
  /**
   * The accounts whose history holds every launch, curve trade and Graduation of this venue's coins, for the Indexer's
   * poll to read beside the webhook (`apps/api/src/poll.ts`): on Meteora, the registry's configs, which each of those
   * transactions names. None on a venue whose transactions the webhook alone brings.
   */
  followedAccounts(ctx: Pick<VenueContext, "db">): Promise<string[]>;

  // -- Graduate -------------------------------------------------------------------------------------------------------

  /**
   * Whether Graduation is ours to send. Where it is, the graduation watch calls `graduate` for every sold-out curve on
   * every run; where it is not, only once a curve has waited past the alert threshold.
   */
  readonly sendsGraduation: boolean;
  /**
   * Moves a sold-out curve into its pool, when that is the venue's to send, and says where the coin stands. `keeper` is
   * the wallet that sends and pays; null while the deployment's keeper is switched off (`GRADUATION_KEEPER`), and the
   * venue then only reads where the coin stands.
   */
  graduate(ctx: VenueContext, coin: CoinRef, keeper: Keypair | null): Promise<GraduationState>;

  // -- Collect fees ---------------------------------------------------------------------------------------------------

  /**
   * How a curve trade's Platform Fee reaches the platform: through one vault for every coin of a Quote Asset, emptied
   * by one claim, or out of each coin's own curve, by a claim of that coin's. It decides which claim has collected a
   * trade's fee, and so when a Creator's share of it is owed (`fees/creatorShares.ts`).
   */
  readonly curveClaims: "per-quote-asset" | "per-coin";
  /**
   * Every claim of platform revenue on this venue's coins that has something waiting, one at a time: the collector
   * sends or leaves each before the next is read from the chain. What could not even be looked at goes to `problems`.
   * Returns how many claims it takes turns over (locked positions, or coins) were left for later runs, and how many
   * it knew to be worth too little yet without reading the chain for them.
   */
  feeClaims(ctx: VenueContext, operationsWallet: PublicKey, problems: string[]): AsyncGenerator<FeeClaim, { positionsLeftForLater: number; leftToGrow?: number }>;
  /** The platform revenue a confirmed transaction moved: this venue's claims, and the sweep. */
  decodeRevenue(cfg: Config, operationsWallet: PublicKey, tx: RawTransaction): RevenueMovement[];

  // -- Harvest a tax --------------------------------------------------------------------------------------------------

  /**
   * From when a coin's tax is final on this venue: its `launch`, where the venue creates the coin with nobody able to
   * change its tax, or its `graduation`, where an authority over the tax exists until then. The job that records a tax
   * as final asks `lockTax` for a coin from that moment on, and records the launch or the Graduation as the transaction
   * that fixed it when nothing more had to be sent.
   */
  readonly taxFinalFrom: "launch" | "graduation";
  /**
   * Makes a coin's tax final, where the venue leaves that to us: gives up whatever authority could still change it.
   * Answers the transaction that did, that nobody can change it (read from the coin's mint, never assumed), or the
   * authority that holds it when it is not ours to give up. Harvesting itself is Token-2022's, the same on every venue:
   * withheld tax moves from any account of the coin, a venue's vaults included, to the mint, and the operations wallet
   * withdraws it from there (`apps/api/src/rewards/engine.ts`).
   */
  lockTax(ctx: VenueContext, operations: Keypair, mint: PublicKey): Promise<{ locked: string } | { alreadyLocked: true } | { heldBy: PublicKey }>;

  // -- Add liquidity --------------------------------------------------------------------------------------------------

  /** The coin's graduated pool, where liquidity is added; null before Graduation. */
  graduatedPool(ctx: VenueContext, coin: CoinRef): Promise<PublicKey | null>;
  /** One addition bought with at most `amount` of the Quote Asset: a Creator Earnings Destination's, the Burn's or the Flywheel's. */
  planLiquidityAdd(ctx: VenueContext, operations: Keypair, coin: CoinRef, amount: bigint): Promise<LiquidityPlan | Skipped>;
  /** What a landed addition to `pool` did, or null when the transaction is none. */
  decodeLiquidityAdd(cfg: Config, tx: RawTransaction, pool: PublicKey, mint: PublicKey): LiquidityAdded | null;
  /** Puts a landed addition's locked position on record, so its fees are collected from the Fee Collector's next run; nothing new where the position is one the venue already knows. */
  recordPosition(ctx: Pick<VenueContext, "db">, operationsWallet: PublicKey, position: { feeKey: string; lockedLiquidity: string; pool: string }): Promise<void>;
  /**
   * One Reward Liquidity addition of the coins and Quote Asset kept for a coin's pool. `waitsOn` says why an amount of
   * the Quote Asset is not worth an addition yet, in words (it is worth too little, or the asset has no price), and
   * null when it is. A reason in words when the addition waits.
   */
  planRewardLiquidity(
    ctx: VenueContext, operations: Keypair, coin: CoinRef & { quoteMint: string }, kept: RewardLiquidityKept, waitsOn: (quoteMint: string, amount: bigint) => Promise<string | null>,
  ): Promise<RewardLiquidityPlan | { waits: string }>;
  /** A landed Reward Liquidity addition, read back from its transaction; throws when the transaction is none. */
  readRewardLiquidity(ctx: VenueContext, operationsWallet: PublicKey, tx: RawTransaction, mint: PublicKey): Promise<RewardLiquidityAdded>;

  // -- The Quote Registry ---------------------------------------------------------------------------------------------

  /**
   * Every Quote Asset the venue lists for the Quote Registry. `operations` is the wallet a venue's own configs belong
   * to; `listed` gives the mints the price source's own list offers, for a venue that can pair any mint and so has no
   * list of its own.
   */
  quoteAssets(ctx: VenueContext, operations: Keypair, listed: () => Promise<PublicKey[]>): Promise<VenueQuoteAsset[]>;
  /**
   * Brings the venue's launch rules in line with each asset's Graduation Target at the latest price (null without one;
   * `exact` for SOL, whose target needs no band), signed by the operations wallet, at most `maxWrites` writes on-chain a
   * run. Answers what the venue admits for each asset once the writes have landed, by the asset's mint, and how the
   * writes went.
   */
  syncLaunchRules(
    ctx: VenueContext, operations: Keypair, assets: { asset: VenueQuoteAsset; ticker: string; target: bigint | null; exact: boolean }[], maxWrites: number,
  ): Promise<{ rules: Map<string, LaunchRule>; missing: number; landed: number; failed: number }>;
  /** What a referred trade paired with an asset pays its referrer: our rate, capped by what the venue allows for the asset. */
  referralShare(cfg: Config, maxShareFeeRate: number): { allowed: boolean; bps: number };

  // -- The Creator Lock -----------------------------------------------------------------------------------------------

  /** The coin's Creator Lock and `wallet`'s share of it, read from the chain; null when the chain holds none. */
  creatorLock(ctx: VenueContext, coin: CoinRef, wallet: PublicKey): Promise<CreatorLockRead | null>;
  /** The claim of what has unlocked, for the wallet to sign. */
  prepareCreatorLockClaim(ctx: VenueContext, coin: CoinRef, wallet: PublicKey): Promise<{ transaction: string; lastValidBlockHeight: number }>;
}

export type { QuoteMarket };
