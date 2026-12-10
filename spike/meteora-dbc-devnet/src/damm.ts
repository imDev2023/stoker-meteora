// The graduated pool on DAMM v2, through its SDK (MIT): swaps, positions, liquidity and locks.
import BN from "bn.js";
import { Keypair, PublicKey } from "@solana/web3.js";
import { getAccount, getMint, TOKEN_2022_PROGRAM_ID, TOKEN_PROGRAM_ID, type Mint } from "@solana/spl-token";
import { CpAmm, derivePositionAddress, derivePositionNftAccount, type PoolState, type PositionState } from "@meteora-ag/cp-amm-sdk";
import { addr, connection, note, send, WSOL, type Sent } from "./common";

export const cpAmm = new CpAmm(connection);

export type Damm = { address: PublicKey; state: PoolState; coin: PublicKey; coinProgram: PublicKey; coinInfo?: { mint: Mint; currentEpoch: number } };

/** The one DAMM v2 pool a graduated coin has: the coin is token A, the Quote Asset token B. */
export async function dammOf(coin: PublicKey): Promise<Damm> {
  const pools = await cpAmm.fetchPoolStatesByTokenAMint(coin);
  if (pools.length !== 1) throw new Error(`expected one DAMM v2 pool for ${coin.toBase58()}, found ${pools.length}`);
  const state = pools[0].account;
  const owner = (await connection.getAccountInfo(coin, "confirmed"))!.owner;
  const coinProgram = owner.equals(TOKEN_2022_PROGRAM_ID) ? TOKEN_2022_PROGRAM_ID : TOKEN_PROGRAM_ID;
  // The SDK takes a Token-2022 mint and the epoch to work a transfer fee into its quotes.
  const coinInfo = coinProgram.equals(TOKEN_2022_PROGRAM_ID) ? { mint: await getMint(connection, coin, "confirmed", TOKEN_2022_PROGRAM_ID), currentEpoch: (await connection.getEpochInfo("confirmed")).epoch } : undefined;
  return { address: pools[0].publicKey, state, coin, coinProgram, coinInfo };
}

const accounts = (d: Damm) => ({
  pool: d.address,
  tokenAMint: d.state.tokenAMint,
  tokenBMint: d.state.tokenBMint,
  tokenAVault: d.state.tokenAVault,
  tokenBVault: d.state.tokenBVault,
  tokenAProgram: d.coinProgram,
  tokenBProgram: TOKEN_PROGRAM_ID,
});

/** One swap on the graduated pool, quoted first; returns what the quote said the wallet would receive. */
export async function dammSwap(label: string, coin: PublicKey, who: Keypair, side: "buy" | "sell", amountIn: bigint): Promise<{ sent: Sent; quotedOut: bigint; fee: bigint }> {
  const d = await dammOf(coin);
  const selling = side === "sell";
  const slot = await connection.getSlot("confirmed");
  const time = (await connection.getBlockTime(slot)) ?? Math.floor(Date.now() / 1000);
  const quote = cpAmm.getQuote({
    inAmount: new BN(amountIn.toString()),
    inputTokenMint: selling ? coin : WSOL,
    slippage: 3,
    poolState: d.state,
    currentTime: time,
    currentSlot: slot,
    inputTokenInfo: selling ? d.coinInfo : undefined,
    outputTokenInfo: selling ? undefined : d.coinInfo,
    tokenADecimal: 6,
    tokenBDecimal: 9,
  });
  const tx = await cpAmm.swap({
    payer: who.publicKey,
    inputTokenMint: selling ? coin : WSOL,
    outputTokenMint: selling ? WSOL : coin,
    amountIn: new BN(amountIn.toString()),
    minimumAmountOut: quote.minSwapOutAmount,
    referralTokenAccount: null,
    poolState: d.state,
    ...accounts(d),
  });
  const sent = await send(label, tx, [who]);
  return { sent, quotedOut: BigInt(quote.swapOutAmount.toString()), fee: BigInt(quote.totalFee.toString()) };
}

