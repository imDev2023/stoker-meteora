// The config registry (stoker-meteora #10 and #11, ADR 0031): the DBC configs the platform has made, keyed by Quote
// Asset, launch options and Graduation Target, and the one place that makes a new one. A config pins all three for good
// and can never be closed or changed, so a launch asks for its key and gets a config's address: the one already there,
// or one made now, by the operations wallet, the first time the key is asked for. What a config cost is booked on the
// Ledger. Which target is offered for an asset is ./quotes. `docs/features/config-registry.md`.
import { createHmac } from "node:crypto";
import { Keypair, PublicKey, type Connection } from "@solana/web3.js";
import { and, eq } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import { LAUNCH_SHAPE, WSOL_MINT } from "@launchpad/chain";
import {
  buildConfig, ConfigRefusedError, createConfigIx, creatorLockAmount, LAUNCH_OPTIONS, launchCurve, launchOptionsKey, readLaunchConfig,
  type BuiltConfig, type LaunchOptions as ConfigOptions,
} from "@launchpad/chain/meteora";
import { launchConfigs, ledgerEntries, type Db } from "@launchpad/db";
import type { Config } from "../../env";
import { watchAddresses } from "../../helius";
import { quoteTicker } from "../../quotes/ticker";
import type { LaunchOptions, VenueContext } from "../venue";
import { LandedFailure, loadConfig, sendAndLand } from "./chain";
import { lockDaySeconds, lockStep } from "./creatorLock";
import { quotePairing } from "./pairing";

const VENUE = "meteora" as const;

/**
 * What a config is made for: a Quote Asset, the Graduation Target in its raw units, and the launch options it carries,
 * with the length of a day of a Creator Lock's cliff on this deployment (`configDay`).
 */
export type ConfigKey = { quoteMint: PublicKey; target: bigint; options: ConfigOptions; lockDaySeconds: number };

/** The part of every key that is the deployment's own: how long a day of a Creator Lock's cliff lasts here. */
export const configDay = (cfg: Pick<Config, "creatorLockDaySeconds">) => ({ lockDaySeconds: lockDaySeconds(cfg) });

/** A config of the registry, as the Indexer and the read API need it: what it pins, and the curve that follows from it. */
export type RegisteredConfig = {
  address: string;
  quoteMint: string;
  target: bigint;
  options: ConfigOptions;
  /** The curve's start price and its one liquidity, for the price it stood at with any reserve. */
  curve: { sqrtStartPrice: bigint; liquidity: bigint };
  /** The coins the curve sells, raw units: the launch shape's sale to within DBC's rounding, less a Creator Lock. */
  sold: bigint;
};

/**
 * The launch options a Creator's choices come to on this venue, as a config carries them. The one place a choice is
 * opened or refused: a standard coin, a Creator Lock's steps and a coin with a tax launch, the tax at whatever rate the
 * launch modes admit (`REWARD_TAX_RATES`, which `buildConfig` holds every config to again). A tax is a config's own and
 * says nothing of what it is for: a Reward Launch's and a Stoke Launch's are one config, and which of the two a coin is
 * stays the Launch's own record (`launchConfig` in ./launch refuses the launch type this venue does not carry yet). A
 * coin with a tax has no Creator Lock (ADR 0031). A refusal is in words for the Creator.
 */
export function configOptions(cfg: Pick<Config, "creatorLockDaySeconds">, o: Pick<LaunchOptions, "rewardTaxBps" | "lock">): ConfigOptions {
  if (o.rewardTaxBps) {
    // The launch modes refuse the two together before anything is priced (`creatorLockProblem`); this is the same rule
    // met by any other way in.
    if (o.lock) throw new HTTPException(422, { message: "A coin with a tax can't have a Creator Lock. Leave the lock out, or launch a standard coin." });
    return { taxBps: o.rewardTaxBps };
  }
  if (!o.lock) return {};
  // The launch modes refuse a lock that is no step before anything is priced (`creatorLockProblem`); this is the same
  // rule met by any other way in.
  const creatorLock = lockStep(cfg, o.lock);
  if (!creatorLock) throw new HTTPException(422, { message: "A Creator Lock is one of the steps this platform offers. Choose a size and a lock time from them." });
  return { creatorLock };
}

/**
 * A Creator Lock as the Launch records it, from the step a config carries: its coins, and the seconds after the curve
 * sells out when it is released, all at once.
 */
export const lockOf = (cfg: Pick<Config, "creatorLockDaySeconds">, options: ConfigOptions) =>
  options.creatorLock
    ? { lockedAmount: creatorLockAmount(options.creatorLock).toString(), cliffSeconds: options.creatorLock.cliffDays * lockDaySeconds(cfg), unlockSeconds: 0 }
    : null;

