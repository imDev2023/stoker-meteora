// What the platform collects on Meteora, as the Fee Collector claims it (ADR 0031), coin by coin:
// - a curve's trading fees, the platform's four fifths of what its trades paid (`claim_trading_fee`);
// - a graduated pool's fees, through the one locked position the platform holds (`claim_position_fee`);
// - a Graduation's surplus, the platform's part of what the curve raised above its target (`partner_withdraw_surplus`),
//   claimed with the last of the curve's fees. On a config of ours that is a raw unit of rounding at most: the curve
//   ends at the Graduation price, and DBC refuses a buy that asks it for more (`InsufficientLiquidity`, 6033).
// Meteora's fifth of every fee never passes through here: it stays with the programs.
//
// DBC has no vault that serves many coins, so there is a claim for every coin that trades. Which coins have one worth
// sending is known before the chain is asked: an indexed trade says what it paid the platform, and the Ledger says what
// has been claimed since. So a run reads the chain only for the coins whose unclaimed fees are worth the collection
// minimum, the largest first, and sends at most `CLAIMS_PER_RUN` of each kind; the rest wait for the next run.
import { PublicKey, type Connection } from "@solana/web3.js";
import { TOKEN_2022_PROGRAM_ID, TOKEN_PROGRAM_ID } from "@solana/spl-token";
import { and, eq, sql } from "drizzle-orm";
import type { RawTransaction } from "@launchpad/chain";
import {
  curveClaimInstructions, curveClaimsWaiting, decodeCurve, decodeGraduatedPool, decodeMeteoraClaims, decodePosition, graduatedPoolKeys, METEORA_SHARES,
  positionClaimInstructions, positionFeesWaiting, type CurveKeys,
} from "@launchpad/chain/meteora";
import { curves, graduations, jobTransactions, launches, ledgerEntries, quoteAssets, trades } from "@launchpad/db";
import type { Config } from "../../env";
import { valuer } from "../../fees/value";
import type { FeeClaim, RevenueMovement, VenueContext } from "../venue";
import { loadConfig } from "./chain";
import { lockedPosition } from "./position";

/**
 * How many claims of each kind one run sends: a curve's, and a locked position's. A claim is a transaction, sent and
 * waited for, so the number keeps a run within a Cron Trigger's time and a Worker's subrequests however many coins
 * trade; what a run leaves is first in line for the next, since its fees are then the largest unclaimed.
 */
export const CLAIMS_PER_RUN = 25;

const CHUNK = 100;
const big = (v: { toString(): string }) => BigInt(v.toString());

/** A coin with something to claim, as the index and the Ledger have it; amounts in raw units of its Quote Asset. */
type Due = {
  mint: string; curve: string; quoteMint: string; quoteTokenProgram: string; graduatedPool: string | null; graduation: string | null;
  /** What the coin's curve trades paid the platform since the curve's last claim. */
  curveFees: string;
  /** What its pool trades paid the pool's positions since the position's last claim: the most the position has earned. */
  poolFees: string;
  /** The platform's part of what the curve raised above its Graduation Target, while it has not been claimed. */
  surplus: string;
};

/**
 * Every Meteora coin with fees or a surplus to claim. A trade's fee has been claimed once a claim of its own coin
 * landed in its slot or later, since a claim takes everything the curve or the position has earned by then; the same
 * rule says what a Creator's share has been collected (`fees/creatorShares.ts`).
 */
async function claimsDue(db: VenueContext["db"]): Promise<Due[]> {
  const lastClaim = (kind: string) => sql`coalesce((select max(le.slot) from ${ledgerEntries} le where le.chain = 'solana' and le.kind = ${kind} and le.launch_mint = ${launches.mint}), -1)`;
  const fees = (venue: string, kind: string) =>
    sql`coalesce((select sum(t.platform_fee) from ${trades} t where t.mint = ${launches.mint} and t.venue = ${venue} and t.slot > ${lastClaim(kind)}), 0)`;
  const rows = await db.execute<Due>(sql`
    select * from (
      select ${launches.mint} as "mint", ${launches.pool} as "curve", ${launches.quoteMint} as "quoteMint", ${quoteAssets.tokenProgram} as "quoteTokenProgram",
        ${graduations.pool} as "graduatedPool", ${graduations.signature} as "graduation", ${launches.createdSlot} as "createdSlot",
        ${fees("curve", "platform_fee")}::text as "curveFees",
        ${fees("pool", "pool_fee")}::text as "poolFees",
        (case when ${graduations.mint} is not null
            and not exists (select 1 from ${ledgerEntries} le where le.chain = 'solana' and le.kind = 'graduation_surplus' and le.launch_mint = ${launches.mint})
          then floor(greatest(coalesce(${curves.realQuote}, 0) - ${launches.graduationTarget}, 0) * ${10_000 - METEORA_SHARES.surplusShareBps} / 10000)
          else 0 end)::text as "surplus"
      from ${launches}
      inner join ${quoteAssets} on ${quoteAssets.mint} = ${launches.quoteMint}
      left join ${graduations} on ${graduations.mint} = ${launches.mint}
      left join ${curves} on ${curves.mint} = ${launches.mint}
      where ${launches.chain} = 'solana' and ${launches.venue} = 'meteora'
    ) due
    where "curveFees" <> '0' or "poolFees" <> '0' or "surplus" <> '0'
    order by "createdSlot", "mint"`);
  return [...rows];
}

