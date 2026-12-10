// Graduation on Meteora is ours to send (ADR 0031): any wallet may move a sold-out curve into its DAMM v2 pool, and the
// graduation watch is the keeper that does, with the operations wallet, which pays the new pool's rent. Meteora's own
// keeper racing ours on mainnet is harmless: whoever lands first has graduated the coin, and the other's transaction fails.
// With the deployment's keeper switched off (`GRADUATION_KEEPER`) nothing is sent: the watch is told where the coin
// stands, indexes a Graduation another wallet sent, and alerts the operator while nobody has.
import { ComputeBudgetProgram, Keypair, PublicKey, type Connection } from "@solana/web3.js";
import { ASSOCIATED_TOKEN_PROGRAM_ID, TOKEN_2022_PROGRAM_ID, TOKEN_PROGRAM_ID, createAssociatedTokenAccountIdempotentInstruction, getAssociatedTokenAddressSync } from "@solana/spl-token";
import { eq } from "drizzle-orm";
import { createLockerInstructions, GRADUATION_COMPUTE_UNITS, graduationIx, graduationStep, withdrawLeftoverIx, type CurveKeys } from "@launchpad/chain/meteora";
import { quoteAssets } from "@launchpad/db";
import type { CoinRef, GraduationState, VenueContext } from "../venue";
import { LandedFailure, loadCurve, sendAndLand } from "./chain";

/** What `create_locker` and `withdraw_leftover` may use: devnet took 69,350 and 26,820 units at most (the spike). */
const STEP_COMPUTE_UNITS = 200_000;

const read = async (connection: Connection, curve: PublicKey) => {
  const loaded = await loadCurve(connection, curve);
  if (!loaded) throw new Error(`no curve at ${curve.toBase58()}`);
  return loaded;
};

/** Sends one step; a step that fails on chain because another keeper landed it first is no failure, and the chain is read again. */
async function step(connection: Connection, operations: Keypair, instructions: Parameters<typeof sendAndLand>[2], signers: Keypair[], what: string) {
  try {
    await sendAndLand(connection, operations, instructions, signers, what);
  } catch (e) {
    if (!(e instanceof LandedFailure)) throw e;
    console.warn(e.message);
  }
}

/**
 * Moves a sold-out curve into its pool and says where the coin stands. The steps, each its own transaction and each
 * sent only while the chain says it is still owed: the Creator Lock's escrow on a config that has a lock
 * (`create_locker`), the migration itself (`migration_damm_v2`, which creates the pool at the curve's last price and
 * locks its whole liquidity as one position the platform's wallet holds), and the few raw units the curve neither sold
 * nor pooled (`withdraw_leftover`), which go to the platform. Safe to run twice at once.
 */
export async function graduate({ db, connection }: VenueContext, coin: CoinRef, operations: Keypair | null): Promise<GraduationState> {
  const curveAddress = new PublicKey(coin.pool);
  const { config, configAddress, ...found } = await read(connection, curveAddress);
  let curve = found.curve;
  if (graduationStep(curve) === "selling") return { graduated: false, stuck: "its curve is not sold out on chain. Check the Indexer." };
  if (!operations) {
    if (graduationStep(curve) === "done") return { graduated: true, stuck: "" };
    return { graduated: false, stuck: "nobody has graduated it. This deployment's keeper is switched off (GRADUATION_KEEPER): switch it on, or have another keeper send the Graduation." };
  }
  const [asset] = await db.select({ tokenProgram: quoteAssets.tokenProgram }).from(quoteAssets).where(eq(quoteAssets.mint, config.quoteMint.toBase58())).limit(1);
  if (!asset) return { graduated: false, stuck: `its Quote Asset ${config.quoteMint.toBase58()} is not in the Quote Registry, so the keeper cannot graduate it.` };
  const taxed = config.tokenType === 1;
  const keys: CurveKeys = {
    pool: curveAddress, config: configAddress, baseMint: curve.poolState.baseMint, quoteMint: config.quoteMint,
    baseTokenProgram: taxed ? TOKEN_2022_PROGRAM_ID : TOKEN_PROGRAM_ID, quoteTokenProgram: new PublicKey(asset.tokenProgram),
  };
  const limit = (units: number) => ComputeBudgetProgram.setComputeUnitLimit({ units });

  if (graduationStep(curve) === "locker") {
    await step(connection, operations, [limit(STEP_COMPUTE_UNITS), ...createLockerInstructions(keys, { creator: curve.poolState.creator, payer: operations.publicKey })], [], `the Creator Lock's escrow of ${coin.mint}`);
    ({ curve } = await read(connection, curveAddress));
  }
  if (graduationStep(curve) === "migration") {
    // The program asks for two position NFT mints whoever the liquidity goes to; a config of ours gives it all to the
    // platform, as the first position.
    const [first, second] = [Keypair.generate(), Keypair.generate()];
    await step(
      connection, operations,
      [limit(GRADUATION_COMPUTE_UNITS), graduationIx(keys, { payer: operations.publicKey, firstPositionNft: first.publicKey, secondPositionNft: second.publicKey })],
      [first, second], `the Graduation of ${coin.mint}`,
    );
    ({ curve } = await read(connection, curveAddress));
  }
  if (graduationStep(curve) !== "done") return { graduated: false, stuck: "the keeper's Graduation did not land. It is sent again on the next run; check the operations wallet's SOL." };

  // The leftover is worth nothing to speak of, so its failure never holds a Graduation up: it is logged, and the next
  // run of the watch that still finds the coin waiting to be indexed tries again.
  if (!curve.poolState.isWithdrawLeftover) {
    const receiver = config.leftoverReceiver;
    // A taxed coin's leftover pays the tax, and then the receiver itself must sign: ours is the operations wallet.
    const receiverSigns = taxed && receiver.equals(operations.publicKey);
    const account = getAssociatedTokenAddressSync(keys.baseMint, receiver, true, keys.baseTokenProgram, ASSOCIATED_TOKEN_PROGRAM_ID);
    await sendAndLand(
      connection, operations,
      [
        limit(STEP_COMPUTE_UNITS),
        createAssociatedTokenAccountIdempotentInstruction(operations.publicKey, account, receiver, keys.baseMint, keys.baseTokenProgram),
        withdrawLeftoverIx(keys, { leftoverReceiver: receiver, receiverSigns }),
      ],
      [], `the leftover of ${coin.mint}`,
    ).catch((e: unknown) => console.error(`the leftover of ${coin.mint} was not withdrawn`, e));
  }
  return { graduated: true, stuck: "" };
}
