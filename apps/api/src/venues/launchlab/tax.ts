// A Reward Launch's promise: nobody can ever change its Reward Tax. LaunchLab's own authority holds the coin's
// transfer-fee-config authority until Graduation; the migration hands it to the PlatformConfig's fee-extension authority,
// our operations wallet, which gives it up for good the minute the Graduation is indexed.
import { PublicKey, type Keypair } from "@solana/web3.js";
import { AuthorityType, createSetAuthorityInstruction, getMint, getTransferFeeConfig, TOKEN_2022_PROGRAM_ID } from "@solana/spl-token";
import { signedTransaction } from "@launchpad/chain";
import type { VenueContext } from "../venue";

const POLL_MS = 400;

/**
 * Gives up a graduated coin's transfer-fee-config authority. Idempotent: it reads the mint's authority from the chain,
 * so a run that dies after sending finds the authority gone next time.
 */
export async function lockTax({ connection }: VenueContext, operations: Keypair, mint: PublicKey): Promise<{ locked: string } | { alreadyLocked: true } | { heldBy: PublicKey }> {
  const ops = operations.publicKey;
  const config = getTransferFeeConfig(await getMint(connection, mint, "confirmed", TOKEN_2022_PROGRAM_ID));
  const authority = config?.transferFeeConfigAuthority ?? null;
  if (authority === null || authority.equals(PublicKey.default)) return { alreadyLocked: true };
  if (!authority.equals(ops)) return { heldBy: authority };
  const tx = await signedTransaction(connection, operations, [
    createSetAuthorityInstruction(mint, ops, AuthorityType.TransferFeeConfig, null, [], TOKEN_2022_PROGRAM_ID),
  ]);
  await connection.sendRawTransaction(tx.serialized, { preflightCommitment: "confirmed" });
  for (;;) {
    const { value: [status] } = await connection.getSignatureStatuses([tx.signature]);
    if (status?.err) throw new Error(`locking the Reward Tax of ${mint.toBase58()} failed: ${JSON.stringify(status.err)}`);
    if (status?.confirmationStatus === "confirmed" || status?.confirmationStatus === "finalized") break;
    if ((await connection.getBlockHeight("confirmed")) > tx.lastValidBlockHeight) throw new Error(`locking the Reward Tax of ${mint.toBase58()} expired unlanded`);
    await new Promise((r) => setTimeout(r, POLL_MS));
  }
  return { locked: tx.signature };
}
