// Question 1: does DBC accept Stoker's launch shape, 1 trillion coins at 6 decimals with 79.31% sold?
// One config at the spike's small Graduation Target, launched and traded, and one at mainnet's 85 SOL, created only.
import { PublicKey } from "@solana/web3.js";
import BN from "bn.js";
import { getAssociatedTokenAddressSync } from "@solana/spl-token";
import {
  ActivationType,
  BaseFeeMode,
  buildCurve,
  CollectFeeMode,
  DammV2DynamicFeeMode,
  MigratedCollectFeeMode,
  MigrationFeeOption,
  MigrationOption,
  TokenAuthorityOption,
  TokenDecimal,
  TokenType,
} from "@meteora-ag/dynamic-bonding-curve-sdk";
import { admin, addr, balance, CLUSTER, creator, dbc, expectFailure, fund, loadState, note, outsider, partner, saveState, send, sol, trader, writeOut } from "./common";
import { coinBalance, createConfig, launch, poolFees, trade } from "./dbc";
import { SOLD, SUPPLY } from "./shape";
import { MAINNET_TARGET, TARGET } from "./target";

const FLAT_1_PERCENT = { startBps: 100, endBps: 100, periods: 0, seconds: 0 };

const state = loadState();
note(`\n## Question 1: the launch shape (${CLUSTER}, ${new Date().toISOString()})\n`);

await fund(partner, 20_000_000);
await fund(creator, 60_000_000);
await fund(trader, Number(TARGET) + 150_000_000);
await fund(outsider, 60_000_000);

// 1. The shape at the spike's target.
if (!state.q1) {
  const { config, built } = await createConfig("q1 standard coin, 1 trillion at 6 decimals, 79.31% sold, flat 1%", { target: TARGET, fee: FLAT_1_PERCENT }, admin, partner.publicKey);
  const stored = (await dbc.state.getPoolConfig(config))!;
  const curve = built.curve;
  note(`  - solved: start sqrt price ${curve.sqrtStartPrice}, graduation sqrt price ${curve.point.sqrtPrice}, liquidity ${curve.point.liquidity}`);
  note(`  - stored: swap_base_amount ${stored.swapBaseAmount} (${(Number(stored.swapBaseAmount) / Number(SUPPLY) * 100).toFixed(6)}% of the supply; the shape's is ${SOLD}), migration_base_threshold ${stored.migrationBaseThreshold}, migration_quote_threshold ${stored.migrationQuoteThreshold}, migration_sqrt_price ${stored.migrationSqrtPrice}`);
  note(`  - leftover ${curve.leftover} raw units of ${SUPPLY}; fixed supply ${stored.preMigrationTokenSupply} before and ${stored.postMigrationTokenSupply} after`);
  writeOut("q1_config.json", { config: config.toBase58(), solved: curve, stored: JSON.parse(JSON.stringify(stored)) });
  saveState({ q1: { config: config.toBase58() } });
}
const q1Config = new PublicKey(loadState().q1.config);

// 2. The same shape at mainnet's Graduation Target, created only.
if (!loadState().q1.mainnetTargetConfig) {
  const { config } = await createConfig("q1 the same shape at mainnet's 85 SOL target (created only)", { target: MAINNET_TARGET, fee: FLAT_1_PERCENT }, admin, partner.publicKey);
  const stored = (await dbc.state.getPoolConfig(config))!;
  note(`  - stored: swap_base_amount ${stored.swapBaseAmount}, migration_base_threshold ${stored.migrationBaseThreshold}, migration_sqrt_price ${stored.migrationSqrtPrice}`);
  saveState({ q1: { ...loadState().q1, mainnetTargetConfig: config.toBase58() } });
}

// 3. What the SDK's own curve builder makes of the shape: simulated, never sent.
if (!loadState().q1.sdkBuilder) {
  let verdict: string;
  try {
    const params = buildCurve({
      token: { tokenType: TokenType.SPLToken, tokenBaseDecimal: TokenDecimal.SIX, tokenQuoteDecimal: 9, tokenAuthorityOption: TokenAuthorityOption.Immutable, totalTokenSupply: 1_000_000_000_000, leftover: 0 },
      fee: { baseFeeParams: { baseFeeMode: BaseFeeMode.FeeSchedulerLinear, feeSchedulerParam: { startingFeeBps: 100, endingFeeBps: 100, numberOfPeriod: 0, totalDuration: 0 } }, dynamicFeeEnabled: false, collectFeeMode: CollectFeeMode.QuoteToken, creatorTradingFeePercentage: 0, poolCreationFee: 0, enableFirstSwapWithMinFee: false },
      migration: { migrationOption: MigrationOption.MET_DAMM_V2, migrationFeeOption: MigrationFeeOption.Customizable, migrationFee: { feePercentage: 0, creatorFeePercentage: 0 }, migratedPoolFee: { collectFeeMode: MigratedCollectFeeMode.QuoteToken, dynamicFee: DammV2DynamicFeeMode.Disabled, poolFeeBps: 125 } },
      liquidityDistribution: { partnerPermanentLockedLiquidityPercentage: 100, partnerLiquidityPercentage: 0, creatorPermanentLockedLiquidityPercentage: 0, creatorLiquidityPercentage: 0 },
      lockedVesting: { totalLockedVestingAmount: 0, numberOfVestingPeriod: 0, cliffUnlockAmount: 0, totalVestingDuration: 0, cliffDurationFromMigrationTime: 0 },
      activationType: ActivationType.Timestamp,
      percentageSupplyOnMigration: 20.69,
      migrationQuoteThreshold: Number(TARGET) / 1e9,
    });
    const { Keypair } = await import("@solana/web3.js");
    const config = Keypair.generate();
    const ix = await dbc.program.methods.createConfig2(params, null).accountsPartial({ config: config.publicKey, feeClaimer: partner.publicKey, leftoverReceiver: partner.publicKey, quoteMint: new PublicKey("So11111111111111111111111111111111111111112"), payer: admin.publicKey }).instruction();
    const sim = await dbc.connection.simulateTransaction(await (async () => {
      const { Transaction } = await import("@solana/web3.js");
      const tx = new Transaction().add(ix);
      tx.feePayer = admin.publicKey;
      tx.recentBlockhash = (await dbc.connection.getLatestBlockhash()).blockhash;
      tx.sign(admin, config);
      return tx;
    })());
    const supplyNeeded = params.tokenSupply ? `pre ${params.tokenSupply.preMigrationTokenSupply}, post ${params.tokenSupply.postMigrationTokenSupply}` : "dynamic";
    verdict = sim.value.err ? `refused in simulation: ${JSON.stringify(sim.value.err)} ${(sim.value.logs ?? []).filter((l) => l.includes("Error")).join(" ")}` : `accepted in simulation (${sim.value.unitsConsumed} CU); its threshold came out as ${params.migrationQuoteThreshold} lamports for ${TARGET} asked, supply ${supplyNeeded}, curve points ${params.curve.length}`;
  } catch (e) {
    verdict = `the builder threw: ${e instanceof Error ? e.message : String(e)}`;
  }
  note(`- The SDK's own \`buildCurve\` (1,000,000,000,000 supply, 20.69% on migration): ${verdict}`);
  saveState({ q1: { ...loadState().q1, sdkBuilder: verdict } });
}

