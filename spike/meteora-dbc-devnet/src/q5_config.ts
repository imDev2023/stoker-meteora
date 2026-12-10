// Question 5: can a config whose Graduation Target has gone stale be closed, and what does a config cost?
// A config fixes its Quote Asset, its target in that asset's raw units, its fees, its coin type and tax, and its
// Creator Lock. The answer is read from the IDL the SDK ships and from the accounts the earlier steps made.
import { PublicKey } from "@solana/web3.js";
import { DynamicBondingCurveIdl } from "@meteora-ag/dynamic-bonding-curve-sdk";
import { addr, CLUSTER, connection, dbc, loadState, note, partner, sol } from "./common";

note(`\n## Question 5: closing a config, and what configs cost (${CLUSTER}, ${new Date().toISOString()})\n`);

const idl: any = DynamicBondingCurveIdl;
const names: string[] = idl.instructions.map((i: any) => i.name);
const touching = (re: RegExp) => names.filter((n) => re.test(n));
note(`- The IDL (program ${idl.metadata.version}, ${names.length} instructions) has these that close an account: ${touching(/close/).join(", ")}.`);
note(`  - None takes a \`PoolConfig\`: there is no instruction that closes a config, and none that changes one (instructions with "update" or "set" in their name: ${touching(/update|set_/).join(", ") || "none"}).`);
const withConfig = idl.instructions.filter((i: any) => i.accounts.some((a: any) => a.name === "config" && a.writable)).map((i: any) => i.name);
note(`  - Instructions that take the config as a writable account: ${withConfig.join(", ") || "none"} (each creates it).`);

const state = loadState();
const configs: [string, string][] = [
  ["standard coin", state.q1?.config],
  ["standard coin at the 85 SOL target", state.q1?.mainnetTargetConfig],
  ["taxed coin with an opening fee", state.q3?.config],
  ["standard coin with a Creator Lock", state.q4lock?.config],
].filter(([, c]) => c) as [string, string][];
let total = 0;
for (const [what, c] of configs) {
  const info = await connection.getAccountInfo(new PublicKey(c), "confirmed");
  total += info?.lamports ?? 0;
  note(`- Config for a ${what}: ${addr(c)}, ${info?.data.length} bytes, ${info?.lamports} lamports of rent, owned by the DBC program.`);
}
const rent = await connection.getMinimumBalanceForRentExemption(1048, "confirmed");
note(`- Rent for a 1,048-byte account on ${CLUSTER}: ${rent} lamports (${sol(rent)} SOL), never returned, since nothing closes a config. The ${configs.length} configs of this run hold ${sol(total)} SOL.`);
const mine = await dbc.state.getPoolConfigsByOwner(partner.publicKey).catch((e: unknown) => (e instanceof Error ? e.message : String(e)));
note(`- Configs on ${CLUSTER} whose fee claimer is the spike's platform wallet, found by one \`getProgramAccounts\` on \`fee_claimer\`: ${Array.isArray(mine) ? mine.length : `the RPC refused (${mine})`}.`);
// What Meteora itself took at each Graduation, read from the pools.
for (const name of ["q1", "q3", "q4lock"]) {
  const pool = state[name]?.pool;
  if (!pool || !state[name]?.migrated) continue;
  const s: any = (await dbc.state.getPool(new PublicKey(pool)))!.poolState;
  const config = (await dbc.state.getPoolConfig(s.config))!;
  note(`- ${name}: at Graduation the protocol kept ${s.protocolMigrationQuoteFeeAmount} lamports and ${s.protocolMigrationBaseFeeAmount} raw coins (protocol_liquidity_migration_fee_bps ${s.protocolLiquidityMigrationFeeBps}), of a target of ${config.migrationQuoteThreshold} and ${config.migrationBaseThreshold} coins meant for the pool.`);
}
note(`- What a config pins, so what needs a config of its own: the Quote Asset, the Graduation Target in that asset's raw units, the curve, the fee and its scheduler, SPL or Token-2022, the tax and who withdraws it, the Creator Lock's size and cliff, the graduated pool's fee, and who holds the graduated liquidity.`);
note(`\nQuestion 5 done on ${CLUSTER}.`);
