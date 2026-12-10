// Every instruction builder of the venue, held twice: to the SDK's own transaction for the same call (accounts, flags
// and bytes), built over a recording of devnet so no chain is in reach, and to the transaction devnet took in the spike
// (accounts in order and bytes). The coins are the spike's: standard (SPK1), taxed (SPK3) and locked (SPK4).
import BN from "bn.js";
import { Keypair, PublicKey } from "@solana/web3.js";
import { getAssociatedTokenAddressSync, TOKEN_2022_PROGRAM_ID, TOKEN_PROGRAM_ID } from "@solana/spl-token";
import { DynamicBondingCurveClient, SwapMode } from "@meteora-ag/dynamic-bonding-curve-sdk";
import { CpAmm, SwapMode as PoolSwapMode } from "@meteora-ag/cp-amm-sdk";
import { describe, expect, it } from "vitest";
import { buildConfig, LAUNCH_OPTIONS, launchOptionsKey } from "../../src/meteora/config";
import {
  addLiquidityIx, claimPositionFeeIx, graduatedPoolKeys, lockedLiquidityInstructions, permanentLockIx, poolSwapIx, type GraduatedPoolKeys,
} from "../../src/meteora/damm";
import {
  claimCurveFeeIx, createConfigIx, createLockerInstructions, curveSwapIx, curveSwapMode, graduationIx, launchCurveKeys, launchInstructions, launchIx,
  withdrawLeftoverIx,
  withdrawSurplusIx, type CurveKeys,
} from "../../src/meteora/instructions";
import { programInstruction } from "../../src/meteora/ix";
import { meteoraPdas } from "../../src/meteora/pda";
import { dammProgram, dbcProgram, METEORA } from "../../src/meteora/programs";
import { WSOL_MINT } from "../../src/programs";
import { builtFor, devnetTransaction, expectLanded, landedFor, landedKey, plain, recordedConnection } from "./helpers";

const key = (s: string) => new PublicKey(s);
const PLATFORM = key("FAvoMQT2JXoeos64VUpJEHUG1yoJqfn6gsJgADZcDJ7W"); // every spike config's fee claimer and leftover receiver
const coin = (config: string, pool: string, mint: string, token2022 = false) => {
  const curve: CurveKeys = { pool: key(pool), config: key(config), baseMint: key(mint), quoteMint: WSOL_MINT, baseTokenProgram: token2022 ? TOKEN_2022_PROGRAM_ID : TOKEN_PROGRAM_ID, quoteTokenProgram: TOKEN_PROGRAM_ID };
  return { curve, pool: graduatedPoolKeys(curve) };
};
const STANDARD = coin("9tGKLspZ445dYCpaknL9KpioAy4c2xG8TZUvSxXS8XBR", "F71frqQpm5YKNTVMbmrXTMD5KaZuKeRcQLJkFqQcAmzf", "H3Z7Y6pBztGdJU251hfutUGrBx9xuMDtrYgch5reHiz2");
const TAXED = coin("BSpkHbaFu73Y14EnTsQUSvWHxbGWRsDQp93bwXMEn1iX", "RSAR2UbzNYJ3U9YHqBU3Cr4JPUkQw14fySU9mEBPeah", "Bboto3QN3GpQ2oaLxaZnWT3dtCM1pHDvsTegkPUBY924", true);
const LOCKED = coin("3SiCushZoPwJskXMne4MzhEE6sSHWq7XG33HSzosJcj9", "B4FyVVbo6TnsF1Qyo1Fwwk4oxbyuxfdxB1nZMGd2aXUh", "724By13SGRuQA4ZkgmT4SHhBN6CefX8haUzqGL3fYkT9");
const COINS = { standard: STANDARD, taxed: TAXED, locked: LOCKED } as const;
// The NFT mints of the positions the three Graduations made (the spike's state file).
const POSITION_NFT = { standard: key("2gx5ioNbMPhvbpcGHuuWQWrXEVscLUDaW3YGG1pGyS8y"), taxed: key("7J3nn76TPjQvdJ4BbUx2KhBJSnxs6A1sDMxMn2JnRVYw") };

