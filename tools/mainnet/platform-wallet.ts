// Checks the platform's wallets before the first launch (ADR 0004, ADR 0031). The platform has no account of its own at
// the venue: the operations wallet is the fee claimer and the leftover receiver of every launch config, the keeper of
// every Graduation and the owner of the Platform Lookup Table, so what has to be right is that wallet, its SOL, and a
// treasury that is another wallet. Only reads: it takes addresses, and nothing is signed or sent.
//
//   pnpm --filter @launchpad/mainnet platform-wallet --rpc <url> --cluster mainnet --operations <pubkey or keypair.json> \
//     --treasury <pubkey or keypair.json> [--configs 12] [--graduations 10] [--float-sol 1]
import { LAMPORTS_PER_SOL, SystemProgram, type Connection, type PublicKey } from "@solana/web3.js";
import { connectionArg, flags, LAMPORTS_PER_SIGNATURE, publicKeyArg, run, sol } from "./args";

/** The bytes of a launch config's account; its rent is never paid back, since a config can never be closed. */
export const LAUNCH_CONFIG_BYTES = 1_048;
/**
 * What is set aside for each Graduation, which its keeper pays for: the rent of the pool and, for a coin with a Creator
 * Lock, of its escrow. The dearest one measured on devnet cost 10,229,875 lamports (`spike/meteora-dbc-devnet/README.md`).
 */
export const GRADUATION_LAMPORTS = 25_000_000;

export type WalletPlan = {
  operations: PublicKey;
  treasury: PublicKey;
  /** How many launch configs and Graduations the wallet should be able to pay for before the first sweep fills it again. */
  configs: number;
  graduations: number;
  /** What is kept for everything else it pays: payouts, forwards, uploads (`SWEEP_FLOAT_LAMPORTS`). */
  floatLamports: number;
};

/** What the operations wallet needs, by what it needs it for, and what is wrong with either wallet. */
export async function checkPlatformWallet(connection: Connection, plan: WalletPlan) {
  const configLamports = (await connection.getMinimumBalanceForRentExemption(LAUNCH_CONFIG_BYTES)) + 2 * LAMPORTS_PER_SIGNATURE;
  const needs = { configs: plan.configs * configLamports, graduations: plan.graduations * GRADUATION_LAMPORTS, float: plan.floatLamports };
  const needed = needs.configs + needs.graduations + needs.float;
  const balance = await connection.getBalance(plan.operations, "confirmed");
  const problems: string[] = [];
  if (plan.operations.equals(plan.treasury)) problems.push("the treasury is the operations wallet: the sweeps must leave the hot wallet");
  for (const [name, key] of [["operations wallet", plan.operations], ["treasury", plan.treasury]] as const) {
    const account = await connection.getAccountInfo(key, "confirmed");
    if (account && !account.owner.equals(SystemProgram.programId)) problems.push(`the ${name} ${key.toBase58()} is not a wallet: ${account.owner.toBase58()} owns its account`);
  }
  if (balance < needed) problems.push(`the operations wallet holds ${sol(balance)} and needs ${sol(needed)}`);
  return { balance, needs, needed, problems };
}

async function main() {
  const f = flags(process.argv.slice(2));
  const connection = await connectionArg(f);
  const count = (name: string, otherwise: number) => {
    const value = Number(f.get(name) ?? otherwise);
    if (!Number.isFinite(value) || value < 0) throw new Error(`--${name} must be a number, zero or more`);
    return value;
  };
  const plan: WalletPlan = {
    operations: publicKeyArg(f.need("operations")), treasury: publicKeyArg(f.need("treasury")), configs: count("configs", 12), graduations: count("graduations", 10),
    floatLamports: count("float-sol", 1) * LAMPORTS_PER_SOL,
  };
  const { balance, needs, needed, problems } = await checkPlatformWallet(connection, plan);
  console.log(`Operations wallet ${plan.operations.toBase58()}: ${sol(balance)}`);
  console.log(`Needs ${sol(needed)}: ${plan.configs} launch configs ${sol(needs.configs)}, ${plan.graduations} Graduations ${sol(needs.graduations)}, and ${sol(needs.float)} kept for the rest`);
  if (problems.length) throw new Error(problems.join("\n"));
  console.log("Both wallets are as they should be.");
}

run("platform-wallet.ts", main);
