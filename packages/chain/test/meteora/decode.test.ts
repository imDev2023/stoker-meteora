// The decoder, held to the spike's recorded devnet transactions and the amounts its README states for them
// (`spike/meteora-dbc-devnet/README.md`): a launch, a buy, a sell, the completing buy, a migration and swaps on the
// graduated pool, for a standard coin and for a taxed one.
import { PublicKey } from "@solana/web3.js";
import { TOKEN_2022_PROGRAM_ID, TOKEN_PROGRAM_ID } from "@solana/spl-token";
import { describe, expect, it } from "vitest";
import { decodeMeteoraTransaction, type MeteoraEvent, type MeteoraGraduation, type MeteoraLaunch, type MeteoraPoolSwap, type MeteoraTrade } from "../../src/meteora/decode";
import { WSOL_MINT } from "../../src/programs";
import { DEVNET_TRANSACTIONS, MAINNET_TRANSACTIONS, type DevnetTransaction, type MainnetTransaction } from "../fixtures/transactions";
import { balanceChange, devnetTransaction, mainnetTransaction } from "./helpers";

const one = <T extends MeteoraEvent>(name: DevnetTransaction, kind: T["kind"]): T => {
  const events = decodeMeteoraTransaction(devnetTransaction(name));
  expect(events.map((e) => e.kind), name).toEqual([kind]);
  return events[0] as T;
};
const n = (v: { toString(): string }) => BigInt(v.toString());
const b58 = (k: PublicKey | null) => k?.toBase58() ?? null;

const PLATFORM = "FAvoMQT2JXoeos64VUpJEHUG1yoJqfn6gsJgADZcDJ7W";
const CREATOR = "5ZNgfaqxBkBUVDJjCAtz3ADNJmHB5mLM73sBZ5ukmF1B";
const STANDARD = { config: "9tGKLspZ445dYCpaknL9KpioAy4c2xG8TZUvSxXS8XBR", curve: "F71frqQpm5YKNTVMbmrXTMD5KaZuKeRcQLJkFqQcAmzf", mint: "H3Z7Y6pBztGdJU251hfutUGrBx9xuMDtrYgch5reHiz2", pool: "2CCLQugrjgNKJc5EXqz1Sux2495jKvwnoVxXUBhRkgCV", position: "3nCRbb6VH8Z9jarYGBPmCtYySecdSQMrtEaUAH6CTADH", nft: "2gx5ioNbMPhvbpcGHuuWQWrXEVscLUDaW3YGG1pGyS8y" };
const TAXED = { config: "BSpkHbaFu73Y14EnTsQUSvWHxbGWRsDQp93bwXMEn1iX", curve: "RSAR2UbzNYJ3U9YHqBU3Cr4JPUkQw14fySU9mEBPeah", mint: "Bboto3QN3GpQ2oaLxaZnWT3dtCM1pHDvsTegkPUBY924", pool: "JA3GpprMp6jpdYXo1Vuz9WDDEYTqBs64jCBFJXiJv2J1", position: "J6iXpo8HaWo8mzZMYT6Ls8tNVHSQFUFkZj15GuKDCLPC", nft: "7J3nn76TPjQvdJ4BbUx2KhBJSnxs6A1sDMxMn2JnRVYw" };
const TARGET = 200_000_000n;

