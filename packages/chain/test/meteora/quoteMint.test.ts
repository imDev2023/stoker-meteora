// Which mints DBC takes as a Quote Asset (`src/meteora/quoteMint.ts`), against Meteora's documented rule for program
// 0.2.2: an SPL Token mint always, a Token-2022 mint by itself when every extension is its metadata or a transfer fee
// that is zero for good, any other Token-2022 mint only by a token badge. Each mint here is built byte by byte.
import { describe, expect, it } from "vitest";
import { Keypair, PublicKey } from "@solana/web3.js";
import { ACCOUNT_TYPE_SIZE, AccountType, ExtensionType, MINT_SIZE, MintLayout, TOKEN_2022_PROGRAM_ID, TOKEN_PROGRAM_ID, TransferFeeConfigLayout } from "@solana/spl-token";
import { createConfigIx, buildConfig, isTokenBadge, launchIx, meteoraPdas, METEORA, quoteMintStanding, tokenBadgeData } from "../../src/meteora";
import { WSOL_MINT } from "../../src/programs";

const NOBODY = PublicKey.default;
const issuer = Keypair.generate().publicKey;
const address = Keypair.generate().publicKey;
/** Where a Token-2022 mint's extensions begin: past the size of a token account, so the two kinds can be told apart. */
const EXTENSIONS_AT = 165;

function mintData(extensions: [ExtensionType, Buffer][] = []) {
  const base = Buffer.alloc(MINT_SIZE);
  MintLayout.encode({ mintAuthorityOption: 1, mintAuthority: issuer, supply: 0n, decimals: 6, isInitialized: true, freezeAuthorityOption: 0, freezeAuthority: NOBODY }, base);
  if (!extensions.length) return base;
  const tlv = extensions.map(([type, data]) => {
    const head = Buffer.alloc(4);
    head.writeUInt16LE(type, 0);
    head.writeUInt16LE(data.length, 2);
    return Buffer.concat([head, data]);
  });
  const type = Buffer.alloc(ACCOUNT_TYPE_SIZE);
  type.writeUInt8(AccountType.Mint, 0);
  return Buffer.concat([base, Buffer.alloc(EXTENSIONS_AT - MINT_SIZE), type, ...tlv]);
}

type Fee = { epoch: bigint; bps: number; max?: bigint };
function transferFee(authority: PublicKey, older: Fee, newer: Fee): [ExtensionType, Buffer] {
  const data = Buffer.alloc(TransferFeeConfigLayout.span);
  const fee = (f: Fee) => ({ epoch: f.epoch, maximumFee: f.max ?? 1_000_000n, transferFeeBasisPoints: f.bps });
  TransferFeeConfigLayout.encode(
    { transferFeeConfigAuthority: authority, withdrawWithheldAuthority: issuer, withheldAmount: 0n, olderTransferFee: fee(older), newerTransferFee: fee(newer) },
    data,
  );
  return [ExtensionType.TransferFeeConfig, data];
}
const metadata: [ExtensionType, Buffer][] = [[ExtensionType.MetadataPointer, Buffer.alloc(64)], [ExtensionType.TokenMetadata, Buffer.alloc(96)]];
const standing = (extensions: [ExtensionType, Buffer][], epoch = 100) => quoteMintStanding(address, { owner: TOKEN_2022_PROGRAM_ID, data: mintData(extensions) }, epoch);

