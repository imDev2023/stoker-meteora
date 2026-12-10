import { z } from "zod";
import { TradeQuote } from "./trades";

/** Launch modes: the Creator's first buy in the launch transaction itself, and an airdrop paid from that first buy. */

const base58 = z.string().regex(/^[1-9A-HJ-NP-Za-km-z]{32,44}$/, "must be a base58 address");
const raw = z.string().regex(/^\d+$/, "must be a whole number of raw units");
const positiveRaw = z.string().regex(/^[1-9]\d*$/, "must be a whole number of raw units, more than zero");

/** Wallets one airdrop may pay; its payments are split over as many transactions as they need. */
export const AIRDROP_MAX_RECIPIENTS = 200;

export const AirdropRecipient = z.object({
  wallet: base58,
  /** Coins this wallet gets, raw units. */
  amount: positiveRaw,
});
export type AirdropRecipient = z.infer<typeof AirdropRecipient>;

export const AirdropRecipients = z
  .array(AirdropRecipient)
  .min(1, "an airdrop needs at least one wallet")
  .max(AIRDROP_MAX_RECIPIENTS, `an airdrop pays at most ${AIRDROP_MAX_RECIPIENTS} wallets`)
  .refine((list) => new Set(list.map((r) => r.wallet)).size === list.length, "each wallet may appear only once");
export type AirdropRecipients = z.infer<typeof AirdropRecipients>;

/** The Reward Tax rates a Reward Launch may choose, in basis points: 1%, 2%, 3%, 4% or 5% (owner, 2026-11-07, #172). */
export const REWARD_TAX_RATES = [100, 200, 300, 400, 500] as const;
export const RewardTaxBps = z.union([z.literal(100), z.literal(200), z.literal(300), z.literal(400), z.literal(500)]);
export type RewardTaxBps = z.infer<typeof RewardTaxBps>;

/**
 * A Reward Launch's Payout Asset (ADR 0006, #43): its Holder Rewards are paid in the coin itself, never sold, or in the
 * paired Quote Asset, which the Reward Engine buys with the tax through Reward Sales. Fixed at launch.
 */
export const RewardPayoutAsset = z.enum(["coin", "quote"]);
export type RewardPayoutAsset = z.infer<typeof RewardPayoutAsset>;

/**
 * The Reward Burn (#183, ADR 0006 amended): the share of every Reward Tax the Reward Engine collects that it burns
 * instead of paying out, in basis points of the harvest, chosen on the launch form and fixed for the coin's life like
 * the Payout Asset. 0 is no burn, as every Reward Launch before it; the form offers these steps and nothing else.
 */
export const REWARD_BURN_SHARES = [0, 1000, 2500, 5000] as const;
export const RewardBurnBps = z.union([z.literal(0), z.literal(1000), z.literal(2500), z.literal(5000)]);
export type RewardBurnBps = z.infer<typeof RewardBurnBps>;

/**
 * The Reward Liquidity (#214, ADR 0006 amended): the share of every Reward Tax the Reward Engine collects that it keeps
 * apart and adds to the coin's own pool as locked liquidity once the coin has graduated, instead of paying it out, in
 * basis points of the harvest, fixed for the coin's life like the Reward Burn and offered in the same steps.
 */
export const REWARD_LIQUIDITY_SHARES = [0, 1000, 2500, 5000] as const;
export const RewardLiquidityBps = z.union([z.literal(0), z.literal(1000), z.literal(2500), z.literal(5000)]);
export type RewardLiquidityBps = z.infer<typeof RewardLiquidityBps>;

/**
 * The most of every harvest the Reward Burn and the Reward Liquidity may take together, in basis points: holders always
 * keep at least half of every reward (owner, 2026-11-15, #214).
 */
export const REWARD_SHARES_MAX_BPS = 5000;

/**
 * What a coin's tax is for, fixed at launch (#215, ADR 0006 amended): `reward`, a Reward Launch, whose Reward Tax pays
 * its holders; or `liquidity`, a Liquidity Launch, whose whole tax is added to the coin's own pool as locked liquidity
 * and pays holders nothing. A standard coin has no tax and no kind.
 */
export const TAX_KINDS = ["reward", "liquidity"] as const;
export const TaxKind = z.enum(TAX_KINDS);
export type TaxKind = z.infer<typeof TaxKind>;

/**
 * Where a Creator's earnings on a coin go (ADR 0011, #113, #184), chosen on the launch form and fixed for the coin's life:
 * - `wallet`: to the Creator's wallet, as Creator Forwards (ADR 0009);
 * - `holders`: to the coin's holders, by their Weighted Holding (ADR 0022) in the Quote Asset, through Reward Rounds;
 * - `burn`: into a buyback of the coin in its own market, on the curve or in its pool, that burns what it buys;
 * - `liquidity`: into a buyback that pairs what it buys with the Quote Asset and adds the pair to the coin's pool as
 *   locked liquidity, once the coin has graduated.
 */
