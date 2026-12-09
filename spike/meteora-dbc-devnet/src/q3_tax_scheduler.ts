// Question 3: a config with a transfer fee on the coin and a fee scheduler together, created and traded.
// Also the refusals the knowledge base read from source: a transfer fee with locked vesting, and with a graduated pool
// that does not compound.
import { Keypair, PublicKey } from "@solana/web3.js";
import {
  createAssociatedTokenAccountIdempotentInstruction,
  createWithdrawWithheldTokensFromAccountsInstruction,
  getAssociatedTokenAddressSync,
  getMint,
  getTransferFeeConfig,
  TOKEN_2022_PROGRAM_ID,
} from "@solana/spl-token";
import { deriveDbcTokenVaultAddress, MigratedCollectFeeMode, MigratedTransferFeeAuthorityOption, TransferFeeWithheldAuthority } from "@meteora-ag/dynamic-bonding-curve-sdk";
import { admin, addr, CLUSTER, connection, creator, dbc, expectFailure, fund, loadState, note, partner, saveState, send, sleep, sol, trader } from "./common";
import { buildConfig, createConfigIx } from "./config";
import { coinBalance, createConfig, launch, poolFees, trade } from "./dbc";
import { SUPPLY } from "./shape";
import { TARGET } from "./target";

/** Token-2022 stores "no authority" as the all-zero key. */
const none = (k: PublicKey | null) => (!k || k.equals(PublicKey.default) ? "none" : k.toBase58());
const TAX_BPS = 300;
/** The opening fee: 50% falling to 1% in ten steps over thirty seconds. */
const SCHEDULER = { startBps: 5000, endBps: 100, periods: 10, seconds: 30 };
const TAX = {
  transferFeeBasisPoints: TAX_BPS,
  withheldAuthority: TransferFeeWithheldAuthority.Partner,
  migratedTransferFeeAuthorityOption: MigratedTransferFeeAuthorityOption.Immutable,
};

note(`\n## Question 3: a transfer fee and a fee scheduler together (${CLUSTER}, ${new Date().toISOString()})\n`);
await fund(partner, 20_000_000);
await fund(creator, 60_000_000);
await fund(trader, Number(TARGET) + 150_000_000);

// 1. What the program refuses, simulated.
if (!loadState().q3?.refusals) {
  const simulate = async (label: string, build: () => ReturnType<typeof buildConfig>) => {
    const config = Keypair.generate();
    return expectFailure(label, [await createConfigIx(build(), config, partner.publicKey, admin.publicKey)], [admin, config]);
  };
  const withLock = await simulate("q3 a transfer fee with a Creator Lock (locked vesting of a tenth of the supply)", () =>
    buildConfig({ target: TARGET, fee: SCHEDULER, transferFee: TAX, creatorLock: { amount: SUPPLY / 10n, cliffSeconds: 7 * 86_400 } }),
  );
  const notCompounding = await simulate("q3 a transfer fee with a graduated pool that collects its fee in the quote, not compounding", () =>
    buildConfig({ target: TARGET, fee: SCHEDULER, transferFee: TAX, migratedCollectFeeMode: MigratedCollectFeeMode.QuoteToken }),
  );
  const tooHigh = await simulate("q3 a transfer fee of 10.01%", () => buildConfig({ target: TARGET, fee: SCHEDULER, transferFee: { ...TAX, transferFeeBasisPoints: 1001 } }));
  saveState({ q3: { ...loadState().q3, refusals: { withLock, notCompounding, tooHigh } } });
}

// 2. The config: a 3% tax fixed for good, withheld to the platform, and the opening fee.
if (!loadState().q3?.config) {
  const { config } = await createConfig(`q3 taxed coin: ${TAX_BPS / 100}% transfer fee, immutable, with a fee scheduler ${SCHEDULER.startBps / 100}% to ${SCHEDULER.endBps / 100}% over ${SCHEDULER.seconds} s`, { target: TARGET, fee: SCHEDULER, transferFee: TAX }, admin, partner.publicKey);
  const stored = (await dbc.state.getPoolConfig(config))!;
  const f = stored.poolFees.baseFee;
  note(`  - stored: token_type ${stored.tokenType}, transfer_fee_flag ${stored.transferFeeFlag}, transfer_fee_basis_points ${stored.transferFeeBasisPoints}, withheld authority ${stored.transferFeeWithheldAuthority}, migrated authority option ${stored.migratedTransferFeeAuthorityOption}, version ${stored.version}`);
  note(`  - stored base fee: cliff ${f.cliffFeeNumerator}, periods ${f.firstFactor}, period length ${f.secondFactor} s, reduction ${f.thirdFactor} a period, mode ${f.baseFeeMode}; migrated collect fee mode ${stored.migratedCollectFeeMode}, swap_base_amount ${stored.swapBaseAmount}, migration_base_threshold ${stored.migrationBaseThreshold}`);
  saveState({ q3: { ...loadState().q3, config: config.toBase58() } });
}
const config = new PublicKey(loadState().q3.config);