const connection = recordedConnection("instructions");
const sdk = new DynamicBondingCurveClient(connection, "confirmed");
const damm = new CpAmm(connection);
// Wallets that exist nowhere: the SDK finds no token account of theirs in the recording and opens each one.
const trader = key("4Nd1mYQzvgV8Vr3Z3nYb7pD3xF3kxR2sL9c6yUq1nBbe");
const payer = key("7VHUFJHWu2CuExkJcJrzhQPJ2oygupTWkL2A2For4BmE");
const ata = (mint: PublicKey, owner: PublicKey, program = TOKEN_PROGRAM_ID) => getAssociatedTokenAddressSync(mint, owner, true, program);
const decodeArgs = <T>(program: ReturnType<typeof dbcProgram>, hex: string) => (program.coder.instruction as unknown as { decode(b: Buffer): { name: string; data: T } }).decode(Buffer.from(hex, "hex"));

describe("the IDL-driven instruction builder", () => {
  it("fills the fixed addresses, the event authority and the program, and gives an absent optional account the program's id", () => {
    const ix = curveSwapIx(STANDARD.curve, { trader, inputTokenAccount: ata(WSOL_MINT, trader), outputTokenAccount: ata(STANDARD.curve.baseMint, trader), side: "buy", amountIn: new BN(1), minimumAmountOut: new BN(0) });
    const keys = ix.keys.map((k) => k.pubkey.toBase58());
    expect(keys[0]).toBe(meteoraPdas.dbc.poolAuthority.toBase58());
    expect(keys[12]).toBe(METEORA.dbc.toBase58());
    expect(ix.keys[12]).toMatchObject({ isSigner: false, isWritable: false });
    expect(keys[13]).toBe(meteoraPdas.dbc.eventAuthority.toBase58());
    expect(keys[14]).toBe(METEORA.dbc.toBase58());
  });

  it("throws on a missing or a misspelt account rather than shifting the rest", () => {
    expect(() => programInstruction(dbcProgram(), "partnerWithdrawSurplus", {}, { config: payer })).toThrow(/account virtualPool is missing/);
    expect(() => programInstruction(dbcProgram(), "createLocker", {}, { virtualpool: payer })).toThrow(/missing|has no account/);
    expect(() => programInstruction(dbcProgram(), "noSuchInstruction", {}, {})).toThrow(/has no instruction/);
  });
});

describe("create_config2", () => {
  for (const options of LAUNCH_OPTIONS) {
    it(`${launchOptionsKey(options)}: the SDK's own transaction`, async () => {
      const built = buildConfig({ target: 85_000_000_000n, ...options });
      const config = Keypair.generate().publicKey;
      const accounts = { config, feeClaimer: PLATFORM, leftoverReceiver: PLATFORM, quoteMint: WSOL_MINT, payer };
      const theirs = await sdk.partner.createConfig2({ ...built.params, ...accounts, transferFeeParameters: built.transferFee });
      expect([plain(createConfigIx(built, accounts))]).toEqual(builtFor(theirs, METEORA.dbc));
    });
  }
});

