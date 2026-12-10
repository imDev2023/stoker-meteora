// LaunchLab's side of the Quote Registry: every GlobalConfig is a Quote Asset, and our curve rule for it is what holds
// a launch against it to the launch shape and to a Graduation Target near the latest price (ADR 0005).
import { PublicKey, Transaction, type Connection, type Keypair, type TransactionInstruction } from "@solana/web3.js";
import {
  createCurveRuleIx, creatorLockCapBps, listGlobalConfigs, readCurveRuleGroups, RULE_GROUP, updateCurveRuleIx, type RuleConstraint,
} from "@launchpad/chain";
import type { LaunchRule, VenueContext, VenueQuoteAsset } from "../venue";
import { bandOf, lockCapOf, ruleUpdate } from "./rules";

/** Every LaunchLab GlobalConfig is a Quote Asset: its quote mint, with the room it leaves for a Creator Lock (ADR 0023). */
export async function quoteAssets({ cfg, connection }: VenueContext): Promise<VenueQuoteAsset[]> {
  const configs = await listGlobalConfigs(connection, cfg.launchlab);
  return configs.map((config) => ({
    mint: config.quoteMint,
    config: config.address,
    maxShareFeeRate: config.maxShareFeeRate.toNumber(),
    creatorLockCapBps: creatorLockCapBps(config),
  }));
}

/** A LaunchLab Quote Asset's GlobalConfig, which every asset this venue lists has. */
function globalConfigOf(asset: VenueQuoteAsset): PublicKey {
  if (!asset.config) throw new Error(`the Quote Asset ${asset.mint.toBase58()} was listed without a GlobalConfig`);
  return asset.config;
}

/**
 * Brings our curve rule for each Quote Asset in line with its Graduation Target. Rule writes are signed by the
 * operations wallet as the curve rule manager. Safe to run twice at once: both write the same rules.
 */
export async function syncLaunchRules(
  { cfg, connection }: VenueContext, operations: Keypair, assets: { asset: VenueQuoteAsset; ticker: string; target: bigint | null; exact: boolean }[], maxWrites: number,
): Promise<{ rules: Map<string, LaunchRule>; missing: number; landed: number; failed: number }> {
  const globalConfigs = assets.map((q) => globalConfigOf(q.asset));
  const before = await readCurveRuleGroups(connection, cfg.launchlab, cfg.platformConfig, globalConfigs);
  // Each rule has two groups, one per kind of Launch, kept in step: a standard coin's, and a Reward Launch's taxed coin's.
  // Both admit a Creator Lock up to what the asset's GlobalConfig leaves room for (ADR 0023), or none where it leaves none.
  const writes = assets.flatMap((q) => {
    const rule = before.get(globalConfigOf(q.asset).toBase58()) ?? null;
    const maxLockBps = q.asset.creatorLockCapBps;
    const groups: { id: number; next: RuleConstraint[] }[] = [];
    for (const [id, kind] of [[RULE_GROUP.standard, "standard"], [RULE_GROUP.reward, "reward"]] as const) {
      const next = ruleUpdate(rule ? (rule.get(id) ?? []) : null, q.target, q.exact, kind, maxLockBps);
      if (next) groups.push({ id, next });
    }
    if (!groups.length) return [];
    return [{
      missing: rule === null,
      ixs: [
        ...(rule === null ? [createCurveRuleIx(cfg.launchlab, operations.publicKey, cfg.platformConfig, globalConfigOf(q.asset))] : []),
        ...groups.map((g) => updateCurveRuleIx(cfg.launchlab, operations.publicKey, cfg.platformConfig, globalConfigOf(q.asset), g.id, g.next)),
      ],
    }];
  });
  // A Quote Asset without a rule account is unrestricted, so closing those gaps goes first; the rest wait for the next
  // run when there are more than one run writes (QUOTE_RULE_WRITES_MAX), as on a first run over mainnet's hundreds.
  writes.sort((a, b) => Number(b.missing) - Number(a.missing));
  const sent = await sendInstructionGroups(connection, operations, writes.slice(0, maxWrites).map((w) => w.ixs));
  const afterGroups = writes.length ? await readCurveRuleGroups(connection, cfg.launchlab, cfg.platformConfig, globalConfigs) : before;
  // What the rule on-chain admits now, read back: a write that failed leaves the band and the cap where they were.
  const rules = new Map(assets.map((q): [string, LaunchRule] => {
    const rule = afterGroups.get(globalConfigOf(q.asset).toBase58());
    const standard = rule ? (rule.get(RULE_GROUP.standard) ?? []) : null;
    return [q.asset.mint.toBase58(), { band: bandOf(standard), creatorLockCapBps: lockCapOf(standard) }];
  }));
  // GlobalConfigs that had no rule account when the run began (unrestricted until this run's write landed).
  return { rules, missing: writes.filter((w) => w.missing).length, landed: sent.landed, failed: sent.failed };
}

