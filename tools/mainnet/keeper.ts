// Graduates a sold-out curve by hand (ADR 0031). The API's graduation watch is the keeper and does this every minute from
// the operations wallet; this is for the day it cannot, and any wallet with a little SOL may run it, since a Graduation
// is anyone's to send. A coin with a Creator Lock takes two transactions, its escrow's first.
//
// Without `--send` nothing is signed or sent: the next transaction is built and run in a simulation.
//
//   pnpm --filter @launchpad/mainnet keeper --rpc <url> --cluster mainnet --curve <the coin's curve> --payer <pubkey or keypair.json>
//   pnpm --filter @launchpad/mainnet keeper --rpc <url> --cluster mainnet --curve <the coin's curve> --payer keeper.json --send
import type { Connection, Keypair, PublicKey } from "@solana/web3.js";
import { graduationTransaction, type GraduationTransaction } from "@launchpad/localnet";
import { connectionArg, flags, keypairArg, LAMPORTS_PER_SIGNATURE, publicKeyArg, run, sendSigned, simulate, sol } from "./args";

/** What the next transaction would cost its payer, about: the rent it puts up and its signatures. */
export async function simulateGraduation(connection: Connection, next: GraduationTransaction, payer: PublicKey) {
  const before = await connection.getBalance(payer, "confirmed");
  const { units, lamports: [after] } = await simulate(connection, next.instructions, payer, [payer]);
  return { units, costLamports: Math.max(before - after!, (next.signers.length + 1) * LAMPORTS_PER_SIGNATURE) };
}

/** Sends everything a sold-out curve still waits for; answers the signatures in order, and the coin's pool. */
export async function graduateCurve(connection: Connection, curve: PublicKey, payer: Keypair) {
  const signatures: string[] = [];
  for (;;) {
    const next = await graduationTransaction(connection, curve, payer.publicKey);
    if (!next) throw new Error("the curve waits for no Graduation: it has not sold out, or it has graduated");
    signatures.push(await sendSigned(connection, next.instructions, [payer, ...next.signers]));
    if (next.step === "migration") return { signatures, pool: next.pool };
  }
}

async function main() {
  const f = flags(process.argv.slice(2));
  const connection = await connectionArg(f);
  const curve = publicKeyArg(f.need("curve"));
  if (f.has("send")) {
    const { signatures, pool } = await graduateCurve(connection, curve, keypairArg(f.need("payer")));
    console.log(`Graduated into ${pool.toBase58()}: ${signatures.join(", ")}`);
    return;
  }
  const payer = publicKeyArg(f.need("payer"));
  const next = await graduationTransaction(connection, curve, payer);
  if (!next) {
    console.log("The curve waits for no Graduation: it has not sold out, or it has graduated.");
    return;
  }
  const { units, costLamports } = await simulateGraduation(connection, next, payer);
  console.log(`The coin ${next.coin.toBase58()} waits for ${next.step === "locker" ? "its Creator Lock's escrow, and then for its Graduation" : "its Graduation"}.`);
  console.log(`The next transaction would cost the payer about ${sol(costLamports)} and use ${units} compute units. Nothing was sent; --send sends it.`);
}

run("keeper.ts", main);
