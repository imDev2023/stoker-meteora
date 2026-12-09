// Question 2: can liquidity be added to an already locked DAMM v2 position?
// The Stoke Launch and the Reward Liquidity put a coin's tax into its own graduated pool as locked liquidity, again and
// again. Two ways are tried on the standard coin's pool and on the taxed coin's (a Compounding pool): adding to the
// position Graduation locked and locking the addition, and a new position that is then locked.
import BN from "bn.js";
import { PublicKey } from "@solana/web3.js";
import { admin, addr, balance, CLUSTER, connection, expectFailure, fund, loadState, note, partner, saveState, send, sol } from "./common";
import { coinBalance, tokenProgramOf, poolAndConfig } from "./dbc";
import { addLiquidity, cpAmm, dammOf, dammSwap, describe, newPosition, permanentLock, positionsOf } from "./damm";

const ADD_LAMPORTS = BigInt(process.env.ADD_LAMPORTS ?? "5000000");

note(`\n## Question 2: liquidity added to a locked position (${CLUSTER}, ${new Date().toISOString()})\n`);
await fund(partner, 120_000_000);

for (const name of ["q1", "q3"] as const) {
  const s = loadState()[name];
  if (!s?.dammPool) {
    note(`- ${name}: not graduated yet; run question 4 first`);
    continue;
  }
  if (loadState()[`q2_${name}`]?.done) continue;
  const mint = new PublicKey(s.mint);
  const { config } = await poolAndConfig(new PublicKey(s.pool));
  const tokenProgram = tokenProgramOf(config.tokenType);
  const taxed = config.transferFeeFlag === 1;
  let d = await dammOf(mint);
  note(`\n### ${name}: the ${taxed ? "taxed coin's pool (Compounding)" : "standard coin's pool"} ${addr(d.address)}\n`);

  // The platform holds the position Graduation locked.
  const mine = (await positionsOf(d.address)).filter((p) => p.holder.equals(partner.publicKey));
  const locked = mine.find((p) => !p.state.permanentLockedLiquidity.isZero());
  if (!locked) throw new Error(`${name}: the fee claimer holds no locked position`);
  note(`  - before: position ${addr(locked.position)}: ${describe(locked)}; the pool's permanent_lock_liquidity ${d.state.permanentLockLiquidity}`);

  // It needs coins beside its SOL: bought on the pool, as a job would turn part of a tax into the other side.
  const need = ADD_LAMPORTS * 3n;
  await dammSwap(`${name} the fee claimer buys coins with ${sol(need)} SOL on the graduated pool`, mint, partner, "buy", need);
  note(`  - the fee claimer holds ${await coinBalance(mint, partner.publicKey, tokenProgram)} raw coins`);

  // (a) Add to the locked position, then lock what was added.
  const added = await addLiquidity(`${name} add_liquidity to the permanently locked position (${sol(ADD_LAMPORTS)} SOL and the coins beside it)`, mint, partner, locked.position, locked.nftAccount, ADD_LAMPORTS);
  let state = await cpAmm.fetchPositionState(locked.position);
  note(`  - after the addition: ${describe(state)} (liquidity added ${added.liquidityDelta})`);
  await permanentLock(`${name} permanent_lock_position on the added liquidity`, mint, partner, locked.position, locked.nftAccount, state.unlockedLiquidity);
  state = await cpAmm.fetchPositionState(locked.position);
  d = await dammOf(mint);
  note(`  - after the lock: ${describe(state)}; the pool's permanent_lock_liquidity ${d.state.permanentLockLiquidity}`);

  // The lock holds: nothing comes out.
  const epoch = await connection.getEpochInfo("confirmed");
  const time = (await connection.getBlockTime(epoch.absoluteSlot)) ?? Math.floor(Date.now() / 1000);
  const remove = await cpAmm.removeLiquidity({
    owner: partner.publicKey,
    position: locked.position,
    pool: d.address,
    positionNftAccount: locked.nftAccount,
    liquidityDelta: added.liquidityDelta,
    tokenAAmountThreshold: new BN(0),
    tokenBAmountThreshold: new BN(0),
    tokenAMint: d.state.tokenAMint,
    tokenBMint: d.state.tokenBMint,
    tokenAVault: d.state.tokenAVault,
    tokenBVault: d.state.tokenBVault,
    tokenAProgram: d.coinProgram,
    tokenBProgram: (await import("@solana/spl-token")).TOKEN_PROGRAM_ID,
    vestings: [],
    currentPoint: new BN(time),
  });
  await expectFailure(`${name} remove_liquidity of what was just locked`, remove, [partner]);

  // (b) A position of its own for an addition, locked.
  const fresh = await newPosition(`${name} create_position (a new position for one addition)`, mint, partner);
  const second = await addLiquidity(`${name} add_liquidity to the new position`, mint, partner, fresh.position, fresh.nftAccount, ADD_LAMPORTS);
  await permanentLock(`${name} permanent_lock_position on the new position`, mint, partner, fresh.position, fresh.nftAccount, second.liquidityDelta);
  note(`  - the new position: ${describe(await cpAmm.fetchPositionState(fresh.position))}`);

  // The locked position still earns: its fees are claimed.
  const before = await balance(partner.publicKey);
  const claim = await cpAmm.claimPositionFee({
    owner: partner.publicKey,
    position: locked.position,
    pool: d.address,
    positionNftAccount: locked.nftAccount,
    tokenAMint: d.state.tokenAMint,
    tokenBMint: d.state.tokenBMint,
    tokenAVault: d.state.tokenAVault,
    tokenBVault: d.state.tokenBVault,
    tokenAProgram: d.coinProgram,
    tokenBProgram: (await import("@solana/spl-token")).TOKEN_PROGRAM_ID,
  });
  const sent = await send(`${name} claim_position_fee on the locked position`, claim, [partner]);
  note(`  - the fee claimer's SOL rose by ${(await balance(partner.publicKey)) - before + sent.fee} lamports before the transaction fee`);
  const all = await positionsOf(d.address);
  note(`  - the pool now has ${all.length} positions; the fee claimer holds ${all.filter((p) => p.holder.equals(partner.publicKey)).length}`);
  saveState({ [`q2_${name}`]: { done: true, lockedPosition: locked.position.toBase58(), newPosition: fresh.position.toBase58() } });
}
// The tax on what the platform itself deposits: a taxed coin's transfer fee is withheld on the pool's vault when
// liquidity is added, and the withheld authority takes it back from there.
if (loadState().q3?.dammPool && !loadState().q2_q3?.vaultHarvest) {
  const { createWithdrawWithheldTokensFromAccountsInstruction, getAccount, getAssociatedTokenAddressSync, getTransferFeeAmount, TOKEN_2022_PROGRAM_ID } = await import("@solana/spl-token");
  const mint = new PublicKey(loadState().q3.mint);
  const d = await dammOf(mint);
  const withheld = async () => getTransferFeeAmount(await getAccount(connection, d.state.tokenAVault, "confirmed", TOKEN_2022_PROGRAM_ID))?.withheldAmount ?? 0n;
  const atVault = await withheld();
  note(`\n- q3: the graduated pool's coin vault ${addr(d.state.tokenAVault)} holds ${atVault} raw coins of withheld tax, from the sells and from the two liquidity additions above (a deposit of a taxed coin pays the tax like any transfer).`);
  const partnerAta = getAssociatedTokenAddressSync(mint, partner.publicKey, false, TOKEN_2022_PROGRAM_ID);
  const had = await coinBalance(mint, partner.publicKey, TOKEN_2022_PROGRAM_ID);
  await send("q3 the fee claimer withdraws the withheld tax from the graduated pool's vault", [createWithdrawWithheldTokensFromAccountsInstruction(mint, partnerAta, partner.publicKey, [], [d.state.tokenAVault], TOKEN_2022_PROGRAM_ID)], [partner]);
  note(`  - it received ${(await coinBalance(mint, partner.publicKey, TOKEN_2022_PROGRAM_ID)) - had} raw coins; the vault's withheld amount is now ${await withheld()}`);
  saveState({ q2_q3: { ...loadState().q2_q3, vaultHarvest: true } });
}
void admin;
note(`\nQuestion 2 done on ${CLUSTER}.`);
