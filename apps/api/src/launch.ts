// Launch modes behind one launch interface: a standard coin, the Creator's first buy inside the launch transaction, and
// an airdrop paid from that first buy afterwards. Drafts make every retry rebuild the same coin.
import { HTTPException } from "hono/http-exception";
import { Keypair, PublicKey } from "@solana/web3.js";
import { ACCOUNT_SIZE, ExtensionType, getAccountLen, getAssociatedTokenAddressSync, TOKEN_2022_PROGRAM_ID, TOKEN_PROGRAM_ID } from "@solana/spl-token";
import BN from "bn.js";
import { eq, asc } from "drizzle-orm";
import { LAUNCH_SHAPE, loadLookupTable, planAirdrop, supplyShare, WSOL_MINT } from "@launchpad/chain";
import { REWARD_SHARES_MAX_BPS } from "@launchpad/contract";
import type {
  AirdropRecipients, CreatorEarningsDestination, CreatorLockTerms, LaunchModesSummary, PreparedLaunch, RewardBurnBps, RewardLiquidityBps, RewardPayoutAsset, TaxKind,
  RewardTaxBps,
} from "@launchpad/contract";
import { airdropRecipients, launchDrafts, launchMetadata, type Db } from "@launchpad/db";
import type { Config } from "./env";
import { arweaveUrl, signedItems } from "./metadata";
import { draftMintKeypair } from "./mintKeys";
import { launchQuoteAsBuilt, priceLaunch } from "./quotes/assets";
import type { QuoteMarket } from "./quotes/pricing";
import { venueOf, type CreatorLockChoice, type FirstBuy, type LaunchQuote, type Venue, type VenueContext } from "./venues";

export type { CreatorLockChoice };

/**
 * A launch's Quote Asset: its mint, decimals and ticker, the Graduation Target in both terms, and the largest Creator
 * Lock the venue admits for it on-chain right now.
 */
export type QuoteAsset = LaunchQuote;

/**
 * The Quote Asset a new launch pairs with, as the Creator chose it, with its Graduation Target fixed from the live price,
 * on the venue the launch is being prepared on. The one place the launch modes learn the Quote Asset; Asset Pairing
 * decides it.
 */
export async function launchQuoteAsset(db: Db, cfg: Config, venue: Venue, market: QuoteMarket, quoteMint: string): Promise<QuoteAsset> {
  return priceLaunch(db, cfg, venue, market, quoteMint);
}

/**
 * The Quote Asset a draft was prepared with, at the Graduation Target it was prepared at, so a retry rebuilds exactly the
 * launch the Creator reviewed. Refused once the draft's venue no longer accepts that target (the price drifted since).
 */
async function draftQuoteAsset(db: Db, cfg: Config, d: typeof launchDrafts.$inferSelect): Promise<QuoteAsset> {
  const built = await launchQuoteAsBuilt(db, cfg, venueOf(d.venue), d.quoteMint, { raw: d.graduationTarget, lamports: d.graduationTargetLamports });
  if ("blocked" in built)
    throw new LaunchModeError(`${built.blocked} This launch was prepared at an earlier price, so it can't launch as it was. Start a new launch.`);
  return built;
}

/** A fresh nonce for a new draft; with the secret it derives the draft's mint key. */
export const newMintKeyNonce = () => Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, "0")).join("");

/**
 * A first buy quote as its venue priced it, with the transfer fees it allows for: the Quote Asset's, if it carries one,
 * paid on the way in, and the coin's Reward Tax on a Reward Launch, withheld from the coins on the way out.
 */
export type LaunchFirstBuy = FirstBuy & { quoteTransferFeeBps: number; rewardTaxBps: number };

/**
 * Quotes a first buy, refusing one that would sell out the curve inside its own launch. A Creator Lock's coins come out
 * of the sale, so with one the same amount buys fewer coins.
 */
export async function quoteLaunchFirstBuy(
  venue: Venue, ctx: VenueContext, quote: QuoteAsset, amount: BN, rewardTaxBps: RewardTaxBps | null = null, lock: CreatorLockChoice | null = null,
): Promise<LaunchFirstBuy> {
  const q = await venue.quoteFirstBuy(ctx, quote, amount, { rewardTaxBps, lock });
  if (q.amountOut.isZero()) throw new LaunchModeError("The first buy is too small to get any coins. Enter a larger amount.");
  if (q.takesCurve) throw new LaunchModeError("A first buy can't take every coin on the curve. Enter a smaller amount.");
  return q;
}

/** A launch-mode request that can't be built, with the reason in words a Creator can act on. */
export class LaunchModeError extends Error {}