async function accounts(connection: Connection, addresses: PublicKey[]) {
  const found = new Map<string, Buffer>();
  for (let i = 0; i < addresses.length; i += CHUNK) {
    const batch = addresses.slice(i, i + CHUNK);
    const infos = await connection.getMultipleAccountsInfo(batch, "confirmed");
    batch.forEach((address, j) => {
      if (infos[j]) found.set(address.toBase58(), infos[j]!.data);
    });
  }
  return found;
}

/** Whether a transaction of the Fee Collector for this subject may still land, or has landed and is not on the Ledger yet. */
async function inFlight(db: VenueContext["db"], subject: string) {
  const [pending] = await db.select({ signature: jobTransactions.signature }).from(jobTransactions).where(and(eq(jobTransactions.subject, subject), eq(jobTransactions.status, "pending"))).limit(1);
  return Boolean(pending);
}

const largestFirst = <T>(items: T[], amount: (item: T) => bigint) => [...items].sort((a, b) => (amount(a) < amount(b) ? 1 : amount(a) > amount(b) ? -1 : 0));

/** Every claim with something worth collecting, in the Fee Collector's order: the curves' fees and surpluses, then the locked positions' fees. */
export async function* feeClaims(
  { db, cfg, connection }: VenueContext, ops: PublicKey, problems: string[],
): AsyncGenerator<FeeClaim, { positionsLeftForLater: number; leftToGrow: number }> {
  const due = await claimsDue(db);
  if (!due.length) return { positionsLeftForLater: 0, leftToGrow: 0 };
  const worth = await valuer(db, cfg.collectMinLamports);
  const fromCurve = (d: Due) => BigInt(d.curveFees) + BigInt(d.surplus);
  const fromPool = (d: Due) => BigInt(d.poolFees);
  const curvesDue = largestFirst(due.filter((d) => worth(d.quoteMint, fromCurve(d))), fromCurve);
  const positionsDue = largestFirst(due.filter((d) => d.graduatedPool && worth(d.quoteMint, fromPool(d))), fromPool);
  // Known from the index alone to be worth too little yet: left to grow, and the chain is not asked about them. A
  // surplus by itself is never counted: it does not grow, and on a config of ours it is a raw unit of rounding at most.
  const leftToGrow =
    due.filter((d) => BigInt(d.curveFees) > 0n && !worth(d.quoteMint, fromCurve(d))).length + due.filter((d) => d.graduatedPool && fromPool(d) > 0n && !worth(d.quoteMint, fromPool(d))).length;
  const leftForLater = Math.max(0, curvesDue.length - CLAIMS_PER_RUN) + Math.max(0, positionsDue.length - CLAIMS_PER_RUN);

  // The curves: each coin's trading fees, and with them its surplus once it has graduated.
  const curveTurn = curvesDue.slice(0, CLAIMS_PER_RUN);
  const curveData = await accounts(connection, curveTurn.map((d) => new PublicKey(d.curve)));
  for (const d of curveTurn) {
    const data = curveData.get(d.curve);
    if (!data) {
      problems.push(`platform_fee ${d.curve}: the curve of ${d.mint} is not on the chain`);
      continue;
    }
    const curve = decodeCurve(data);
    const config = await loadConfig(connection, curve.poolState.config);
    if (!config) {
      problems.push(`platform_fee ${d.curve}: its config ${curve.poolState.config.toBase58()} is not on the chain`);
      continue;
    }
    if (!config.feeClaimer.equals(ops)) {
      problems.push(`platform_fee ${d.curve}: its config pays ${config.feeClaimer.toBase58()}, not the operations wallet`);
      continue;
    }
    const waiting = curveClaimsWaiting(curve, config);
    const keys: CurveKeys = {
      pool: new PublicKey(d.curve), config: curve.poolState.config, baseMint: curve.poolState.baseMint, quoteMint: config.quoteMint,
      baseTokenProgram: config.tokenType === 1 ? TOKEN_2022_PROGRAM_ID : TOKEN_PROGRAM_ID, quoteTokenProgram: new PublicKey(d.quoteTokenProgram),
    };
    const amount = big(waiting.fees.quote) + big(waiting.surplus);
    if (amount === 0n && waiting.fees.base.isZero()) {
      // The index knows of fees the chain has already paid out. Either an earlier run's claim is still being settled,
      // or the fees were claimed by a transaction the Ledger does not hold, which is the operator's to look at.
      if (!(await inFlight(db, d.curve))) problems.push(`platform_fee ${d.curve}: the index shows ${fromCurve(d)} of ${d.quoteMint} unclaimed on ${d.mint}, and the chain holds none: a claim the Ledger has not recorded`);
      continue;
    }
    yield {
      purpose: "platform_fee", subject: d.curve, quoteMint: d.quoteMint, amount, waiting: true,
      instructions: await curveClaimInstructions(connection, keys, { feeClaimer: ops, fees: waiting.fees, surplus: !waiting.surplus.isZero() }),
    };
  }

  // The graduated pools: the fees of each coin's one locked position.
  const positionTurn = positionsDue.slice(0, CLAIMS_PER_RUN);
  const poolData = await accounts(connection, positionTurn.map((d) => new PublicKey(d.graduatedPool!)));
  for (const d of positionTurn) {
    const pool = poolData.get(d.graduatedPool!);
    if (!pool) {
      problems.push(`pool_fee ${d.graduatedPool}: the pool of ${d.mint} is not on the chain`);
      continue;
    }
    const held = await lockedPosition({ db, cfg }, ops, { pool: d.graduatedPool!, signature: d.graduation! });
    if (!held) {
      problems.push(`pool_fee ${d.graduatedPool}: the locked position of ${d.mint} was not found in its Graduation ${d.graduation}`);
      continue;
    }
    const position = await connection.getAccountInfo(held.position, "confirmed");
    if (!position) {
      problems.push(`pool_fee ${d.graduatedPool}: the locked position ${held.position.toBase58()} is not on the chain`);
      continue;
    }
    const state = decodeGraduatedPool(pool);
    const waiting = positionFeesWaiting(state, decodePosition(position.data));
    const keys = graduatedPoolKeys({
      baseMint: state.tokenAMint, quoteMint: state.tokenBMint,
      // DAMM v2's token flag 1 is Token-2022, a taxed coin's.
      baseTokenProgram: state.tokenAFlag === 1 ? TOKEN_2022_PROGRAM_ID : TOKEN_PROGRAM_ID, quoteTokenProgram: new PublicKey(d.quoteTokenProgram),
    });
    yield {
      purpose: "pool_fee", subject: held.nftMint.toBase58(), quoteMint: d.quoteMint, amount: big(waiting.quote), waiting: !waiting.quote.isZero() || !waiting.base.isZero(),
      instructions: await positionClaimInstructions(connection, keys, { nftMint: held.nftMint, owner: ops }, !waiting.base.isZero()),
    };
  }
  return { positionsLeftForLater: leftForLater, leftToGrow };
}