describe("a launch", () => {
  it("the standard coin: SPK1 on the spike's config, by its Creator", () => {
    const e = one<MeteoraLaunch>("standard-launch", "meteora_launch");
    expect(e.signature).toBe(DEVNET_TRANSACTIONS["standard-launch"]);
    expect(e.slot).toBe(531306560);
    expect({ name: e.name, symbol: e.symbol, uri: e.uri }).toEqual({ name: "Spike Standard", symbol: "SPK1", uri: "https://example.invalid/stoker-meteora-spike.json" });
    expect([b58(e.pool), b58(e.config), b58(e.creator), b58(e.baseMint), b58(e.quoteMint)]).toEqual([STANDARD.curve, STANDARD.config, CREATOR, STANDARD.mint, WSOL_MINT.toBase58()]);
    expect(e.baseTokenProgram.equals(TOKEN_PROGRAM_ID)).toBe(true);
    expect([e.decimals, e.quoteDecimals]).toEqual([6, 9]);
    // The curve opened when the launch landed: the config is activated by timestamp.
    expect(e.activationPoint.toNumber()).toBe(e.blockTime);
  });

  it("the taxed coin: a Token-2022 coin", () => {
    const e = one<MeteoraLaunch>("taxed-launch", "meteora_launch");
    expect([e.symbol, b58(e.pool), b58(e.config), b58(e.baseMint)]).toEqual(["SPK3", TAXED.curve, TAXED.config, TAXED.mint]);
    expect(e.baseTokenProgram.equals(TOKEN_2022_PROGRAM_ID)).toBe(true);
    expect([e.decimals, e.quoteDecimals]).toEqual([6, 9]);
  });

  it("a stranger's launch on our config, sent straight to DBC, decodes like any other", () => {
    const e = one<MeteoraLaunch>("stranger-launch", "meteora_launch");
    expect([e.symbol, b58(e.config)]).toEqual(["NOPE", STANDARD.config]);
    expect(b58(e.creator)).not.toBe(CREATOR);
  });
});

describe("trades on a curve", () => {
  it("a buy with 0.02 SOL: 1% in fees, a fifth of it Meteora's, and the coins the wallet received", () => {
    const raw = devnetTransaction("standard-buy");
    const e = one<MeteoraTrade>("standard-buy", "meteora_trade");
    expect([b58(e.pool), b58(e.config), b58(e.baseMint), b58(e.quoteMint)]).toEqual([STANDARD.curve, STANDARD.config, STANDARD.mint, WSOL_MINT.toBase58()]);
    expect(e.side).toBe("buy");
    expect(n(e.amountIn)).toBe(20_000_000n);
    expect(n(e.fees.trading) + n(e.fees.protocol)).toBe(200_000n);
    expect(n(e.fees.protocol)).toBe(40_000n);
    expect(n(e.fees.referral)).toBe(0n);
    expect([e.referrer, e.referralTokenAccount]).toEqual([null, null]);
    // What reached the trader's wallet, from the transaction's own token balances.
    expect(n(e.amountOut)).toBe(balanceChange(raw, e.baseMint, e.trader));
    expect(n(e.amountOut)).toBe(0x03430ccdccde5a2cn);
    // The curve after it: what it has raised is the buy less its fee, of a 0.2 SOL target.
    expect(n(e.quoteReserve)).toBe(19_800_000n);
    expect(n(e.graduationTargetRaw)).toBe(TARGET);
    expect(e.status).toBe("live");
    expect([e.baseDecimals, e.quoteDecimals]).toEqual([6, 9]);
  });

  it("the sell of half: the fee split of the README's two trades, 248,942 to the fee claimer and 62,235 to Meteora", () => {
    const buy = one<MeteoraTrade>("standard-buy", "meteora_trade");
    const sell = one<MeteoraTrade>("standard-sell", "meteora_trade");
    expect(sell.side).toBe("sell");
    expect(n(sell.amountIn)).toBe(n(buy.amountOut) / 2n);
    expect(n(sell.amountIn)).toBe(-balanceChange(devnetTransaction("standard-sell"), sell.baseMint, sell.trader));
    expect(n(buy.fees.trading) + n(sell.fees.trading)).toBe(248_942n);
    expect(n(buy.fees.protocol) + n(sell.fees.protocol)).toBe(62_235n);
    expect(n(sell.quoteReserve) < n(buy.quoteReserve)).toBe(true);
    expect(sell.status).toBe("live");
  });

  it("the completing buy: a partial fill charged 0.19325 SOL of the 0.2009 offered, and the curve is graduating", () => {
    const e = one<MeteoraTrade>("standard-completing-buy", "meteora_trade");
    expect(e.side).toBe("buy");
    // Offered 200,893,543 lamports; the curve took what it had left.
    expect(n(e.amountIn)).toBe(193_250_163n);
    expect(n(e.amountOut)).toBe(balanceChange(devnetTransaction("standard-completing-buy"), e.baseMint, e.trader));
    expect(n(e.quoteReserve) >= TARGET).toBe(true);
    expect(e.status).toBe("graduating");
    // It ends on the curve's one point: the Graduation price devnet stored for the config.
    expect(n(e.nextSqrtPrice)).toBe(573_527_801_524_263n);
  });

  it("a taxed coin's buy inside the spike's opening window: a 35.30% fee, and the coins after the 3% tax", () => {
    const e = one<MeteoraTrade>("taxed-buy-in-window", "meteora_trade");
    expect(n(e.amountIn)).toBe(10_000_000n);
    expect(n(e.fees.trading) + n(e.fees.protocol)).toBe(3_530_000n);
    // The spike's state file: what the trader got.
    expect(n(e.amountOut)).toBe(87_388_790_932_480_294n);
    expect(n(e.amountOut)).toBe(balanceChange(devnetTransaction("taxed-buy-in-window"), e.baseMint, e.trader));
  });

  it("a taxed coin's buy after the window: 1%, and 3% of the coins withheld on the way to the wallet", () => {
    const raw = devnetTransaction("taxed-buy-2");
    const e = one<MeteoraTrade>("taxed-buy-2", "meteora_trade");
    expect(n(e.amountIn)).toBe(10_000_000n);
    expect(n(e.fees.trading) + n(e.fees.protocol)).toBe(100_000n);
    const received = balanceChange(raw, e.baseMint, e.trader);
    expect(n(e.amountOut)).toBe(received);
    // The curve paid out 3% more than arrived: the tax, withheld on the buyer's own account.
    const left = 0x01617e34201f5b1en;
    expect(left - received).toBe((left * 300n + 9_999n) / 10_000n);
  });

  it("a taxed coin's sell: the coins that left the wallet, 3% of them withheld on the curve's vault", () => {
    const raw = devnetTransaction("taxed-sell");
    const e = one<MeteoraTrade>("taxed-sell", "meteora_trade");
    expect(e.side).toBe("sell");
    expect(n(e.amountIn)).toBe(-balanceChange(raw, e.baseMint, e.trader));
    expect(n(e.amountOut)).toBe(4_889_812n);
    expect([b58(e.pool), b58(e.config)]).toEqual([TAXED.curve, TAXED.config]);
  });
});