// 4. Launch, trade, and read the fee split.
if (!loadState().q1.pool) {
  const l = await launch("q1", q1Config, creator, creator, "Spike Standard", "SPK1");
  saveState({ q1: { ...loadState().q1, pool: l.pool.toBase58(), mint: l.mint.toBase58() } });
}
const l = { pool: new PublicKey(loadState().q1.pool), mint: new PublicKey(loadState().q1.mint), config: q1Config };

if (!loadState().q1.traded) {
  const buyIn = TARGET / 10n;
  const before = await poolFees(l.pool);
  const buy = await trade(`q1 trader buys with ${sol(buyIn)} SOL`, l, trader, "buy", buyIn);
  const got = await coinBalance(l.mint, trader.publicKey);
  note(`  - quoted ${buy.quote.out} coins raw, received ${got}; trading fee ${buy.quote.tradingFee}, protocol fee ${buy.quote.protocolFee} lamports`);
  const sell = await trade("q1 trader sells half", l, trader, "sell", got / 2n);
  note(`  - quoted ${sell.quote.out} lamports out; trading fee ${sell.quote.tradingFee}, protocol fee ${sell.quote.protocolFee}`);
  const after = await poolFees(l.pool);
  const paid = buyIn / 100n; // 1% of the buy's input
  note(`  - fees accrued on the pool after both trades: partner ${after.partnerQuoteFee - before.partnerQuoteFee}, creator ${after.creatorQuoteFee - before.creatorQuoteFee}, protocol (Meteora) ${after.protocolQuoteFee - before.protocolQuoteFee} lamports; the buy alone paid ${paid}`);
  const share = Number(after.protocolQuoteFee - before.protocolQuoteFee) / Number(after.protocolQuoteFee - before.protocolQuoteFee + after.partnerQuoteFee - before.partnerQuoteFee + after.creatorQuoteFee - before.creatorQuoteFee);
  note(`  - Meteora's share of the fee: ${(share * 100).toFixed(4)}%`);
  saveState({ q1: { ...loadState().q1, traded: true } });
}

// 5. The platform claims its fee, and nobody else can.
if (!loadState().q1.claimed) {
  const fees = await poolFees(l.pool);
  const claimBy = (who: PublicKey) => dbc.partner.claimPartnerTradingFee({ feeClaimer: who, payer: who, pool: l.pool, maxBaseAmount: new BN(0), maxQuoteAmount: new BN(fees.partnerQuoteFee.toString()) });
  await expectFailure("q1 claim_trading_fee by a wallet that is not the fee claimer", await claimBy(outsider.publicKey), [outsider]);
  const had = await balance(partner.publicKey);
  const sent = await send("q1 claim_trading_fee (the fee claimer)", await claimBy(partner.publicKey), [partner]);
  const has = await balance(partner.publicKey);
  // The claim pays wrapped SOL and unwraps it; it also opens the claimer's account for the coin, which DBC wants in
  // the base slot even when no coin is claimed (2,039,280 lamports of rent, once per coin).
  const coinAccount = await dbc.connection.getAccountInfo(getAssociatedTokenAddressSync(l.mint, partner.publicKey), "confirmed");
  note(`  - the fee claimer's SOL changed by ${has - had + sent.fee} lamports before the transaction fee: ${fees.partnerQuoteFee} claimed, less ${coinAccount?.lamports ?? 0} of rent for its account for the coin, which the claim opened`);
  saveState({ q1: { ...loadState().q1, claimed: true } });
}

// 6. Anyone can launch on our config by calling DBC themselves.
if (!loadState().q1.outsiderPool) {
  const o = await launch("q1 a wallet we do not know launches on our config", q1Config, outsider, outsider, "Not Ours", "NOPE");
  saveState({ q1: { ...loadState().q1, outsiderPool: o.pool.toBase58() } });
}
note(`\nQuestion 1 done on ${CLUSTER}: config ${addr(q1Config)}, pool ${addr(l.pool)}.`);