export const EARNINGS_DESTINATIONS = ["wallet", "holders", "burn", "liquidity"] as const;
export const CreatorEarningsDestination = z.enum(EARNINGS_DESTINATIONS);
export type CreatorEarningsDestination = z.infer<typeof CreatorEarningsDestination>;

/**
 * A Creator Lock (ADR 0023, #186): coins kept back from the curve's sale for the Creator, which LaunchLab holds and the
 * Creator's own wallet claims once the coin has graduated. Nothing unlocks for the cliff after the curve sells out, then
 * the coins unlock evenly over the unlock time (all at once when the cliff ends, with none). The limits are the chain's
 * (`CREATOR_LOCK` in `@launchpad/chain`), repeated here for clients: a fifth of the supply at most, and the cap a Quote
 * Asset allows (`creatorLockCapBps` on GET /v1/quotes); seven days at least from the sell-out to the last coin; a cliff
 * and an unlock time of four years each at most.
 */
export const CREATOR_LOCK_LIMITS = {
  maxBps: 2_000,
  minSeconds: 7 * 86_400,
  maxCliffSeconds: 1_461 * 86_400,
  maxUnlockSeconds: 1_461 * 86_400,
} as const;

/** A Creator Lock as a launch was prepared with it, or as the coin has it. */
export const CreatorLockTerms = z.object({
  /** Basis points of the supply locked. */
  bps: z.number().int(),
  /** The coins locked, raw units. */
  amount: raw,
  cliffSeconds: z.number().int(),
  unlockSeconds: z.number().int(),
});
export type CreatorLockTerms = z.infer<typeof CreatorLockTerms>;

const wholeField = (what: string) =>
  z
    .union([z.string().regex(/^\d+$/, `${what} must be a whole number`), z.literal("")])
    .optional()
    .transform((v) => (v ? Number(v) : undefined));

/** A form field carrying a Reward Tax in basis points, or nothing for a standard Launch. */
const rewardTaxField = z
  .union([z.enum(["100", "200", "300", "400", "500"]), z.literal("")])
  .optional()
  .transform((v) => (v ? (Number(v) as RewardTaxBps) : undefined));

const rewardLiquidityField = z
  .union([z.enum(["0", "1000", "2500", "5000"]), z.literal("")])
  .optional()
  .transform((v) => (v ? (Number(v) as RewardLiquidityBps) : undefined));

/** Launch-form fields for the launch modes; multipart carries the airdrop list as JSON text. */
export const LaunchModeFields = z.object({
  /**
   * Makes the coin a Reward Launch: a Token-2022 coin whose every transfer withholds this Reward Tax (basis points) for
   * its holders. Empty for a standard Launch.
   */
  rewardTax: rewardTaxField,
  /** A Reward Launch's Payout Asset; `coin` unless set. Refused without `rewardTax`. */
  rewardPayout: z.union([RewardPayoutAsset, z.literal("")]).optional().transform((v) => v || undefined),
  /** A Reward Launch's Reward Burn in basis points of every harvest (0, 1000, 2500 or 5000); 0 unless set. Refused without `rewardTax`. */
  rewardBurn: z
    .union([z.enum(["0", "1000", "2500", "5000"]), z.literal("")])
    .optional()
    .transform((v) => (v ? (Number(v) as RewardBurnBps) : undefined)),
  /**
   * A Reward Launch's Reward Liquidity in basis points of every harvest (0, 1000, 2500 or 5000); 0 unless set. Refused
   * without `rewardTax`, and when it and `rewardBurn` add up to more than 5000.
   */
  rewardLiquidity: rewardLiquidityField,
  /**
   * Makes the coin a Liquidity Launch (#215): a Token-2022 coin whose every transfer withholds this tax (basis points),
   * all of it added to the coin's own pool as locked liquidity once the coin has graduated; its holders are paid nothing
   * from it. Empty for any other coin. Refused together with `rewardTax`, `rewardPayout`, `rewardBurn` or
   * `rewardLiquidity`, which are a Reward Launch's, and with `earningsDestination` `holders`.
   */
  liquidityTax: rewardTaxField,
  /**
   * Where the Creator's earnings on the coin go, for good; `wallet` unless set. Any coin may choose any of them, but a
   * Liquidity Launch may not choose `holders`: it pays its holders nothing.
   */
  earningsDestination: z.union([CreatorEarningsDestination, z.literal("")]).optional().transform((v) => v || undefined),
  /**
   * A Creator Lock's size in basis points of the supply (1 to the Quote Asset's `creatorLockCapBps`); empty for none.
   * With one, `lockCliffSeconds` and `lockUnlockSeconds` give its schedule (each 0 when left out) and must add up to
   * seven days at least; without one, both must be left out. Where `GET /v1/platform` answers `creatorLockSteps` (a
   * launch on Meteora, ADR 0031) a lock is one of those steps and nothing else: `lockBps` one of the sizes,
   * `lockCliffSeconds` one of the lock times, `lockUnlockSeconds` left out, and never on a coin with a tax.
   */
  lockBps: wholeField("lockBps"),
  lockCliffSeconds: wholeField("lockCliffSeconds"),
  lockUnlockSeconds: wholeField("lockUnlockSeconds"),
  /** Quote Asset the Creator spends on a first buy inside the launch transaction, raw units. */
  firstBuy: z.union([positiveRaw, z.literal("")]).optional().transform((v) => v || undefined),
  /** JSON array of `{ wallet, amount }`, paid from the first buy's coins once the coin has launched. */
  airdrop: z
    .union([z.string(), z.literal("")])
    .optional()
    .transform((text, ctx) => {
      if (!text) return undefined;
      try {
        return JSON.parse(text) as unknown;
      } catch {
        ctx.addIssue({ code: "custom", message: "airdrop must be a JSON list of { wallet, amount }" });
        return z.NEVER;
      }
    })
    .pipe(AirdropRecipients.optional()),
});

