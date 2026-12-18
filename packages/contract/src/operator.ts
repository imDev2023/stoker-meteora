import { z } from "zod";
import { Chain } from "./chains";
import { JobRun } from "./revenue";
import { LaunchVenue } from "./venues";

/**
 * The operator view and fee-change announcements (#22). The view is behind the operator token; announcements are public,
 * so a change to the fees new coins launch with never comes as a surprise.
 */

/** Everything at a glance, for support. */
export const OperatorOverview = z.object({
  launches: z.object({
    total: z.number().int(),
    byStatus: z.object({ live: z.number().int(), graduating: z.number().int(), graduated: z.number().int() }),
    /** Reward Launches among them. */
    reward: z.number().int(),
  }),
  rewardRounds: z.object({ paying: z.number().int(), paid: z.number().int() }),
  /** Buy-and-burn transactions so far. */
  burns: z.number().int(),
  /**
   * Permanent metadata (#44): Launches whose image and metadata JSON are on Arweave, and launched ones still waiting
   * for the Metadata Upload job (an item signed for a launch that never landed is neither).
   */
  metadataUploads: z.object({ uploaded: z.number().int(), pending: z.number().int() }),
  /** The latest run of each scheduled job. */
  jobs: z.array(JobRun),
  openAlerts: z.number().int(),
  /** What the platform collects of a trade, as the configs new coins launch on have it, in basis points: on the curve, and in the pool after Graduation. */
  fees: z.object({ curveBps: z.number(), poolBps: z.number() }),
});
export type OperatorOverview = z.infer<typeof OperatorOverview>;

/**
 * One launch config of the config registry (stoker-meteora #11, `docs/features/config-registry.md`): a config the
 * platform made on a venue whose configs are its own, with what it pins and what it cost.
 */
export const OperatorLaunchConfig = z.object({
  /** The config's address on chain. */
  config: z.string(),
  venue: LaunchVenue,
  /** The Quote Asset it pins; its ticker and decimals are null for a mint the Quote Registry no longer lists. */
  quote: z.object({ mint: z.string(), symbol: z.string().nullable(), decimals: z.number().int().nullable() }),
  /** The launch options it carries, by their stable name: `standard`, `lock-<basis points>-<days>d` or `tax-<basis points>`. */
  options: z.string(),
  /** The Graduation Target it pins, in the Quote Asset's raw units. */
  graduationTarget: z.string().regex(/^\d+$/),
  /** Whether new launches are still prepared on it: its target is the one the Quote Registry offers for its asset now, and its fees and launch shape are today's. */
  offered: z.boolean(),
  createdAt: z.iso.datetime(),
  /** How long ago it was made, in seconds. */
  ageSeconds: z.number().int(),
  /** The transaction that created it; null for a config found on chain already made, whose creation could not be traced. */
  createdSignature: z.string().nullable(),
  /** What it cost the operations wallet, rent and fee, in lamports, as the Ledger has it (`launch_config`); null when nothing was booked here. */
  costLamports: z.string().regex(/^\d+$/).nullable(),
  /** The coins launched on it so far, whoever sent the launch. */
  launches: z.number().int(),
});
export type OperatorLaunchConfig = z.infer<typeof OperatorLaunchConfig>;

/** Every config of the registry, newest first. */
export const OperatorLaunchConfigList = z.object({ configs: z.array(OperatorLaunchConfig) });
export type OperatorLaunchConfigList = z.infer<typeof OperatorLaunchConfigList>;

/**
 * Operator: announces new fees (#22). A coin keeps the fees of the launch config it launched on for good (ADR 0031), so a
 * change is for the coins launched after it: the operator announces it no sooner than the lead time ahead
 * (`schedule.feeChangeLeadSeconds` on `GET /v1/platform`), and releases the API with the new figures when its time comes.
 */