const LAMPORTS_PER_SIGNATURE = 5_000;

/**
 * A First Buy in a token other than SOL is paid from the Creator's own account of it, so say plainly when that holds too
 * little: the wallet's simulation would only report a failed token transfer. For SOL that simulation already says it,
 * counting fees and rent too.
 */
async function checkQuoteBalance(connection: VenueContext["connection"], quote: QuoteAsset, creator: PublicKey, needed: BN) {
  if (quote.mint.equals(WSOL_MINT)) return;
  const account = getAssociatedTokenAddressSync(quote.mint, creator, false, quote.tokenProgram);
  const held = new BN((await connection.getTokenAccountBalance(account, "confirmed").catch(() => null))?.value.amount ?? "0");
  if (held.lt(needed))
    throw new LaunchModeError(`Your wallet doesn't hold enough ${quote.ticker} for this first buy. Add ${quote.ticker} or buy less.`);
}

/**
 * The Creator Lock a launch form asks for, or null for none: a schedule without a size is refused, since it would lock
 * nothing (a venue's program refuses a cliff or an unlock time on a launch that locks nothing).
 */
export function creatorLockChoice(f: { lockBps?: number | undefined; lockCliffSeconds?: number | undefined; lockUnlockSeconds?: number | undefined }): CreatorLockChoice | null {
  if (!f.lockBps) {
    if (f.lockCliffSeconds || f.lockUnlockSeconds) throw new LaunchModeError("A lock's schedule needs coins to lock. Choose how much to lock, or leave the schedule out.");
    return null;
  }
  return { bps: f.lockBps, cliffSeconds: f.lockCliffSeconds ?? 0, unlockSeconds: f.lockUnlockSeconds ?? 0 };
}

const lockTerms = (c: CreatorLockChoice): CreatorLockTerms => ({
  bps: c.bps, amount: supplyShare(c.bps).toString(), cliffSeconds: c.cliffSeconds, unlockSeconds: c.unlockSeconds,
});

/**
 * Checks a Creator Lock against what the venue launches: our limits (ADR 0023) and the Quote Asset's cap on LaunchLab,
 * the steps on Meteora, where a coin with a tax has no lock at all (ADR 0031). A lock the chain would refuse is refused
 * here, in words, before anything is priced or built.
 */
export function checkCreatorLock(venue: Venue, cfg: Config, quote: QuoteAsset, c: CreatorLockChoice, coin: { rewardTaxBps: RewardTaxBps | null }) {
  const problem = venue.creatorLockProblem(cfg, quote, c, coin);
  if (problem) throw new LaunchModeError(problem);
}

/**
 * The Creator's choices a launch is fixed with: the coin's tax and what it is for (`taxKind`: a Reward Launch's Reward
 * Tax or a Liquidity Launch's tax, #215; null with no tax), a Reward Launch's Payout Asset, Reward Burn and Reward
 * Liquidity, where the earnings go, and the Creator Lock. `rewardTaxBps` is the tax's rate for either kind.
 */
export type LaunchChoices = {
  rewardTaxBps: RewardTaxBps | null; taxKind: TaxKind | null; rewardPayout: RewardPayoutAsset | null; rewardBurnBps: RewardBurnBps | null;
  rewardLiquidityBps: RewardLiquidityBps | null; earningsDestination: CreatorEarningsDestination; lock: CreatorLockChoice | null;
};

/**
 * The tax a launch request names and what it is for: `rewardTax` makes a Reward Launch, `liquidityTax` a Liquidity
 * Launch (#215), neither a standard coin. Refuses the two together: a coin's tax pays its holders or deepens its pool,
 * and which is fixed for the coin's life.
 */
export function taxChoice(f: { rewardTax?: RewardTaxBps; liquidityTax?: RewardTaxBps }): Pick<LaunchChoices, "rewardTaxBps" | "taxKind"> {
  if (f.rewardTax && f.liquidityTax)
    throw new LaunchModeError("A coin is a Reward Launch or a Liquidity Launch, never both. Choose a Reward Tax or a liquidity tax, not the two.");
  if (f.liquidityTax) return { rewardTaxBps: f.liquidityTax, taxKind: "liquidity" };
  return f.rewardTax ? { rewardTaxBps: f.rewardTax, taxKind: "reward" } : { rewardTaxBps: null, taxKind: null };
}

/**
 * Refuses what a Liquidity Launch (#215) cannot have: a Payout Asset, a Reward Burn or a Reward Liquidity share ("0"
 * included, so it carries none of them at all), since its whole tax goes to its pool and nothing of it is paid out or
 * burned; and Creator Earnings that go to its holders, since the coin pays its holders nothing.
 */