/**
 * A Reward Launch's Reward Tax: the rate its coin withholds on every transfer for its holders. LaunchLab's own authority
 * holds the coin's fee-config authority until Graduation, so nobody can change the rate; at Graduation it passes to the
 * platform, which gives it up for good in `locked`.
 */
export const RewardTax = z.object({
  bps: z.number().int(),
  /** What the tax is paid out in, fixed at launch. */
  payout: RewardPayoutAsset,
  /** The Reward Burn: the share of every harvested tax burned before anything is sold or paid, basis points, fixed at launch; 0 for none. */
  burnBps: z.number().int(),
  /** The Reward Liquidity: the share of every harvested tax added to the coin's pool as locked liquidity, basis points, fixed at launch; 0 for none. */
  liquidityBps: z.number().int(),
  /** The transaction in which the platform gave the tax authority up after Graduation; null until then. */
  locked: z.object({ signature: z.string(), at: z.iso.datetime() }).nullable(),
});
export type RewardTax = z.infer<typeof RewardTax>;

/**
 * A Liquidity Launch's tax (#215): the rate its coin withholds on every transfer, all of it added to the coin's own pool
 * as locked liquidity once the coin has graduated. Its holders are paid nothing from it: no Reward Round is ever opened
 * for the coin. The rate is locked the way a Reward Tax is.
 */
export const LiquidityTax = z.object({
  bps: z.number().int(),
  /** The transaction in which the platform gave the tax authority up after Graduation; null until then. */
  locked: z.object({ signature: z.string(), at: z.iso.datetime() }).nullable(),
});
export type LiquidityTax = z.infer<typeof LiquidityTax>;

/** What a launch with these modes will do, fixed when it is prepared. */
export const LaunchModesSummary = z.object({
  /**
   * The Reward Tax the coin carries, what it is paid out in, the share of it burned and the share of it added to the
   * coin's pool as locked liquidity, or null for a standard coin.
   */
  rewardTax: z.object({ bps: z.number().int(), payout: RewardPayoutAsset, burnBps: RewardBurnBps, liquidityBps: RewardLiquidityBps }).nullable(),
  /** The tax a Liquidity Launch carries, all of it added to the coin's pool as locked liquidity; null for any other coin. */
  liquidityTax: z.object({ bps: z.number().int() }).nullable(),
  /** Where the Creator's earnings on the coin go, for good. */
  earningsDestination: CreatorEarningsDestination,
  /**
   * The Creator Lock, all of it given to the Creator's wallet in the launch transaction; null without one. Its coins
   * come out of the curve's sale, so the same Graduation Target buys fewer coins and the curve opens higher.
   */
  creatorLock: CreatorLockTerms.nullable(),
  /** The first buy, exact: it is the curve's first trade and lands in the launch transaction. Null without one. */
  firstBuy: TradeQuote.nullable(),
  /** The airdrop, paid from the first buy's coins in separate transactions once the coin has launched. */
  airdrop: z
    .object({
      recipients: z.number().int(),
      /** Coins it gives away in total, raw units. */
      amount: raw,
      /** Transactions it takes. */
      transactions: z.number().int(),
      /** SOL the Creator's wallet pays for it: rent for each wallet's new coin account plus network fees, lamports. */
      costLamports: raw,
    })
    .nullable(),
});
export type LaunchModesSummary = z.infer<typeof LaunchModesSummary>;

