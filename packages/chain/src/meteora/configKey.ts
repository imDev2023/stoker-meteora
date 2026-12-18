// The address a launch config of ours is created at: derived, never drawn, so the API and the go-live scripts
// (`tools/mainnet`) arrive at one account for one config and nobody pays for it twice.
import { createHmac } from "node:crypto";
import { Keypair, PublicKey } from "@solana/web3.js";
import type { BuiltConfig } from "./config";
import { createConfigIx } from "./instructions";

/**
 * The key a config's account is created with: derived from the operations wallet's own key, the Quote Asset and the
 * config's whole content, so the same wallet asked twice for the same config, by two requests at once or from two
 * databases, arrives at one address and never pays for a second. Nobody else can create an account there, since that
 * takes this key's signature; a change to what `buildConfig` writes (a fee, the shape) gives a new address by itself.
 */
export function configKeypair(operations: Keypair, quoteMint: PublicKey, built: BuiltConfig): Keypair {
  const content = createConfigIx(built, {
    config: PublicKey.default, feeClaimer: operations.publicKey, leftoverReceiver: operations.publicKey, quoteMint, payer: operations.publicKey,
  }).data;
  return Keypair.fromSeed(createHmac("sha256", operations.secretKey).update("stoker dbc config v1:").update(quoteMint.toBuffer()).update(content).digest());
}
