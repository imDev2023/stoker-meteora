// The config registry (stoker-meteora #10 and #11, ADR 0031): the DBC configs the platform has made, and the one place
// that makes a new one. A config pins a Quote Asset, launch options and a Graduation Target for good, with the fees and
// the launch shape of the code that made it, and can never be closed or changed. So a launch asks for its key (the first
// three) and gets the address of the config that key makes today (`nextConfig`): the one already there, or one made now,
// by the operations wallet. After a fee or the shape has changed that is another address (#90): the next launch makes a
// new config, and the old one keeps its row, since coins live on it. What a config cost is booked on the Ledger. Which
// target is offered for an asset is ./quotes. `docs/features/config-registry.md`.
import { createHmac } from "node:crypto";
import { Keypair, PublicKey, type Connection } from "@solana/web3.js";
import type BN from "bn.js";
import { and, eq, inArray } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import { WSOL_MINT, type CreatorLock } from "@launchpad/chain";
import {
  buildConfig, configCreatorLock, ConfigRefusedError, createConfigIx, LAUNCH_OPTIONS, launchOptionsKey, readLaunchConfig,
  type BuiltConfig, type LaunchOptions as ConfigOptions,
} from "@launchpad/chain/meteora";
import { launchConfigs, ledgerEntries, quoteAssets, type Db } from "@launchpad/db";
import type { Config } from "../../env";
import { watchAddresses } from "../../helius";
import { quoteTicker } from "../../quotes/ticker";
import type { LaunchOptions, VenueContext } from "../venue";
import { LandedFailure, loadConfig, sendAndLand, type ConfigAccount } from "./chain";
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

/**
 * A config of the registry, as the Indexer needs it, read from its own account: what a coin on it launched with is the
 * config's, whatever the launch shape and the launch options are by now.
 */
export type RegisteredConfig = {
  /** The Graduation Target, in the Quote Asset's raw units. */
  target: BN;
  /** The coin's whole supply, and the coins the curve sells: the shape's sale to within DBC's rounding, less a Creator Lock. */
  supply: BN;
  sold: BN;
  /** The coin's tax in basis points, or null for a standard coin. */
  taxBps: number | null;
  /** The Creator Lock: its coins, and the seconds after the curve sells out when it is released, all at once. */
  lock: CreatorLock | null;
  /** The curve's start price and its one liquidity, for the price it stood at with any reserve. */
  curve: { sqrtStartPrice: bigint; liquidity: bigint };
};

/**
 * The launch options a Creator's choices come to on this venue, as a config carries them. The one place a choice is
 * opened or refused: a standard coin, a Creator Lock's steps and a coin with a tax launch, the tax at whatever rate the
 * launch modes admit (`REWARD_TAX_RATES`, which `buildConfig` holds every config to again). A tax is a config's own and
 * says nothing of what it is for: a Reward Launch's and a Stoke Launch's are one config, and which of the two a coin is
 * stays the Launch's own record. A coin with a tax has no Creator Lock (ADR 0031). A refusal is in words for the Creator.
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

/** The config for a key, as `create_config2` takes it; a key no config can be built for is refused in words for the Creator. */
export function builtConfig(key: Pick<ConfigKey, "target" | "options" | "lockDaySeconds">): BuiltConfig {
  try {
    return buildConfig({ target: key.target, ...key.options, lockDaySeconds: key.lockDaySeconds });
  } catch (e) {
    if (e instanceof ConfigRefusedError) throw new HTTPException(422, { message: e.message });
    throw e;
  }
}

const big = (v: BN) => BigInt(v.toString());

function readConfig(stored: ConfigAccount): RegisteredConfig {
  const lock = configCreatorLock(stored);
  return {
    target: stored.migrationQuoteThreshold, supply: stored.preMigrationTokenSupply, sold: stored.swapBaseAmount,
    taxBps: stored.transferFeeFlag === 1 ? stored.transferFeeBasisPoints : null,
    lock: lock && { lockedAmount: lock.amount, cliffSeconds: lock.cliffSeconds, unlockSeconds: 0 },
    curve: { sqrtStartPrice: big(stored.sqrtStartPrice), liquidity: big(stored.curve[0]!.liquidity) },
  };
}

