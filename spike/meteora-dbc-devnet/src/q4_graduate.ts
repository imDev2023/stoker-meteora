// Question 4: Graduation. Each coin's curve is bought out, the spike waits to see whether anybody else migrates it
// (Meteora says its keeper runs on mainnet only), and then a wallet that is nobody in particular runs every step a
// keeper of our own would: the locker when the config holds a Creator Lock, `migration_damm_v2`, the leftover.
// Three coins: the standard one of question 1, the taxed one of question 3, and a standard one with a Creator Lock.
import BN from "bn.js";
import { PublicKey } from "@solana/web3.js";
import { getAccount, TOKEN_2022_PROGRAM_ID, TOKEN_PROGRAM_ID } from "@solana/spl-token";
import { derivePositionNftAccount } from "@meteora-ag/cp-amm-sdk";
import { cpAmm, dammOf, dammSwap } from "./damm";
import { deriveBaseKeyForLocker, deriveLockerEscrowAddress, TokenType } from "@meteora-ag/dynamic-bonding-curve-sdk";
import { admin, addr, balance, CLUSTER, connection, creator, dbc, expectFailure, fund, loadState, note, outsider, partner, saveState, send, sleep, sol, trader, tryCatch } from "./common";
import { coinBalance, createConfig, launch, poolAndConfig, poolFees, tokenProgramOf, trade, type Launched } from "./dbc";
import { SUPPLY } from "./shape";
import { TARGET } from "./target";

/** How long to leave a sold-out curve alone before migrating it ourselves. */
const KEEPER_WAIT_SECONDS = Number(process.env.KEEPER_WAIT_SECONDS ?? (CLUSTER === "devnet" ? 120 : 0));

note(`\n## Question 4: Graduation and the keeper (${CLUSTER}, ${new Date().toISOString()})\n`);
await fund(outsider, 150_000_000);
await fund(creator, 60_000_000);
await fund(partner, 30_000_000);

// The third coin: a standard coin whose config locks a tenth of the supply for the Creator, seven days past Graduation.
if (!loadState().q4lock?.config) {
  const { config } = await createConfig("q4 standard coin with a Creator Lock: a tenth of the supply, released seven days after Graduation", { target: TARGET, fee: { startBps: 100, endBps: 100, periods: 0, seconds: 0 }, creatorLock: { amount: SUPPLY / 10n, cliffSeconds: 7 * 86_400 } }, admin, partner.publicKey);
  const stored = (await dbc.state.getPoolConfig(config))!;
  const v = stored.lockedVestingConfig;
  note(`  - stored lock: cliff_unlock_amount ${v.cliffUnlockAmount}, cliff ${v.cliffDurationFromMigrationTime} s after Graduation, ${v.numberOfPeriod} periods of ${v.amountPerPeriod} every ${v.frequency} s; swap_base_amount ${stored.swapBaseAmount}, migration_base_threshold ${stored.migrationBaseThreshold}`);
  saveState({ q4lock: { config: config.toBase58() } });
}
if (!loadState().q4lock.pool) {
  const l = await launch("q4 lock", new PublicKey(loadState().q4lock.config), creator, creator, "Spike Locked", "SPK4");
  saveState({ q4lock: { ...loadState().q4lock, pool: l.pool.toBase58(), mint: l.mint.toBase58() } });
}