describe("a Quote Asset's standing with DBC", () => {
  it("takes every SPL Token mint, whatever its authorities", () => {
    expect(quoteMintStanding(address, { owner: TOKEN_PROGRAM_ID, data: mintData() }, 100)).toEqual({ pairs: "free" });
  });

  it("takes a Token-2022 mint with no extensions, and one with only its metadata", () => {
    expect(standing([])).toEqual({ pairs: "free" });
    expect(standing(metadata)).toEqual({ pairs: "free" });
  });

  it("asks for a badge when the mint has any other extension, as every tokenized stock has", () => {
    expect(standing([...metadata, [ExtensionType.PermanentDelegate, issuer.toBuffer()]])).toEqual({ pairs: "badge", transferFee: false });
    expect(standing([[ExtensionType.TransferHook, Buffer.alloc(64)]])).toEqual({ pairs: "badge", transferFee: false });
  });

  it("takes a transfer fee only while it is zero for good: no authority left, and no fee in force", () => {
    const zero = { epoch: 0n, bps: 0 };
    expect(standing([transferFee(NOBODY, zero, zero)])).toEqual({ pairs: "free" });
    // Somebody can still set a fee.
    expect(standing([transferFee(issuer, zero, zero)])).toEqual({ pairs: "badge", transferFee: true });
    // A fee is charged.
    expect(standing([transferFee(NOBODY, zero, { epoch: 0n, bps: 100 })])).toEqual({ pairs: "badge", transferFee: true });
    // A fee whose maximum is zero charges nothing.
    expect(standing([transferFee(NOBODY, zero, { epoch: 0n, bps: 100, max: 0n })])).toEqual({ pairs: "free" });
  });

  it("looks at the older fee only while the newer one has not started", () => {
    const ending = [transferFee(NOBODY, { epoch: 0n, bps: 100 }, { epoch: 120n, bps: 0 })];
    expect(standing(ending, 119)).toEqual({ pairs: "badge", transferFee: true });
    expect(standing(ending, 120)).toEqual({ pairs: "free" });
  });

  it("never takes Token-2022's own wrapped SOL, nor an account that is no mint of a token program", () => {
    const native = new PublicKey("9pan9bMn5HatX4EJdBwg9VgCa7Uz5HL8N1m5D3NdXejP");
    expect(quoteMintStanding(native, { owner: TOKEN_2022_PROGRAM_ID, data: mintData() }, 100)).toEqual({ pairs: "never" });
    expect(quoteMintStanding(address, { owner: METEORA.dbc, data: mintData() }, 100)).toEqual({ pairs: "never" });
  });
});

describe("Meteora's token badge", () => {
  it("is DBC's own account naming the mint: 168 bytes, as the program stores one", () => {
    const data = tokenBadgeData(address);
    expect(data).toHaveLength(168);
    expect([...data.subarray(0, 8)]).toEqual([116, 219, 204, 229, 249, 116, 255, 150]);
    expect(isTokenBadge({ owner: METEORA.dbc, data }, address)).toBe(true);
    expect(isTokenBadge({ owner: METEORA.dbc, data }, issuer)).toBe(false);
    expect(isTokenBadge({ owner: METEORA.dammV2, data }, address)).toBe(false);
    expect(isTokenBadge({ owner: METEORA.dbc, data: Buffer.alloc(168) }, address)).toBe(false);
    expect(isTokenBadge(null, address)).toBe(false);
  });

  it("is named after a config's and a launch's own accounts when the Quote Asset is paired by it, and by nothing otherwise", () => {
    const payer = Keypair.generate().publicKey;
    const badge = { pubkey: meteoraPdas.dbc.tokenBadge(address), isSigner: false, isWritable: false };
    const built = buildConfig({ target: 85_000_000_000n });
    const accounts = { config: Keypair.generate().publicKey, feeClaimer: payer, leftoverReceiver: payer, quoteMint: address, payer };
    const plain = createConfigIx(built, accounts);
    const badged = createConfigIx(built, { ...accounts, quoteBadged: true });
    expect(badged.data).toEqual(plain.data);
    expect(badged.keys).toEqual([...plain.keys, badge]);

    const launch = { config: accounts.config, creator: payer, payer, baseMint: Keypair.generate().publicKey, quoteMint: address, quoteTokenProgram: TOKEN_2022_PROGRAM_ID, token2022: false };
    const coin = { name: "Unit Coin", symbol: "UNIT", uri: "https://example.invalid/unit.json" };
    expect(launchIx({ ...launch, quoteBadged: true }, coin).keys).toEqual([...launchIx(launch, coin).keys, badge]);
    expect(launchIx({ ...launch, token2022: true, quoteBadged: true }, coin).keys.at(-1)).toEqual(badge);
    // The badge's address is the program's own for the mint.
    expect(meteoraPdas.dbc.tokenBadge(WSOL_MINT)).toEqual(PublicKey.findProgramAddressSync([Buffer.from("token_badge"), WSOL_MINT.toBuffer()], METEORA.dbc)[0]);
  });
});