/**
 * The platform revenue a confirmed transaction moved on this venue: the operations wallet's own claims, each under the
 * Ledger kind it is revenue of. A curve's fees are the Platform Fee of its trades, a locked position's are the pool's
 * fee after Graduation, which the Creator has a share of as of a pool creator fee on LaunchLab (ADR 0031), and a
 * surplus is neither. A claim that paid some of the coin too is two movements. The sweep is no venue's: it is decoded
 * with LaunchLab's claims, where it has always been.
 */
export function decodeRevenue(_cfg: Config, operationsWallet: PublicKey, tx: RawTransaction): RevenueMovement[] {
  const KIND = { curve_fee: "platform_fee", position_fee: "pool_fee", surplus: "graduation_surplus" } as const;
  const decimalsOf = (mint: PublicKey) => {
    const balance = [...(tx.meta?.postTokenBalances ?? []), ...(tx.meta?.preTokenBalances ?? [])].find((b) => b.mint === mint.toBase58());
    if (!balance) throw new Error(`transaction ${tx.transaction.signatures[0]} has no token balance for ${mint.toBase58()}`);
    return balance.uiTokenAmount.decimals;
  };
  const movements: RevenueMovement[] = [];
  for (const claim of decodeMeteoraClaims(tx)) {
    if (!claim.claimer.equals(operationsWallet)) continue;
    const paid = [[claim.quoteMint, claim.quote], ...(claim.baseMint ? [[claim.baseMint, claim.base] as const] : [])] as const;
    for (const [mint, amount] of paid) {
      if (amount.isZero()) continue;
      movements.push({
        kind: KIND[claim.kind], signature: claim.signature, slot: claim.slot, blockTime: claim.blockTime, index: movements.length, mint, amount, decimals: decimalsOf(mint),
        source: claim.market, destination: operationsWallet,
        pool: claim.kind === "position_fee" ? claim.market : null, curve: claim.kind === "position_fee" ? null : claim.market,
      });
    }
  }
  return movements;
}
