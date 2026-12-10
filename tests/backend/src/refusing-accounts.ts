// The ways a wallet's own token account comes to refuse a payment (stoker-meteora #62 and #76), for a test file on a
// stack of its own: the account handed to another key, frozen by the asset's issuer, or asking for a memo with every
// transfer in. Each is undone by its twin, and `mendAccounts` undoes whatever a failed test left as it was, so that
// test alone fails: the operations wallet's own account left frozen would fail every later run of a job that pays.
//
// Freezing takes a Quote Asset whose issuer a test holds the key of, and a local chain has one: the unlucky one, on a
// stack started with `unluckyQuote`. USDC's freeze authority there is its mainnet issuer's key.
import { PublicKey, Transaction, sendAndConfirmTransaction, type Keypair } from "@solana/web3.js";
import {
  AuthorityType, ExtensionType, TOKEN_2022_PROGRAM_ID, TOKEN_PROGRAM_ID, createDisableRequiredMemoTransfersInstruction,
  createEnableRequiredMemoTransfersInstruction, createFreezeAccountInstruction, createReallocateInstruction, createSetAuthorityInstruction,
  createThawAccountInstruction, getAssociatedTokenAddressSync,
} from "@solana/spl-token";
import { LOCAL_QUOTES, localnetKeys, send } from "@launchpad/localnet";
import { connection, env, fundedWallet } from "./client";

const USDC = LOCAL_QUOTES.USDC;

/** The stack's freezable Quote Asset: an SPL Token whose mint and freeze authority is the local admin key. */
export const unlucky = () => new PublicKey(env().unluckyQuote!);
/** A wallet's account of a Quote Asset that is a classic SPL Token, as USDC and the unlucky one are. */
export const quoteAccount = (quote: PublicKey, owner: PublicKey) => getAssociatedTokenAddressSync(quote, owner, false, TOKEN_PROGRAM_ID);
export const usdcAccount = (owner: PublicKey) => quoteAccount(USDC, owner);

type HandedOver = { account: PublicKey; holder: Keypair; stranger: Keypair };

/** USDC accounts a test has handed to a stranger and not handed back yet (`handOver`). */
const handedOver: HandedOver[] = [];
/** Accounts of the unlucky Quote Asset a test has frozen and not thawed yet (`freeze`). */
const frozen: PublicKey[] = [];

/**
 * The issuer freezes a wallet's account of the unlucky Quote Asset, as a stablecoin's or a stock's issuer can: nothing
 * moves into it or out of it until it is thawed. The token program gives one error for both directions.
 */
export async function freeze(owner: PublicKey) {
  const { admin } = localnetKeys();
  const account = quoteAccount(unlucky(), owner);
  await send(connection(), [createFreezeAccountInstruction(account, unlucky(), admin.publicKey)], [admin]);
  frozen.push(account);
  return account;
}

export async function thaw(account: PublicKey) {
  const { admin } = localnetKeys();
  await send(connection(), [createThawAccountInstruction(account, unlucky(), admin.publicKey)], [admin]);
  const i = frozen.indexOf(account);
  if (i >= 0) frozen.splice(i, 1);
}

/**
 * Hands a wallet's USDC account to a stranger's key, as its owner may at any time. The account stays at the wallet's
 * address, which is where a payment goes, and no longer belongs to the wallet: no payment to it can land, since the
 * account the payment must find or open there is somebody else's. Handing it back mends it.
 */
export async function handOver(holder: Keypair) {
  const given = { account: usdcAccount(holder.publicKey), holder, stranger: await fundedWallet(1) };
  await setOwner(given.account, holder, given.stranger.publicKey);
  handedOver.push(given);
  return given;
}

/** The stranger hands the account back to the wallet whose address it sits at. */
export async function handBack(given: HandedOver) {
  await setOwner(given.account, given.stranger, given.holder.publicKey);
  const i = handedOver.indexOf(given);
  if (i >= 0) handedOver.splice(i, 1);
}

async function setOwner(account: PublicKey, from: Keypair, to: PublicKey) {
  const tx = new Transaction().add(createSetAuthorityInstruction(account, from.publicKey, AuthorityType.AccountOwner, to, [], TOKEN_PROGRAM_ID));
  await sendAndConfirmTransaction(connection(), tx, [from], { commitment: "confirmed" });
}

/**
 * A wallet asks its own Token-2022 account for a memo with every transfer in, which no payment of ours carries. It is
 * the one way a holder can block a payment in a coin, whose account can neither change hands nor be frozen.
 */
export async function askForMemo(account: PublicKey, owner: Keypair) {
  await sendAndConfirmTransaction(connection(), new Transaction().add(
    createReallocateInstruction(account, owner.publicKey, [ExtensionType.MemoTransfer], owner.publicKey, [], TOKEN_2022_PROGRAM_ID),
    createEnableRequiredMemoTransfersInstruction(account, owner.publicKey, [], TOKEN_2022_PROGRAM_ID),
  ), [owner], { commitment: "confirmed" });
}

/** The wallet takes a transfer without a memo again. */
export async function stopAskingForMemo(account: PublicKey, owner: Keypair) {
  const tx = new Transaction().add(createDisableRequiredMemoTransfersInstruction(account, owner.publicKey, [], TOKEN_2022_PROGRAM_ID));
  await sendAndConfirmTransaction(connection(), tx, [owner], { commitment: "confirmed" });
}

/** Hands back every account still with a stranger and thaws every account still frozen: a test's `finally`. */
export async function mendAccounts() {
  for (const h of [...handedOver]) await handBack(h).catch(() => undefined);
  for (const a of [...frozen]) await thaw(a).catch(() => undefined);
  handedOver.length = 0;
  frozen.length = 0;
}