describe("a launch", () => {
  const meta = { name: "Unit Coin", symbol: "UNIT", uri: "https://example.invalid/unit.json" };

  it("a standard coin: the SDK's own transaction", async () => {
    const baseMint = Keypair.generate().publicKey;
    const keys = { config: STANDARD.curve.config, creator: trader, payer, baseMint, quoteMint: WSOL_MINT, quoteTokenProgram: TOKEN_PROGRAM_ID, token2022: false };
    const theirs = await sdk.creator.createPool({ ...meta, payer, poolCreator: trader, config: keys.config, baseMint });
    expect([plain(launchIx(keys, meta))]).toEqual(builtFor(theirs, METEORA.dbc));
    expect(launchCurveKeys(keys).pool.toBase58()).toBe(builtFor(theirs, METEORA.dbc)[0]!.keys[5]!.pubkey);
  });

  it("a taxed coin, a Token-2022 mint: the SDK's own transaction", async () => {
    const baseMint = Keypair.generate().publicKey;
    const keys = { config: TAXED.curve.config, creator: trader, payer, baseMint, quoteMint: WSOL_MINT, quoteTokenProgram: TOKEN_PROGRAM_ID, token2022: true };
    const theirs = await sdk.creator.createPool({ ...meta, payer, poolCreator: trader, config: keys.config, baseMint });
    expect([plain(launchIx(keys, meta))]).toEqual(builtFor(theirs, METEORA.dbc));
    expect(launchCurveKeys(keys).baseTokenProgram.equals(TOKEN_2022_PROGRAM_ID)).toBe(true);
  });

  it("with a First Buy: the launch, the buyer's accounts, then the buy as a partial fill, on the accounts the SDK's own first buy names", async () => {
    // A mint that exists nowhere, the same on every run, so the recording answers for its accounts.
    const baseMint = key("3FoUAsGDbvTD6YZ4wVKJgTB76onJUKz7GPEBNiR5b8wc");
    const keys = { config: STANDARD.curve.config, creator: trader, payer: trader, baseMint, quoteMint: WSOL_MINT, quoteTokenProgram: TOKEN_PROGRAM_ID, token2022: false };
    const buy = { amountIn: new BN(20_000_000), minimumAmountOut: new BN("227990000000000000") };
    const theirs = await sdk.creator.createPoolWithFirstBuy({
      createPoolParam: { ...meta, payer: trader, poolCreator: trader, config: keys.config, baseMint },
      firstBuyParam: { buyer: trader, buyAmount: buy.amountIn, minimumAmountOut: buy.minimumAmountOut, referralTokenAccount: null },
    });
    const [theirLaunch, theirBuy] = builtFor(theirs, METEORA.dbc);
    const accounts = theirs.instructions.filter((ix) => !ix.programId.equals(METEORA.dbc)).slice(0, 2);
    const mine = launchInstructions(keys, meta, { accounts, swap: { trader, inputTokenAccount: ata(WSOL_MINT, trader), outputTokenAccount: ata(baseMint, trader), ...buy } });
    expect(mine).toHaveLength(4);
    expect(plain(mine[0]!)).toEqual(theirLaunch);
    expect(mine.slice(1, 3)).toEqual(accounts);
    // The SDK sends its first buy as the older exact-in `swap`; ours is `swap2` on the same accounts with the same two amounts.
    const myBuy = plain(mine[3]!);
    expect(myBuy.keys).toEqual(theirBuy!.keys);
    const their = decodeArgs<{ params: { amountIn: BN; minimumAmountOut: BN } }>(dbcProgram(), theirBuy!.data);
    const my = decodeArgs<{ params: { amount0: BN; amount1: BN; swapMode: number } }>(dbcProgram(), myBuy.data);
    expect([their.name, my.name]).toEqual(["swap", "swap2"]);
    expect([my.data.params.amount0.toString(), my.data.params.amount1.toString()]).toEqual([their.data.params.amountIn.toString(), their.data.params.minimumAmountOut.toString()]);
    expect(my.data.params.swapMode).toBe(SwapMode.PartialFill);
    // With no First Buy it is the launch alone.
    expect(launchInstructions(keys, meta).map(plain)).toEqual([theirLaunch]);
  });

  it("the launches devnet took: the standard coin, the locked one, a stranger's, and the taxed one", () => {
    for (const [name, token2022] of [["standard-launch", false], ["locked-launch", false], ["stranger-launch", false], ["taxed-launch", true]] as const) {
      const landed = landedFor(devnetTransaction(name), METEORA.dbc)[0]!;
      const args = decodeArgs<{ params: { name: string; symbol: string; uri: string } }>(dbcProgram(), landed.data).data.params;
      // The payer follows the metadata accounts of an SPL coin, which a Token-2022 coin does not have.
      const ix = launchIx({ config: landedKey(landed, 0), creator: landedKey(landed, 2), baseMint: landedKey(landed, 3), quoteMint: landedKey(landed, 4), payer: landedKey(landed, token2022 ? 8 : 10), quoteTokenProgram: TOKEN_PROGRAM_ID, token2022 }, args);
      expectLanded(ix, landed);
    }
  });
});