/** The config for a key, as `create_config2` takes it; a key no config can be built for is refused in words for the Creator. */
export function builtConfig(key: Pick<ConfigKey, "target" | "options" | "lockDaySeconds">): BuiltConfig {
  try {
    return buildConfig({ target: key.target, ...key.options, lockDaySeconds: key.lockDaySeconds });
  } catch (e) {
    if (e instanceof ConfigRefusedError) throw new HTTPException(422, { message: e.message });
    throw e;
  }
}

const optionsNamed = (name: string) => LAUNCH_OPTIONS.find((o) => launchOptionsKey(o) === name) ?? null;

function registered(row: typeof launchConfigs.$inferSelect): RegisteredConfig {
  const options = optionsNamed(row.options);
  if (!options) throw new Error(`the config ${row.config} is registered with launch options nobody knows, ${row.options}`);
  const target = BigInt(row.graduationTarget);
  const curve = launchCurve(target, options);
  return {
    address: row.config, quoteMint: row.quoteMint, target, options,
    curve: { sqrtStartPrice: curve.sqrtStartPrice, liquidity: curve.point.liquidity },
    sold: curve.swapBaseAmount,
  };
}

// A row is never changed or deleted, so a config found once is known for as long as the Worker lives. A config that is
// not found is asked for again: it may be made the next moment.
const byAddress = new Map<string, RegisteredConfig>();

/** The registry's config at an address, or null: the Indexer takes a launch, a trade or a Graduation for ours only on one of these. */
export async function registeredConfig(db: Db, address: string): Promise<RegisteredConfig | null> {
  const known = byAddress.get(address);
  if (known) return known;
  const [row] = await db.select().from(launchConfigs).where(and(eq(launchConfigs.venue, VENUE), eq(launchConfigs.config, address))).limit(1);
  if (!row) return null;
  const config = registered(row);
  byAddress.set(address, config);
  return config;
}

/** The registry's config for a key, or null when none has been made yet. */
export async function findConfig(db: Db, key: ConfigKey): Promise<RegisteredConfig | null> {
  const [row] = await db
    .select()
    .from(launchConfigs)
    .where(and(
      eq(launchConfigs.venue, VENUE), eq(launchConfigs.quoteMint, key.quoteMint.toBase58()), eq(launchConfigs.options, launchOptionsKey(key.options)),
      eq(launchConfigs.graduationTarget, key.target.toString()),
    ))
    .limit(1);
  return row ? registered(row) : null;
}

/**
 * The key a config's account is created with: derived from the operations wallet's own key, the Quote Asset and the
 * config's whole content, so the same wallet asked twice for the same config, by two requests at once or from two
 * databases, arrives at one address and never pays for a second. Nobody else can create an account there, since that
 * takes this key's signature; a change to what `buildConfig` writes (a fee, the shape) gives a new address by itself.
 */
export function configKeypair(operations: Keypair, quoteMint: PublicKey, built: BuiltConfig): Keypair {
  const content = createConfigIx(built, {
    config: PublicKey.default, feeClaimer: operations.publicKey, leftoverReceiver: operations.publicKey, quoteMint, payer: operations.publicKey,
  }).data;
  return Keypair.fromSeed(createHmac("sha256", operations.secretKey).update("stoker dbc config v1:").update(quoteMint.toBuffer()).update(content).digest());
}

/** The address a key's config has, or will have once it is made. */
export const configAddress = (operations: Keypair, key: ConfigKey) => configKeypair(operations, key.quoteMint, builtConfig(key)).publicKey;

/** Whether the account at an address is the config a key asks for, held by our wallet: what makes a config found on chain ours. */
async function isOurs(connection: Connection, address: PublicKey, operations: PublicKey, key: ConfigKey) {
  const stored = await loadConfig(connection, address);
  if (!stored) return null;
  const read = readLaunchConfig(stored, key.lockDaySeconds);
  return Boolean(
    read && read.target === key.target && launchOptionsKey(read.options) === launchOptionsKey(key.options) && stored.quoteMint.equals(key.quoteMint) &&
      stored.feeClaimer.equals(operations) && stored.leftoverReceiver.equals(operations),
  );
}

/** The Ledger's kind for what a config cost the operations wallet (`packages/contract/src/revenue.ts`). */
const COST_KIND = "launch_config";
/** How far back a config's own transactions are read to find the one that created it: one page. */
const CREATION_SEARCH = 1_000;
const TRANSACTION_TRIES = 20;
const TRANSACTION_WAIT_MS = 250;

