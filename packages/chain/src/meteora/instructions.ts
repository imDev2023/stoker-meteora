// DBC's instructions, one builder each: a config, a launch, a curve trade, the three steps of Graduation, and the
// platform's claims. Each returns the program's own instruction and nothing around it (no token accounts opened, no SOL
// wrapped), so a caller composes a transaction as it does for any other venue; `test/meteora/instructions.test.ts`
// holds every one to the SDK's own transaction and to the transaction devnet took.
import type BN from "bn.js";
import type { AccountMeta, PublicKey, TransactionInstruction } from "@solana/web3.js";
import { ASSOCIATED_TOKEN_PROGRAM_ID, TOKEN_2022_PROGRAM_ID, TOKEN_PROGRAM_ID, createAssociatedTokenAccountIdempotentInstruction, getAssociatedTokenAddressSync } from "@solana/spl-token";
import { SwapMode } from "@meteora-ag/dynamic-bonding-curve-sdk";
import { validateConfig, type BuiltConfig } from "./config";
import { programInstruction } from "./ix";
import { meteoraPdas } from "./pda";
import { dbcProgram, METEORA } from "./programs";

/** What an instruction needs to know of a curve: the pool, its config, its two mints and their token programs. */
export type CurveKeys = {
  pool: PublicKey;
  config: PublicKey;
  baseMint: PublicKey;
  quoteMint: PublicKey;
  /** SPL Token for a standard coin, Token-2022 for a taxed one. */
  baseTokenProgram: PublicKey;
  quoteTokenProgram: PublicKey;
};

/**
 * A Quote Asset's token badge as DBC asks for it, the first account after an instruction's own: named when the Quote
 * Asset is a Token-2022 mint DBC takes only with Meteora's badge (`quoteMintStanding`), left out for every other.
 */
const badgeAccount = (quoteMint: PublicKey, badged: boolean | undefined): AccountMeta[] =>
  badged ? [{ pubkey: meteoraPdas.dbc.tokenBadge(quoteMint), isSigner: false, isWritable: false }] : [];

/**
 * `create_config2`. The config account is a new keypair that signs with the payer. The SDK's own validation runs first,
 * so a config the program would refuse is refused here, before any rent is spent. `quoteBadged` names the Quote
 * Asset's token badge.
 */
export function createConfigIx(
  built: BuiltConfig,
  a: { config: PublicKey; feeClaimer: PublicKey; leftoverReceiver: PublicKey; quoteMint: PublicKey; payer: PublicKey; quoteBadged?: boolean },
): TransactionInstruction {
  validateConfig(built, a);
  return programInstruction(
    dbcProgram(),
    "createConfig2",
    { configParameters: built.params, transferFeeParameters: built.transferFee },
    { config: a.config, feeClaimer: a.feeClaimer, leftoverReceiver: a.leftoverReceiver, quoteMint: a.quoteMint, payer: a.payer },
    badgeAccount(a.quoteMint, a.quoteBadged),
  );
}

export type LaunchKeys = {
  config: PublicKey;
  /** The Creator signs: the curve records them, and a Creator Lock is released to them. */
  creator: PublicKey;
  payer: PublicKey;
  /** The coin's mint, a new keypair that signs. */
  baseMint: PublicKey;
  quoteMint: PublicKey;
  quoteTokenProgram: PublicKey;
  /** Whether the config is a taxed coin's: a Token-2022 mint, with its metadata in the mint. */
  token2022: boolean;
  /** Whether the Quote Asset is paired by Meteora's token badge, which the launch then names as its config did. */
  quoteBadged?: boolean;
};

/**
 * A launch: `initialize_virtual_pool_with_spl_token`, or `_with_token2022` on a taxed coin's config. DBC mints the whole
 * supply into the curve's vault and gives up the mint authority; a First Buy is a `curveSwapIx` later in the same
 * transaction.
 */