describe("a curve trade", () => {
  it("sends a buy as a partial fill and a sell exact-in", () => {
    expect(curveSwapMode("buy")).toBe(SwapMode.PartialFill);
    expect(curveSwapMode("sell")).toBe(SwapMode.ExactIn);
  });

  for (const [name, c] of Object.entries(COINS)) {
    it(`${name}: a buy and a sell, the SDK's own transactions`, async () => {
      const { curve } = c;
      const quoteAccount = ata(WSOL_MINT, trader);
      const baseAccount = ata(curve.baseMint, trader, curve.baseTokenProgram);
      const buy = { amountIn: new BN(20_000_000), minimumAmountOut: new BN("227990000000000000") };
      const theirBuy = await sdk.pool.swap2({ owner: trader, pool: curve.pool, swapBaseForQuote: false, referralTokenAccount: null, swapMode: SwapMode.PartialFill, ...buy });
      expect([plain(curveSwapIx(curve, { trader, side: "buy", inputTokenAccount: quoteAccount, outputTokenAccount: baseAccount, ...buy }))]).toEqual(builtFor(theirBuy, METEORA.dbc));
      const sell = { amountIn: new BN("117000000000000000"), minimumAmountOut: new BN(9_000_000) };
      const theirSell = await sdk.pool.swap2({ owner: trader, pool: curve.pool, swapBaseForQuote: true, referralTokenAccount: null, swapMode: SwapMode.ExactIn, ...sell });
      expect([plain(curveSwapIx(curve, { trader, side: "sell", inputTokenAccount: baseAccount, outputTokenAccount: quoteAccount, ...sell }))]).toEqual(builtFor(theirSell, METEORA.dbc));
    });
  }

  it("a referred buy names the referrer's account: the SDK's own transaction", async () => {
    const { curve } = STANDARD;
    const referralTokenAccount = ata(WSOL_MINT, payer);
    const amounts = { amountIn: new BN(5_000_000), minimumAmountOut: new BN(1) };
    const theirs = await sdk.pool.swap2({ owner: trader, pool: curve.pool, swapBaseForQuote: false, referralTokenAccount, swapMode: SwapMode.PartialFill, ...amounts });
    const mine = curveSwapIx(curve, { trader, side: "buy", inputTokenAccount: ata(WSOL_MINT, trader), outputTokenAccount: ata(curve.baseMint, trader), referralTokenAccount, ...amounts });
    expect([plain(mine)]).toEqual(builtFor(theirs, METEORA.dbc));
    expect(mine.keys[12]).toMatchObject({ isWritable: true });
  });

  it("the trades devnet took: the completing buys as partial fills, the sells exact-in", () => {
    const cases = [
      ["standard-completing-buy", STANDARD, "buy"], ["taxed-completing-buy", TAXED, "buy"], ["locked-completing-buy", LOCKED, "buy"],
      ["standard-sell", STANDARD, "sell"], ["taxed-sell", TAXED, "sell"],
    ] as const;
    for (const [name, c, side] of cases) {
      const landed = landedFor(devnetTransaction(name), METEORA.dbc)[0]!;
      const args = decodeArgs<{ params: { amount0: BN; amount1: BN; swapMode: number } }>(dbcProgram(), landed.data).data.params;
      expect(args.swapMode).toBe(curveSwapMode(side));
      const ix = curveSwapIx(c.curve, { trader: landedKey(landed, 9), inputTokenAccount: landedKey(landed, 3), outputTokenAccount: landedKey(landed, 4), side, amountIn: args.amount0, minimumAmountOut: args.amount1 });
      expectLanded(ix, landed);
    }
  });

  it("names the accounts of the spike's first buy, which was sent exact-in, and differs from it in the mode alone", () => {
    const landed = landedFor(devnetTransaction("standard-buy"), METEORA.dbc)[0]!;
    const args = decodeArgs<{ params: { amount0: BN; amount1: BN; swapMode: number } }>(dbcProgram(), landed.data).data.params;
    expect(args.swapMode).toBe(SwapMode.ExactIn);
    const mine = plain(curveSwapIx(STANDARD.curve, { trader: landedKey(landed, 9), inputTokenAccount: landedKey(landed, 3), outputTokenAccount: landedKey(landed, 4), side: "buy", amountIn: args.amount0, minimumAmountOut: args.amount1 }));
    expect(mine.keys.map((k) => k.pubkey)).toEqual(landed.keys.map((k) => k.pubkey));
    // The mode is the last byte of the arguments.
    expect(mine.data.slice(0, -2)).toBe(landed.data.slice(0, -2));
    expect([landed.data.slice(-2), mine.data.slice(-2)]).toEqual(["00", "01"]);
  });
});