// 3. Launch, and buy inside the opening window.
if (!loadState().q3.pool) {
  const l = await launch("q3", config, creator, creator, "Spike Taxed", "SPK3");
  saveState({ q3: { ...loadState().q3, pool: l.pool.toBase58(), mint: l.mint.toBase58(), launchedAt: Date.now() } });
  const mint = await getMint(connection, l.mint, "confirmed", TOKEN_2022_PROGRAM_ID);
  const fee = getTransferFeeConfig(mint)!;
  note(`  - the mint: Token-2022, supply ${mint.supply}, mint authority ${mint.mintAuthority?.toBase58() ?? "none"}, transfer fee ${fee.newerTransferFee.transferFeeBasisPoints} bps (maximum ${fee.newerTransferFee.maximumFee}), fee config authority ${none(fee.transferFeeConfigAuthority)}, withdraw-withheld authority ${none(fee.withdrawWithheldAuthority)} (the fee claimer is ${partner.publicKey.toBase58()})`);

  const buyIn = TARGET / 20n;
  const before = await poolFees(l.pool);
  const first = await trade(`q3 trader buys with ${sol(buyIn)} SOL seconds after the launch`, l, trader, "buy", buyIn, { slippageBps: 5000 });
  const mid = await poolFees(l.pool);
  const got = await coinBalance(l.mint, trader.publicKey, TOKEN_2022_PROGRAM_ID);
  const curveFee = mid.totalTradingQuoteFee + mid.totalProtocolQuoteFee - before.totalTradingQuoteFee - before.totalProtocolQuoteFee;
  note(`  - the curve's fee on that buy: ${curveFee} lamports of ${buyIn}, ${(Number(curveFee) * 100 / Number(buyIn)).toFixed(2)}% (the scheduler); the trader received ${got} raw coins, the quote said ${first.quote.out}`);
  saveState({ q3: { ...loadState().q3, firstBuy: { buyIn: buyIn.toString(), curveFee: curveFee.toString(), got: got.toString() } } });
}
const l = { pool: new PublicKey(loadState().q3.pool), mint: new PublicKey(loadState().q3.mint), config };

// 4. After the window: the ending fee, and the tax on a buy and on a sell.
if (!loadState().q3.traded) {
  const wait = SCHEDULER.seconds + 5 - Math.floor((Date.now() - loadState().q3.launchedAt) / 1000);
  if (wait > 0) {
    note(`  - waiting ${wait} s for the opening window to end`);
    await sleep(wait * 1000);
  }
  const buyIn = TARGET / 20n;
  const before = await poolFees(l.pool);
  const had = await coinBalance(l.mint, trader.publicKey, TOKEN_2022_PROGRAM_ID);
  const buy = await trade(`q3 trader buys with ${sol(buyIn)} SOL after the window`, l, trader, "buy", buyIn);
  const mid = await poolFees(l.pool);
  const got = (await coinBalance(l.mint, trader.publicKey, TOKEN_2022_PROGRAM_ID)) - had;
  const curveFee = mid.totalTradingQuoteFee + mid.totalProtocolQuoteFee - before.totalTradingQuoteFee - before.totalProtocolQuoteFee;
  note(`  - the curve's fee on that buy: ${curveFee} lamports of ${buyIn}, ${(Number(curveFee) * 100 / Number(buyIn)).toFixed(2)}%; received ${got} raw coins, exactly the quote's ${buy.quote.out}: ${got === buy.quote.out}`);

  const sellIn = got / 2n;
  const solBefore = await connection.getBalance(trader.publicKey, "confirmed");
  const sell = await trade("q3 trader sells half of that buy", l, trader, "sell", sellIn);
  const solAfter = await connection.getBalance(trader.publicKey, "confirmed");
  note(`  - sold ${sellIn} raw coins for ${solAfter - solBefore + sell.sent.fee} lamports; the quote said ${sell.quote.out} and its floor was ${sell.quote.minOut}`);
  saveState({ q3: { ...loadState().q3, traded: true } });
}

// 5. Where the tax sits, and the platform harvesting it.
if (!loadState().q3.harvested) {
  const { getAccount, getTransferFeeAmount } = await import("@solana/spl-token");
  const traderAta = getAssociatedTokenAddressSync(l.mint, trader.publicKey, false, TOKEN_2022_PROGRAM_ID);
  const baseVault = deriveDbcTokenVaultAddress(l.pool, l.mint);
  const withheld = async (account: PublicKey) => getTransferFeeAmount(await getAccount(connection, account, "confirmed", TOKEN_2022_PROGRAM_ID))?.withheldAmount ?? 0n;
  const atTrader = await withheld(traderAta);
  const atVault = await withheld(baseVault);
  note(`  - tax withheld: ${atTrader} raw coins on the trader's account (its buys) and ${atVault} on the pool's own coin vault (its sell)`);
  const partnerAta = getAssociatedTokenAddressSync(l.mint, partner.publicKey, false, TOKEN_2022_PROGRAM_ID);
  const ixs = [
    createAssociatedTokenAccountIdempotentInstruction(partner.publicKey, partnerAta, partner.publicKey, l.mint, TOKEN_2022_PROGRAM_ID),
    createWithdrawWithheldTokensFromAccountsInstruction(l.mint, partnerAta, partner.publicKey, [], [traderAta, baseVault], TOKEN_2022_PROGRAM_ID),
  ];
  await expectFailure("q3 a wallet that is not the withheld authority withdraws the tax", [
    createAssociatedTokenAccountIdempotentInstruction(trader.publicKey, traderAta, trader.publicKey, l.mint, TOKEN_2022_PROGRAM_ID),
    createWithdrawWithheldTokensFromAccountsInstruction(l.mint, traderAta, trader.publicKey, [], [baseVault], TOKEN_2022_PROGRAM_ID),
  ], [trader]);
  await send("q3 the fee claimer withdraws the withheld tax from the trader's account and the pool's vault", ixs, [partner]);
  const harvested = await coinBalance(l.mint, partner.publicKey, TOKEN_2022_PROGRAM_ID);
  note(`  - the fee claimer now holds ${harvested} raw coins, of ${atTrader + atVault} withheld; the vault's withheld amount is ${await withheld(baseVault)}`);
  saveState({ q3: { ...loadState().q3, harvested: harvested.toString() } });
}
note(`\nQuestion 3 done on ${CLUSTER}: config ${addr(config)}, pool ${addr(l.pool)}.`);