export function checkLiquidityLaunch(c: Pick<LaunchChoices, "rewardPayout" | "rewardBurnBps" | "rewardLiquidityBps"> & { earningsDestination?: CreatorEarningsDestination }) {
  if (c.rewardPayout) throw new LaunchModeError("A Liquidity Launch has no payout asset: its whole tax is added to its pool. Leave the payout asset out.");
  if (c.rewardBurnBps != null) throw new LaunchModeError("A Liquidity Launch has no Reward Burn: its whole tax is added to its pool. Leave the burn out.");
  if (c.rewardLiquidityBps != null)
    throw new LaunchModeError("A Liquidity Launch has no Reward Liquidity share: its whole tax is added to its pool already. Leave the liquidity share out.");
  if (c.earningsDestination === "holders")
    throw new LaunchModeError("A Liquidity Launch pays its holders nothing, so its Creator Earnings can't go to holders. Choose your wallet, a burn or liquidity.");
}

/**
 * Refuses a Reward Burn or a Reward Liquidity without a Reward Tax ("0" included, so a standard coin carries neither at
 * all), and the two together above `REWARD_SHARES_MAX_BPS`: holders keep at least half of every reward (#214).
 */
export function checkRewardShares(rewardTaxBps: RewardTaxBps | null, rewardBurnBps: RewardBurnBps | null, rewardLiquidityBps: RewardLiquidityBps | null) {
  if (rewardBurnBps != null && !rewardTaxBps)
    throw new LaunchModeError("A Reward Burn is only for a Reward Launch. Choose a Reward Tax, or leave the burn out.");
  if (rewardLiquidityBps != null && !rewardTaxBps)
    throw new LaunchModeError("Reward Liquidity is only for a Reward Launch. Choose a Reward Tax, or leave the liquidity share out.");
  if ((rewardBurnBps ?? 0) + (rewardLiquidityBps ?? 0) > REWARD_SHARES_MAX_BPS)
    throw new LaunchModeError("Holders keep at least half of every reward: the share burned and the share added to the pool can be half of it together, at most.");
}

/**
 * Checks the launch modes together and describes them: a payout asset or a Reward Burn needs a Reward Tax, an airdrop
 * needs a first buy, may not include the Creator, may only pay wallets (not program accounts) and may give away no more
 * coins than the first buy gets.
 */
export async function resolveLaunchModes(
  venue: Venue, ctx: VenueContext, quote: QuoteAsset, creator: PublicKey, firstBuy: BN | null, airdrop: AirdropRecipients,
  { rewardTaxBps, taxKind, rewardPayout, rewardBurnBps, rewardLiquidityBps, earningsDestination, lock }: LaunchChoices,
): Promise<{ firstBuy: LaunchFirstBuy | null; summary: LaunchModesSummary }> {
  const { cfg, connection } = ctx;
  const liquidityLaunch = rewardTaxBps !== null && taxKind === "liquidity";
  if (liquidityLaunch) checkLiquidityLaunch({ rewardPayout, rewardBurnBps, rewardLiquidityBps, earningsDestination });
  if (rewardPayout && !rewardTaxBps) throw new LaunchModeError("A payout asset is only for a Reward Launch. Choose a Reward Tax, or leave the payout asset out.");
  checkRewardShares(rewardTaxBps, rewardBurnBps, rewardLiquidityBps);
  const rewardTax = rewardTaxBps && !liquidityLaunch
    ? { bps: rewardTaxBps, payout: rewardPayout ?? ("coin" as const), burnBps: rewardBurnBps ?? 0, liquidityBps: rewardLiquidityBps ?? 0 }
    : null;
  const liquidityTax = liquidityLaunch ? { bps: rewardTaxBps } : null;
  if (lock) checkCreatorLock(venue, cfg, quote, lock, { rewardTaxBps });
  const creatorLock = lock && lockTerms(lock);
  const bought = firstBuy ? await quoteLaunchFirstBuy(venue, ctx, quote, firstBuy, rewardTaxBps, lock) : null;
  if (bought) await checkQuoteBalance(connection, quote, creator, bought.amountIn);
  if (airdrop.length === 0)
    return { firstBuy: bought, summary: { rewardTax, liquidityTax, earningsDestination, creatorLock, firstBuy: bought && bought.quote, airdrop: null } };
  if (!bought) throw new LaunchModeError("An airdrop is paid from your first buy. Add a first buy.");
  const recipients = airdrop.map((r) => ({ wallet: new PublicKey(r.wallet), amount: new BN(r.amount) }));
  for (const r of recipients) {
    if (r.wallet.equals(creator)) throw new LaunchModeError("Your own wallet can't be in the airdrop: it keeps whatever the airdrop doesn't give away.");
    if (!PublicKey.isOnCurve(r.wallet.toBytes())) throw new LaunchModeError(`${r.wallet.toBase58()} is a program account, not a wallet.`);
  }
  const amount = recipients.reduce((sum, r) => sum.add(r.amount), new BN(0));
  if (amount.gt(bought.amountOut))
    throw new LaunchModeError("The airdrop gives away more coins than your first buy gets. Buy more or airdrop less.");
  // The coin is new, so every wallet needs a new coin account; the Creator pays its rent. A Reward Launch's coin accounts
  // are Token-2022 ones with the transfer-fee extension, so a little larger.
  const tokenProgram = rewardTaxBps ? TOKEN_2022_PROGRAM_ID : TOKEN_PROGRAM_ID;
  const transactions = planAirdrop({
    creator, mint: Keypair.generate().publicKey, decimals: LAUNCH_SHAPE.decimals, tokenProgram, recipients,
    lookupTable: await loadLookupTable(connection, cfg.lookupTable),
  }).length;
  const accountSize = rewardTaxBps ? getAccountLen([ExtensionType.TransferFeeAmount]) : ACCOUNT_SIZE;
  const rent = await connection.getMinimumBalanceForRentExemption(accountSize, "confirmed");
  const costLamports = BigInt(rent) * BigInt(recipients.length) + BigInt(LAMPORTS_PER_SIGNATURE * transactions);
  return {
    firstBuy: bought,
    summary: {
      rewardTax,
      liquidityTax,
      earningsDestination,
      creatorLock,
      firstBuy: bought.quote,
      airdrop: { recipients: recipients.length, amount: amount.toString(), transactions, costLamports: costLamports.toString() },
    },
  };
}