describe("Graduation", () => {
  it("create_locker with the escrow's coin account before it: the SDK's own transaction and devnet's", async () => {
    const landed = landedFor(devnetTransaction("locked-create-locker"), METEORA.dbc)[0]!;
    const creator = landedKey(landed, 6);
    const theirs = await sdk.migration.createLocker({ pool: LOCKED.curve.pool, payer });
    expect(createLockerInstructions(LOCKED.curve, { creator, payer }).map(plain)).toEqual(theirs.instructions.map(plain));
    expectLanded(createLockerInstructions(LOCKED.curve, { creator, payer: landedKey(landed, 9) })[1]!, landed);
  });

  for (const [name, c] of Object.entries(COINS)) {
    it(`${name}: migration_damm_v2, the SDK's own transaction and devnet's`, async () => {
      const { transaction, firstPositionNftKeypair, secondPositionNftKeypair } = await sdk.migration.migrateToDammV2({ pool: c.curve.pool, payer });
      const mine = graduationIx(c.curve, { payer, firstPositionNft: firstPositionNftKeypair.publicKey, secondPositionNft: secondPositionNftKeypair.publicKey });
      expect([plain(mine)]).toEqual(builtFor(transaction, METEORA.dbc));
      // The payer and the two new NFT mints sign, and nobody else.
      expect(mine.keys.filter((k) => k.isSigner).map((k) => k.pubkey.toBase58()).sort()).toEqual([payer, firstPositionNftKeypair.publicKey, secondPositionNftKeypair.publicKey].map((k) => k.toBase58()).sort());

      const landed = landedFor(devnetTransaction(`${name as keyof typeof COINS}-migration`), METEORA.dbc)[0]!;
      expectLanded(graduationIx(c.curve, { payer: landedKey(landed, 19), firstPositionNft: landedKey(landed, 5), secondPositionNft: landedKey(landed, 8) }), landed);
      // The pool it creates is the one the coin's keys derive.
      expect(c.pool.pool.toBase58()).toBe(landed.keys[4]!.pubkey);
    });
  }

  it("withdraw_leftover: the SDK's own transaction, and devnet's for a standard coin and for a taxed one, whose receiver signs", async () => {
    const theirs = await sdk.migration.withdrawLeftover({ pool: STANDARD.curve.pool, payer });
    expect([plain(withdrawLeftoverIx(STANDARD.curve, { leftoverReceiver: PLATFORM, receiverSigns: false }))]).toEqual(builtFor(theirs, METEORA.dbc));

    for (const [name, c, receiverSigns] of [["standard-leftover", STANDARD, false], ["locked-leftover", LOCKED, false], ["taxed-leftover", TAXED, true]] as const) {
      const landed = landedFor(devnetTransaction(name), METEORA.dbc)[0]!;
      const ix = withdrawLeftoverIx(c.curve, { leftoverReceiver: PLATFORM, receiverSigns });
      expectLanded(ix, landed);
      expect(ix.keys[6]!.isSigner).toBe(receiverSigns);
      // Devnet took the taxed coin's only with the receiver's signature (the spike, question 4).
      expect(landed.keys[6]!.isSigner).toBe(receiverSigns);
    }
  });
});

