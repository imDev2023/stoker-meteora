// Makes the first launch configs ahead of the first launch (ADR 0031). The API makes a config by itself when a launch
// first asks for one; this makes the ones that should be there already, such as the Platform Token's own, and shows
// what one costs before anything is spent. The account is the one the API would use: the same operations wallet, Quote
// Asset, Graduation Target and options derive the same address (`configKeypair`), so the API finds it there, takes it into
// its registry and books what it cost. A config can never be closed or changed, so look at `build` before `--send`.
//
// Without `--send` nothing is signed or sent: the transaction is built and run in a simulation.
//
//   pnpm --filter @launchpad/mainnet launch-config build --rpc <url> --cluster mainnet --operations operations.json \
//     --quote <mint> --target <raw units> [--tax-bps 300 | --lock-bps 1000 --lock-days 30] [--send]
//   pnpm --filter @launchpad/mainnet launch-config build ... --api https://...   the target the API offers, in place of
//     --target, and a check that the API's operations wallet and fees are the ones used here
//   pnpm --filter @launchpad/mainnet launch-config check ...   the same arguments: reads the config back from the chain
import type { Connection, Keypair, PublicKey, TransactionInstruction } from "@solana/web3.js";
import {
  buildConfig, configKeypair, createConfigIx, curveFeeBps, decodeCurveConfig, isTokenBadge, LAUNCH_OPTIONS, launchOptionsKey, meteoraPdas, quoteMintStanding, readLaunchConfig,
  type LaunchOptions,
} from "@launchpad/chain/meteora";
import type { QuoteAssetList } from "@launchpad/contract";
import { connectionArg, flags, keypairArg, LAMPORTS_PER_SIGNATURE, publicKeyArg, run, sendSigned, simulate, sol, type Flags } from "./args";

/** What a config is made for; the options are one of `LAUNCH_OPTIONS`, as the API's are. */
export type LaunchConfigArgs = { operations: Keypair; quoteMint: PublicKey; target: bigint; options: LaunchOptions };

export type BuiltLaunchConfig = {
  address: PublicKey;
  instruction: TransactionInstruction;
  /** The keys that sign: the operations wallet, which pays, and the config's own. */
  signers: Keypair[];
};

/** Whether the curve's program takes the mint only by Meteora's badge, which the config then names; throws when it takes it not at all. */
async function quoteBadged(connection: Connection, quoteMint: PublicKey) {
  const [account, { epoch }] = await Promise.all([connection.getAccountInfo(quoteMint, "confirmed"), connection.getEpochInfo("confirmed")]);
  const standing = account ? quoteMintStanding(quoteMint, account, epoch) : ({ pairs: "never" } as const);
  if (standing.pairs === "free") return false;
  if (standing.pairs === "never") throw new Error(`no coin can be paired with ${quoteMint.toBase58()}: its mint is not one Meteora's curve takes`);
  if (standing.transferFee) throw new Error(`no coin can be paired with ${quoteMint.toBase58()}: it charges a fee on transfers, or its issuer still can`);
  if (!isTokenBadge(await connection.getAccountInfo(meteoraPdas.dbc.tokenBadge(quoteMint), "confirmed"), quoteMint))
    throw new Error(`no coin can be paired with ${quoteMint.toBase58()} until Meteora badges its mint`);
  return true;
}

/** The transaction that creates the config, as the API would send it. */
export async function buildLaunchConfig(connection: Connection, a: LaunchConfigArgs): Promise<BuiltLaunchConfig> {
  const built = buildConfig({ target: a.target, ...a.options });
  const account = configKeypair(a.operations, a.quoteMint, built);
  const wallet = a.operations.publicKey;
  return {
    address: account.publicKey,
    instruction: createConfigIx(built, {
      config: account.publicKey, feeClaimer: wallet, leftoverReceiver: wallet, quoteMint: a.quoteMint, payer: wallet, quoteBadged: await quoteBadged(connection, a.quoteMint),
    }),
    signers: [a.operations, account],
  };
}

/** Looks at the creation without sending it: what it would cost the operations wallet, for good. */
export async function simulateLaunchConfig(connection: Connection, built: BuiltLaunchConfig) {
  const { units, lamports: [rent] } = await simulate(connection, [built.instruction], built.signers[0]!.publicKey, [built.address]);
  return { units, costLamports: rent! + built.signers.length * LAMPORTS_PER_SIGNATURE };
}

export const sendLaunchConfig = (connection: Connection, built: BuiltLaunchConfig) => sendSigned(connection, [built.instruction], built.signers);