export const FirstBuyQuoteQuery = z.object({
  /** The Quote Asset the coin would pair with; see GET /v1/quotes. */
  quoteMint: base58,
  /** Quote Asset a first buy would spend, raw units. */
  firstBuy: positiveRaw,
  /** The Reward Tax of the coin, which the first buy's coins lose on the way to the Creator; empty for a standard coin. */
  rewardTax: rewardTaxField,
  /**
   * The Reward Burn and the Reward Liquidity the coin would carry, in basis points of every harvest. Neither moves the
   * price; each is checked as prepare checks it (refused without `rewardTax`, together at most 5000), so a form can say
   * so before anything is prepared.
   */
  rewardBurn: z
    .union([z.enum(["0", "1000", "2500", "5000"]), z.literal("")])
    .optional()
    .transform((v) => (v ? (Number(v) as RewardBurnBps) : undefined)),
  rewardLiquidity: rewardLiquidityField,
  /**
   * A Liquidity Launch's tax, which the first buy's coins lose on the way to the Creator as they would a Reward Tax;
   * empty for any other coin. Refused together with `rewardTax`, `rewardBurn` or `rewardLiquidity`, as prepare refuses it.
   */
  liquidityTax: rewardTaxField,
  /** A Creator Lock's size in basis points of the supply, which takes its coins out of the sale; empty for none. */
  lockBps: wholeField("lockBps"),
});
export type FirstBuyQuoteQuery = z.infer<typeof FirstBuyQuoteQuery>;

/** What a first buy of a given amount gets on a new curve. */
export const FirstBuyQuote = z.object({ firstBuy: TradeQuote });
export type FirstBuyQuote = z.infer<typeof FirstBuyQuote>;

/** Unpaid; handed out in a transaction that can still land; or paid, with the transaction that paid it. */
export const AirdropPaymentStatus = z.enum(["unpaid", "sending", "paid"]);
export type AirdropPaymentStatus = z.infer<typeof AirdropPaymentStatus>;

export const AirdropStatus = z.object({
  mint: base58,
  creator: base58,
  /** Coins the airdrop gives away in total, raw units. */
  amount: raw,
  /** Coins already paid, raw units. */
  paid: raw,
  recipients: z.array(
    AirdropRecipient.extend({
      status: AirdropPaymentStatus,
      signature: z.string().nullable(),
    }),
  ),
});
export type AirdropStatus = z.infer<typeof AirdropStatus>;

export const PreparedAirdrop = z.object({
  /** Base64 unsigned v0 transactions; the Creator's wallet signs every one and sends them. */
  transactions: z.array(z.string()).min(1),
  /** None of these transactions can land after this block height. */
  lastValidBlockHeight: z.number().int(),
  /** Wallets these transactions pay. */
  recipients: z.number().int(),
});
export type PreparedAirdrop = z.infer<typeof PreparedAirdrop>;

/** What the launch form offers one Creator: an airdrop at launch is only for wallets the operator has allowed. */
export const LaunchPermissions = z.object({ airdrop: z.boolean() });
export type LaunchPermissions = z.infer<typeof LaunchPermissions>;

/** Operator: a Creator wallet to allow an airdrop at launch. */
export const AllowAirdropCreator = z.object({ wallet: base58 });
export type AllowAirdropCreator = z.infer<typeof AllowAirdropCreator>;

/** Operator: the Creator wallets allowed an airdrop at launch. */
export const AirdropCreators = z.object({ wallets: z.array(base58) });
export type AirdropCreators = z.infer<typeof AirdropCreators>;

/** Operator: a mint key chosen for a Creator's next launch (a ground vanity address), as a Solana keypair file's 64 bytes. */
export const StoreChosenMintKey = z.object({ creator: base58, secretKey: z.array(z.number().int().min(0).max(255)).length(64) });
export type StoreChosenMintKey = z.infer<typeof StoreChosenMintKey>;

/** Operator: a chosen mint key, and whether a launch draft has taken it. The secret is never answered. */
export const ChosenMintKey = z.object({ mint: base58, creator: base58, drafted: z.boolean(), createdAt: z.string() });
export type ChosenMintKey = z.infer<typeof ChosenMintKey>;

export const ChosenMintKeys = z.object({ keys: z.array(ChosenMintKey) });
export type ChosenMintKeys = z.infer<typeof ChosenMintKeys>;