/** Keeps what the Creator asked for, so a retry rebuilds the same launch. */
export async function saveDraft(
  db: Db,
  d: {
    mint: PublicKey; creator: PublicKey; nonce: string | null; venue: Venue; config: PublicKey; quote: QuoteAsset; firstBuy: BN | null;
    airdrop: AirdropRecipients;
  } & LaunchChoices,
) {
  const rewardLaunch = d.rewardTaxBps !== null && d.taxKind !== "liquidity";
  await db.transaction(async (tx) => {
    await tx.insert(launchDrafts).values({
      mint: d.mint.toBase58(),
      creator: d.creator.toBase58(),
      mintKeyNonce: d.nonce,
      quoteMint: d.quote.mint.toBase58(),
      // The venue the launch is prepared on, and the venue's config it will be made on (#21): a retry rebuilds on both.
      venue: d.venue.name,
      config: d.config.toBase58(),
      graduationTarget: d.quote.graduationTarget.raw,
      graduationTargetLamports: d.quote.graduationTarget.lamports,
      firstBuy: d.firstBuy?.toString() ?? null,
      rewardTaxBps: d.rewardTaxBps,
      // What the tax is for (#215) is fixed here too: a Liquidity Launch's goes to its pool whole, so it has no Payout
      // Asset, no Reward Burn and no Reward Liquidity share, as a standard coin has none.
      taxKind: d.rewardTaxBps ? (d.taxKind ?? "reward") : null,
      // The Payout Asset is fixed here, with the coin's address: a retry and the Indexer read it back from this row.
      rewardPayout: rewardLaunch ? (d.rewardPayout ?? "coin") : null,
      // The Reward Burn (#183) likewise: what share of every harvest the Reward Engine burns, for the coin's life.
      rewardBurnBps: rewardLaunch ? (d.rewardBurnBps ?? 0) : null,
      // And the Reward Liquidity (#214): what share of every harvest it keeps for the coin's pool.
      rewardLiquidityBps: rewardLaunch ? (d.rewardLiquidityBps ?? 0) : null,
      // So is where the Creator's earnings go (ADR 0011): the Indexer copies it to the Launch, and nothing changes it after.
      earningsDestination: d.earningsDestination,
      // And the Creator Lock (ADR 0023): a retry builds the same lock, and the Indexer reads it from the chain.
      creatorLockBps: d.lock?.bps ?? null,
      creatorLockCliffSeconds: d.lock?.cliffSeconds ?? null,
      creatorLockUnlockSeconds: d.lock?.unlockSeconds ?? null,
    });
    if (d.airdrop.length > 0)
      await tx.insert(airdropRecipients).values(
        d.airdrop.map((r, position) => ({ mint: d.mint.toBase58(), wallet: r.wallet, position, amount: r.amount })),
      );
  });
}