export function launchIx(k: LaunchKeys, coin: { name: string; symbol: string; uri: string }): TransactionInstruction {
  const pool = meteoraPdas.dbc.pool(k.config, k.baseMint, k.quoteMint);
  const accounts = {
    config: k.config,
    creator: k.creator,
    baseMint: k.baseMint,
    quoteMint: k.quoteMint,
    pool,
    baseVault: meteoraPdas.dbc.vault(pool, k.baseMint),
    quoteVault: meteoraPdas.dbc.vault(pool, k.quoteMint),
    payer: k.payer,
    tokenQuoteProgram: k.quoteTokenProgram,
  };
  const params = { name: coin.name, symbol: coin.symbol, uri: coin.uri };
  const badge = badgeAccount(k.quoteMint, k.quoteBadged);
  return k.token2022
    ? programInstruction(dbcProgram(), "initializeVirtualPoolWithToken2022", { params }, accounts, badge)
    : programInstruction(dbcProgram(), "initializeVirtualPoolWithSplToken", { params }, { ...accounts, mintMetadata: meteoraPdas.dbc.coinMetadata(k.baseMint) }, badge);
}

/**
 * A launch with an optional First Buy: the launch, then whatever opens and funds the buyer's token accounts (the coin's
 * can only be opened once the launch has made the mint), then the buy, a partial fill like any other. A caller appends
 * what closes a temporary account. Quote the buy with `quoteFirstBuy`.
 */
export function launchInstructions(
  k: LaunchKeys,
  coin: { name: string; symbol: string; uri: string },
  firstBuy?: { accounts: TransactionInstruction[]; swap: Omit<CurveSwap, "side"> },
): TransactionInstruction[] {
  const launch = launchIx(k, coin);
  if (!firstBuy) return [launch];
  return [launch, ...firstBuy.accounts, curveSwapIx(launchCurveKeys(k), { ...firstBuy.swap, side: "buy" })];
}

/** The curve's keys for a launch about to be sent, for the First Buy that follows it in the transaction. */
export const launchCurveKeys = (k: LaunchKeys): CurveKeys => ({
  pool: meteoraPdas.dbc.pool(k.config, k.baseMint, k.quoteMint),
  config: k.config,
  baseMint: k.baseMint,
  quoteMint: k.quoteMint,
  baseTokenProgram: k.token2022 ? TOKEN_2022_PROGRAM_ID : TOKEN_PROGRAM_ID,
  quoteTokenProgram: k.quoteTokenProgram,
});

/**
 * The mode a curve trade is sent in. A buy is always a partial fill: it takes what it asks for while the curve has it
 * and only what the curve has left at the end, so the buy that completes the curve is charged for the coins that exist
 * and a buy racing it is not refused. A sell is exact-in. Either way the trade fails below `minimumAmountOut`.
 */
export const curveSwapMode = (side: "buy" | "sell") => (side === "buy" ? SwapMode.PartialFill : SwapMode.ExactIn);

export type CurveSwap = {
  trader: PublicKey;
  /** The trader's account for what they pay with: the Quote Asset on a buy, the coin on a sell. */
  inputTokenAccount: PublicKey;
  outputTokenAccount: PublicKey;
  side: "buy" | "sell";
  /** What leaves the trader's account at most. */
  amountIn: BN;
  /** The least that must reach the trader's account, after the coin's tax: a quote's `minimumAmountOut`. */
  minimumAmountOut: BN;
  /** A referrer's Quote Asset account; DBC pays it a share of Meteora's own part of the fee. */
  referralTokenAccount?: PublicKey | null;
};

/** One trade on a curve: `swap2`, a partial fill for a buy and exact-in for a sell (`curveSwapMode`). */
export function curveSwapIx(c: CurveKeys, s: CurveSwap): TransactionInstruction {
  return programInstruction(
    dbcProgram(),
    "swap2",
    { params: { amount0: s.amountIn, amount1: s.minimumAmountOut, swapMode: curveSwapMode(s.side) } },
    {
      config: c.config,
      pool: c.pool,
      inputTokenAccount: s.inputTokenAccount,
      outputTokenAccount: s.outputTokenAccount,
      baseVault: meteoraPdas.dbc.vault(c.pool, c.baseMint),
      quoteVault: meteoraPdas.dbc.vault(c.pool, c.quoteMint),
      baseMint: c.baseMint,
      quoteMint: c.quoteMint,
      payer: s.trader,
      tokenBaseProgram: c.baseTokenProgram,
      tokenQuoteProgram: c.quoteTokenProgram,
      referralTokenAccount: s.referralTokenAccount ?? null,
    },
  );
}

/**
 * A buy of an exact number of coins on a curve: `swap2` in exact-out mode, which takes no more than `maximumAmountIn`
 * of the Quote Asset and fails rather than deliver any other number of coins. Quote it with `quoteCurveBuyExactOut`.
 */