describe("a Graduation", () => {
  it("the standard coin: one position, the platform's, the whole liquidity locked, and Meteora's 0.2% kept from each side", () => {
    const e = one<MeteoraGraduation>("standard-migration", "meteora_graduated");
    expect([b58(e.curve), b58(e.pool), b58(e.config), b58(e.baseMint), b58(e.quoteMint)]).toEqual([STANDARD.curve, STANDARD.pool, STANDARD.config, STANDARD.mint, WSOL_MINT.toBase58()]);
    expect([b58(e.position), b58(e.positionNftMint), b58(e.positionOwner)]).toEqual([STANDARD.position, STANDARD.nft, PLATFORM]);
    // Any wallet may send a Graduation: this one was the spike's keeper, which is neither the platform nor the Creator.
    expect(b58(e.sender)).toBe(devnetTransaction("standard-migration").transaction.message.accountKeys[0]);
    expect([PLATFORM, CREATOR]).not.toContain(b58(e.sender));
    // 400,000 lamports of the 200,000,000 target and 413,803,098.898036 coins stay with Meteora.
    expect(n(e.quoteAmount)).toBe(TARGET - 400_000n);
    expect(n(e.baseAmount)).toBe(206_901_549_449_018_021n - 413_803_098_898_036n);
    // A standard coin pays no tax on the way, so what left the curve's vaults is what the pool received.
    expect([n(e.curveSent.base), n(e.curveSent.quote)]).toEqual([n(e.baseAmount), n(e.quoteAmount)]);
    // The README's locked position, before anything was added to it.
    expect(n(e.lockedLiquidity)).toBe(118_426_463_205_884_833_401_887_694_190_222n);
    expect(n(e.liquidity)).toBe(n(e.lockedLiquidity));
    // The pool opens at the price the curve ended on, and collects its fee in the Quote Asset (DAMM v2's OnlyB, 1).
    expect(n(e.sqrtPrice)).toBe(573_527_801_524_263n);
    expect(e.collectFeeMode).toBe(1);
  });

  it("the taxed coin: a Compounding pool that received 193,611,999 lamports and the coins left after the tax", () => {
    const e = one<MeteoraGraduation>("taxed-migration", "meteora_graduated");
    expect([b58(e.curve), b58(e.pool), b58(e.position), b58(e.positionNftMint), b58(e.positionOwner)]).toEqual([TAXED.curve, TAXED.pool, TAXED.position, TAXED.nft, PLATFORM]);
    expect(n(e.quoteAmount)).toBe(193_611_999n);
    // 200,291,614,000 coins, to the thousand coins the README gives.
    expect(n(e.baseAmount) / 10n ** 9n).toBe(200_291_614n);
    expect(e.collectFeeMode).toBe(2);
    // What left the curve's vaults, and so what Meteora kept of what the config meant for the pool, as the curve's own
    // account booked it (the README, question 5): 6,388,001 lamports, 0.2% and the 3% tax's share of the rest, and 0.2%
    // of the coins. The coins sent are more than the pool received: 3% of them are withheld on its vault.
    expect(TARGET - n(e.curveSent.quote)).toBe(6_388_001n);
    expect(206_900_000_000_000_471n - n(e.curveSent.base)).toBe(413_800_000_000_000n);
    expect(n(e.curveSent.quote)).toBe(n(e.quoteAmount));
    expect(n(e.curveSent.base) - n(e.baseAmount)).toBe((n(e.curveSent.base) * 300n + 9_999n) / 10_000n);
    expect(n(e.lockedLiquidity)).toBe(114_872_808_742_664_566_182_809_864_508_416n);
    // A Compounding pool keeps a little dead liquidity out of the first position.
    expect(n(e.liquidity) - n(e.lockedLiquidity)).toBe(1_844_674_407_370_955_161_600n);
  });

  it("the coin with a Creator Lock graduates the same way, after its locker", () => {
    expect(decodeMeteoraTransaction(devnetTransaction("locked-create-locker"))).toEqual([]);
    const e = one<MeteoraGraduation>("locked-migration", "meteora_graduated");
    expect(b58(e.pool)).toBe("5o2qw28hTsj897Noe9emT9FskBZgfgj7eVF3NmL3URDn");
    expect(b58(e.positionOwner)).toBe(PLATFORM);
    expect(n(e.liquidity)).toBe(n(e.lockedLiquidity));
    // Meteora's 0.2% of the raise again. Of the 106,900,575,442.849461 coins the spike's locked config pooled, the curve's
    // account booked 213,801,150.885698 as kept, and one raw unit more than that stayed behind: the pool takes whole
    // units, so the coins left behind tell Meteora's cut to a raw unit, and the Quote Asset tells it exactly.
    expect(TARGET - n(e.curveSent.quote)).toBe(400_000n);
    expect(106_900_575_442_849_461n - n(e.curveSent.base) - 213_801_150_885_698n).toBe(1n);
  });
});