for (const name of ["q1", "q3", "q4lock"] as const) {
  const s = loadState()[name];
  if (!s?.pool) {
    note(`- ${name}: no pool in the state file; run its step first`);
    continue;
  }
  const l: Launched = { pool: new PublicKey(s.pool), mint: new PublicKey(s.mint), config: new PublicKey(s.config) };
  const { config } = await poolAndConfig(l.pool);
  const tokenProgram = tokenProgramOf(config.tokenType);
  const taxed = config.transferFeeFlag === 1;
  const lockAmount = BigInt(config.lockedVestingConfig.cliffUnlockAmount.toString());
  note(`\n### ${name}: ${taxed ? "the taxed coin" : lockAmount > 0n ? "the standard coin with a Creator Lock" : "the standard coin"} ${addr(l.mint)}\n`);

  // 1. Buy the curve out.
  if (!s.completedAt) {
    const fees = await poolFees(l.pool);
    const left = fees.target - fees.quoteReserve;
    // A partial fill takes only what the curve has left, so the buy is sized over the remainder and its fee.
    const amountIn = (left * 105n) / 100n + 10_000n;
    await fund(trader, Number(amountIn) + 60_000_000);
    const before = await balance(trader.publicKey);
    const buy = await trade(`${name} trader buys the curve out (a partial fill of up to ${sol(amountIn)} SOL for the ${sol(left)} left)`, l, trader, "buy", amountIn, { partial: true });
    const after = await poolFees(l.pool);
    const spent = before - (await balance(trader.publicKey)) - buy.sent.fee;
    const time = await connection.getBlockTime(buy.sent.slot);
    note(`  - the curve took ${spent} lamports; quote_reserve ${after.quoteReserve} of ${after.target}, migration_progress ${after.migrationProgress}, completed at slot ${buy.sent.slot} (${time ? new Date(time * 1000).toISOString() : "time unknown"})`);
    saveState({ [name]: { ...loadState()[name], completedAt: Date.now(), completedSlot: buy.sent.slot } });
    await expectFailure(`${name} a buy after the curve is complete`, await dbc.pool.swap2({ owner: trader.publicKey, pool: l.pool, swapBaseForQuote: false, referralTokenAccount: null, swapMode: 0, amountIn: new BN(1_000_000), minimumAmountOut: new BN(0) } as any), [trader]);
  }

  // 2. Does anybody else migrate it?
  if (!loadState()[name].migrated) {
    const deadline = loadState()[name].completedAt + KEEPER_WAIT_SECONDS * 1000;
    let byOthers = false;
    while (Date.now() < deadline) {
      if ((await poolFees(l.pool)).isMigrated) {
        byOthers = true;
        break;
      }
      await sleep(5000);
    }
    if ((await poolFees(l.pool)).isMigrated) byOthers = true;
    const waited = Math.round((Date.now() - loadState()[name].completedAt) / 1000);
    if (byOthers) {
      const sigs = await connection.getSignaturesForAddress(l.pool, { limit: 5 });
      note(`- ${name}: somebody else migrated the pool within ${waited} s: ${sigs.map((x) => x.signature).join(", ")}`);
    } else {
      note(`- ${name}: nobody migrated the pool in the ${waited} s after it completed (is_migrated 0), so our own keeper does:`);
      // 3. Our keeper, paid for and signed by a wallet that is nobody in particular.
      const before = await balance(outsider.publicKey);
      if (lockAmount > 0n) {
        await send(`${name} keeper: create_locker (the Creator Lock's escrow)`, await dbc.migration.createLocker({ payer: outsider.publicKey, pool: l.pool }), [outsider]);
      } else if (name === "q1") {
        const r = await tryCatch(async () => expectFailure(`${name} create_locker on a config with no Creator Lock`, await dbc.migration.createLocker({ payer: outsider.publicKey, pool: l.pool }), [outsider]));
        if (!r.ok) note(`  - create_locker on a config with no Creator Lock: the SDK refuses to build it (${r.error})`);
      }
      const { transaction, firstPositionNftKeypair, secondPositionNftKeypair } = await dbc.migration.migrateToDammV2({ payer: outsider.publicKey, pool: l.pool });
      const sent = await send(`${name} keeper: migration_damm_v2`, transaction, [outsider, firstPositionNftKeypair, secondPositionNftKeypair], { units: 1_000_000 });
      const cost = before - (await balance(outsider.publicKey));
      note(`  - the keeper's wallet paid ${cost} lamports in all (${sol(cost)} SOL: rent for the pool, its vaults and positions, and fees)`);
      saveState({ [name]: { ...loadState()[name], migrationTx: sent.signature, firstNft: firstPositionNftKeypair.publicKey.toBase58(), secondNft: secondPositionNftKeypair.publicKey.toBase58(), keeperCost: cost } });
    }
    saveState({ [name]: { ...loadState()[name], migrated: true, migratedByOthers: byOthers } });
  }

  // 4. What Graduation left behind.
  if (!loadState()[name].dammPool) {
    const pools = await cpAmm.fetchPoolStatesByTokenAMint(l.mint);
    if (pools.length !== 1) throw new Error(`${name}: expected one DAMM v2 pool for the coin, found ${pools.length}`);
    const damm = pools[0];
    const p = damm.account;
    note(`  - DAMM v2 pool ${addr(damm.publicKey)}: liquidity ${p.liquidity}, sqrt price ${p.sqrtPrice}, collect_fee_mode ${p.collectFeeMode}, permanent_lock_liquidity ${p.permanentLockLiquidity}`);
    const positions = await cpAmm.getAllPositionsByPool(damm.publicKey);
    for (const pos of positions) {
      const st = pos.account;
      const nftAccount = derivePositionNftAccount(st.nftMint);
      const holder = (await getAccount(connection, nftAccount, "confirmed", TOKEN_2022_PROGRAM_ID)).owner;
      const who = holder.equals(partner.publicKey) ? "the fee claimer" : holder.equals(creator.publicKey) ? "the Creator" : holder.toBase58();
      note(`  - position ${addr(pos.publicKey)} (NFT ${st.nftMint.toBase58()}, held by ${who}): unlocked ${st.unlockedLiquidity}, vested ${st.vestedLiquidity}, permanently locked ${st.permanentLockedLiquidity}`);
    }
    const mintInfo = await connection.getParsedAccountInfo(l.mint, "confirmed");
    const parsed = (mintInfo.value?.data as any)?.parsed?.info;
    note(`  - the coin after Graduation: supply ${parsed?.supply}, mint authority ${parsed?.mintAuthority ?? "none"}, freeze authority ${parsed?.freezeAuthority ?? "none"}`);
    if (lockAmount > 0n) {
      const escrow = deriveLockerEscrowAddress(deriveBaseKeyForLocker(l.pool));
      const info = await connection.getAccountInfo(escrow, "confirmed");
      const held = await coinBalance(l.mint, escrow, tokenProgram);
      note(`  - the Creator Lock: escrow ${addr(escrow)} (${info?.data.length} bytes, owned by ${info?.owner.toBase58()}) holds ${held} raw coins; the Creator's own wallet holds ${await coinBalance(l.mint, creator.publicKey, tokenProgram)}`);
    }
    saveState({ [name]: { ...loadState()[name], dammPool: damm.publicKey.toBase58(), positions: positions.map((x) => x.publicKey.toBase58()) } });
  }

  // 5. The leftover and the surplus.
  if (!loadState()[name].swept) {
    const leftover = await tryCatch(async () => send(`${name} withdraw_leftover, sent by a wallet that is nobody in particular`, await dbc.migration.withdrawLeftover({ payer: outsider.publicKey, pool: l.pool }), [outsider]));
    if (!leftover.ok) {
      note(`  - withdraw_leftover by a wallet that is nobody in particular was refused: ${leftover.error}`);
      const again = await tryCatch(async () => send(`${name} withdraw_leftover, signed by the leftover receiver`, await dbc.migration.withdrawLeftover({ payer: partner.publicKey, pool: l.pool }), [partner]));
      if (!again.ok) note(`  - and by the leftover receiver: ${again.error}`);
    }
    note(`  - the leftover receiver holds ${await coinBalance(l.mint, partner.publicKey, tokenProgram)} raw coins of this coin`);
    const surplus = await tryCatch(async () => send(`${name} partner_withdraw_surplus`, await dbc.partner.partnerWithdrawSurplus({ feeClaimer: partner.publicKey, pool: l.pool }), [partner]));
    if (!surplus.ok) note(`  - partner_withdraw_surplus: ${surplus.error}`);
    const fees = await poolFees(l.pool);
    note(`  - fees still on the DBC pool after Graduation: partner ${fees.partnerQuoteFee}, creator ${fees.creatorQuoteFee}, protocol ${fees.protocolQuoteFee} lamports (claimable as before)`);
    saveState({ [name]: { ...loadState()[name], swept: true } });
  }

  // 6. The graduated pool trades: the trader sells back most of what it holds.
  if (!loadState()[name].soldBack) {
    const holds = await coinBalance(l.mint, trader.publicKey, tokenProgram);
    const sellIn = (holds * 9n) / 10n;
    const before = await balance(trader.publicKey);
    const sold = await dammSwap(`${name} trader sells ${sellIn} raw coins on the graduated pool`, l.mint, trader, "sell", sellIn);
    const got = (await balance(trader.publicKey)) - before + sold.sent.fee;
    note(`  - received ${got} lamports (${sol(got)} SOL); the SDK's quote said ${sold.quotedOut}, with a fee of ${sold.fee}`);
    const d = await dammOf(l.mint);
    const fee: any = await cpAmm.fetchPoolFees(d.address).catch(() => null);
    if (fee) note(`  - the graduated pool's base fee: cliff numerator ${fee.cliffFeeNumerator.toString()} of 1,000,000,000 (${Number(fee.cliffFeeNumerator.toString()) / 1e7}%), ${fee.numberOfPeriod} periods, mode ${fee.baseFeeMode}`);
    saveState({ [name]: { ...loadState()[name], soldBack: true } });
  }
}
note(`\nQuestion 4 done on ${CLUSTER}.`);