export function curveBuyExactOutIx(
  c: CurveKeys, s: Pick<CurveSwap, "trader" | "inputTokenAccount" | "outputTokenAccount"> & { amountOut: BN; maximumAmountIn: BN },
): TransactionInstruction {
  return programInstruction(
    dbcProgram(),
    "swap2",
    { params: { amount0: s.amountOut, amount1: s.maximumAmountIn, swapMode: SwapMode.ExactOut } },
    {
      config: c.config,
      pool: c.pool,
      inputTokenAccount: s.inputTokenAccount,
      outputTokenAccount: s.outputTokenAccount,
      baseVault: meteoraPdas.dbc.vault(c.pool, c.baseMint),
      quoteVault: meteoraPdas.dbc.vault(c.pool, c.quoteMint),
      baseMint: c.baseMint,
      quoteMint: c.quoteMint,
      payer: s.trader,
      tokenBaseProgram: c.baseTokenProgram,
      tokenQuoteProgram: c.quoteTokenProgram,
      referralTokenAccount: null,
    },
  );
}

/**
 * Graduation's first step on a config with a Creator Lock: `create_locker` moves the locked coins from the curve into a
 * Locker (Jupiter Lock) escrow in the Creator's name, after opening the escrow's coin account. Any wallet may pay. On a
 * config with no lock the program refuses it (`NotPermitToDoThisAction`, 6022).
 */
export function createLockerInstructions(c: Pick<CurveKeys, "pool" | "config" | "baseMint" | "baseTokenProgram">, a: { creator: PublicKey; payer: PublicKey }): TransactionInstruction[] {
  const escrow = meteoraPdas.locker.escrow(c.pool);
  const escrowToken = meteoraPdas.locker.escrowCoins(c.pool, c.baseMint, c.baseTokenProgram);
  return [
    createAssociatedTokenAccountIdempotentInstruction(a.payer, escrowToken, escrow, c.baseMint, c.baseTokenProgram),
    programInstruction(dbcProgram(), "createLocker", {}, {
      virtualPool: c.pool,
      config: c.config,
      baseVault: meteoraPdas.dbc.vault(c.pool, c.baseMint),
      baseMint: c.baseMint,
      base: meteoraPdas.locker.base(c.pool),
      creator: a.creator,
      escrow,
      escrowToken,
      payer: a.payer,
      tokenProgram: c.baseTokenProgram,
      lockerEventAuthority: meteoraPdas.locker.eventAuthority,
    }),
  ];
}

/**
 * Graduation itself: `migration_damm_v2` creates the coin's DAMM v2 pool at the curve's last price, deposits both
 * sides, and mints the position to the config's fee claimer, permanently locked. Any wallet may pay, and pays the
 * pool's rent; the two position NFT mints are new keypairs that sign with it (the program asks for both, whoever the
 * liquidity goes to). It needs a compute-unit limit well above the default: `GRADUATION_COMPUTE_UNITS`.
 */
export function graduationIx(c: CurveKeys, a: { payer: PublicKey; firstPositionNft: PublicKey; secondPositionNft: PublicKey }): TransactionInstruction {
  const dammPool = meteoraPdas.damm.pool(c.baseMint, c.quoteMint);
  return programInstruction(
    dbcProgram(),
    "migrationDammV2",
    {},
    {
      virtualPool: c.pool,
      migrationMetadata: meteoraPdas.dbc.migrationMetadata(c.pool),
      config: c.config,
      pool: dammPool,
      firstPositionNftMint: a.firstPositionNft,
      firstPositionNftAccount: meteoraPdas.damm.positionNftAccount(a.firstPositionNft),
      firstPosition: meteoraPdas.damm.position(a.firstPositionNft),
      secondPositionNftMint: a.secondPositionNft,
      secondPositionNftAccount: meteoraPdas.damm.positionNftAccount(a.secondPositionNft),
      secondPosition: meteoraPdas.damm.position(a.secondPositionNft),
      dammPoolAuthority: meteoraPdas.damm.poolAuthority,
      baseMint: c.baseMint,
      quoteMint: c.quoteMint,
      tokenAVault: meteoraPdas.damm.vault(dammPool, c.baseMint),
      tokenBVault: meteoraPdas.damm.vault(dammPool, c.quoteMint),
      baseVault: meteoraPdas.dbc.vault(c.pool, c.baseMint),
      quoteVault: meteoraPdas.dbc.vault(c.pool, c.quoteMint),
      payer: a.payer,
      tokenBaseProgram: c.baseTokenProgram,
      tokenQuoteProgram: c.quoteTokenProgram,
      token2022Program: TOKEN_2022_PROGRAM_ID,
      dammEventAuthority: meteoraPdas.damm.eventAuthority,
    },
    [{ pubkey: METEORA.graduationConfig, isSigner: false, isWritable: false }],
  );
}