describe("swaps on a graduated pool", () => {
  it("the standard coin sold back: what the wallet sent and got, and a 1.25% fee in the Quote Asset, a fifth of it Meteora's", () => {
    const e = one<MeteoraPoolSwap>("standard-pool-sell", "meteora_pool_swap");
    expect([b58(e.pool), b58(e.baseMint), b58(e.quoteMint)]).toEqual([STANDARD.pool, STANDARD.mint, WSOL_MINT.toBase58()]);
    expect(e.side).toBe("sell");
    expect(n(e.amountIn)).toBe(713_788_605_495_882_705n);
    expect(n(e.amountIn)).toBe(-balanceChange(devnetTransaction("standard-pool-sell"), e.baseMint, e.trader));
    const fee = n(e.fees.claiming) + n(e.fees.protocol);
    const gross = n(e.amountOut) + fee;
    // 1.25% of what the swap produced, rounded up.
    expect(fee).toBe((gross * 125n + 9_999n) / 10_000n);
    expect(n(e.fees.protocol)).toBe(fee / 5n);
    expect([n(e.fees.compounding), n(e.fees.referral)]).toEqual([0n, 0n]);
    expect(n(e.reserves.quote) > 0n && n(e.reserves.base) > 0n).toBe(true);
    expect([e.baseDecimals, e.quoteDecimals]).toEqual([6, 9]);
  });

  it("a buy on the standard coin's pool with 0.015 SOL", () => {
    const e = one<MeteoraPoolSwap>("standard-pool-buy", "meteora_pool_swap");
    expect(e.side).toBe("buy");
    expect(n(e.amountIn)).toBe(15_000_000n);
    expect(b58(e.trader)).toBe(PLATFORM);
    expect(n(e.amountOut)).toBe(balanceChange(devnetTransaction("standard-pool-buy"), e.baseMint, e.trader));
  });

  it("a buy on the taxed coin's pool: the coins after the 3% tax", () => {
    const raw = devnetTransaction("taxed-pool-buy");
    const e = one<MeteoraPoolSwap>("taxed-pool-buy", "meteora_pool_swap");
    expect(e.side).toBe("buy");
    expect(n(e.amountIn)).toBe(15_000_000n);
    expect(n(e.amountOut)).toBe(balanceChange(raw, e.baseMint, e.trader));
    const left = 0x02fdb0879fbaacc0n;
    expect(left - n(e.amountOut)).toBe((left * 300n + 9_999n) / 10_000n);
    expect(n(e.fees.compounding)).toBe(0n);
  });

  it("a sell on the taxed coin's pool: everything that left the wallet, the tax on it included", () => {
    const e = one<MeteoraPoolSwap>("taxed-pool-sell", "meteora_pool_swap");
    expect(e.side).toBe("sell");
    expect(n(e.amountIn)).toBe(686_922_739_021_659_548n);
    expect(n(e.amountIn)).toBe(-balanceChange(devnetTransaction("taxed-pool-sell"), e.baseMint, e.trader));
  });
});