const TX_MAX_BYTES = 1232;
/** Transactions in flight at once: under a Worker's six concurrent connections, and gentle on a rate-limited RPC. */
const PARALLEL_SENDS = 4;
/** Any well-formed hash does to measure a transaction: its size doesn't depend on the blockhash. */
const SIZING_BLOCKHASH = PublicKey.default.toBase58();

type SendOutcome = { landed: number; failed: number };

/**
 * Packs instruction groups into as few transactions as fit (one asset's two group updates are 772 bytes, so in practice
 * one asset a transaction and one base fee a band move) and sends them a few at a time, each batch with a fresh
 * blockhash and confirmed (or expired) before the next: on the first mainnet run, ten sends at once with one blockhash
 * for the whole run were stretched by the RPC's throttling past the blockhash's validity, so most were rejected
 * ("Blockhash not found") or cancelled by the Worker's connection cap, while the run reported every write as made.
 * Failures are logged and counted, not thrown: the caller re-reads the chain, so a failed write shows up as a rule left
 * as it was. Polls signature statuses because Workers can't hold the websocket `confirmTransaction` uses.
 */
async function sendInstructionGroups(connection: Connection, payer: Keypair, groups: TransactionInstruction[][]): Promise<SendOutcome> {
  const outcome: SendOutcome = { landed: 0, failed: 0 };
  if (!groups.length) return outcome;
  // web3.js serializes into a packet-sized buffer and throws past it, so a message too large to measure doesn't fit either.
  const sizeOf = (ixs: TransactionInstruction[]) => {
    try {
      return new Transaction({ feePayer: payer.publicKey, blockhash: SIZING_BLOCKHASH, lastValidBlockHeight: 0 }).add(...ixs).serializeMessage().length + 1 + 64;
    } catch {
      return Infinity;
    }
  };
  const packed: { ixs: TransactionInstruction[]; groups: number }[] = [];
  for (const group of groups) {
    const last = packed.at(-1);
    if (last && sizeOf([...last.ixs, ...group]) <= TX_MAX_BYTES) {
      last.ixs.push(...group);
      last.groups += 1;
    } else packed.push({ ixs: [...group], groups: 1 });
  }
  for (let i = 0; i < packed.length; i += PARALLEL_SENDS) {
    const batch = packed.slice(i, i + PARALLEL_SENDS);
    const { blockhash, lastValidBlockHeight } = await connection.getLatestBlockhash("confirmed");
    const sent = await Promise.allSettled(
      batch.map((p) => {
        const tx = new Transaction({ feePayer: payer.publicKey, blockhash, lastValidBlockHeight }).add(...p.ixs);
        tx.sign(payer);
        return connection.sendRawTransaction(tx.serialize());
      }),
    );
    const pending: { signature: string; groups: number }[] = [];
    sent.forEach((s, j) => {
      const groupsIn = batch[j]!.groups;
      if (s.status === "fulfilled") pending.push({ signature: s.value, groups: groupsIn });
      else {
        outcome.failed += groupsIn;
        console.error("curve rule write rejected", s.reason);
      }
    });
    while (pending.length) {
      const { value } = await connection.getSignatureStatuses(pending.map((p) => p.signature));
      for (let k = value.length - 1; k >= 0; k--) {
        const status = value[k];
        const p = pending[k]!;
        if (status?.err) {
          console.error("curve rule write failed", p.signature, status.err);
          outcome.failed += p.groups;
          pending.splice(k, 1);
        } else if (status?.confirmationStatus === "confirmed" || status?.confirmationStatus === "finalized") {
          outcome.landed += p.groups;
          pending.splice(k, 1);
        }
      }
      if (!pending.length) break;
      if ((await connection.getBlockHeight("confirmed")) > lastValidBlockHeight) {
        for (const p of pending) console.error("curve rule write expired", p.signature);
        outcome.failed += pending.reduce((n, p) => n + p.groups, 0);
        break;
      }
      await new Promise((r) => setTimeout(r, 500));
    }
  }
  return outcome;
}
