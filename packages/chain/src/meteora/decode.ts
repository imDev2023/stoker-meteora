// One confirmed transaction turned into the records the Indexer stores for a coin on this venue: its launch, each
// trade on its curve, its Graduation, and each swap on its graduated pool.
//
// Both programs emit their events through a self-invocation (Anchor's `emit_cpi!`), so an event is an inner instruction
// that follows the instruction that caused it; a record joins the event's figures to that instruction's accounts.
// Every amount is the wallet's: what left the trader's account and what reached it, a coin's tax already counted.
// A call that reaches either program through another one (a router) is an inner instruction like its events, and reads
// the same; a legacy, a version 0 and a version 1 transaction differ only in where their account keys are listed.
// `test/meteora/decode.test.ts` holds each record to the spike's devnet transactions, and to mainnet transactions of
// the routers that carried most of DBC's trades there on 2026-12-10.
import type { Program } from "@coral-xyz/anchor";
import { PublicKey } from "@solana/web3.js";
import { TOKEN_2022_PROGRAM_ID, TOKEN_PROGRAM_ID } from "@solana/spl-token";
import BN from "bn.js";
import bs58 from "bs58";
import type { Side } from "../trade";
import type { RawTransaction } from "../transaction";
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
  /** The wallet the trade is for (`walletBehind`): the swap's payer, or the signer a router traded for. */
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
  /**
   * What the curve had raised before the trade: a buy adds what it paid less the fee, a sell takes out what it received
   * plus the fee (the fee stays in the vault, outside the reserve, until it is claimed).
   */
  quoteReserveBefore: BN;
  /**
   * What the curve's coin vault held before and after the trade, from the transaction's own token balances: the supply
   * less this is what the curve has sold. Exact when the trade's transaction moves the vault by trades alone, or opened
   * it (a launch with a First Buy); a transaction that also graduates the coin has the vault's last balance to go on.
   */
  baseVault: { before: BN; after: BN };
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
  /** The wallet that sent the Graduation and paid the new pool's rent: any wallet may. */
  sender: PublicKey;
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
  /**
   * What left the curve's two vaults for the pool, from the transaction's own token balances: the coins before the
   * coin's tax is withheld from them, and the Quote Asset. The Graduation Target less the Quote Asset sent is what
   * Meteora kept of the raise, as the curve's own account books it (`protocol_migration_quote_fee_amount`); the coins
   * left behind tell its cut of them to a raw unit only, since the pool takes whole units.
   */
  curveSent: { base: BN; quote: BN };
  /** How the pool collects its fee, in DAMM v2's own numbering: 1 in the Quote Asset, 2 Compounding. */
  collectFeeMode: number;
};

/** One swap on a DAMM v2 pool. Any pool's swaps decode; the Indexer keeps those in pools our coins graduated into. */
export type MeteoraPoolSwap = Landed & {
  kind: "meteora_pool_swap";
  index: number;
  /** The wallet the swap is for (`walletBehind`): its payer, or the signer a router swapped for. */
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
  /**
   * The pool's reserves before the swap: what moved the price is what the swap put in and took out, fee apart. Right for
   * a pool that takes its fee in the Quote Asset and adds none of it to its liquidity, as every pool of ours does.
   */
  reservesBefore: { base: BN; quote: BN };
  /** How the pool collects its fee, in DAMM v2's own numbering: 1 in the Quote Asset, 2 Compounding. */
  collectFeeMode: number;
  baseDecimals: number;
  quoteDecimals: number;
};

export type MeteoraEvent = MeteoraLaunch | MeteoraTrade | MeteoraGraduation | MeteoraPoolSwap;

// Anchor's `emit_cpi!` invokes the program itself with this tag, followed by the event's discriminator and data.
export const EVENT_IX_TAG = Buffer.from("e445a52e51cb9a1d", "hex");

const LAUNCH_IXS = new Set(["initializeVirtualPoolWithSplToken", "initializeVirtualPoolWithToken2022"]);
const SWAP_IXS = new Set(["swap", "swap2"]);

type Decoded = { name: string; data: Record<string, unknown> };
type RawIx = { programIdIndex: number; accounts: number[]; data: string };