export async function loadDraft(db: Db, mint: string) {
  const [row] = await db
    .select()
    .from(launchDrafts)
    .innerJoin(launchMetadata, eq(launchMetadata.id, launchDrafts.mint))
    .where(eq(launchDrafts.mint, mint))
    .limit(1);
  if (!row) return null;
  const recipients = await db.select().from(airdropRecipients).where(eq(airdropRecipients.mint, mint)).orderBy(asc(airdropRecipients.position));
  // The permanent metadata was signed when the draft was first prepared, so a retry carries the same Arweave address.
  const items = await signedItems(db, mint);
  if (!items) throw new Error(`draft ${mint} has no signed metadata items`);
  return { draft: row.launch_drafts, metadata: row.launch_metadata, recipients, items };
}

export type LoadedDraft = NonNullable<Awaited<ReturnType<typeof loadDraft>>>;

/**
 * Builds a draft's launch transaction on the venue and the config the draft was prepared on, signed by its mint key, with
 * the Quote Asset and launch modes it was prepared with.
 */
export async function buildLaunch(ctx: VenueContext, loaded: LoadedDraft, quote: QuoteAsset, firstBuy: FirstBuy | null, summary: LaunchModesSummary) {
  const { db, cfg } = ctx;
  const { draft, metadata, items } = loaded;
  const metadataUri = arweaveUrl(cfg.arweave, items.metadata.arweaveId);
  const prepared = await venueOf(draft.venue).prepareLaunch(
    ctx,
    {
      quote,
      config: new PublicKey(draft.config),
      creator: new PublicKey(draft.creator),
      name: metadata.name,
      symbol: metadata.symbol,
      uri: metadataUri,
      firstBuy,
      options: { rewardTaxBps: (draft.rewardTaxBps as RewardTaxBps | null) ?? null, taxKind: draft.taxKind, lock: draftLock(draft) },
    },
    await draftMintKeypair(db, cfg, draft),
  );
  if (prepared.mint.toBase58() !== draft.mint) throw new Error(`draft ${draft.mint} derived a different mint key`);
  const body: PreparedLaunch = {
    transaction: prepared.transaction,
    mint: draft.mint,
    pool: prepared.pool.toBase58(),
    metadataUri,
    lastValidBlockHeight: prepared.lastValidBlockHeight,
    graduationTarget: quote.graduationTarget,
    ...summary,
  };
  return body;
}

/** The Creator Lock a draft was prepared with, or null for none. */
function draftLock(d: typeof launchDrafts.$inferSelect): CreatorLockChoice | null {
  return d.creatorLockBps === null ? null : { bps: d.creatorLockBps, cliffSeconds: d.creatorLockCliffSeconds ?? 0, unlockSeconds: d.creatorLockUnlockSeconds ?? 0 };
}

/**
 * Re-checks a stored draft's Quote Asset, its config and its launch modes against the chain as it is now, on the draft's
 * own venue, for a retry. A config new launches are no longer made on is refused: the coin would launch with the fees or
 * the shape of before a change, on terms no page states any more.
 */
export async function resolveDraftModes(ctx: VenueContext, loaded: LoadedDraft, operations: Keypair) {
  const { draft, recipients } = loaded;
  const venue = venueOf(draft.venue);
  const quote = await draftQuoteAsset(ctx.db, ctx.cfg, draft);
  if (!(await venue.offeredConfigs(ctx, operations, [draft.config])).has(draft.config))
    throw new LaunchModeError("The fees or the shape of new coins have changed since this launch was prepared, so it can't launch as it was. Start a new launch.");
  const modes = await resolveLaunchModes(
    venue,
    ctx,
    quote,
    new PublicKey(draft.creator),
    draft.firstBuy ? new BN(draft.firstBuy) : null,
    recipients.map((r) => ({ wallet: r.wallet, amount: r.amount })),
    {
      rewardTaxBps: (draft.rewardTaxBps as RewardTaxBps | null) ?? null,
      taxKind: draft.taxKind,
      rewardPayout: draft.rewardPayout,
      rewardBurnBps: (draft.rewardBurnBps as RewardBurnBps | null) ?? null,
      rewardLiquidityBps: (draft.rewardLiquidityBps as RewardLiquidityBps | null) ?? null,
      earningsDestination: draft.earningsDestination,
      lock: draftLock(draft),
    },
  );
  return { quote, ...modes };
}

/** Turns a launch-mode refusal into an HTTP error with its reason; anything else stays an internal error. */
export function refuseWith(status: 400 | 409) {
  return (e: unknown): never => {
    if (e instanceof LaunchModeError) throw new HTTPException(status, { message: e.message });
    throw e;
  };
}
