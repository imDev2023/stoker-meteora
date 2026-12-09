// Launch, trade and read on DBC, through the SDK (MIT) as an integrator would.
import BN from "bn.js";
import { Keypair, PublicKey } from "@solana/web3.js";
import { getAssociatedTokenAddressSync, TOKEN_2022_PROGRAM_ID, TOKEN_PROGRAM_ID } from "@solana/spl-token";
import { deriveDbcPoolAddress, getCurrentPoint, getSwapQuoteTransferFees, SwapMode, TokenType } from "@meteora-ag/dynamic-bonding-curve-sdk";
import { addr, connection, dbc, note, send, WSOL, type Sent } from "./common";
import { buildConfig, createConfigIx, sdkVerdict, type BuiltConfig, type LaunchConfig } from "./config";

/** Create a config on chain; returns its address and what `create_config2` stored. */
export async function createConfig(label: string, launch: LaunchConfig, payer: Keypair, feeClaimer: PublicKey): Promise<{ config: PublicKey; built: BuiltConfig; sent: Sent }> {
  const built = buildConfig(launch);
  const verdict = sdkVerdict(built, feeClaimer);
  if (verdict) note(`  - the SDK's own validator would refuse this config: ${verdict}`);
  const config = Keypair.generate();
  const rentBefore = await connection.getBalance(payer.publicKey, "confirmed");
  const sent = await send(`${label}: create_config2`, [await createConfigIx(built, config, feeClaimer, payer.publicKey)], [payer, config]);
  const rentAfter = await connection.getBalance(payer.publicKey, "confirmed");
  const account = await connection.getAccountInfo(config.publicKey, "confirmed");
  note(`  - config ${addr(config.publicKey)}: ${account?.data.length} bytes, ${rentBefore - rentAfter} lamports in all (rent ${account?.lamports}, fee ${sent.fee})`);
  return { config: config.publicKey, built, sent };
}

export type Launched = { pool: PublicKey; mint: PublicKey; config: PublicKey };

/** A Creator launches a coin on a config: `initialize_virtual_pool_with_spl_token` or `_with_token2022`. */
export async function launch(label: string, config: PublicKey, creator: Keypair, payer: Keypair, name: string, symbol: string): Promise<Launched> {
  const mint = Keypair.generate();
  const tx = await dbc.creator.createPool({ name, symbol, uri: "https://example.invalid/stoker-meteora-spike.json", payer: payer.publicKey, poolCreator: creator.publicKey, config, baseMint: mint.publicKey });
  const cfg = await dbc.state.getPoolConfig(config);
  const pool = deriveDbcPoolAddress(cfg!.quoteMint, mint.publicKey, config);
  const signers = payer.publicKey.equals(creator.publicKey) ? [payer, mint] : [payer, mint, creator];
  const before = await connection.getBalance(payer.publicKey, "confirmed");
  await send(`${label}: launch ${symbol}`, tx, signers);
  const cost = before - (await connection.getBalance(payer.publicKey, "confirmed"));
  note(`  - coin ${addr(mint.publicKey)}, pool ${addr(pool)}; the launch cost its payer ${cost} lamports (rent for the mint, the pool, its two vaults and the metadata, and the fee)`);
  return { pool, mint: mint.publicKey, config };
}

export async function poolAndConfig(pool: PublicKey) {
  const state = await dbc.state.getPool(pool);
  if (!state) throw new Error(`no pool at ${pool.toBase58()}`);
  const config = await dbc.state.getPoolConfig(state.poolState.config);
  if (!config) throw new Error(`no config at ${state.poolState.config.toBase58()}`);
  return { state, config };
}

export type Quote = { amountIn: bigint; out: bigint; minOut: bigint; tradingFee: bigint; protocolFee: bigint };

/** Quote and send one curve trade. `partial` lets the buy that completes the curve take only what the curve has left. */
export async function trade(label: string, l: Launched, who: Keypair, side: "buy" | "sell", amountIn: bigint, opts: { partial?: boolean; slippageBps?: number } = {}): Promise<{ sent: Sent; quote: Quote }> {
  const { state, config } = await poolAndConfig(l.pool);
  const swapBaseForQuote = side === "sell";
  const currentPoint = await getCurrentPoint(connection, config.activationType);
  const transferFees = await getSwapQuoteTransferFees(connection, config, { baseMint: l.mint });
  const swapMode = opts.partial ? SwapMode.PartialFill : SwapMode.ExactIn;
  const q = dbc.pool.swapQuote2({ virtualPool: state, config, swapBaseForQuote, swapMode, amountIn: new BN(amountIn.toString()), slippageBps: opts.slippageBps ?? 300, hasReferral: false, currentPoint, ...transferFees } as any) as any;
  const quote: Quote = {
    amountIn,
    out: BigInt((q.excludedTransferFeeAmountOut ?? q.outputAmount).toString()),
    minOut: BigInt(q.minimumAmountOut.toString()),
    tradingFee: BigInt(q.tradingFee.toString()),
    protocolFee: BigInt(q.protocolFee.toString()),
  };
  const tx = await dbc.pool.swap2({ owner: who.publicKey, pool: l.pool, swapBaseForQuote, referralTokenAccount: null, swapMode, amountIn: new BN(amountIn.toString()), minimumAmountOut: q.minimumAmountOut } as any);
  const sent = await send(label, tx, [who]);
  return { sent, quote };
}

export function tokenProgramOf(tokenType: number): PublicKey {
  return tokenType === TokenType.Token2022 ? TOKEN_2022_PROGRAM_ID : TOKEN_PROGRAM_ID;
}

/** A wallet's balance of a coin, in raw units; 0 when it has no account. */
export async function coinBalance(mint: PublicKey, owner: PublicKey, tokenProgram: PublicKey = TOKEN_PROGRAM_ID): Promise<bigint> {
  const ata = getAssociatedTokenAddressSync(mint, owner, true, tokenProgram);
  const info = await connection.getTokenAccountBalance(ata, "confirmed").catch(() => null);
  return info ? BigInt(info.value.amount) : 0n;
}

/** The fees a pool has accrued and where it stands on its curve. */
export async function poolFees(pool: PublicKey) {
  const { state, config } = await poolAndConfig(pool);
  const s = state.poolState;
  return {
    quoteReserve: BigInt(s.quoteReserve.toString()),
    target: BigInt(config.migrationQuoteThreshold.toString()),
    partnerQuoteFee: BigInt(s.partnerQuoteFee.toString()),
    creatorQuoteFee: BigInt(s.creatorQuoteFee.toString()),
    protocolQuoteFee: BigInt(s.protocolQuoteFee.toString()),
    totalTradingQuoteFee: BigInt(s.metrics.totalTradingQuoteFee.toString()),
    totalProtocolQuoteFee: BigInt(s.metrics.totalProtocolQuoteFee.toString()),
    isMigrated: s.isMigrated,
    migrationProgress: s.migrationProgress,
    sqrtPrice: BigInt(s.sqrtPrice.toString()),
  };
}

export { WSOL };
