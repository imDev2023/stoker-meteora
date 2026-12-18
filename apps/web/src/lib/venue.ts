import type { LaunchVenue, PlatformInfo } from "@launchpad/contract";

/*
 * The venue a Solana coin lives on, in the site's words, in one place (ADR 0031, stoker-meteora #18): whose programs
 * hold its curve and its pool, what moves it from one to the other, and the few facts of those programs a page has to
 * know to say what a trade did. A coin keeps the venue it launched on for good (`venue` on every coin the API answers),
 * so a coin's own page reads its words from the coin (`venueOf`), and a page about the site reads them from the venue
 * new coins launch on (`siteVenue`, which is `feeModel.venue` of `GET /v1/platform`). There is one venue, Meteora.
 *
 * Nothing here is a fee figure: every rate is the Fees page's, from the API.
 */
export type VenueWords = {
  /** Whose programs these are: "Meteora". */
  name: string;
  /** The program a coin's curve lives in, by its own name: "Dynamic Bonding Curve". */
  curveProgram: string;
  /** The program a graduated coin's pool lives in: "DAMM v2". */
  poolProgram: string;
  /** The pool a coin graduates into, after "its" or "a": "Meteora pool". */
  pool: string;
  /** The landing's trust section: the sentence that names the programs, and the fact card's title and line. */
  trust: { sentence: string; title: string; line: string };
  /** How an asset comes to be listed, for whoever looks for one that is not, on the assets directory. */
  listing: string;
  /** An asset's own page: who pays a referred curve trade's referrer, and what its config's address is called. */
  asset: { referral: string; config: string };
  /** How a fee comes to change, as the announcements page opens: what a curve pays, then what a change does, `lead` being "at least a day ahead". */
  feeChange: (lead: string) => string;
  /** A sold-out curve on its way to its pool, as the Graduation bar says it. */
  graduating: string;
  /** The same as the trade panel says it, where trading waits. */
  tradingPaused: string;
  /** The same in the coin's facts, as one clause. */
  moving: string;
  /** What the trade panel's fee line is called, on the curve and in the pool. */
  feeLine: { curve: string; pool: string };
  /** What the platform collects after Graduation, in a Creator's words, after "where the platform collects". */
  poolEarnings: string;
  /** Where the Stats page's two revenue streams come from. */
  revenue: { curves: string; pools: string };
  /** Why the platform's treasury can be a holder in a Reward Round, after "The platform's treasury does count." */
  treasuryHolds: string;
  /** What becomes of liquidity added to a graduated pool by a budget, a rule or a tax, as one sentence. */
  addition: string;
  /** The programs' own "slippage exceeded" error codes, on the curve and in the pool, as a failed transaction names them. */
  slippageCodes: { curve: number; pool: number };
  /**
   * A taxed coin's tax, where the coin's facts say nobody can change it: the words that link to the transaction that
   * made it final (`fixed`), and what is said until the API has that transaction on record (`open`).
   */
  tax: { fixed: string; open: string };
};

export const VENUES: Record<LaunchVenue, VenueWords> = {
  meteora: {
    name: "Meteora",
    curveProgram: "Dynamic Bonding Curve",
    poolProgram: "DAMM v2",
    pool: "Meteora pool",
    trust: {
      sentence: "Every coin trades on Meteora's programs, with no program of our own in the way.",
      title: "Meteora's programs",
      line: "The curve is Meteora's Dynamic Bonding Curve and the pool its DAMM v2.",
    },
    listing:
      "A coin can be paired with any asset the registry lists and reads a reliable price for: nobody has to open an account for it first. An asset whose own rules stand in the way, such as a fee on its transfers, is listed with the reason.",
    asset: {
      referral: "Allowed: a referred curve trade pays its referrer a share on-chain, out of Meteora's part of the fee, at the rate on the ",
      config: "Launch config",
    },
    feeChange: (lead) => `A change applies to the coins launched after it, since a coin keeps the fees of the launch config it launched on for good. It is announced here ${lead}, with the new figures.`,
    graduating: "The curve sold out. The coin is moving to its own Meteora pool, which takes about a minute.",
    tradingPaused: "Trading pauses while the coin moves to its Meteora pool, and opens here again within about a minute.",
    moving: "The curve sold out; the coin is moving to its Meteora pool.",
    feeLine: { curve: "Meteora's fee and the Platform Fee", pool: "Meteora's pool fee and the platform's" },
    poolEarnings: "the fees its locked liquidity earns",
    revenue: {
      curves: "The Platform Fee of every trade on a coin's curve, claimed from the curve itself.",
      pools: "After graduation, the platform's part of the fee of every trade in the coin's Meteora pool, which it collects through the pool's one locked position.",
    },
    treasuryHolds: "Whatever coins it holds take their share of a round like any other holder's.",
    addition: "Each addition joins the one position locked for good in the coin's own pool, whose trading fees the platform collects as revenue.",
    // DBC's and DAMM v2's ExceededSlippage.
    slippageCodes: { curve: 6002, pool: 6002 },
    // Final from the launch itself (ADR 0031): the page says so at once, and links the words to the launch once the
    // API has recorded it, which its job does on a later run.
    tax: { fixed: "launched with nobody able to change it", open: "Fixed for good: launched with nobody able to change it" },
  },
};

/** The venue new coins launch on, which is what a page about the site speaks of. */
export const siteVenue = (platform: Pick<PlatformInfo, "feeModel">): VenueWords => VENUES[platform.feeModel.venue];

/**
 * A coin's own venue. Every Solana coin has one; `fallback` is the site's, for the launch form's coin, which has no
 * venue until it launches.
 */
export const venueOf = (coin: { venue: LaunchVenue | null }, fallback: VenueWords = VENUES.meteora): VenueWords => (coin.venue ? VENUES[coin.venue] : fallback);