describe("a trade that reaches the program through a router, in any transaction version", () => {
  // Mainnet's own, of 2026-12-10: the coins are strangers', so each test holds the decoder to the transaction's own
  // balances. The wallet-side rule is the same: a buy's coins are what reached the wallet, a sell's what left it.
  const routed = <T extends MeteoraTrade | MeteoraPoolSwap>(name: MainnetTransaction, kind: T["kind"]) => {
    const raw = mainnetTransaction(name);
    const events = decodeMeteoraTransaction(raw);
    expect(events.map((e) => e.kind), name).toEqual([kind]);
    // The program is nowhere among the transaction's own instructions: the router called it.
    const keys = [...raw.transaction.message.accountKeys, ...(raw.meta!.loadedAddresses?.writable ?? []), ...(raw.meta!.loadedAddresses?.readonly ?? [])];
    expect(raw.transaction.message.instructions.map((i) => keys[i.programIdIndex])).not.toContain(kind === "meteora_trade" ? DBC : DAMM_V2);
    return { raw, e: events[0] as T, signers: raw.transaction.message.accountKeys.slice(0, raw.transaction.message.header!.numRequiredSignatures) };
  };
  const DBC = "dbcij3LWUppWqq96dh6gJWwBifmcGfLSB5D4DuSMaqN";
  const DAMM_V2 = "cpamdpZCGKUy5JxQXB4dcpGPiikHawvSWAd6mEn1sGG";
  const ROUTERS_OWN_ACCOUNT = "ARu4n5mFdZogZAravu7CcizaojWnS6oqka37gdLT5SZn";

  it("Jupiter sells on a curve in a version 0 transaction: the coins that left the wallet, and a fifth of the fee Meteora's", () => {
    const { raw, e, signers } = routed<MeteoraTrade>("dbc-jupiter-v0-sell", "meteora_trade");
    expect(raw.version).toBe(0);
    expect(e.side).toBe("sell");
    expect(signers[0]).toBe(b58(e.trader));
    expect(n(e.amountIn)).toBe(3_555_401_297_862n);
    expect(n(e.amountIn)).toBe(-balanceChange(raw, e.baseMint, e.trader));
    expect(n(e.amountOut)).toBe(552_795_270n);
    expect(n(e.fees.protocol)).toBe((n(e.fees.trading) + n(e.fees.protocol)) / 5n);
    expect(e.quoteMint.equals(WSOL_MINT)).toBe(true);
  });

  it("the trader is the wallet the swap was for, not whoever paid the network fee", () => {
    const { raw, e, signers } = routed<MeteoraTrade>("dbc-jupiter-v0-buy-relayed", "meteora_trade");
    expect(signers).toHaveLength(2);
    expect(b58(e.trader)).toBe(signers[1]);
    expect(e.side).toBe("buy");
    expect(n(e.amountOut)).toBe(balanceChange(raw, e.baseMint, e.trader));
    // The wallet paid more of the Quote Asset than this curve took: the route was split, and the trade is the curve's part.
    expect(n(e.amountIn)).toBe(3_502_207n);
    expect(-balanceChange(raw, e.quoteMint, e.trader)).toBeGreaterThan(n(e.amountIn));
  });

  it("a version 1 transaction reads like any other: its account keys are all in the message, with no lookup table", () => {
    const { raw, e, signers } = routed<MeteoraTrade>("dbc-jupiter-v1-sell", "meteora_trade");
    expect(raw.version).toBe(1);
    expect(raw.meta!.loadedAddresses).toEqual({ readonly: [], writable: [] });
    expect(signers).toEqual([b58(e.trader)]);
    expect(e.side).toBe("sell");
    expect(n(e.amountIn)).toBe(-balanceChange(raw, e.baseMint, e.trader));
    expect(n(e.amountOut)).toBe(92_836_840n);
  });

  it("another router, version 0", () => {
    const { raw, e } = routed<MeteoraTrade>("dbc-router-v0-sell", "meteora_trade");
    expect(raw.version).toBe(0);
    expect([e.side, n(e.amountIn), n(e.amountOut)]).toEqual(["sell", 500_000_000n, 10_348n]);
    expect(n(e.amountIn)).toBe(-balanceChange(raw, e.baseMint, e.trader));
  });

  it("a router that swaps from an account of its own: the trader is the signer whose coins the trade moved", () => {
    const first = routed<MeteoraTrade>("dbc-router-v1-buy-own-account", "meteora_trade");
    const second = routed<MeteoraTrade>("dbc-router-v1-buy-own-account-2", "meteora_trade");
    for (const { raw, e, signers } of [first, second]) {
      expect(raw.version).toBe(1);
      // The swap's payer is the router's account, which signed nothing, holds no more of the coin after than before,
      // and is the same in both transactions; the fee payer is a relayer, the same in both too.
      expect(raw.transaction.message.accountKeys).toContain(ROUTERS_OWN_ACCOUNT);
      expect(signers).not.toContain(ROUTERS_OWN_ACCOUNT);
      expect(balanceChange(raw, e.baseMint, new PublicKey(ROUTERS_OWN_ACCOUNT))).toBe(0n);
      expect(b58(e.trader)).toBe(signers[1]);
      expect(e.side).toBe("buy");
      expect(n(e.amountOut)).toBe(balanceChange(raw, e.baseMint, e.trader));
    }
    expect(b58(first.e.trader)).not.toBe(b58(second.e.trader));
    expect(first.signers[0]).toBe(second.signers[0]);
    expect(b58(first.e.pool)).toBe(b58(second.e.pool));
  });

  it("where no one signer's coins moved the trade's way, the trader is the swap's payer, as the program saw it", () => {
    const raw = mainnetTransaction("dbc-router-v1-buy-own-account");
    // The same transaction with the wallet's coin account read as nobody's.
    const [wallet] = raw.transaction.message.accountKeys.slice(1, 2);
    const anonymous = (list: NonNullable<typeof raw.meta>["postTokenBalances"]) => (list ?? []).map((b) => (b.owner === wallet ? { ...b, owner: undefined } : b));
    const [e] = decodeMeteoraTransaction({ ...raw, meta: { ...raw.meta!, preTokenBalances: anonymous(raw.meta!.preTokenBalances), postTokenBalances: anonymous(raw.meta!.postTokenBalances) } }) as MeteoraTrade[];
    expect(b58(e!.trader)).toBe(ROUTERS_OWN_ACCOUNT);
  });

  it("Jupiter swaps on a DAMM v2 pool, in a version 0 and in a version 1 transaction", () => {
    const sell = routed<MeteoraPoolSwap>("damm-jupiter-v0", "meteora_pool_swap");
    expect(sell.raw.version).toBe(0);
    expect([sell.e.side, n(sell.e.amountIn), n(sell.e.amountOut)]).toEqual(["sell", 1_775_255_232_323n, 95_802_261n]);
    expect(n(sell.e.amountIn)).toBe(-balanceChange(sell.raw, sell.e.baseMint, sell.e.trader));
    const buy = routed<MeteoraPoolSwap>("damm-jupiter-v1", "meteora_pool_swap");
    expect(buy.raw.version).toBe(1);
    expect([buy.e.side, n(buy.e.amountIn)]).toEqual(["buy", 2_164_792_551n]);
    expect(n(buy.e.amountOut)).toBe(balanceChange(buy.raw, buy.e.baseMint, buy.e.trader));
    expect(buy.signers).toContain(b58(buy.e.trader));
    // The pool's fee, a fifth of it Meteora's on these pools too.
    for (const { e } of [sell, buy]) expect(n(e.fees.protocol)).toBe((n(e.fees.claiming) + n(e.fees.protocol)) / 5n);
  });

  it("two swaps one program made in one transaction, on two pools: each its own record, in the order they ran", () => {
    const raw = mainnetTransaction("damm-router-v1");
    const events = decodeMeteoraTransaction(raw) as MeteoraPoolSwap[];
    expect(events.map((e) => [e.kind, e.side])).toEqual([["meteora_pool_swap", "buy"], ["meteora_pool_swap", "sell"]]);
    const [buy, sell] = events as [MeteoraPoolSwap, MeteoraPoolSwap];
    expect(b58(buy.pool)).not.toBe(b58(sell.pool));
    expect(buy.index).toBeLessThan(sell.index);
    // It sold on the second pool exactly the coins it bought on the first.
    expect(n(sell.amountIn)).toBe(n(buy.amountOut));
    expect(b58(buy.trader)).toBe(b58(sell.trader));
  });

  it("reads every one of the mainnet transactions: four of version 0 and five of version 1", () => {
    const versions: Record<string, number> = {};
    const kinds: Record<string, number> = {};
    for (const name of Object.keys(MAINNET_TRANSACTIONS) as MainnetTransaction[]) {
      const raw = mainnetTransaction(name);
      versions[String(raw.version)] = (versions[String(raw.version)] ?? 0) + 1;
      for (const e of decodeMeteoraTransaction(raw)) kinds[e.kind] = (kinds[e.kind] ?? 0) + 1;
    }
    expect(versions).toEqual({ "0": 4, "1": 5 });
    expect(kinds).toEqual({ meteora_trade: 6, meteora_pool_swap: 4 });
  });
});