describe("the platform's claims on a curve", () => {
  it("claim_trading_fee: the SDK's own transaction and devnet's", async () => {
    const amounts = { maxBase: new BN(0), maxQuote: new BN(248_942) };
    const theirs = await sdk.partner.claimPartnerTradingFee({ feeClaimer: PLATFORM, payer: PLATFORM, pool: STANDARD.curve.pool, maxBaseAmount: amounts.maxBase, maxQuoteAmount: amounts.maxQuote });
    const sdkIx = builtFor(theirs, METEORA.dbc)[0]!;
    // The SDK claims SOL into a temporary wrapped account of its own making; the coin's account is the claimer's own.
    const mine = claimCurveFeeIx(STANDARD.curve, { feeClaimer: PLATFORM, baseAccount: ata(STANDARD.curve.baseMint, PLATFORM), quoteAccount: key(sdkIx.keys[4]!.pubkey), ...amounts });
    expect(plain(mine)).toEqual(sdkIx);

    const landed = landedFor(devnetTransaction("standard-fee-claim"), METEORA.dbc)[0]!;
    expectLanded(claimCurveFeeIx(STANDARD.curve, { feeClaimer: landedKey(landed, 9), baseAccount: landedKey(landed, 3), quoteAccount: landedKey(landed, 4), ...amounts }), landed);
  });

  it("partner_withdraw_surplus: the SDK's own transaction and devnet's three", async () => {
    const theirs = await sdk.partner.partnerWithdrawSurplus({ pool: STANDARD.curve.pool, feeClaimer: PLATFORM });
    const mine = withdrawSurplusIx(STANDARD.curve, { feeClaimer: PLATFORM, quoteAccount: ata(WSOL_MINT, PLATFORM) });
    expect([plain(mine)]).toEqual(builtFor(theirs, METEORA.dbc));
    for (const [name, c] of [["standard-surplus", STANDARD], ["taxed-surplus", TAXED], ["locked-surplus", LOCKED]] as const) {
      const landed = landedFor(devnetTransaction(name), METEORA.dbc)[0]!;
      expectLanded(withdrawSurplusIx(c.curve, { feeClaimer: PLATFORM, quoteAccount: landedKey(landed, 3) }), landed);
    }
  });
});