/** A config's creating transaction as the chain has it: when it landed, and what the wallet that paid for it paid, rent and fee. */
async function creation(connection: Connection, signature: string, payer: PublicKey) {
  for (let attempt = 0; attempt < TRANSACTION_TRIES; attempt++) {
    const tx = await connection.getTransaction(signature, { commitment: "confirmed", maxSupportedTransactionVersion: 0 });
    if (tx?.meta) {
      // The fee payer is a transaction's first account.
      if (!tx.transaction.message.staticAccountKeys[0]?.equals(payer) || tx.meta.err) return null;
      const paid = BigInt(tx.meta.preBalances[0]!) - BigInt(tx.meta.postBalances[0]!);
      return { signature, slot: tx.slot, blockTime: tx.blockTime ? new Date(tx.blockTime * 1000) : new Date(), paid };
    }
    // A node answers a transaction's status a moment before it can hand out the transaction itself.
    await new Promise((r) => setTimeout(r, TRANSACTION_WAIT_MS));
  }
  return null;
}

/**
 * The transaction that created a config found on chain already made, when the operations wallet paid for it: the
 * oldest of the config's own transactions. Null when its history is longer than one page (a busy config adopted by a
 * new database, whose cost another database booked) or somebody else paid.
 */
async function tracedCreation(connection: Connection, address: PublicKey, payer: PublicKey) {
  const history = await connection.getSignaturesForAddress(address, { limit: CREATION_SEARCH }, "confirmed");
  const oldest = history.at(-1);
  if (!oldest || history.length === CREATION_SEARCH) return null;
  return creation(connection, oldest.signature, payer);
}

/**
 * The config for a key: the registry's, or one made now. The operations wallet pays its rent and is its fee claimer and
 * its leftover receiver, so the fees of every coin on it and its graduated liquidity are the platform's. Safe to run
 * twice at once: both runs derive the same address, one creates the account, and the other finds it there.
 *
 * What the config cost, its rent and its transaction's fee, goes on the Ledger as a `launch_config` entry keyed by the
 * creating transaction, so a second booking of the same config writes nothing.
 */
export async function ensureConfig({ db, cfg, connection }: VenueContext, operations: Keypair, key: ConfigKey): Promise<PublicKey> {
  const found = await findConfig(db, key);
  if (found) return new PublicKey(found.address);
  const built = builtConfig(key);
  const account = configKeypair(operations, key.quoteMint, built);
  const address = account.publicKey;
  let signature: string | null = null;
  if ((await isOurs(connection, address, operations.publicKey, key)) === null) {
    // A Token-2022 Quote Asset that DBC takes only by Meteora's badge has the badge named when its config is made.
    const { quoteBadged, blocked } = await quotePairing(connection, key.quoteMint, quoteTicker({ symbol: null, mint: key.quoteMint.toBase58() }));
    if (blocked) throw new HTTPException(422, { message: blocked });
    const create = createConfigIx(built, {
      config: address, feeClaimer: operations.publicKey, leftoverReceiver: operations.publicKey, quoteMint: key.quoteMint, payer: operations.publicKey, quoteBadged,
    });
    signature = await sendAndLand(connection, operations, [create], [account], `creating the launch config ${address.toBase58()}`).catch((e: unknown) => {
      // Another run created it between the look and the send: the account is then there, and checked below like any other.
      if (e instanceof LandedFailure) return null;
      throw e;
    });
  }
  if (!(await isOurs(connection, address, operations.publicKey, key)))
    throw new Error(`the account at ${address.toBase58()} is not the launch config ${launchOptionsKey(key.options)} for ${key.quoteMint.toBase58()} at ${key.target}`);
  const created = signature ? await creation(connection, signature, operations.publicKey) : await tracedCreation(connection, address, operations.publicKey);
  if (created)
    await db
      .insert(ledgerEntries)
      .values({
        signature: created.signature, eventIndex: 0, kind: COST_KIND, assetMint: WSOL_MINT.toBase58(), assetDecimals: 9, amount: created.paid.toString(),
        source: operations.publicKey.toBase58(), destination: address.toBase58(), slot: created.slot, blockTime: created.blockTime,
      })
      .onConflictDoNothing();
  // Every launch and curve trade on the config names it, so the webhook follows the platform's coins by watching it.
  await watchAddresses(cfg, [address.toBase58()]);
  await db
    .insert(launchConfigs)
    .values({
      config: address.toBase58(), venue: VENUE, quoteMint: key.quoteMint.toBase58(), options: launchOptionsKey(key.options),
      graduationTarget: key.target.toString(), createdSignature: created?.signature ?? signature,
    })
    .onConflictDoNothing();
  return address;
}

/** The launch shape's supply, which every config of ours fixes. */
export const SUPPLY = LAUNCH_SHAPE.supply;
