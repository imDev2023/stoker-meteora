// Asks devnet's deployed DBC what it makes of every config this venue builds, with nothing sent and no key used:
// `pnpm --filter @launchpad/chain exec tsx test/fixtures/simulate-configs.ts`.
// `create_config2` is simulated with signature checks off, and the simulation hands back the config account as the
// program would store it. Run again on 2026-12-17, at the curve fee of 1.25% (#84), as any change to what `buildConfig`
// writes needs; the answers are `devnet-simulated/configs.json`, which the tests read. The fee payer is DBC's own pool
// authority, an account that holds SOL on devnet and signs nothing here.
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { ComputeBudgetProgram, Connection, Keypair, PublicKey, TransactionMessage, VersionedTransaction } from "@solana/web3.js";
import { buildConfig, LAUNCH_OPTIONS, launchOptionsKey } from "../../src/meteora/config";
import { createConfigIx } from "../../src/meteora/instructions";
import { meteoraPdas } from "../../src/meteora/pda";
import { WSOL_MINT } from "../../src/programs";
import { SIMULATED_TARGETS } from "./simulated";

const OUT = resolve(dirname(fileURLToPath(import.meta.url)), "devnet-simulated");
const connection = new Connection(process.env.DEVNET_RPC_URL ?? "https://api.devnet.solana.com", "confirmed");
const payer = meteoraPdas.dbc.poolAuthority;
// A stand-in for the platform's wallet: any address will do, since `create_config2` does not ask it to sign.
const platform = new PublicKey("FAvoMQT2JXoeos64VUpJEHUG1yoJqfn6gsJgADZcDJ7W");
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

const results: Record<string, unknown> = {};
for (const target of SIMULATED_TARGETS) {
  for (const options of LAUNCH_OPTIONS) {
    const name = `${launchOptionsKey(options)}@${target}`;
    const config = Keypair.generate().publicKey;
    const built = buildConfig({ target, ...options });
    const ix = createConfigIx(built, { config, feeClaimer: platform, leftoverReceiver: platform, quoteMint: WSOL_MINT, payer });
    const message = new TransactionMessage({ payerKey: payer, recentBlockhash: PublicKey.default.toBase58(), instructions: [ComputeBudgetProgram.setComputeUnitLimit({ units: 400_000 }), ix] }).compileToV0Message();
    const sim = await connection.simulateTransaction(new VersionedTransaction(message), { sigVerify: false, replaceRecentBlockhash: true, commitment: "confirmed", accounts: { encoding: "base64", addresses: [config.toBase58()] } });
    const account = sim.value.accounts?.[0];
    results[name] = {
      target: target.toString(),
      options,
      err: sim.value.err,
      unitsConsumed: sim.value.unitsConsumed,
      owner: account?.owner ?? null,
      data: account?.data[0] ?? null,
      error: sim.value.err ? (sim.value.logs ?? []).filter((l) => l.includes("Error")).join(" | ") : undefined,
    };
    console.log(name, sim.value.err ? `REFUSED ${JSON.stringify(sim.value.err)} ${(sim.value.logs ?? []).slice(-4).join(" | ")}` : `accepted, ${sim.value.unitsConsumed} CU, ${Buffer.from(account?.data[0] ?? "", "base64").length} bytes`);
    await sleep(500);
  }
}
mkdirSync(OUT, { recursive: true });
writeFileSync(resolve(OUT, "configs.json"), JSON.stringify(results, null, 1) + "\n");
process.exit(0);
