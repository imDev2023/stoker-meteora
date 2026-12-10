// Meteora's programs, as this venue names them: the Dynamic Bonding Curve (DBC) a coin launches on, DAMM v2 where it
// trades after Graduation, and the Locker (Jupiter Lock) that holds a Creator Lock. Their ids are the same on devnet
// and mainnet, and the local chain runs devnet's programs under the same ids (ADR 0031).
//
// Everything here comes from Meteora's MIT SDKs and the IDLs they ship; nothing of the programs' source is used.
import { Program, type Idl } from "@coral-xyz/anchor";
import { Connection } from "@solana/web3.js";
import {
  DAMM_V2_MIGRATION_FEE_ADDRESS, DAMM_V2_PROGRAM_ID, DYNAMIC_BONDING_CURVE_PROGRAM_ID, DynamicBondingCurveClient, DynamicBondingCurveIdl,
  LOCKER_PROGRAM_ID, MigrationFeeOption,
} from "@meteora-ag/dynamic-bonding-curve-sdk";
import { CpAmmIdl } from "@meteora-ag/cp-amm-sdk";
import { createLockProgram } from "@meteora-ag/met-lock-sdk";

/**
 * DAMM v2's config for a pool whose fee the DBC config chose itself (`MigrationFeeOption.Customizable`): every
 * Graduation of ours names it, and the graduated pool's address is derived from it.
 */
const graduationConfig = DAMM_V2_MIGRATION_FEE_ADDRESS[MigrationFeeOption.Customizable];
if (!graduationConfig) throw new Error("the DBC SDK names no DAMM v2 config for a customizable graduated pool");

export const METEORA = {
  dbc: DYNAMIC_BONDING_CURVE_PROGRAM_ID,
  dammV2: DAMM_V2_PROGRAM_ID,
  locker: LOCKER_PROGRAM_ID,
  graduationConfig,
} as const;

// A connection that is never used: Anchor's `Program` and the SDK's client want one to exist, and this module only
// takes from them what needs no chain (the coders, the IDL with its account lists, the quote arithmetic).
const offline = () => new Connection("http://127.0.0.1:1", "confirmed");

let dbc: Program | undefined;
let damm: Program | undefined;
let locker: Program | undefined;
let client: DynamicBondingCurveClient | undefined;

/** DBC's instruction, account and event coders and its IDL, in Anchor's camelCase. Built on first use. */
export const dbcProgram = (): Program => (dbc ??= new Program(DynamicBondingCurveIdl as Idl, { connection: offline() }));

/** DAMM v2's, the same way. */
export const dammProgram = (): Program => (damm ??= new Program(CpAmmIdl as Idl, { connection: offline() }));

/**
 * The Locker's (Jupiter Lock's), for the escrow a Creator Lock sits in after Graduation and the claim of it. Meteora's
 * lock SDK ships the IDL only inside the program it builds, so it is taken from there.
 */
export const lockerProgram = (): Program => (locker ??= new Program(createLockProgram(offline()).rawIdl as Idl, { connection: offline() }));

/** The DBC SDK's client, for the arithmetic it only offers as methods (`pool.swapQuote2`); it never reaches a chain here. */
export const dbcClient = (): DynamicBondingCurveClient => (client ??= new DynamicBondingCurveClient(offline(), "confirmed"));
