// Creates or extends the Platform Lookup Table with the operations keypair from a list of Quote Asset mints (runbook,
// section 3), reusing `ensureLookupTable` and `platformLookupAddresses`. SOL is always listed, since a SOL First Buy
// only fits a transaction with SOL's own mint in the table.
//
// Without `--send` nothing is signed or sent: it says what the table would hold.
//
//   pnpm --filter @launchpad/mainnet lookup-table --rpc <url> --cluster mainnet --operations operations.json \
//     --quotes <mint>,<mint>,... [--send]
import { PublicKey, type Connection, type Keypair } from "@solana/web3.js";
import { platformLookupAddresses } from "@launchpad/chain/meteora";
import { ensureLookupTable } from "@launchpad/localnet";
import { connectionArg, flags, keypairArg, run } from "./args";

/** An address lookup table holds at most this many addresses. */
export const LOOKUP_TABLE_MAX_ADDRESSES = 256;

/** The addresses the Platform Lookup Table must hold for these Quote Assets: the shared ones, SOL's mint, then each other mint. */
export function platformLookupTableAddresses(quoteMints: PublicKey[]): PublicKey[] {
  const addresses = platformLookupAddresses(quoteMints);
  if (addresses.length > LOOKUP_TABLE_MAX_ADDRESSES)
    throw new Error(`${quoteMints.length} Quote Assets need ${addresses.length} addresses; a lookup table holds ${LOOKUP_TABLE_MAX_ADDRESSES}. List the busiest ones only.`);
  return addresses;
}

/**
 * The Platform Lookup Table with every address these Quote Assets need: the operations wallet's existing table extended
 * with what is missing, or a new one. Returns once the last extension is rooted, so the table is usable.
 */
export async function ensurePlatformLookupTable(connection: Connection, operations: Keypair, quoteMints: PublicKey[]) {
  const table = await ensureLookupTable(connection, operations, platformLookupTableAddresses(quoteMints));
  const state = (await connection.getAddressLookupTable(table, { commitment: "confirmed" })).value!;
  return { table, addresses: state.state.addresses.length };
}

async function main() {
  const f = flags(process.argv.slice(2));
  const connection = await connectionArg(f);
  const operations = keypairArg(f.need("operations"));
  const quotes = (f.get("quotes") ?? "").split(",").map((s) => s.trim()).filter(Boolean).map((s) => new PublicKey(s));
  const wanted = platformLookupTableAddresses(quotes);
  if (!f.has("send")) {
    console.log(`The Platform Lookup Table of ${operations.publicKey.toBase58()} would hold at least these ${wanted.length} addresses:\n${wanted.map((a) => a.toBase58()).join("\n")}`);
    console.log("Nothing was sent. Run it again with --send to create or extend it.");
    return;
  }
  const { table, addresses } = await ensurePlatformLookupTable(connection, operations, quotes);
  console.log(`Platform Lookup Table (PLATFORM_LOOKUP_TABLE): ${table.toBase58()}`);
  console.log(`${addresses} addresses; a new address is usable a minute after it is added.`);
}

run("lookup-table.ts", main);