export const AnnounceFeeChange = z.object({
  /** What a trader pays on a new coin's curve, all of it, in basis points of the trade. */
  curveBps: z.number().int().min(0).max(10_000),
  /** The same in the pool it graduates into. */
  poolBps: z.number().int().min(0).max(10_000),
  effectiveAt: z.iso.datetime(),
  note: z.string().trim().max(500).optional(),
});
export type AnnounceFeeChange = z.infer<typeof AnnounceFeeChange>;

/**
 * Where an announced change stands: `announced` before its time; `in_force` once its time has come and new coins launch
 * with its figures; `due` when its time has come and they have not yet; `replaced` by a later one, or by other fees new coins have
 * launched with since.
 */
export const FeeAnnouncementState = z.enum(["announced", "due", "in_force", "replaced"]);
export type FeeAnnouncementState = z.infer<typeof FeeAnnouncementState>;

export const FeeAnnouncement = z.object({
  id: z.string(),
  curveBps: z.number().int(),
  poolBps: z.number().int(),
  note: z.string().nullable(),
  announcedAt: z.iso.datetime(),
  effectiveAt: z.iso.datetime(),
  state: FeeAnnouncementState,
});
export type FeeAnnouncement = z.infer<typeof FeeAnnouncement>;

/** Newest effective time first. */
export const FeeAnnouncementList = z.object({ announcements: z.array(FeeAnnouncement) });
export type FeeAnnouncementList = z.infer<typeof FeeAnnouncementList>;

/**
 * Operator: each EVM chain's keys (ADR 0030, story 47): the Admin and the three server keys, each with its address on
 * the chain, what it can and cannot do, and whether this API holds the key (a Worker secret); and the Keeper's native
 * balance, which pays every job's gas and the chain's Volume Rebates (#254).
 */
export const EvmKey = z.object({
  role: z.enum(["admin", "round_key", "ladder_key", "keeper"]),
  /** The address the chain's StokerKeys names; null when the role is held by nobody (revoked, or never appointed). */
  address: z.string().nullable(),
  /** Whether this API holds the role's key, and it is the address the chain names. Never for the Admin, a hardware wallet. */
  heldByApi: z.boolean(),
  /** What the role can do, and what no key of ours can do. */
  can: z.array(z.string()),
  cannot: z.array(z.string()),
});
export type EvmKey = z.infer<typeof EvmKey>;

export const EvmChainKeys = z.object({
  chain: Chain,
  name: z.string(),
  keys: z.array(EvmKey),
  keeper: z.object({
    /** The Keeper's native balance in raw units of the chain's native asset; null when the API holds no Keeper key. */
    balance: z.string().nullable(),
    symbol: z.string(),
    decimals: z.number().int(),
    /** Below this the chain's `keeper_low` alert is open and the Keeper pays no Volume Rebate. */
    minBalance: z.string(),
    low: z.boolean(),
  }),
});
export type EvmChainKeys = z.infer<typeof EvmChainKeys>;

export const EvmKeysPage = z.object({ chains: z.array(EvmChainKeys), problem: z.string().nullable() });
export type EvmKeysPage = z.infer<typeof EvmKeysPage>;

/**
 * Operator: the owner's record of an EVM chain's Burn budget carried to Solana by hand (ADR 0030): what left the Admin's
 * address on the EVM chain, in which transaction, and what reached the operations wallet on Solana, in which. The
 * Ledger gains one entry on each side; Solana's Burn may spend what arrived, and the EVM chain's budget is the less.
 */
export const RecordBurnCarry = z.object({
  chain: Chain.exclude(["solana"]),
  /** The EVM chain's transaction from the Admin's address. */
  evmTransaction: z.string().regex(/^0x[0-9a-fA-F]{64}$/),
  /** What left, in raw units of the chain's native asset. */
  amount: z.string().regex(/^[1-9]\d*$/),
  /** The Solana transaction that paid the operations wallet, and the lamports it paid. */
  solanaSignature: z.string().regex(/^[1-9A-HJ-NP-Za-km-z]{64,88}$/),
  lamports: z.string().regex(/^[1-9]\d*$/),
});
export type RecordBurnCarry = z.infer<typeof RecordBurnCarry>;
