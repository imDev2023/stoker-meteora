// One confirmed transaction turned into the records the Indexer stores for a coin on this venue: its launch, each
// trade on its curve, its Graduation, and each swap on its graduated pool.
//
// Both programs emit their events through a self-invocation (Anchor's `emit_cpi!`), so an event is an inner instruction
// that follows the instruction that caused it; a record joins the event's figures to that instruction's accounts.
// Every amount is the wallet's: what left the trader's account and what reached it, a coin's tax already counted.
// `test/meteora/decode.test.ts` holds each record to the spike's devnet transactions.
import type { Program } from "@coral-xyz/anchor";
import { PublicKey } from "@solana/web3.js";
import { TOKEN_2022_PROGRAM_ID, TOKEN_PROGRAM_ID } from "@solana/spl-token";
import BN from "bn.js";
import bs58 from "bs58";
import type { Side } from "../curve";
import type { RawTransaction } from "../decode";
import type { CurveStatus } from "../trade";
import { dammProgram, dbcProgram, METEORA } from "./programs";

type Landed = { signature: string; slot: number; blockTime: number | null };

/** A coin launched on a DBC config. What the config pins (the target, the tax, the Creator Lock) is read from the config. */
export type MeteoraLaunch = Landed & {
  kind: "meteora_launch";
  /** The coin's curve. */
  pool: PublicKey;
  config: PublicKey;
  creator: PublicKey;
  baseMint: PublicKey;
  quoteMint: PublicKey;
  name: string;
  symbol: string;
  uri: string;
  /** SPL Token for a standard coin, Token-2022 for a taxed one. */
  baseTokenProgram: PublicKey;
  decimals: number;
  quoteDecimals: number;
  /** When the curve opened, in the config's activation unit: the chain's time in seconds on every config of ours. */
  activationPoint: BN;
};

/** One trade on a curve. */
export type MeteoraTrade = Landed & {
  kind: "meteora_trade";
  /** The position of the trade's event among every instruction the transaction ran, inner ones included: one per trade. */
  index: number;
  trader: PublicKey;
  pool: PublicKey;
  config: PublicKey;
  baseMint: PublicKey;
  quoteMint: PublicKey;
  side: Side;
  /** What left the trader's account: the Quote Asset with the fee inside it for a buy, coins for a sell. */
  amountIn: BN;
  /** What reached the trader's account: coins after the coin's tax for a buy, the Quote Asset after the fee for a sell. */
  amountOut: BN;
  /** The fee, in the Quote Asset: the part the config's fee claimer collects, Meteora's part, and a referrer's. */
  fees: { trading: BN; protocol: BN; referral: BN };
  /** A referred trade's referral account and its owner, the referrer; null otherwise. */
  referralTokenAccount: PublicKey | null;
  referrer: PublicKey | null;
  /** The curve after the trade: its square-root price, what it has raised, and the Graduation Target it raises to. */
  nextSqrtPrice: BN;
  quoteReserve: BN;
  graduationTargetRaw: BN;
  /** Live, or graduating once the trade has sold the curve out. */
  status: Extract<CurveStatus, "live" | "graduating">;
  baseDecimals: number;
  quoteDecimals: number;
};

/** A sold-out curve moved into its DAMM v2 pool: the coin has graduated. */
export type MeteoraGraduation = Landed & {
  kind: "meteora_graduated";
  /** The curve that sold out. */
  curve: PublicKey;
  /** The DAMM v2 pool the coin now trades in. */
  pool: PublicKey;
  config: PublicKey;
  baseMint: PublicKey;
  quoteMint: PublicKey;
  /** The one position Graduation made, the mint of its NFT, and the wallet that holds the NFT (the config's fee claimer). */
  position: PublicKey;
  positionNftMint: PublicKey;
  positionOwner: PublicKey | null;
  /** The pool's liquidity at its first price, and how much of it Graduation locked for good. */
  liquidity: BN;
  lockedLiquidity: BN;
  sqrtPrice: BN;
  /** What the pool's vaults received: coins after the coin's tax, and the Quote Asset. */
  baseAmount: BN;
  quoteAmount: BN;
  /** How the pool collects its fee, in DAMM v2's own numbering: 1 in the Quote Asset, 2 Compounding. */
  collectFeeMode: number;
};

