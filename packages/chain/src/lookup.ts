import type { AddressLookupTableAccount, Connection, PublicKey } from "@solana/web3.js";

/** The Platform Lookup Table as it is on-chain now; missing or deactivated is a configuration error. */
export async function loadLookupTable(connection: Connection, address: PublicKey): Promise<AddressLookupTableAccount> {
  const { value } = await connection.getAddressLookupTable(address, { commitment: "confirmed" });
  if (!value || !value.isActive()) throw new Error(`the Platform Lookup Table ${address.toBase58()} does not exist or is deactivated`);
  return value;
}