describe("the decoder as a whole", () => {
  it("reads every one of the spike's 47 transactions, and finds the launches, trades, Graduations and swaps among them", () => {
    const kinds: Record<string, number> = {};
    for (const name of Object.keys(DEVNET_TRANSACTIONS) as DevnetTransaction[]) {
      for (const e of decodeMeteoraTransaction(devnetTransaction(name))) kinds[e.kind] = (kinds[e.kind] ?? 0) + 1;
    }
    expect(kinds).toEqual({ meteora_launch: 4, meteora_trade: 9, meteora_graduated: 3, meteora_pool_swap: 5 });
  });

  it("yields nothing for a failed transaction, or for one that touches neither program", () => {
    const raw = devnetTransaction("standard-buy");
    expect(decodeMeteoraTransaction({ ...raw, meta: { ...raw.meta!, err: { InstructionError: [5, { Custom: 6013 }] } } })).toEqual([]);
    expect(decodeMeteoraTransaction({ ...raw, meta: null })).toEqual([]);
    // The fee claimer's harvest of the tax is a Token-2022 instruction alone.
    expect(decodeMeteoraTransaction(devnetTransaction("taxed-harvest"))).toEqual([]);
  });

  it("gives each trade of a transaction an index of its own", () => {
    // Two trades in one transaction: the buy's instructions twice over, as a transaction with two swaps would hold them.
    const raw = devnetTransaction("standard-buy");
    const swap = raw.transaction.message.instructions[5]!;
    const inner = raw.meta!.innerInstructions!.find((g) => g.index === 5)!;
    const doubled = {
      ...raw,
      transaction: { ...raw.transaction, message: { ...raw.transaction.message, instructions: [...raw.transaction.message.instructions, swap] } },
      meta: { ...raw.meta!, innerInstructions: [...raw.meta!.innerInstructions!, { ...inner, index: raw.transaction.message.instructions.length }] },
    };
    const events = decodeMeteoraTransaction(doubled) as MeteoraTrade[];
    expect(events.map((e) => e.kind)).toEqual(["meteora_trade", "meteora_trade"]);
    expect(events[0]!.index).not.toBe(events[1]!.index);
  });
});