describe("the graduated pool", () => {
  const sdkPool = (p: GraduatedPoolKeys) => ({
    pool: p.pool,
    tokenAMint: p.baseMint,
    tokenBMint: p.quoteMint,
    tokenAVault: meteoraPdas.damm.vault(p.pool, p.baseMint),
    tokenBVault: meteoraPdas.damm.vault(p.pool, p.quoteMint),
    tokenAProgram: p.baseTokenProgram,
    tokenBProgram: p.quoteTokenProgram,
  });

  for (const [name, c] of [["standard", STANDARD], ["taxed", TAXED]] as const) {
    const p = c.pool;
    const position = { nftMint: POSITION_NFT[name], owner: PLATFORM };
    const baseAccount = (owner: PublicKey) => ata(p.baseMint, owner, p.baseTokenProgram);

    it(`${name}: a swap each way, the SDK's own swap2`, async () => {
      const poolState = await damm.fetchPoolState(p.pool);
      // The pool's vaults are where the recording says the pool keeps them.
      expect(poolState.tokenAVault.equals(meteoraPdas.damm.vault(p.pool, p.baseMint)) && poolState.tokenBVault.equals(meteoraPdas.damm.vault(p.pool, p.quoteMint))).toBe(true);
      const buy = { amountIn: new BN(15_000_000), minimumAmountOut: new BN("209000000000000000") };
      const theirBuy = await damm.swap2({ ...sdkPool(p), payer: trader, inputTokenMint: p.quoteMint, outputTokenMint: p.baseMint, referralTokenAccount: null, swapMode: PoolSwapMode.ExactIn, poolState, ...buy });
      expect([plain(poolSwapIx(p, { trader, inputTokenAccount: ata(WSOL_MINT, trader), outputTokenAccount: baseAccount(trader), ...buy }))]).toEqual(builtFor(theirBuy, METEORA.dammV2));
      const sell = { amountIn: new BN("100000000000000000"), minimumAmountOut: new BN(1_000_000) };
      const theirSell = await damm.swap2({ ...sdkPool(p), payer: trader, inputTokenMint: p.baseMint, outputTokenMint: p.quoteMint, referralTokenAccount: null, swapMode: PoolSwapMode.ExactIn, poolState, ...sell });
      expect([plain(poolSwapIx(p, { trader, inputTokenAccount: baseAccount(trader), outputTokenAccount: ata(WSOL_MINT, trader), ...sell }))]).toEqual(builtFor(theirSell, METEORA.dammV2));
    });

    it(`${name}: the swaps devnet took, sent as the older swap, name the same accounts in the same order`, () => {
      for (const which of ["pool-sell", "pool-buy"] as const) {
        const landed = landedFor(devnetTransaction(`${name}-${which}`), METEORA.dammV2)[0]!;
        const mine = plain(poolSwapIx(p, { trader: landedKey(landed, 8), inputTokenAccount: landedKey(landed, 2), outputTokenAccount: landedKey(landed, 3), amountIn: new BN(1), minimumAmountOut: new BN(0) }));
        expect(mine.keys.map((k) => k.pubkey)).toEqual(landed.keys.map((k) => k.pubkey));
      }
    });

    it(`${name}: add_liquidity to the locked position and the lock that follows, the SDK's own transactions and devnet's`, async () => {
      const landedAdd = landedFor(devnetTransaction(`${name}-add-liquidity`), METEORA.dammV2)[0]!;
      const args = decodeArgs<{ params: { liquidityDelta: BN; tokenAAmountThreshold: BN; tokenBAmountThreshold: BN } }>(dammProgram(), landedAdd.data).data.params;
      const addition = { liquidity: args.liquidityDelta, maxBase: args.tokenAAmountThreshold, maxQuote: args.tokenBAmountThreshold };

      const theirAdd = await damm.addLiquidity({
        ...sdkPool(p), owner: PLATFORM, position: meteoraPdas.damm.position(position.nftMint), positionNftAccount: meteoraPdas.damm.positionNftAccount(position.nftMint),
        liquidityDelta: addition.liquidity, maxAmountTokenA: addition.maxBase, maxAmountTokenB: addition.maxQuote, tokenAAmountThreshold: addition.maxBase, tokenBAmountThreshold: addition.maxQuote,
      });
      const mineAdd = addLiquidityIx(p, position, { baseAccount: baseAccount(PLATFORM), quoteAccount: ata(WSOL_MINT, PLATFORM), ...addition });
      expect([plain(mineAdd)]).toEqual(builtFor(theirAdd, METEORA.dammV2));
      expectLanded(addLiquidityIx(p, position, { baseAccount: landedKey(landedAdd, 2), quoteAccount: landedKey(landedAdd, 3), ...addition }), landedAdd);

      const theirLock = await damm.permanentLockPosition({ owner: PLATFORM, position: meteoraPdas.damm.position(position.nftMint), positionNftAccount: meteoraPdas.damm.positionNftAccount(position.nftMint), pool: p.pool, unlockedLiquidity: addition.liquidity });
      expect([plain(permanentLockIx(p.pool, position, addition.liquidity))]).toEqual(builtFor(theirLock, METEORA.dammV2));
      // Devnet locked exactly what it had just added.
      expectLanded(permanentLockIx(p.pool, position, addition.liquidity), landedFor(devnetTransaction(`${name}-permanent-lock`), METEORA.dammV2)[0]);

      // The two belong in one transaction, the addition first.
      const both = lockedLiquidityInstructions(p, position, { baseAccount: baseAccount(PLATFORM), quoteAccount: ata(WSOL_MINT, PLATFORM), ...addition });
      expect(both.map(plain)).toEqual([plain(mineAdd), plain(permanentLockIx(p.pool, position, addition.liquidity))]);
    });

    it(`${name}: claim_position_fee, the SDK's own transaction and devnet's`, async () => {
      const theirs = await damm.claimPositionFee({ ...sdkPool(p), owner: PLATFORM, position: meteoraPdas.damm.position(position.nftMint), positionNftAccount: meteoraPdas.damm.positionNftAccount(position.nftMint) });
      const mine = claimPositionFeeIx(p, position, { baseAccount: baseAccount(PLATFORM), quoteAccount: ata(WSOL_MINT, PLATFORM) });
      expect([plain(mine)]).toEqual(builtFor(theirs, METEORA.dammV2));
      const landed = landedFor(devnetTransaction(`${name}-position-fee-claim`), METEORA.dammV2)[0]!;
      expectLanded(claimPositionFeeIx(p, position, { baseAccount: landedKey(landed, 3), quoteAccount: landedKey(landed, 4) }), landed);
    });
  }
});