/** Where each named account of an instruction sits, from the IDL. */
const positions = new Map<string, Map<string, number>>();
export function accountPositions(program: Program, ix: string) {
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

export function decodeIx(program: Program, data: Buffer): Decoded | null {
  try {
    return (program.coder.instruction as unknown as { decode(data: Buffer): Decoded | null }).decode(data);
  } catch {
    return null;
  }
}

export function decodeEvent(program: Program, data: Buffer): Decoded | null {
  try {
    // A copy, so the bytes are a Buffer whatever a runtime's types make of a slice of one.
    return program.coder.events.decode(Buffer.from(data).toString("base64")) as Decoded | null;
  } catch {
    return null;
  }
}

/** The name of a DBC or DAMM v2 instruction from its bytes, in the IDL's camelCase; null for anything else. For a report, not for the Indexer. */
export function meteoraInstructionName(program: PublicKey, data: Buffer): string | null {
  const of = program.equals(METEORA.dbc) ? dbcProgram() : program.equals(METEORA.dammV2) ? dammProgram() : null;
  return of ? (decodeIx(of, data)?.name ?? null) : null;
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
  // What a token account held before or after the whole transaction; null when it did not exist then.
  const balanceOf = (entries: typeof balances | null | undefined, account: PublicKey) => {
    const amount = entries?.find((b) => b.accountIndex !== undefined && keys[b.accountIndex] === account.toBase58())?.uiTokenAmount.amount;
    return amount === undefined ? null : new BN(amount);
  };
  // Who owns a token account the transaction touched, from its balance entries.
  const ownerOf = (account: PublicKey) => {
    const owner = balances.find((b) => b.accountIndex !== undefined && keys[b.accountIndex] === account.toBase58())?.owner;
    return owner ? new PublicKey(owner) : null;
  };
  // The wallets that signed: the first keys of the message, in every transaction version.
  const signers = raw.transaction.message.accountKeys.slice(0, raw.transaction.message.header?.numRequiredSignatures ?? 0);
  // By how much the transaction moved what a wallet holds of a mint, over every account of the mint the wallet owns.
  const moved = (owner: string, mint: PublicKey) => {
    const held = (entries: typeof balances | null | undefined) =>
      (entries ?? []).filter((b) => b.mint === mint.toBase58() && b.owner === owner).reduce((sum, b) => sum.add(new BN(b.uiTokenAmount.amount)), new BN(0));
    return held(meta.postTokenBalances).sub(held(meta.preTokenBalances));
  };
  /**
   * The wallet a trade is for. The swap's payer, when that account signed the transaction: a call straight to the
   * program, and most routers, pass the wallet itself. A router that swaps from an account of its own passes that
   * account instead, the same one for every wallet it serves; the trade is then the one signer's whose holding of the
   * coin moved the trade's way. Where no single signer's did, the payer stands, as the program saw it.
   */
  const walletBehind = (payer: PublicKey, coin: PublicKey, side: Side) => {
    if (signers.includes(payer.toBase58())) return payer;
    const wallets = signers.filter((s) => (side === "buy" ? moved(s, coin).gtn(0) : moved(s, coin).ltn(0)));
    return wallets.length === 1 ? new PublicKey(wallets[0]!) : payer;
  };

  // What a vault held less over the whole transaction: what a Graduation, which moves a curve's vaults and nothing else, sent to the pool.
  const leftVault = (vault: PublicKey) => (balanceOf(meta.preTokenBalances, vault) ?? new BN(0)).sub(balanceOf(meta.postTokenBalances, vault) ?? new BN(0));

  const events: MeteoraEvent[] = [];
  // Each curve trade's coin vault and what the trade moved it by, in order, to give every trade the vault's balance
  // around it once the whole transaction has been read.
  const vaultMoves: { trade: MeteoraTrade; vault: PublicKey; change: BN }[] = [];
  let ordinal = 0;
  raw.transaction.message.instructions.forEach((top, topIndex) => {
    const group: RawIx[] = [top, ...(meta.innerInstructions?.find((g) => g.index === topIndex)?.instructions ?? [])];
    // What the instructions seen so far in this group still wait for an event to complete.
    let launch: Omit<MeteoraLaunch, "activationPoint" | keyof Landed> | null = null;
    let trade: Pick<MeteoraTrade, "trader" | "pool" | "config" | "baseMint" | "quoteMint"> & { referralTokenAccount: PublicKey; baseVault: PublicKey } | null = null;
    let target: { pool: PublicKey; graduationTargetRaw: BN } | null = null;
    let poolSwap: Pick<MeteoraPoolSwap, "trader" | "pool" | "baseMint" | "quoteMint"> | null = null;
    let graduation: (Partial<MeteoraGraduation> & Pick<MeteoraGraduation, "sender" | "curve" | "pool" | "config" | "baseMint" | "quoteMint" | "curveSent">) | null = null;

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
            baseVault: account("baseVault"),
          };
        } else if (decoded.name === "migrationDammV2") {
          graduation = {
            sender: account("payer"),
            curve: account("virtualPool"),
            pool: account("pool"),
            config: account("config"),
            baseMint: account("baseMint"),
            quoteMint: account("quoteMint"),
            position: account("firstPosition"),
            positionNftMint: account("firstPositionNftMint"),
            positionOwner: ownerOf(account("firstPositionNftAccount")),
            lockedLiquidity: undefined,
            curveSent: { base: leftVault(account("baseVault")), quote: leftVault(account("quoteVault")) },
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
          const { baseVault, ...traded } = trade;
          // DBC's trade direction: 0 sells the coin for the Quote Asset, 1 buys it.
          const buy = (e.tradeDirection as number) === 1;
          const fees = { trading: e.tradingFee as BN, protocol: e.protocolFee as BN, referral: e.referralFee as BN };
          // A config that takes its fee in the coin leaves the Quote Asset side whole; ours take it in the Quote Asset.
          const quoteFee = (e.feeOnBaseToken as boolean) ? new BN(0) : fees.trading.add(fees.protocol).add(fees.referral);
          const decoded: MeteoraTrade = {
            ...landed,
            kind: "meteora_trade",
            index,
            ...traded,
            trader: walletBehind(trade.trader, trade.baseMint, buy ? "buy" : "sell"),
            side: buy ? "buy" : "sell",
            amountIn: e.includedTransferFeeAmountIn as BN,
            amountOut: e.excludedTransferFeeAmountOut as BN,
            fees,
            referralTokenAccount: referred ? trade.referralTokenAccount : null,
            referrer: referred ? ownerOf(trade.referralTokenAccount) : null,
            nextSqrtPrice: e.nextSqrtPrice as BN,
            quoteReserve,
            graduationTargetRaw: target.graduationTargetRaw,
            quoteReserveBefore: buy
              ? quoteReserve.sub((e.excludedTransferFeeAmountIn as BN).sub(quoteFee))
              : quoteReserve.add((e.includedTransferFeeAmountOut as BN).add(quoteFee)),
            // Filled in below, once every trade of the transaction is known.
            baseVault: { before: new BN(0), after: new BN(0) },
            status: quoteReserve.gte(target.graduationTargetRaw) ? "graduating" : "live",
            baseDecimals: decimalsOf(trade.baseMint),
            quoteDecimals: decimalsOf(trade.quoteMint),
          };
          events.push(decoded);
          // A buy's coins leave the vault before the coin's tax is withheld from them; a sell's arrive after it.
          vaultMoves.push({
            trade: decoded,
            vault: baseVault,
            change: buy ? (e.includedTransferFeeAmountOut as BN).neg() : (e.excludedTransferFeeAmountIn as BN),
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
        const r = e.swapResult as {
          nextSqrtPrice: BN; excludedFeeInputAmount: BN; outputAmount: BN; claimingFee: BN; protocolFee: BN; compoundingFee: BN; referralFee: BN;
        };
        // DAMM v2's trade direction: 0 swaps token A, the coin, for token B.
        const selling = (e.tradeDirection as number) === 0;
        const reserves = { base: e.reserveAAmount as BN, quote: e.reserveBAmount as BN };
        const fee = r.claimingFee.add(r.compoundingFee).add(r.protocolFee).add(r.referralFee);
        events.push({
          ...landed,
          kind: "meteora_pool_swap",
          index,
          ...poolSwap,
          trader: walletBehind(poolSwap.trader, poolSwap.baseMint, selling ? "sell" : "buy"),
          side: selling ? "sell" : "buy",
          amountIn: e.includedTransferFeeAmountIn as BN,
          amountOut: e.excludedTransferFeeAmountOut as BN,
          fees: { claiming: r.claimingFee, compounding: r.compoundingFee, protocol: r.protocolFee, referral: r.referralFee },
          nextSqrtPrice: r.nextSqrtPrice,
          reserves,
          // A sell's coins come in whole and its Quote Asset goes out with the fee beside it; a buy's Quote Asset comes
          // in with the fee already taken off, and its coins go out whole.
          reservesBefore: selling
            ? { base: reserves.base.sub(r.excludedFeeInputAmount), quote: reserves.quote.add(r.outputAmount).add(fee) }
            : { base: reserves.base.add(r.outputAmount), quote: reserves.quote.sub(r.excludedFeeInputAmount) },
          collectFeeMode: e.collectFeeMode as number,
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

  // Each vault's balance around each of its trades: forwards from what it held before the transaction, or, when the
  // transaction opened it (a launch with a First Buy), backwards from what it held after.
  const byVault = new Map<string, typeof vaultMoves>();
  for (const move of vaultMoves) byVault.set(move.vault.toBase58(), [...(byVault.get(move.vault.toBase58()) ?? []), move]);
  for (const moves of byVault.values()) {
    const before = balanceOf(meta.preTokenBalances, moves[0]!.vault);
    if (before) {
      let held = before;
      for (const m of moves) {
        m.trade.baseVault = { before: held, after: held.add(m.change) };
        held = m.trade.baseVault.after;
      }
    } else {
      let held = balanceOf(meta.postTokenBalances, moves[0]!.vault) ?? new BN(0);
      for (const m of [...moves].reverse()) {
        m.trade.baseVault = { before: held.sub(m.change), after: held };
        held = m.trade.baseVault.before;
      }
    }
  }
  return events;
}