/** Every way the config on the chain differs from what was asked for; null when there is none at the address. */
export async function checkLaunchConfig(connection: Connection, a: LaunchConfigArgs): Promise<string[] | null> {
  const asked = buildConfig({ target: a.target, ...a.options });
  const account = await connection.getAccountInfo(configKeypair(a.operations, a.quoteMint, asked).publicKey, "confirmed");
  if (!account) return null;
  const stored = decodeCurveConfig(account.data);
  const read = readLaunchConfig(stored);
  const wallet = a.operations.publicKey.toBase58();
  const fields: [string, unknown, unknown][] = [
    ["the Graduation Target", read?.target, a.target],
    ["the launch options", read && launchOptionsKey(read.options), launchOptionsKey(a.options)],
    ["the Quote Asset", stored.quoteMint.toBase58(), a.quoteMint.toBase58()],
    ["the fee claimer", stored.feeClaimer.toBase58(), wallet],
    ["the leftover receiver", stored.leftoverReceiver.toBase58(), wallet],
    ["the curve's fee in basis points", curveFeeBps(stored.poolFees.baseFee.cliffFeeNumerator).total, curveFeeBps(asked.params.poolFees.baseFee.cliffFeeNumerator).total],
  ];
  return fields.filter(([, is, expected]) => is !== expected).map(([name, is, expected]) => `${name} is ${is}, expected ${expected}`);
}

/** The options the flags name: one of the sets a config of ours may have. */
export function launchOptionsArg(f: Pick<Flags, "get">): LaunchOptions {
  const [tax, lock, days] = [f.get("tax-bps"), f.get("lock-bps"), f.get("lock-days")];
  const name = tax ? `tax-${tax}` : lock || days ? `lock-${lock}-${days}d` : "standard";
  const options = !(tax && (lock || days)) && LAUNCH_OPTIONS.find((o) => launchOptionsKey(o) === name);
  if (!options) throw new Error(`no config has these options; the sets are ${LAUNCH_OPTIONS.map(launchOptionsKey).join(", ")}`);
  return options;
}

/** What the API offers for a Quote Asset: the Graduation Target, and the config a standard coin launches on. */
export async function offeredBy(api: string, quoteMint: PublicKey): Promise<{ target: bigint; launchConfig: string | null }> {
  const res = await fetch(`${api.replace(/\/$/, "")}/v1/quotes`);
  if (!res.ok) throw new Error(`${api} answered ${res.status}`);
  const { quotes } = (await res.json()) as QuoteAssetList;
  const quote = quotes.find((q) => q.mint === quoteMint.toBase58());
  if (!quote?.graduationTarget) throw new Error(`the API offers no Graduation Target for ${quoteMint.toBase58()}`);
  return { target: BigInt(quote.graduationTarget.raw), launchConfig: quote.launchConfig };
}

async function main() {
  const [command, ...rest] = process.argv.slice(2);
  if (command !== "build" && command !== "check") throw new Error("usage: launch-config build|check --rpc <url> --cluster <cluster> --operations <keypair.json> --quote <mint> --target <raw units> ...");
  const f = flags(rest);
  const connection = await connectionArg(f);
  const quoteMint = publicKeyArg(f.need("quote"));
  const api = f.get("api");
  const offered = api ? await offeredBy(api, quoteMint) : null;
  const target = offered?.target ?? BigInt(f.need("target"));
  const a: LaunchConfigArgs = { operations: keypairArg(f.need("operations")), quoteMint, target, options: launchOptionsArg(f) };
  const built = await buildLaunchConfig(connection, a);
  console.log(`Launch config ${built.address.toBase58()}: ${launchOptionsKey(a.options)}, paired with ${quoteMint.toBase58()}, Graduation Target ${target} raw units`);
  // The API names its standard coin's config alone, and a wrong key or other fees show there whatever the options are.
  const standard = offered && (await buildLaunchConfig(connection, { ...a, options: {} }));
  if (offered && offered.launchConfig !== standard!.address.toBase58())
    throw new Error(`the API names ${offered.launchConfig} for this Quote Asset: its operations wallet or its fees are not the ones used here`);

  const problems = await checkLaunchConfig(connection, a);
  if (command === "check" || problems) {
    if (!problems) throw new Error("it is not on the chain yet");
    if (problems.length) throw new Error(problems.join("\n"));
    console.log("It is on the chain and is what was asked for. Nothing to send.");
    return;
  }
  const { units, costLamports } = await simulateLaunchConfig(connection, built);
  console.log(`It would cost the operations wallet ${sol(costLamports)}, for good, and use ${units} compute units.`);
  if (!f.has("send")) {
    console.log("Nothing was sent. Run it again with --send to create it.");
    return;
  }
  console.log(`Sent and confirmed: ${await sendLaunchConfig(connection, built)}`);
}

run("launch-config.ts", main);
