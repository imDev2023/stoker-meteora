// Every address this venue derives, in one place. The SDKs derive the ones they export; the few they keep to themselves
// are derived here from the same seeds, and `test/meteora/pda.test.ts` holds each to the accounts of a real devnet
// transaction.
import { PublicKey } from "@solana/web3.js";
import { ASSOCIATED_TOKEN_PROGRAM_ID, getAssociatedTokenAddressSync } from "@solana/spl-token";
import {
  deriveBaseKeyForLocker, deriveDammV2PoolAddress, deriveDbcEventAuthority, deriveDbcPoolAddress, deriveDbcPoolAuthority, deriveDbcTokenVaultAddress,
  deriveLockerEscrowAddress, deriveTokenBadgeAddress,
} from "@meteora-ag/dynamic-bonding-curve-sdk";
import { derivePoolAuthority, derivePositionAddress, derivePositionNftAccount, deriveTokenVaultAddress } from "@meteora-ag/cp-amm-sdk";
import { metadataPda } from "../pda";
import { METEORA } from "./programs";

const find = (seeds: (Buffer | Uint8Array)[], program: PublicKey) => PublicKey.findProgramAddressSync(seeds, program)[0];
const seed = (s: string) => Buffer.from(s, "utf8");
const EVENT_AUTHORITY = seed("__event_authority");

export const meteoraPdas = {
  dbc: {
    /** Owns every curve's two vaults, and fronts the graduated pool's rent: on a local chain it must hold SOL. */
    poolAuthority: deriveDbcPoolAuthority(),
    eventAuthority: deriveDbcEventAuthority(),
    /** A coin's curve: one per coin on a config, whatever order the two mints are given in. */
    pool: (config: PublicKey, baseMint: PublicKey, quoteMint: PublicKey) => deriveDbcPoolAddress(quoteMint, baseMint, config),
    /** A curve's vault for one of its two mints. */
    vault: (pool: PublicKey, mint: PublicKey) => deriveDbcTokenVaultAddress(pool, mint),
    /** Metaplex's metadata account of an SPL coin; a Token-2022 coin carries its metadata in the mint. */
    coinMetadata: (baseMint: PublicKey) => metadataPda(baseMint),
    /** Meteora's badge for a Token-2022 Quote Asset whose extensions DBC does not take by itself; there only when Meteora made one. */
    tokenBadge: (quoteMint: PublicKey) => deriveTokenBadgeAddress(quoteMint),
    /** `migration_damm_v2` still names it, though nothing creates it any more. */
    migrationMetadata: (pool: PublicKey) => find([seed("damm_v2"), pool.toBuffer()], METEORA.dbc),
  },
  /** The Creator Lock's escrow in the Locker (Jupiter Lock), one per curve, made by `create_locker` at Graduation. */
  locker: {
    eventAuthority: find([EVENT_AUTHORITY], METEORA.locker),
    base: (pool: PublicKey) => deriveBaseKeyForLocker(pool),
    escrow: (pool: PublicKey) => deriveLockerEscrowAddress(deriveBaseKeyForLocker(pool)),
    /** Where the escrow holds the locked coins. */
    escrowCoins: (pool: PublicKey, baseMint: PublicKey, tokenProgram: PublicKey) =>
      getAssociatedTokenAddressSync(baseMint, deriveLockerEscrowAddress(deriveBaseKeyForLocker(pool)), true, tokenProgram, ASSOCIATED_TOKEN_PROGRAM_ID),
  },
  damm: {
    /** Owns every graduated pool's vaults, so it holds a graduated coin's coins in its pool. */
    poolAuthority: derivePoolAuthority(),
    eventAuthority: find([EVENT_AUTHORITY], METEORA.dammV2),
    /** The pool a coin graduates into: the coin is its token A, the Quote Asset its token B. */
    pool: (baseMint: PublicKey, quoteMint: PublicKey) => deriveDammV2PoolAddress(METEORA.graduationConfig, baseMint, quoteMint),
    vault: (pool: PublicKey, mint: PublicKey) => deriveTokenVaultAddress(mint, pool),
    /** A position's account, and the token account its NFT sits in, from the NFT's mint. */
    position: (nftMint: PublicKey) => derivePositionAddress(nftMint),
    positionNftAccount: (nftMint: PublicKey) => derivePositionNftAccount(nftMint),
  },
} as const;