/** One swap on a DAMM v2 pool. Any pool's swaps decode; the Indexer keeps those in pools our coins graduated into. */
export type MeteoraPoolSwap = Landed & {
  kind: "meteora_pool_swap";
  index: number;
  trader: PublicKey;
  pool: PublicKey;
  /** The pool's token A, the coin in a pool a curve graduated into, and its token B, the Quote Asset. */
  baseMint: PublicKey;
  quoteMint: PublicKey;
  /** A buy pays the Quote Asset for the coin. */
  side: Side;
  /** What left the trader's account, a taxed coin's tax included. */
  amountIn: BN;
  /** What reached the trader's account, after the pool's fee and a taxed coin's tax. */
  amountOut: BN;
  /** The pool's fee: what its positions can claim, what it adds to its own liquidity, Meteora's part, and a referrer's. */
  fees: { claiming: BN; compounding: BN; protocol: BN; referral: BN };
  /** The pool after the swap. */
  nextSqrtPrice: BN;
  reserves: { base: BN; quote: BN };
  baseDecimals: number;
  quoteDecimals: number;
};

export type MeteoraEvent = MeteoraLaunch | MeteoraTrade | MeteoraGraduation | MeteoraPoolSwap;

// Anchor's `emit_cpi!` invokes the program itself with this tag, followed by the event's discriminator and data.
const EVENT_IX_TAG = Buffer.from("e445a52e51cb9a1d", "hex");

const LAUNCH_IXS = new Set(["initializeVirtualPoolWithSplToken", "initializeVirtualPoolWithToken2022"]);
const SWAP_IXS = new Set(["swap", "swap2"]);

type Decoded = { name: string; data: Record<string, unknown> };
type RawIx = { programIdIndex: number; accounts: number[]; data: string };

/** Where each named account of an instruction sits, from the IDL. */
const positions = new Map<string, Map<string, number>>();
function accountPositions(program: Program, ix: string) {
  const key = `${program.idl.metadata.name}.${ix}`;
  let found = positions.get(key);
  if (!found) {
    const definition = program.idl.instructions.find((i) => i.name === ix);
    if (!definition) throw new Error(`${program.idl.metadata.name} has no instruction ${ix}`);
    found = new Map(definition.accounts.map((a, i) => [a.name, i]));
    positions.set(key, found);
  }
  return found;
}

function decodeIx(program: Program, data: Buffer): Decoded | null {
  try {
    return (program.coder.instruction as unknown as { decode(data: Buffer): Decoded | null }).decode(data);
  } catch {
    return null;
  }
}

function decodeEvent(program: Program, data: Buffer): Decoded | null {
  try {
    return program.coder.events.decode(data.toString("base64")) as Decoded | null;
  } catch {
    return null;
  }
}

/**
 * The launches, curve trades, Graduations and pool swaps one confirmed transaction holds, in execution order.
 * A failed transaction yields nothing, and so does anything of another program.
 */
