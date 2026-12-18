// A taxed coin's promise: nobody can ever change its tax (ADR 0031). A config of ours creates the coin with a transfer
// fee that no authority can change, so there is nothing to give up; what is left is to see that the chain agrees before
// a coin's tax is recorded as final. The same Token-2022 extension names who withdraws the withheld tax: the config's
// fee claimer, the operations wallet, which the Reward Engine harvests with (`apps/api/src/rewards/engine.ts`).
import { PublicKey, type Connection } from "@solana/web3.js";
import { getMint, getTransferFeeConfig, TOKEN_2022_PROGRAM_ID } from "@solana/spl-token";

/**
 * The key that can still change a coin's tax, read from its mint; null when none does, which is how DBC makes every coin
 * on a config of ours (Token-2022 writes "nobody" as the all-zero key). It never sends anything: the operations wallet
 * holds no such authority to give up.
 */
export async function taxAuthority(connection: Connection, mint: PublicKey): Promise<PublicKey | null> {
  const config = getTransferFeeConfig(await getMint(connection, mint, "confirmed", TOKEN_2022_PROGRAM_ID));
  if (!config) throw new Error(`the coin ${mint.toBase58()} is recorded with a tax, but its mint carries no transfer fee`);
  const authority = config.transferFeeConfigAuthority;
  return authority === null || authority.equals(PublicKey.default) ? null : authority;
}