export type Held = { position: PublicKey; nftMint: PublicKey; nftAccount: PublicKey; holder: PublicKey; state: PositionState };

/** Every position of a pool, with the wallet that holds its NFT. */
export async function positionsOf(pool: PublicKey): Promise<Held[]> {
  const all = await cpAmm.getAllPositionsByPool(pool);
  return Promise.all(
    all.map(async (p) => {
      const nftAccount = derivePositionNftAccount(p.account.nftMint);
      const holder = (await getAccount(connection, nftAccount, "confirmed", TOKEN_2022_PROGRAM_ID)).owner;
      return { position: p.publicKey, nftMint: p.account.nftMint, nftAccount, holder, state: p.account };
    }),
  );
}

export function describe(h: Held | PositionState): string {
  const s = "state" in h ? h.state : h;
  return `unlocked ${s.unlockedLiquidity}, vested ${s.vestedLiquidity}, permanently locked ${s.permanentLockedLiquidity}`;
}

/** The liquidity a deposit of `quoteLamports` buys at the pool's price, and the coins it needs beside them. */
export function depositFor(d: Damm, quoteLamports: bigint) {
  const s = d.state as any;
  return cpAmm.getDepositQuote({
    inAmount: new BN(quoteLamports.toString()),
    isTokenA: false,
    minSqrtPrice: d.state.sqrtMinPrice,
    maxSqrtPrice: d.state.sqrtMaxPrice,
    sqrtPrice: d.state.sqrtPrice,
    outputTokenInfo: d.coinInfo,
    collectFeeMode: d.state.collectFeeMode,
    tokenAAmount: s.tokenAAmount,
    tokenBAmount: s.tokenBAmount,
    liquidity: d.state.liquidity,
  } as any);
}

/** `add_liquidity` to a position its owner holds, whatever is locked in it already. */
export async function addLiquidity(label: string, coin: PublicKey, owner: Keypair, position: PublicKey, nftAccount: PublicKey, quoteLamports: bigint): Promise<{ sent: Sent; liquidityDelta: BN }> {
  const d = await dammOf(coin);
  const q = depositFor(d, quoteLamports);
  // Three percent of room on each side: the price may move between the quote and the transaction.
  const room = (v: BN) => v.muln(103).divn(100).addn(1);
  const tx = await cpAmm.addLiquidity({
    owner: owner.publicKey,
    position,
    positionNftAccount: nftAccount,
    liquidityDelta: q.liquidityDelta,
    maxAmountTokenA: room(q.outputAmount),
    maxAmountTokenB: room(q.actualInputAmount),
    tokenAAmountThreshold: room(q.outputAmount),
    tokenBAmountThreshold: room(q.actualInputAmount),
    ...accounts(d),
  });
  const sent = await send(label, tx, [owner]);
  return { sent, liquidityDelta: q.liquidityDelta };
}

/** `permanent_lock_position`: moves unlocked liquidity of a position into its permanent lock. */
export async function permanentLock(label: string, coin: PublicKey, owner: Keypair, position: PublicKey, nftAccount: PublicKey, liquidity: BN): Promise<Sent> {
  const d = await dammOf(coin);
  const tx = await cpAmm.permanentLockPosition({ owner: owner.publicKey, position, positionNftAccount: nftAccount, pool: d.address, unlockedLiquidity: liquidity });
  return send(label, tx, [owner]);
}

/** A new, empty position on the pool, its NFT held by `owner`. */
export async function newPosition(label: string, coin: PublicKey, owner: Keypair): Promise<{ position: PublicKey; nftAccount: PublicKey; nftMint: PublicKey }> {
  const d = await dammOf(coin);
  const nft = Keypair.generate();
  const tx = await cpAmm.createPosition({ owner: owner.publicKey, payer: owner.publicKey, pool: d.address, positionNft: nft.publicKey });
  await send(label, tx, [owner, nft]);
  const position = derivePositionAddress(nft.publicKey);
  note(`  - position ${addr(position)}`);
  return { position, nftAccount: derivePositionNftAccount(nft.publicKey), nftMint: nft.publicKey };
}