const registryRows = (db: Db, addresses: string[]) =>
  db.select().from(launchConfigs).where(and(eq(launchConfigs.venue, VENUE), inArray(launchConfigs.config, addresses)));

// A row is never changed or deleted, and neither is a config, so one found once is known for as long as the Worker
// lives. One that is not found is asked for again: it may be made the next moment.
const byAddress = new Map<string, RegisteredConfig>();

/** The registry's config at an address, or null: the Indexer takes a launch, a trade or a Graduation for ours only on one of these. */
export async function registeredConfig({ db, connection }: Pick<VenueContext, "db" | "connection">, address: PublicKey): Promise<RegisteredConfig | null> {
  const key = address.toBase58();
  const known = byAddress.get(key);
  if (known) return known;
  if (!(await registryRows(db, [key])).length) return null;
  const stored = await loadConfig(connection, address);
  if (!stored) throw new Error(`the registry's config ${key} could not be read from the chain`);
  const config = readConfig(stored);
  byAddress.set(key, config);
  return config;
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

/**
 * The config the next launch of a key is made on, whether it has been made yet or not: what it is made with today, and
 * the account it is at. Everything that speaks of "the config" of a new launch asks here, so a changed fee or launch
 * shape reaches the launch, the fees the read API states and the config it names together.
 */
export function nextConfig(operations: Keypair, key: ConfigKey): { built: BuiltConfig; account: Keypair; address: PublicKey } {
  const built = builtConfig(key);
  const account = configKeypair(operations, key.quoteMint, built);
  return { built, account, address: account.publicKey };
}

/**
 * Which of these configs new launches are still made on: each whose Graduation Target is the one its Quote Asset offers
 * now, and whose address is the one its key derives today. The others stay in the registry, their coins untouched.
 */
export async function offeredConfigs({ db, cfg }: Pick<VenueContext, "db" | "cfg">, operations: Keypair, addresses: string[]): Promise<Set<string>> {
  if (!addresses.length) return new Set();
  const rows = await db
    .select({ config: launchConfigs.config, quoteMint: launchConfigs.quoteMint, options: launchConfigs.options, target: launchConfigs.graduationTarget })
    .from(launchConfigs)
    .innerJoin(quoteAssets, and(eq(quoteAssets.mint, launchConfigs.quoteMint), eq(quoteAssets.graduationTarget, launchConfigs.graduationTarget)))
    .where(and(eq(launchConfigs.venue, VENUE), inArray(launchConfigs.config, addresses)));
  const offered = rows.filter((row) => {
    // A name no option has any more is a config of a step that was taken away.
    const options = LAUNCH_OPTIONS.find((o) => launchOptionsKey(o) === row.options);
    return options && nextConfig(operations, { quoteMint: new PublicKey(row.quoteMint), target: BigInt(row.target), options, ...configDay(cfg) }).address.toBase58() === row.config;
  });
  return new Set(offered.map((row) => row.config));
}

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
 * The config the next launch of a key is made on (`nextConfig`): the registry's, or one made now. The operations wallet
 * pays its rent and is its fee claimer and its leftover receiver, so the fees of every coin on it and its graduated
 * liquidity are the platform's. Safe to run twice at once: both runs derive the same address, one creates the account,
 * and the other finds it there.
 *
 * What the config cost, its rent and its transaction's fee, goes on the Ledger as a `launch_config` entry keyed by the
 * creating transaction, so a second booking of the same config writes nothing.
 */
export async function ensureConfig({ db, cfg, connection }: VenueContext, operations: Keypair, key: ConfigKey): Promise<PublicKey> {
  const { built, account, address } = nextConfig(operations, key);
  if ((await registryRows(db, [address.toBase58()])).length) return address;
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
    .onConflictDoNothing({ target: launchConfigs.config });
  return address;
}
