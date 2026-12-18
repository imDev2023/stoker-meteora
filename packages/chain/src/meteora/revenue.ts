// A confirmed claim read back: what a `claim_trading_fee`, a `partner_withdraw_surplus` or a `claim_position_fee` paid,
// from the event each program emits for it, joined to the instruction's accounts. The amounts are the programs' own
// figures, so they do not depend on which account received them or on whether that account outlived the transaction.
// `test/meteora/revenue.test.ts` holds each to the spike's devnet transactions.
import BN from "bn.js";
import bs58 from "bs58";
import { PublicKey } from "@solana/web3.js";
import type { RawTransaction } from "../transaction";
import { accountPositions, decodeEvent, decodeIx, EVENT_IX_TAG } from "./decode";
import { dammProgram, dbcProgram, METEORA } from "./programs";

type Landed = { signature: string; slot: number; blockTime: number | null };

/** One claim a transaction made. */
export type MeteoraClaim = Landed & {
  /** A curve's trading fees, a Graduation's surplus, or a locked position's fees. */
  kind: "curve_fee" | "surplus" | "position_fee";
  /** The position of the claim's instruction among every instruction the transaction ran, inner ones included. */
  index: number;
  /** Who claimed: the config's fee claimer, or the position's owner. */
  claimer: PublicKey;
  /** The curve that paid, or for a position's fees the graduated pool. */
  market: PublicKey;
  /** The coin, which a surplus's instruction does not name. */
  baseMint: PublicKey | null;
  quoteMint: PublicKey;
  /** What was paid of each, raw units; a surplus is paid in the Quote Asset alone. */
  base: BN;
  quote: BN;
  /** The position, for a position's fees. */
  position: PublicKey | null;
};

type RawIx = { programIdIndex: number; accounts: number[]; data: string };

const CLAIM_IXS = { claimTradingFee: "curve_fee", partnerWithdrawSurplus: "surplus", claimPositionFee: "position_fee" } as const;
type ClaimIx = keyof typeof CLAIM_IXS;

/** The claims one confirmed transaction holds, in execution order. A failed transaction yields none. */
export function decodeMeteoraClaims(raw: RawTransaction): MeteoraClaim[] {
  const meta = raw.meta;
  if (!meta || meta.err) return [];
  const keys = [...raw.transaction.message.accountKeys, ...(meta.loadedAddresses?.writable ?? []), ...(meta.loadedAddresses?.readonly ?? [])];
  const dbcId = METEORA.dbc.toBase58();
  const dammId = METEORA.dammV2.toBase58();
  if (!keys.includes(dbcId) && !keys.includes(dammId)) return [];
  const landed: Landed = { signature: raw.transaction.signatures[0]!, slot: raw.slot, blockTime: raw.blockTime };

  const claims: MeteoraClaim[] = [];
  let ordinal = 0;
  raw.transaction.message.instructions.forEach((top, topIndex) => {
    const group: RawIx[] = [top, ...(meta.innerInstructions?.find((g) => g.index === topIndex)?.instructions ?? [])];
    // The claim an instruction of this group made, waiting for the event that says what it paid.
    let waiting: Omit<MeteoraClaim, "base" | "quote" | keyof Landed> | null = null;
    for (const ix of group) {
      const index = ordinal++;
      const programId = keys[ix.programIdIndex];
      if (programId !== dbcId && programId !== dammId) continue;
      const program = programId === dbcId ? dbcProgram() : dammProgram();
      const bytes = Buffer.from(bs58.decode(ix.data));
      if (!bytes.subarray(0, 8).equals(EVENT_IX_TAG)) {
        const decoded = decodeIx(program, bytes);
        if (!decoded || !(decoded.name in CLAIM_IXS)) continue;
        const name = decoded.name as ClaimIx;
        const account = (field: string) => {
          const position = accountPositions(program, name).get(field);
          const key = position === undefined ? undefined : keys[ix.accounts[position]!];
          if (!key) throw new Error(`transaction ${landed.signature}: ${name} has no account ${field}`);
          return new PublicKey(key);
        };
        waiting =
          name === "claimTradingFee"
            ? { kind: "curve_fee", index, claimer: account("feeClaimer"), market: account("pool"), baseMint: account("baseMint"), quoteMint: account("quoteMint"), position: null }
            : name === "partnerWithdrawSurplus"
              ? { kind: "surplus", index, claimer: account("feeClaimer"), market: account("virtualPool"), baseMint: null, quoteMint: account("quoteMint"), position: null }
              : { kind: "position_fee", index, claimer: account("signer"), market: account("pool"), baseMint: account("tokenAMint"), quoteMint: account("tokenBMint"), position: account("position") };
        continue;
      }
      const event = decodeEvent(program, bytes.subarray(8));
      if (!event || !waiting || !(event.data.pool as PublicKey | undefined)?.equals(waiting.market)) continue;
      const e = event.data;
      if (event.name === "evtClaimTradingFee" && waiting.kind === "curve_fee") claims.push({ ...landed, ...waiting, base: e.tokenBaseAmount as BN, quote: e.tokenQuoteAmount as BN });
      else if (event.name === "evtPartnerWithdrawSurplus" && waiting.kind === "surplus") claims.push({ ...landed, ...waiting, base: new BN(0), quote: e.surplusAmount as BN });
      else if (event.name === "evtClaimPositionFee" && waiting.kind === "position_fee") claims.push({ ...landed, ...waiting, base: e.feeAClaimed as BN, quote: e.feeBClaimed as BN });
      else continue;
      waiting = null;
    }
  });
  return claims;
}