/**
 * The limit the SDK gives `migration_damm_v2`; devnet used 142,925 to 169,156 units (the spike, question 4), and the
 * instruction derives the new pool's addresses itself, so its cost moves with them (`docs/agents/traps/chain.md`).
 */
export const GRADUATION_COMPUTE_UNITS = 600_000;

/**
 * Graduation's last step: `withdraw_leftover` sends the few raw units the curve neither sold nor pooled to the config's
 * leftover receiver, whose coin account must exist. Any wallet may send it for a standard coin; a taxed coin's leftover
 * pays the tax, and then the receiver itself must sign (`receiverSigns`).
 */
export function withdrawLeftoverIx(
  c: Pick<CurveKeys, "pool" | "config" | "baseMint" | "baseTokenProgram">,
  a: { leftoverReceiver: PublicKey; receiverSigns: boolean },
): TransactionInstruction {
  const ix = programInstruction(dbcProgram(), "withdrawLeftover", {}, {
    config: c.config,
    virtualPool: c.pool,
    tokenBaseAccount: getAssociatedTokenAddressSync(c.baseMint, a.leftoverReceiver, true, c.baseTokenProgram, ASSOCIATED_TOKEN_PROGRAM_ID),
    baseVault: meteoraPdas.dbc.vault(c.pool, c.baseMint),
    baseMint: c.baseMint,
    leftoverReceiver: a.leftoverReceiver,
    tokenBaseProgram: c.baseTokenProgram,
  });
  if (a.receiverSigns) for (const key of ix.keys) if (key.pubkey.equals(a.leftoverReceiver)) key.isSigner = true;
  return ix;
}

/**
 * The platform's claim of a curve's trading fees: `claim_trading_fee`, signed by the config's fee claimer, up to the
 * two amounts given. The program wants a distinct, valid account for the coin even when it claims only the Quote Asset
 * (the spike, question 1), so both accounts must exist.
 */
export function claimCurveFeeIx(c: CurveKeys, a: { feeClaimer: PublicKey; baseAccount: PublicKey; quoteAccount: PublicKey; maxBase: BN; maxQuote: BN }): TransactionInstruction {
  return programInstruction(
    dbcProgram(),
    "claimTradingFee",
    { maxAmountA: a.maxBase, maxAmountB: a.maxQuote },
    {
      config: c.config,
      pool: c.pool,
      tokenAAccount: a.baseAccount,
      tokenBAccount: a.quoteAccount,
      baseVault: meteoraPdas.dbc.vault(c.pool, c.baseMint),
      quoteVault: meteoraPdas.dbc.vault(c.pool, c.quoteMint),
      baseMint: c.baseMint,
      quoteMint: c.quoteMint,
      feeClaimer: a.feeClaimer,
      tokenBaseProgram: c.baseTokenProgram,
      tokenQuoteProgram: c.quoteTokenProgram,
    },
  );
}

/**
 * The platform's share of what the completing buy raised above the Graduation Target: `partner_withdraw_surplus`,
 * signed by the config's fee claimer, once per coin after Graduation.
 */
export function withdrawSurplusIx(c: Pick<CurveKeys, "pool" | "config" | "quoteMint" | "quoteTokenProgram">, a: { feeClaimer: PublicKey; quoteAccount: PublicKey }): TransactionInstruction {
  return programInstruction(dbcProgram(), "partnerWithdrawSurplus", {}, {
    config: c.config,
    virtualPool: c.pool,
    tokenQuoteAccount: a.quoteAccount,
    quoteVault: meteoraPdas.dbc.vault(c.pool, c.quoteMint),
    quoteMint: c.quoteMint,
    feeClaimer: a.feeClaimer,
    tokenQuoteProgram: c.quoteTokenProgram,
  });
}