export function decodeMeteoraTransaction(raw: RawTransaction): MeteoraEvent[] {
  const meta = raw.meta;
  if (!meta || meta.err) return [];
  const keys = [...raw.transaction.message.accountKeys, ...(meta.loadedAddresses?.writable ?? []), ...(meta.loadedAddresses?.readonly ?? [])];
  const dbcId = METEORA.dbc.toBase58();
  const dammId = METEORA.dammV2.toBase58();
  if (!keys.includes(dbcId) && !keys.includes(dammId)) return [];
  const dbc = dbcProgram();
  const damm = dammProgram();
  const landed: Landed = { signature: raw.transaction.signatures[0]!, slot: raw.slot, blockTime: raw.blockTime };
  const balances = [...(meta.postTokenBalances ?? []), ...(meta.preTokenBalances ?? [])];
  // Both mints of a launch, a trade or a swap have a balance entry: each moves tokens through two vaults, or opens them.
  const decimalsOf = (mint: PublicKey) => {
    const balance = balances.find((b) => b.mint === mint.toBase58());
    if (!balance) throw new Error(`transaction ${landed.signature} has no token balance for ${mint.toBase58()}`);
    return balance.uiTokenAmount.decimals;
  };
  // Who owns a token account the transaction touched, from its balance entries.
  const ownerOf = (account: PublicKey) => {
    const owner = balances.find((b) => b.accountIndex !== undefined && keys[b.accountIndex] === account.toBase58())?.owner;
    return owner ? new PublicKey(owner) : null;
  };

  const events: MeteoraEvent[] = [];
  let ordinal = 0;
  raw.transaction.message.instructions.forEach((top, topIndex) => {
    const group: RawIx[] = [top, ...(meta.innerInstructions?.find((g) => g.index === topIndex)?.instructions ?? [])];
    // What the instructions seen so far in this group still wait for an event to complete.
    let launch: Omit<MeteoraLaunch, "activationPoint" | keyof Landed> | null = null;
    let trade: Pick<MeteoraTrade, "trader" | "pool" | "config" | "baseMint" | "quoteMint"> & { referralTokenAccount: PublicKey } | null = null;
    let target: { pool: PublicKey; graduationTargetRaw: BN } | null = null;
    let poolSwap: Pick<MeteoraPoolSwap, "trader" | "pool" | "baseMint" | "quoteMint"> | null = null;
    let graduation: (Partial<MeteoraGraduation> & Pick<MeteoraGraduation, "curve" | "pool" | "config" | "baseMint" | "quoteMint">) | null = null;

    for (const ix of group) {
      const index = ordinal++;
      const programId = keys[ix.programIdIndex];
      if (programId !== dbcId && programId !== dammId) continue;
      const program = programId === dbcId ? dbc : damm;
      const bytes = Buffer.from(bs58.decode(ix.data));
      const isEvent = bytes.subarray(0, 8).equals(EVENT_IX_TAG);
      const decoded = isEvent ? decodeEvent(program, bytes.subarray(8)) : decodeIx(program, bytes);
      if (!decoded) continue;
      const account = (name: string) => {
        const position = accountPositions(program, decoded.name).get(name);
        const key = position === undefined ? undefined : keys[ix.accounts[position]!];
        if (!key) throw new Error(`transaction ${landed.signature}: ${decoded.name} has no account ${name}`);
        return new PublicKey(key);
      };
      const e = decoded.data;

      if (program === dbc && !isEvent) {
        if (LAUNCH_IXS.has(decoded.name)) {
          const params = e.params as { name: string; symbol: string; uri: string };
          const baseMint = account("baseMint");
          const quoteMint = account("quoteMint");
          launch = {
            kind: "meteora_launch",
            pool: account("pool"),
            config: account("config"),
            creator: account("creator"),
            baseMint,
            quoteMint,
            name: params.name,
            symbol: params.symbol,
            uri: params.uri,
            baseTokenProgram: decoded.name === "initializeVirtualPoolWithToken2022" ? TOKEN_2022_PROGRAM_ID : TOKEN_PROGRAM_ID,
            decimals: decimalsOf(baseMint),
            quoteDecimals: decimalsOf(quoteMint),
          };
        } else if (SWAP_IXS.has(decoded.name)) {
          trade = {
            trader: account("payer"),
            pool: account("pool"),
            config: account("config"),
            baseMint: account("baseMint"),
            quoteMint: account("quoteMint"),
            referralTokenAccount: account("referralTokenAccount"),
          };
        } else if (decoded.name === "migrationDammV2") {
          graduation = {
            curve: account("virtualPool"),
            pool: account("pool"),
            config: account("config"),
            baseMint: account("baseMint"),
            quoteMint: account("quoteMint"),
            position: account("firstPosition"),
            positionNftMint: account("firstPositionNftMint"),
            positionOwner: ownerOf(account("firstPositionNftAccount")),
            lockedLiquidity: undefined,
          };
        }
        continue;
      }

      if (program === dbc) {
        if (decoded.name === "evtInitializePool" && launch && (e.pool as PublicKey).equals(launch.pool)) {
          events.push({ ...landed, ...launch, activationPoint: e.activationPoint as BN });
          launch = null;
        } else if (decoded.name === "evtSwap2") {
          target = { pool: e.pool as PublicKey, graduationTargetRaw: e.migrationThreshold as BN };
        } else if (decoded.name === "evtSwap3" && trade && target && (e.pool as PublicKey).equals(trade.pool) && target.pool.equals(trade.pool)) {
          const referred = e.hasReferral as boolean;
          const quoteReserve = e.quoteReserve as BN;
          events.push({
            ...landed,
            kind: "meteora_trade",
            index,
            ...trade,
            // DBC's trade direction: 0 sells the coin for the Quote Asset, 1 buys it.
            side: (e.tradeDirection as number) === 1 ? "buy" : "sell",
            amountIn: e.includedTransferFeeAmountIn as BN,
            amountOut: e.excludedTransferFeeAmountOut as BN,
            fees: { trading: e.tradingFee as BN, protocol: e.protocolFee as BN, referral: e.referralFee as BN },
            referralTokenAccount: referred ? trade.referralTokenAccount : null,
            referrer: referred ? ownerOf(trade.referralTokenAccount) : null,
            nextSqrtPrice: e.nextSqrtPrice as BN,
            quoteReserve,
            graduationTargetRaw: target.graduationTargetRaw,
            status: quoteReserve.gte(target.graduationTargetRaw) ? "graduating" : "live",
            baseDecimals: decimalsOf(trade.baseMint),
            quoteDecimals: decimalsOf(trade.quoteMint),
          });
          trade = null;
          target = null;
        }
        continue;
      }

      // DAMM v2.
      if (!isEvent) {
        if (SWAP_IXS.has(decoded.name)) {
          poolSwap = { trader: account("payer"), pool: account("pool"), baseMint: account("tokenAMint"), quoteMint: account("tokenBMint") };
        }
        continue;
      }
      if (decoded.name === "evtSwap2" && poolSwap && (e.pool as PublicKey).equals(poolSwap.pool)) {
        const r = e.swapResult as { nextSqrtPrice: BN; claimingFee: BN; protocolFee: BN; compoundingFee: BN; referralFee: BN };
        events.push({
          ...landed,
          kind: "meteora_pool_swap",
          index,
          ...poolSwap,
          // DAMM v2's trade direction: 0 swaps token A, the coin, for token B.
          side: (e.tradeDirection as number) === 0 ? "sell" : "buy",
          amountIn: e.includedTransferFeeAmountIn as BN,
          amountOut: e.excludedTransferFeeAmountOut as BN,
          fees: { claiming: r.claimingFee, compounding: r.compoundingFee, protocol: r.protocolFee, referral: r.referralFee },
          nextSqrtPrice: r.nextSqrtPrice,
          reserves: { base: e.reserveAAmount as BN, quote: e.reserveBAmount as BN },
          baseDecimals: decimalsOf(poolSwap.baseMint),
          quoteDecimals: decimalsOf(poolSwap.quoteMint),
        });
        poolSwap = null;
      } else if (graduation && (e.pool as PublicKey).equals(graduation.pool)) {
        if (decoded.name === "evtInitializePool") {
          graduation.liquidity = e.liquidity as BN;
          graduation.sqrtPrice = e.sqrtPrice as BN;
          graduation.baseAmount = e.tokenAAmount as BN;
          graduation.quoteAmount = e.tokenBAmount as BN;
          graduation.collectFeeMode = e.collectFeeMode as number;
        } else if (decoded.name === "evtPermanentLockPosition" && graduation.position && (e.position as PublicKey).equals(graduation.position)) {
          graduation.lockedLiquidity = e.totalPermanentLockedLiquidity as BN;
        }
      }
    }

    // A Graduation is whole once DAMM v2 has said what the pool opened with; the lock follows it in the same instruction.
    if (graduation?.liquidity) {
      const g = graduation as Omit<MeteoraGraduation, "kind" | keyof Landed>;
      events.push({ ...landed, ...g, kind: "meteora_graduated", lockedLiquidity: g.lockedLiquidity ?? new BN(0) });
    }
  });
  return events;
}
