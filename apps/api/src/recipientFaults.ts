// A token payment to a wallet that is not ours, and the failures of one that are the recipient's own account's doing
// (stoker-meteora #62 and #76). A wallet can make its own account refuse a payment, and so can the asset's issuer:
// neither is a fault of ours, and no later run of ours could mend it. The Reward Engine sets such a payout aside and
// the Creator Forward lets such a forward wait; both ask `recipientFault`, so the failures are named once, here.
import type { AccountInfo, Connection, PublicKey, TransactionError } from "@solana/web3.js";
import { getAssociatedTokenAddressSync, getMemoTransfer, unpackAccount, type Account } from "@solana/spl-token";

/**
 * A token payment's two instructions, in this order and alone in the transaction a failure is read from: the
 * recipient's account is opened if it is not there, then the transfer. `RECIPIENT_FAULTS` names a failure by which of
 * the two raised it, so a caller that builds a payment any other way gets no failure recognised, and fails loudly.
 */
export const PAYMENT_STEPS = ["open", "transfer"] as const;

/** One token payment: the token, our wallet that pays from its associated account, and the wallet paid at its own. */
export type TokenPayment = { mint: PublicKey; program: PublicKey; from: PublicKey; to: PublicKey };

/** A failed payment's two accounts as the chain has them after the failure: ours, which pays, and the one at the recipient's address; null where there is none. */
type PaymentAccounts = { to: PublicKey; ours: Account | null; theirs: Account | null };

/**
 * The failures that are the recipient's own account's, named here and nowhere else. Each is the error the payment's own
 * transaction ended with, by the instruction that raised it and the program's error code, and what the two accounts
 * must show for that error to be the recipient's side of it: a code alone can be either side's (a frozen account fails
 * a transfer the same way whether it pays or receives), or another program's under the same number. `reason` says it
 * of whoever is paid, a holder or a Creator.
 *
 * Everything else is ours or the network's: our balance, our own account frozen, a blockhash, a node. Such a payment
 * stays owed, the run fails, and the next run tries it again. An error left off this list fails a job until somebody
 * adds it, loudly; one wrongly on it would leave people unpaid in silence, so add one only with the check that tells
 * the recipient's account from ours.
 */
const RECIPIENT_FAULTS: { step: (typeof PAYMENT_STEPS)[number]; code: number; reason: (who: string) => string; holds: (accounts: PaymentAccounts) => boolean }[] = [
  // The associated token program's InvalidOwner, "Associated token account owner does not match address derivation":
  // the account at the recipient's address is no longer the recipient's. A classic SPL Token account can be handed to
  // another key by its owner, for one transaction's fee; a Token-2022 account opened at that address never can.
  {
    step: "open", code: 0, reason: (who) => `the account at the ${who}'s address belongs to another key`,
    holds: ({ to, theirs }) => theirs !== null && !theirs.owner.equals(to),
  },
  // The token program's AccountFrozen, both programs': the asset's issuer froze the recipient's account, or the mint
  // opens every new account frozen. The same error is raised when the paying account is the frozen one, which is ours.
  { step: "transfer", code: 17, reason: (who) => `the ${who}'s account is frozen`, holds: ({ ours }) => ours !== null && !ours.isFrozen },
  // Token-2022's NoMemo: the recipient asked its account to refuse a transfer that carries no memo, and a payment carries none.
  {
    step: "transfer", code: 36, reason: (who) => `the ${who}'s account takes no transfer without a memo`,
    holds: ({ theirs }) => theirs !== null && getMemoTransfer(theirs)?.requireIncomingTransferMemos === true,
  },
];

/**
 * Why a payment whose own transaction ended with `error`, in its simulation or on chain, failed on its recipient's own
 * account: one of `RECIPIENT_FAULTS`, said of `who` ("holder", "Creator"), or null when it did not. Then the failure is
 * ours or the network's, and the payment stays owed. The transaction must hold that one payment and nothing else.
 */
export async function recipientFault(connection: Connection, payment: TokenPayment, error: TransactionError, who: string): Promise<string | null> {
  if (typeof error !== "object" || error === null || !("InstructionError" in error)) return null;
  const [index, raised] = error.InstructionError as [number, unknown];
  const code = typeof raised === "object" && raised !== null && "Custom" in raised ? raised.Custom : null;
  const named = RECIPIENT_FAULTS.filter((f) => f.step === PAYMENT_STEPS[index] && f.code === code);
  if (!named.length) return null;
  const [source, destination] = [payment.from, payment.to].map((wallet) => getAssociatedTokenAddressSync(payment.mint, wallet, true, payment.program)) as [PublicKey, PublicKey];
  const [ours, theirs] = await connection.getMultipleAccountsInfo([source, destination], "confirmed");
  const read = (address: PublicKey, info: AccountInfo<Buffer> | null | undefined) => (info?.owner.equals(payment.program) ? unpackAccount(address, info, payment.program) : null);
  const accounts = { to: payment.to, ours: read(source, ours), theirs: read(destination, theirs) };
  return named.find((f) => f.holds(accounts))?.reason(who) ?? null;
}
