import { spawn, type ChildProcess } from "node:child_process";
import { createSocket } from "node:dgram";
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { connect, createServer, type Server } from "node:net";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  AddressLookupTableProgram, ComputeBudgetProgram, Connection, Keypair, LAMPORTS_PER_SOL, PublicKey, sendAndConfirmTransaction,
  SystemProgram, Transaction, TransactionInstruction, TransactionMessage, VersionedTransaction,
} from "@solana/web3.js";
import {
  ASSOCIATED_TOKEN_PROGRAM_ID, createAssociatedTokenAccountIdempotentInstruction, createInitializeMetadataPointerInstruction,
  createInitializeMint2Instruction, createInitializeTransferFeeConfigInstruction, createMintToInstruction, ExtensionType,
  getAssociatedTokenAddressSync, getMintLen, LENGTH_SIZE, MINT_SIZE, MintLayout, TOKEN_2022_PROGRAM_ID, TOKEN_PROGRAM_ID, TYPE_SIZE,
} from "@solana/spl-token";
import { createInitializeInstruction as createInitializeMetadataInstruction, pack as packTokenMetadata } from "@solana/spl-token-metadata";
import { createHash } from "node:crypto";
import type BN from "bn.js";
import { METADATA_PROGRAM, metadataPda } from "@launchpad/chain";
import {
  createLockerInstructions, decodeCurve, decodeCurveConfig, GRADUATION_COMPUTE_UNITS, graduationIx, graduationStep, meteoraPdas, platformLookupAddresses, type CurveKeys,
} from "@launchpad/chain/meteora";
import { METEORA_CLUSTER, meteoraPrograms, type MeteoraPrograms, type MeteoraSource } from "./meteora";

export {
  DAMM_V2_MIGRATION_CONFIG, DBC_POOL_AUTHORITY, METEORA_CLUSTER, METEORA_PROGRAMS, meteoraPrograms, type MeteoraProgram, type MeteoraPrograms, type MeteoraSource,
} from "./meteora";
import { tokenBadgeFixtures } from "./meteora";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const FIXTURES = join(ROOT, "fixtures");
const KEYS = join(ROOT, ".keys");

const SOL_QUOTE_MINT = new PublicKey("So11111111111111111111111111111111111111112");

/**
 * A Token-2022 quote mint with a 1% transfer fee, made on the local chain at bootstrap (there is no fixture: the chain
 * creates it), standing in for the mainnet Quote Assets whose issuers withhold a fee on every transfer (33 of 573; the
 * PreStocks at 3%, reward-style tokens). Its address is derived from a fixed seed, so it is the same on every chain.
 */
export const TAXED_QUOTE_KEYPAIR = Keypair.fromSeed(createHash("sha256").update("launchpad localnet taxed quote mint v1").digest());
export const TAXED_QUOTE_FEE_BPS = 100;
export const TAXED_QUOTE_DECIMALS = 6;

/** The mainnet quote mints cloned into `fixtures/quotes`, one per case the Quote Registry must handle, plus the taxed one made here. */
export const LOCAL_QUOTES = {
  /** SPL Token, 6 decimals, a freeze authority. */
  USDC: new PublicKey("EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v"),
  /** Token-2022 tokenized stock, 8 decimals, with the issuer extensions every xStock has (permanent delegate, pausable, transfer hook and more). */
  NVDAx: new PublicKey("Xsc9qvGR1efVDFGLrVsmkzv3qi45LTBjeUKSPmx9qEh"),
  /** SPL Token, 9 decimals, Metaplex metadata. */
  JTO: new PublicKey("jtojtomepa8beP8AuQc6eXt5FriJwfFMwQx2v2f9mCL"),
  /** Token-2022 pump.fun memecoin, 6 decimals; left without a price, so it can't be launched against. */
  BULLWHALE: new PublicKey("88SpBWrpbQ6MCdukVbtDBwRYYZAkv4KU4PYdG86ipump"),
  /** Token-2022, 6 decimals, a 1% transfer fee withheld by its issuer (the local admin key), priced at 1 USD. */
  TAXQ: TAXED_QUOTE_KEYPAIR.publicKey,
} as const;

/**
 * How many tries the address of a wallet's account for an asset (its associated token account) takes to derive. The
 * address is the first that is no point on the curve, searched from bump 255 down, so one try serves half of all pairs
 * of wallet and asset and every further try half of the rest. A program that opens such an account, or checks that an
 * account is the wallet's, runs the same search on-chain at about 1,500 compute units a try (#282).
 */
export function accountAddressTries(owner: PublicKey, mint: PublicKey, tokenProgram: PublicKey = TOKEN_PROGRAM_ID) {
  const [, bump] = PublicKey.findProgramAddressSync([owner.toBuffer(), tokenProgram.toBuffer(), mint.toBuffer()], ASSOCIATED_TOKEN_PROGRAM_ID);
  return 256 - bump;
}

/**
 * How many tries, at least, the unlucky Quote Asset's account for its wallet takes: one pair in 8,000 is this unlucky
 * or worse. The Platform Fee claim that ran out of compute units (#282) met a pair of 12 tries, and an unlucky vault
 * besides, under a limit of 100,000. A claim that opens the account costs 45,000 units and 4,500 for every try of the
 * account's address after the first, so 14 tries is the least that passes 100,000 whatever the luck of the claim's
 * other addresses; each try more would double the search.
 */
export const UNLUCKY_QUOTE_TRIES = 14;
export const UNLUCKY_QUOTE_DECIMALS = 6;

const unluckyQuotes = new Map<string, PublicKey>();

/**
 * The unlucky Quote Asset of a chain whose operations wallet is `owner`: an SPL Token mint, 6 decimals, whose account
 * for that wallet has an address that takes at least `UNLUCKY_QUOTE_TRIES` tries to derive, so whatever opens or checks
 * that account pays for every one of them. Which mint that is depends on the wallet, and a chain's operations key is
 * its checkout's own, so the mint is searched for here, among addresses made from a fixed seed and a counter, rather
 * than kept as a fixture: the same wallet always gets the same mint. The search looks at about 8,000 addresses, which
 * takes six seconds or so and now and then twenty, so a stack runs it once and hands the mint on.
 */
export function unluckyQuoteMint(owner: PublicKey): PublicKey {
  const known = unluckyQuotes.get(owner.toBase58());
  if (known) return known;
  for (let i = 0; ; i++) {
    const mint = new PublicKey(createHash("sha256").update(`launchpad localnet unlucky quote mint v1 ${owner.toBase58()} ${i}`).digest());
    if (accountAddressTries(owner, mint) < UNLUCKY_QUOTE_TRIES) continue;
    unluckyQuotes.set(owner.toBase58(), mint);
    return mint;
  }
}

/**
 * A mark for each priced local Quote Asset, as Jupiter gives mainnet's one: a disc in the asset's colour with its ticker,
 * drawn as an SVG data URI so the test stack needs no network and every shot of a pair draws the same logo.
 */
export const LOCAL_QUOTE_LOGOS: Record<string, string> = Object.fromEntries(
  (
    [
      ["So11111111111111111111111111111111111111112", "SOL", "#9945ff", "#14f195"],
      [LOCAL_QUOTES.USDC.toBase58(), "USDC", "#2775ca", "#2775ca"],
      [LOCAL_QUOTES.NVDAx.toBase58(), "NVDA", "#76b900", "#76b900"],
      [LOCAL_QUOTES.JTO.toBase58(), "JTO", "#1f2937", "#1f2937"],
      [LOCAL_QUOTES.TAXQ.toBase58(), "TAXQ", "#b45309", "#b45309"],
    ] as const
  ).map(([mint, text, from, to]) => {
    const svg =
      `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64">` +
      `<defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${from}"/><stop offset="1" stop-color="${to}"/></linearGradient></defs>` +
      `<circle cx="32" cy="32" r="32" fill="url(#g)"/>` +
      `<text x="32" y="38" text-anchor="middle" font-family="Helvetica, Arial, sans-serif" font-size="${text.length > 3 ? 17 : 22}" font-weight="700" fill="#fff">${text}</text>` +
      `</svg>`;
    return [mint, `data:image/svg+xml;utf8,${encodeURIComponent(svg)}`];
  }),
);

/**
 * The local stand-in for Jupiter's token list (Quote Risk Labels, #11, and categories, ADR 0010), for the API's static
 * source: SOL, USDC, NVDAx and JTO verified with deep markets and tagged as Jupiter tags them; TAXQ listed but unverified
 * and thin; BULLWHALE listed only by its `meme` tag, unverified with no liquidity known, on purpose.
 */
export const LOCAL_QUOTE_TOKEN_LIST: Record<string, { verified: boolean; liquidityUsd: number | null; tags: string[] }> = {
  So11111111111111111111111111111111111111112: { verified: true, liquidityUsd: 2_500_000_000, tags: ["verified", "major"] },
  [LOCAL_QUOTES.USDC.toBase58()]: { verified: true, liquidityUsd: 900_000_000, tags: ["verified", "stable"] },
  [LOCAL_QUOTES.NVDAx.toBase58()]: { verified: true, liquidityUsd: 4_000_000, tags: ["verified", "rwa", "stocks", "xstocks"] },
  [LOCAL_QUOTES.JTO.toBase58()]: { verified: true, liquidityUsd: 12_000_000, tags: ["verified", "defi"] },
  [LOCAL_QUOTES.TAXQ.toBase58()]: { verified: false, liquidityUsd: 25_000, tags: [] },
  [LOCAL_QUOTES.BULLWHALE.toBase58()]: { verified: false, liquidityUsd: null, tags: ["meme"] },
};

/** USD prices for the API's static price source on the local chain. BULLWHALE is missing on purpose. */
export const LOCAL_QUOTE_PRICES_USD: Record<string, string> = {
  So11111111111111111111111111111111111111112: "150",
  [LOCAL_QUOTES.USDC.toBase58()]: "1",
  [LOCAL_QUOTES.NVDAx.toBase58()]: "180",
  [LOCAL_QUOTES.JTO.toBase58()]: "2.5",
  [LOCAL_QUOTES.TAXQ.toBase58()]: "1",
};

/**
 * Which Quote Assets the chain quotes: the six cases the tests pin (`fixtures/quotes`, each one case the Quote Registry
 * must handle, plus the taxed one), or mainnet's whole set from the snapshot in `fixtures/mainnet` (`pnpm snapshot`),
 * which is what development runs on so the site shows what it will show on mainnet. The cases are in the mainnet set
 * too, so anything that works on the test chain works on the development chain.
 */
export type QuoteSet = "cases" | "mainnet";

type SnapshotAccount = AccountFixture["account"] & { lamports: number };
type SnapshotQuote = { mint: string; mintAccount: SnapshotAccount; metadataAccount: SnapshotAccount | null };
type Snapshot = { takenAt: string; quotes: SnapshotQuote[]; liquidityUsd: Map<string, number> };

/**
 * What Jupiter said about mainnet's Quote Assets on the day of the snapshot (`fixtures/mainnet/market.json`), in the
 * shapes of its Price API v3 and Tokens API v2, which the Jupiter stand-in in tools/stack serves to the API.
 */
export type MarketSnapshot = {
  takenAt: string;
  prices: Record<string, { usdPrice: number; scaledUiConfig?: { usdPricePrescaled?: number } }>;
  tokens: Record<string, { name: string | null; symbol: string | null; icon: string | null; isVerified: boolean; liquidity: number | null; tags: string[]; launchpad: string | null }>;
};

export function mainnetMarketSnapshot(): MarketSnapshot {
  return JSON.parse(readFileSync(join(FIXTURES, "mainnet", "market.json"), "utf8")) as MarketSnapshot;
}

let snapshot: Snapshot | undefined;

/** The mainnet snapshot, read once: the quotes, and each mint's liquidity from Jupiter's list for choosing the lookup tables' quotes. */
function mainnetSnapshot(): Snapshot {
  if (snapshot) return snapshot;
  const quotes = JSON.parse(readFileSync(join(FIXTURES, "mainnet", "quotes.json"), "utf8")) as { takenAt: string; quotes: SnapshotQuote[] };
  const market = mainnetMarketSnapshot();
  const liquidityUsd = new Map(Object.entries(market.tokens).flatMap(([mint, t]) => (t.liquidity === null ? [] : [[mint, t.liquidity] as const])));
  // Wrapped SOL is every chain's own; the validator makes its mint.
  snapshot = { takenAt: quotes.takenAt, quotes: quotes.quotes.filter((q) => q.mint !== SOL_QUOTE_MINT.toBase58()), liquidityUsd };
  return snapshot;
}

/**
 * How many of mainnet's Quote Assets the local lookup table lists beyond the cases: the deepest markets, as mainnet's
 * Platform Lookup Table will list SOL and the busiest Quote Assets (a table holds 256 addresses). A coin paired with any
 * other asset launches all the same; the table only makes its transactions shorter.
 */
const LOOKUP_QUOTES_FROM_SNAPSHOT = 40;


/**
 * `admin` is the local issuer: every cloned quote mint's mint authority. `operations` is the platform's wallet.
 * `keeper` is somebody else's keeper, such as Meteora's on mainnet: any wallet may graduate a sold-out curve (ADR 0031),
 * and one apart from ours leaves the operations wallet's balance to the API's own jobs. `liquidity` stands in for the
 * market: it seeds the pools a buy paid with SOL routes through (`./routes`).
 */
export type LocalnetKeys = { admin: Keypair; operations: Keypair; keeper: Keypair; liquidity: Keypair };

export type LocalnetState = {
  rpcUrl: string;
  /** The Platform Lookup Table, which keeps a launch with a first buy within one transaction. */
  lookupTable: string;
  operationsWallet: string;
  graduationTargetLamports: string;
  /** Which Quote Assets the chain quotes, and how many mints that is, SOL included. */
  quotes: QuoteSet;
  quoteMints: number;
};

/** Local keys persist between runs so addresses stay stable; they are git-ignored and only ever used on the local chain. */
export function localnetKeys(): LocalnetKeys {
  mkdirSync(KEYS, { recursive: true });
  const load = (name: string) => {
    const path = join(KEYS, `${name}.json`);
    if (!existsSync(path)) writeFileSync(path, JSON.stringify(Array.from(Keypair.generate().secretKey)));
    return Keypair.fromSecretKey(Uint8Array.from(JSON.parse(readFileSync(path, "utf8"))));
  };
  return { admin: load("admin"), operations: load("operations"), keeper: load("keeper"), liquidity: load("liquidity") };
}

type AccountFixture = { pubkey: string; account: { data: [string, string]; owner: string; rentEpoch: number } };
const readFixture = (path: string) => JSON.parse(readFileSync(path, "utf8")) as AccountFixture;

const TOKEN_PROGRAMS = new Set([TOKEN_PROGRAM_ID.toBase58(), TOKEN_2022_PROGRAM_ID.toBase58()]);

/**
 * The cloned quote mints, written to `dir`. The cases get `authority` as their mint authority, so tests (and anyone on
 * the development chain) can hand wallets USDC or a stock to trade with (`mintLocalQuote`); both token programs keep
 * it as a COption<Pubkey> at the start of the mint. Mainnet's other mints and their Metaplex metadata accounts are
 * written as they are, authorities included, since the Quote Registry reads an asset's kind from them (ADR 0010); the
 * cases' own fixtures go over the snapshot's copies of them.
 */
function quoteMintFixtures(dir: string, authority: PublicKey, set: QuoteSet): Map<string, string> {
  const out = new Map<string, string>();
  const write = (fixture: AccountFixture, mintable: boolean) => {
    const data = Buffer.from(fixture.account.data[0], "base64");
    if (mintable) {
      data.writeUInt32LE(1, 0);
      authority.toBuffer().copy(data, 4);
    }
    const path = join(dir, `quote_mint_${fixture.pubkey}.json`);
    // A JSON round-trip turns rentEpoch u64::MAX into a float the validator rejects; 0 means the same (rent-exempt).
    writeFileSync(path, JSON.stringify({ ...fixture, account: { ...fixture.account, data: [data.toString("base64"), "base64"], rentEpoch: 0 } }));
    out.set(fixture.pubkey, path);
  };
  if (set === "mainnet") {
    for (const q of mainnetSnapshot().quotes) {
      write({ pubkey: q.mint, account: q.mintAccount }, false);
      if (q.metadataAccount) {
        const address = metadataPda(new PublicKey(q.mint)).toBase58();
        const path = join(dir, `metadata_${address}.json`);
        writeFileSync(path, JSON.stringify({ pubkey: address, account: q.metadataAccount }));
        out.set(address, path);
      }
    }
  }
  for (const f of readdirSync(join(FIXTURES, "quotes")).filter((f) => f.endsWith(".json"))) {
    const fixture = readFixture(join(FIXTURES, "quotes", f));
    if (TOKEN_PROGRAMS.has(fixture.account.owner)) write(fixture, true);
  }
  return out;
}

// A rent-exempt balance for an account of this many bytes, at the rate every cluster has had since genesis.
const rentExempt = (bytes: number) => (bytes + 128) * 6_960;
// Metaplex's Metadata account: its size, and the lengths it pads a name and a ticker to.
const METADATA_SIZE = 679;
const METADATA_NAME_LENGTH = 32;
const METADATA_SYMBOL_LENGTH = 10;

/**
 * The unlucky Quote Asset's mint and its Metaplex metadata, written to `dir`: a plain SPL Token mint with nothing minted
 * yet, whose mint authority is `authority` like the cases' (`mintLocalQuote`), and its freeze authority too, as a
 * stablecoin's or a stock's issuer keeps it, so a test can freeze an account of it.
 */
function unluckyQuoteFixtures(dir: string, authority: PublicKey, mint: PublicKey): Map<string, string> {
  const out = new Map<string, string>();
  const write = (name: string, address: PublicKey, owner: PublicKey, data: Buffer) => {
    const path = join(dir, `${name}_${address.toBase58()}.json`);
    const account = { lamports: rentExempt(data.length), data: [data.toString("base64"), "base64"], owner: owner.toBase58(), executable: false, rentEpoch: 0, space: data.length };
    writeFileSync(path, JSON.stringify({ pubkey: address.toBase58(), account }));
    out.set(address.toBase58(), path);
  };
  const mintData = Buffer.alloc(MINT_SIZE);
  MintLayout.encode({
    mintAuthorityOption: 1, mintAuthority: authority, supply: 0n, decimals: UNLUCKY_QUOTE_DECIMALS, isInitialized: true,
    freezeAuthorityOption: 1, freezeAuthority: authority,
  }, mintData);
  write("quote_mint", mint, TOKEN_PROGRAM_ID, mintData);
  // Key 4 (a Metadata account), the update authority and the mint, then the name and the ticker as borsh strings that
  // Metaplex pads with NULs; the rest of the account stays empty, which is all the Quote Registry reads of it.
  const metadata = Buffer.alloc(METADATA_SIZE);
  let offset = metadata.writeUInt8(4, 0);
  offset += authority.toBuffer().copy(metadata, offset);
  offset += mint.toBuffer().copy(metadata, offset);
  for (const [text, length] of [["Unlucky Quote", METADATA_NAME_LENGTH], ["UNLUCKY", METADATA_SYMBOL_LENGTH]] as const) {
    offset = metadata.writeUInt32LE(length, offset);
    metadata.write(text, offset, "utf8");
    offset += length;
  }
  write("metadata", metadataPda(mint), METADATA_PROGRAM, metadata);
  return out;
}

/** The quote mints cloned from mainnet into `fixtures/quotes`, the cases the tests pin. */
function caseQuoteMints(): PublicKey[] {
  return readdirSync(join(FIXTURES, "quotes"))
    .filter((f) => f.endsWith(".json"))
    .map((f) => readFixture(join(FIXTURES, "quotes", f)))
    .filter((f) => TOKEN_PROGRAMS.has(f.account.owner))
    .map((f) => new PublicKey(f.pubkey));
}

/**
 * Every quote mint on the local chain besides SOL: the set's mints (the cases cloned from mainnet into `fixtures/quotes`,
 * their Metaplex metadata accounts beside them, or mainnet's whole snapshot, which includes them) and the taxed one the
 * chain makes itself.
 */
export function localQuoteMints(set: QuoteSet = "cases"): PublicKey[] {
  const cases = caseQuoteMints();
  if (set === "cases") return [...cases, LOCAL_QUOTES.TAXQ];
  const seen = new Set(cases.map((m) => m.toBase58()));
  const rest = mainnetSnapshot().quotes.filter((q) => !seen.has(q.mint)).map((q) => new PublicKey(q.mint));
  return [...cases, ...rest, LOCAL_QUOTES.TAXQ];
}

/**
 * The quote mints the lookup table lists: all of them on the test chain; on the development chain the cases and the
 * deepest markets of the snapshot, as mainnet's table will list SOL and the busiest Quote Assets.
 */
function lookupQuoteMints(set: QuoteSet): PublicKey[] {
  if (set === "cases") return localQuoteMints(set);
  const cases = new Set(caseQuoteMints().map((m) => m.toBase58()));
  const { quotes, liquidityUsd } = mainnetSnapshot();
  const deepest = quotes
    .filter((q) => !cases.has(q.mint))
    .sort((a, b) => (liquidityUsd.get(b.mint) ?? -1) - (liquidityUsd.get(a.mint) ?? -1))
    .slice(0, LOOKUP_QUOTES_FROM_SNAPSHOT)
    .map((q) => new PublicKey(q.mint));
  return [...caseQuoteMints(), ...deepest, LOCAL_QUOTES.TAXQ];
}

/**
 * Makes the taxed quote mint if the chain doesn't have it yet: a Token-2022 mint whose issuer (the admin key) takes a 1%
 * fee on every transfer, with its name in the mint's own metadata, the admin as mint authority so `mintLocalQuote` works.
 */
async function ensureTaxedQuote(connection: Connection) {
  const { admin } = localnetKeys();
  const mint = TAXED_QUOTE_KEYPAIR;
  if (await connection.getAccountInfo(mint.publicKey, "confirmed")) return;
  const metadata = { mint: mint.publicKey, name: "Taxed Quote", symbol: "TAXQ", uri: "", additionalMetadata: [] as [string, string][] };
  const mintLen = getMintLen([ExtensionType.TransferFeeConfig, ExtensionType.MetadataPointer]);
  const metadataLen = TYPE_SIZE + LENGTH_SIZE + packTokenMetadata(metadata).length;
  const lamports = await connection.getMinimumBalanceForRentExemption(mintLen + metadataLen, "confirmed");
  await sendAndConfirmTransaction(
    connection,
    new Transaction().add(
      SystemProgram.createAccount({ fromPubkey: admin.publicKey, newAccountPubkey: mint.publicKey, space: mintLen, lamports, programId: TOKEN_2022_PROGRAM_ID }),
      createInitializeTransferFeeConfigInstruction(mint.publicKey, admin.publicKey, admin.publicKey, TAXED_QUOTE_FEE_BPS, BigInt("1000000000000000"), TOKEN_2022_PROGRAM_ID),
      createInitializeMetadataPointerInstruction(mint.publicKey, admin.publicKey, mint.publicKey, TOKEN_2022_PROGRAM_ID),
      createInitializeMint2Instruction(mint.publicKey, TAXED_QUOTE_DECIMALS, admin.publicKey, null, TOKEN_2022_PROGRAM_ID),
      createInitializeMetadataInstruction({
        programId: TOKEN_2022_PROGRAM_ID, metadata: mint.publicKey, updateAuthority: admin.publicKey, mint: mint.publicKey, mintAuthority: admin.publicKey,
        name: metadata.name, symbol: metadata.symbol, uri: metadata.uri,
      }),
    ),
    [admin, mint],
    { commitment: "confirmed" },
  );
}

export type Localnet = {
  rpcUrl: string;
  connection: Connection;
  /** The runtime the chain is really on: the one asked for, or Surfpool where the validator could not run a program (`startLocalnet`). */
  runtime: LocalnetRuntime;
  stop: () => Promise<void>;
};

/**
 * Every port a validator binds, derived from its RPC port so each chain gets its own block: RPC and its websocket,
 * the faucet, gossip, and the dynamic range for TPU and repair.
 */
function validatorPorts(rpcPort: number) {
  const dynamic = Array.from({ length: 30 }, (_, i) => rpcPort + 2001 + i);
  return {
    faucet: rpcPort + 1000,
    gossip: rpcPort + 2000,
    dynamicRange: `${rpcPort + 2001}-${rpcPort + 2030}`,
    tcp: [rpcPort, rpcPort + 1, rpcPort + 1000, rpcPort + 2000, ...dynamic],
    udp: [rpcPort + 2000, ...dynamic],
  };
}

const canBind = (port: number, kind: "tcp" | "udp") =>
  new Promise<boolean>((resolve) => {
    if (kind === "tcp") {
      const srv = createServer().once("error", () => resolve(false));
      srv.listen(port, "0.0.0.0", () => srv.close(() => resolve(true)));
    } else {
      const sock = createSocket("udp4").once("error", () => resolve(false));
      sock.bind(port, "0.0.0.0", () => sock.close(() => resolve(true)));
    }
  });

async function portsFree(rpcPort: number) {
  const ports = validatorPorts(rpcPort);
  for (const p of ports.tcp) if (!(await canBind(p, "tcp"))) return false;
  for (const p of ports.udp) if (!(await canBind(p, "udp"))) return false;
  return true;
}

/** Whether something on this machine already answers on a local port, whichever address it bound. */
const answering = (port: number) =>
  new Promise<boolean>((resolve) => {
    const socket = connect(port, "127.0.0.1");
    socket.once("connect", () => {
      socket.destroy();
      resolve(true);
    });
    socket.once("error", () => resolve(false));
  });

/** A free block of validator ports, so parallel checkouts and agents never share (or kill) each other's chain. */
async function freeRpcPort() {
  for (let attempt = 0; attempt < 50; attempt++) {
    const port = 20_000 + Math.floor(Math.random() * 400) * 50;
    if (await portsFree(port)) return port;
  }
  throw new Error("no free block of validator ports found between 20000 and 42000");
}

async function rpcIdentity(rpcUrl: string) {
  const res = await fetch(rpcUrl, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "getIdentity" }),
  });
  return ((await res.json()) as { result: { identity: string } }).result.identity;
}

/** Which runtime plays the local chain: `solana-test-validator` when installed, else Surfpool embedded in this process. */
export type LocalnetRuntime = "solana-test-validator" | "surfpool";

function hasTestValidator() {
  return (process.env.PATH ?? "").split(":").some((dir) => dir && existsSync(join(dir, "solana-test-validator")));
}

/** `LOCALNET_RUNTIME` picks the runtime; without it, the validator when it is on PATH, otherwise Surfpool. */
export function localnetRuntime(): LocalnetRuntime {
  const chosen = process.env.LOCALNET_RUNTIME;
  if (chosen === "surfpool" || chosen === "solana-test-validator") return chosen;
  if (chosen) throw new Error(`LOCALNET_RUNTIME must be "solana-test-validator" or "surfpool", not "${chosen}"`);
  return hasTestValidator() ? "solana-test-validator" : "surfpool";
}

/**
 * The account files the chain loads besides programs, by address: the fixtures as they are, and the ones written for
 * this chain into `generated` (the quote mints as patched, Meteora's badges, and for mainnet's set its hundreds of mints
 * and metadata accounts), which the validator loads as one directory.
 */
function accountFiles(dir: string, set: QuoteSet, unluckyQuote: boolean, meteora: MeteoraPrograms) {
  const { admin, operations } = localnetKeys();
  const generated = join(dir, "accounts");
  mkdirSync(generated, { recursive: true });
  const quoteMints = quoteMintFixtures(generated, admin.publicKey, set);
  const unlucky = unluckyQuote ? unluckyQuoteMint(operations.publicKey) : null;
  if (unlucky) for (const [address, path] of unluckyQuoteFixtures(generated, admin.publicKey, unlucky)) quoteMints.set(address, path);
  const files = new Map<string, string>();
  for (const f of readdirSync(join(FIXTURES, "quotes"))) {
    const address = f.replace(/\.json$/, "");
    if (f.endsWith(".json") && !quoteMints.has(address)) files.set(address, join(FIXTURES, "quotes", f));
  }
  for (const [address, path] of quoteMints) files.set(address, path);
  // What Meteora's programs need beside themselves: DAMM v2's migration config and DBC's pool authority with its SOL.
  for (const [address, path] of meteora.accounts) files.set(address, path);
  // Meteora's token badge for every stock token of the chain, as its operator made them on mainnet (`./meteora`).
  for (const [address, path] of tokenBadgeFixtures(generated, quoteMints)) files.set(address, path);
  return { files, generated };
}

export type LocalnetOptions = {
  rpcPort?: number;
  quotes?: QuoteSet;
  /**
   * Adds the unlucky Quote Asset (`unluckyQuoteMint`, of this checkout's operations wallet) to the chain: its mint and its
   * metadata. Off unless asked for: the backend suite asks.
   */
  unluckyQuote?: boolean;
  /** Where Meteora's programs come from and where they are kept (`./meteora`); devnet and the ignored cache unless a test says otherwise. */
  meteora?: MeteoraSource;
  /**
   * Only a test names these, to lose a port on purpose (stoker-meteora #61): `start` is handed Surfpool's own start
   * and is called once for every try (`retryPortTaken`), and `log` takes the line each new try says, which goes to
   * the console otherwise.
   */
  surfpool?: { start?: <T>(start: () => T) => T; log?: (line: string) => void };
};

/**
 * Starts a fresh local chain with Metaplex's program and the quote mints from fixtures and Meteora's devnet programs
 * from the cache (`./meteora`, fetched from devnet when the cache is cold or devnet's were redeployed): a
 * `solana-test-validator` when one is installed, otherwise Surfpool embedded in this process (see `localnetRuntime`).
 * Without an `rpcPort` the chain takes free ports; with one, on either runtime, it answers there and refuses to start
 * if anything already holds the port (`pnpm localnet` always names one). The chain quotes the six cases unless
 * `quotes` asks for mainnet's set.
 */
export async function startLocalnet(opts: LocalnetOptions = {}): Promise<Localnet> {
  const set = opts.quotes ?? "cases";
  const unluckyQuote = opts.unluckyQuote ?? false;
  const runtime = localnetRuntime();
  const meteora = await meteoraPrograms(opts.meteora);
  if (runtime === "surfpool") return startSurfpool(set, meteora, { ...opts, unluckyQuote });
  try {
    return await startTestValidator(set, meteora, { ...opts, unluckyQuote });
  } catch (e) {
    // Devnet's programs move ahead of an installed validator (#82: DAMM v2 redeployed as SBPF v3, which Agave 2.2's
    // validator loads and then refuses to run). A chain that cannot run a program is no chain for this code, so where
    // the validator was only the default it gives way to Surfpool, which is pinned with the repository and runs them;
    // where it was asked for by name the start fails with the reason.
    if (!(e instanceof ProgramsNotRun)) throw e;
    if (process.env.LOCALNET_RUNTIME === "solana-test-validator")
      throw new ProgramsNotRun(`${e.message}: install a newer Agave, or leave LOCALNET_RUNTIME unset (or name surfpool) to run the chain on Surfpool`, { cause: e });
    (opts.meteora?.log ?? console.log)(`local chain: ${e.message}; starting on Surfpool instead (a newer Agave brings the validator back)`);
    return startSurfpool(set, meteora, { ...opts, unluckyQuote });
  }
}

/** The validator on the PATH started, and does not run some of Meteora's programs as devnet now deploys them. */
export class ProgramsNotRun extends Error {}

/**
 * The Meteora programs a chain loaded and will not run: each is sent one empty instruction in a simulation, which a
 * program that runs refuses in its own words and one the runtime cannot run fails before a line of it executes
 * ("Program is not deployed", `UnsupportedProgramId`). A program is asked twice, a second apart, before it is named,
 * since a chain a moment old can answer the same of a program it is still making visible.
 */
async function programsNotRun(connection: Connection, payer: PublicKey, meteora: MeteoraPrograms): Promise<string[]> {
  const refused = async (programId: string) => {
    const message = new TransactionMessage({
      payerKey: payer, recentBlockhash: PublicKey.default.toBase58(), instructions: [new TransactionInstruction({ programId: new PublicKey(programId), keys: [], data: Buffer.alloc(0) })],
    }).compileToV0Message();
    const { value } = await connection.simulateTransaction(new VersionedTransaction(message), { sigVerify: false, replaceRecentBlockhash: true, commitment: "confirmed" });
    return JSON.stringify(value.err ?? "").includes("UnsupportedProgramId") || (value.logs ?? []).some((line) => line.includes("Program is not deployed"));
  };
  const names: string[] = [];
  for (const program of meteora.programs) {
    if (!(await refused(program.programId))) continue;
    await new Promise((r) => setTimeout(r, 1_000));
    if (await refused(program.programId)) names.push(program.name);
  }
  return names;
}

/** Every program the chain runs, by address: Metaplex's from the fixtures, Meteora's from the cache. */
function programFiles(meteora: MeteoraPrograms): Map<string, string> {
  const files = new Map<string, string>();
  for (const f of readdirSync(join(FIXTURES, "programs"))) files.set(f.replace(/\.so$/, ""), join(FIXTURES, "programs", f));
  for (const p of meteora.programs) files.set(p.programId, p.soPath);
  return files;
}

/**
 * How often Surfpool's start is tried when it loses a port, and the pause between two tries (stoker-meteora #61).
 * Five tries and 200 ms are an agent's figures: every try draws two new ports, so a second loss is as rare as the first.
 */
export const SURFPOOL_START_TRIES = 5;
export const SURFPOOL_START_PAUSE_MS = 200;

/** Whether a start failed because a port it wanted was already bound: "Address already in use", on any server and any OS. */
const portTaken = (e: unknown) => /Address already in use|AddrInUse/.test(e instanceof Error ? e.message : String(e));

/**
 * Runs `start`, and runs it again after a pause when it fails with "Address already in use", `SURFPOOL_START_TRIES`
 * times in all; after that the first error is thrown as it came. Any other failure is thrown at once.
 *
 * It is for Surfpool's own start, which takes its two ports by asking the system for a free one, letting it go and
 * binding it later (`get_free_port` in its SDK): now and then something else on the machine, an outgoing connection
 * of the stack's included, has the port by then, and the start aborts with `Failed to start WebSocket RPC server:
 * ... "Address already in use"` (once in seven runs of one test in CI on 2026-12-10). Surfpool takes no port from its
 * caller, so the remedy is another start, which draws two new ports; a start that failed has closed what it opened.
 * The stack starts its API through it too (`startApi`), whose runtime binds a port the stack found free a moment before.
 * A port lost earlier, before Surfpool's own check of it, is out of this function's reach: Surfpool prints `Error: RPC
 * port N is already in use` and its start never returns (stoker-meteora #68).
 */
export async function retryPortTaken<T>(
  start: () => T | Promise<T>, log: (line: string) => void = (line) => console.warn(line), what = "local chain: Surfpool",
): Promise<T> {
  let first: unknown;
  for (let attempt = 1; ; attempt++) {
    try {
      return await start();
    } catch (e) {
      if (!portTaken(e)) throw e;
      first ??= e;
      if (attempt >= SURFPOOL_START_TRIES) throw first;
      log(`${what} lost a port before it bound it (Address already in use), try ${attempt} of ${SURFPOOL_START_TRIES}; starting it again`);
      await new Promise((r) => setTimeout(r, SURFPOOL_START_PAUSE_MS));
    }
  }
}

/**
 * Surfpool runs the same programs and accounts in-process, for machines without the Solana tool suite (CI, cloud
 * agents). It produces a block every 400 ms, so slots finalize about 13 s after they are confirmed, as on the validator.
 * Surfpool picks its own ports, and web3.js expects the websocket one port above the RPC, so the chain is reached
 * through two forwarded ports that sit side by side: a free pair, or `rpcPort` and the one above it when a port was
 * asked for, which is refused before anything starts when either is taken (until stoker-meteora #34 any chosen port
 * was refused, so `pnpm localnet`, which always names one, could not run here). Surfpool's own start is tried again
 * when it loses one of its ports (`retryPortTaken`).
 */
async function startSurfpool(
  set: QuoteSet, meteora: MeteoraPrograms, opts: { rpcPort?: number; unluckyQuote: boolean; surfpool?: LocalnetOptions["surfpool"] },
): Promise<Localnet> {
  const { unluckyQuote } = opts;
  if (opts.rpcPort !== undefined) {
    for (const port of [opts.rpcPort, opts.rpcPort + 1]) {
      if (!(await canBind(port, "tcp")) || (await answering(port)))
        throw new Error(`port ${opts.rpcPort} or the websocket port above it is in use; is another local chain running there?`);
    }
  }
  const { Surfnet } = await import("@solana/surfpool");
  const start = () => Surfnet.startWithConfig({ offline: true, blockProductionMode: "clock", slotTimeMs: 400 });
  const surfnet = await retryPortTaken(() => (opts.surfpool?.start ? opts.surfpool.start(start) : start()), opts.surfpool?.log);
  // Keyed by Surfpool's own port, so two chains started side by side never write over each other's account files.
  const dir = join(ROOT, ".ledger", `surfpool-${new URL(surfnet.rpcUrl).port}`);
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
  const forwards: Server[] = [];
  const stop = async () => {
    for (const f of forwards) await new Promise<void>((resolve) => f.close(() => resolve()));
    surfnet.stop();
    rmSync(dir, { recursive: true, force: true });
  };
  try {
    for (const [programId, soPath] of programFiles(meteora)) surfnet.deploy({ programId, soPath });
    for (const [address, path] of accountFiles(dir, set, unluckyQuote, meteora).files) {
      const fixture = JSON.parse(readFileSync(path, "utf8")) as AccountFixture & { account: { lamports: number } };
      surfnet.setAccount(address, fixture.account.lamports, Uint8Array.from(Buffer.from(fixture.account.data[0], "base64")), fixture.account.owner);
    }
    const rpcPort = opts.rpcPort ?? (await freeRpcPort());
    forwards.push(await forwardPort(rpcPort, Number(new URL(surfnet.rpcUrl).port)));
    forwards.push(await forwardPort(rpcPort + 1, Number(new URL(surfnet.wsUrl).port)));
    const rpcUrl = `http://127.0.0.1:${rpcPort}`;
    const connection = new Connection(rpcUrl, "confirmed");
    const deadline = Date.now() + 30_000;
    while ((await connection.getSlot().catch(() => 0)) < 1) {
      if (Date.now() > deadline) throw new Error("Surfpool did not start producing blocks within 30 s");
      await new Promise((r) => setTimeout(r, 100));
    }
    return { rpcUrl, connection, runtime: "surfpool", stop };
  } catch (e) {
    await stop();
    throw e;
  }
}

/** A TCP forward from `port` to `target` on localhost. */
function forwardPort(port: number, target: number) {
  return new Promise<Server>((resolve, reject) => {
    const server = createServer((client) => {
      const upstream = connect(target, "127.0.0.1");
      client.pipe(upstream).pipe(client);
      const drop = () => {
        client.destroy();
        upstream.destroy();
      };
      client.on("error", drop);
      upstream.on("error", drop);
    });
    server.once("error", reject);
    server.listen(port, "127.0.0.1", () => resolve(server));
  });
}

async function startTestValidator(set: QuoteSet, meteora: MeteoraPrograms, opts: { rpcPort?: number; unluckyQuote: boolean }): Promise<Localnet> {
  const rpcPort = opts.rpcPort ?? (await freeRpcPort());
  if (opts.rpcPort !== undefined && !(await portsFree(rpcPort)))
    throw new Error(`port ${rpcPort} or one of the validator ports derived from it is in use; is another local chain running there?`);
  const ports = validatorPorts(rpcPort);
  const dir = join(ROOT, ".ledger", String(rpcPort));
  rmSync(dir, { recursive: true, force: true });
  const ledger = join(dir, "ledger");
  mkdirSync(ledger, { recursive: true });
  const args = [
    "--reset", "--quiet", "--ledger", ledger,
    "--rpc-port", String(rpcPort), "--faucet-port", String(ports.faucet),
    "--gossip-port", String(ports.gossip), "--dynamic-port-range", ports.dynamicRange,
  ];
  for (const [programId, soPath] of programFiles(meteora)) args.push("--bpf-program", programId, soPath);
  // The fixtures one by one, the generated files (hundreds for mainnet's set) as the directory they were written to.
  const { files, generated } = accountFiles(dir, set, opts.unluckyQuote, meteora);
  for (const [address, path] of files) if (!path.startsWith(generated)) args.push("--account", address, path);
  args.push("--account-dir", generated);

  const proc: ChildProcess = spawn("solana-test-validator", args, { stdio: ["ignore", "pipe", "pipe"] });
  let stderr = "";
  proc.stdout?.on("data", (d) => (stderr += d));
  proc.stderr?.on("data", (d) => (stderr += d));
  const rpcUrl = `http://127.0.0.1:${rpcPort}`;
  const connection = new Connection(rpcUrl, "confirmed");
  const deadline = Date.now() + 60_000;
  const identityFile = join(ledger, "validator-keypair.json");
  for (;;) {
    if (proc.exitCode !== null) throw new Error(`solana-test-validator exited: ${stderr}`);
    try {
      // Ready only when the chain answering is this validator, not another one that grabbed the port first.
      if (existsSync(identityFile) && (await connection.getSlot()) > 0) {
        const own = Keypair.fromSecretKey(Uint8Array.from(JSON.parse(readFileSync(identityFile, "utf8")))).publicKey.toBase58();
        const answering = await rpcIdentity(rpcUrl);
        if (answering !== own) {
          proc.kill("SIGKILL");
          throw new Error(`another validator (${answering}) is answering on ${rpcUrl}`);
        }
        break;
      }
    } catch (e) {
      if ((e as Error).message.startsWith("another validator")) throw e;
      // not up yet
    }
    if (Date.now() > deadline) {
      proc.kill("SIGKILL");
      throw new Error(`solana-test-validator did not start within 60 s: ${stderr}`);
    }
    await new Promise((r) => setTimeout(r, 250));
  }
  const stop = async () => {
    await new Promise<void>((resolve) => {
      if (proc.exitCode !== null) return resolve();
      proc.once("exit", () => resolve());
      proc.kill("SIGTERM");
    });
    // A chain on picked ports is throwaway; one on a chosen port keeps its ledger for inspection.
    if (opts.rpcPort === undefined) rmSync(dir, { recursive: true, force: true });
  };
  // The validator loads any program file it is given and says nothing of one it cannot run until something calls it.
  const identity = Keypair.fromSecretKey(Uint8Array.from(JSON.parse(readFileSync(identityFile, "utf8")))).publicKey;
  const unrun = await programsNotRun(connection, identity, meteora);
  if (unrun.length > 0) {
    await stop();
    throw new ProgramsNotRun(`the solana-test-validator on the PATH does not run ${unrun.join(" and ")} as ${METEORA_CLUSTER.name} now deploys ${unrun.length === 1 ? "it" : "them"}`);
  }
  return { rpcUrl, connection, runtime: "solana-test-validator", stop };
}

export async function send(connection: Connection, ixs: TransactionInstruction[], signers: Keypair[]) {
  return sendAndConfirmTransaction(connection, new Transaction().add(...ixs), signers, { commitment: "confirmed" });
}

export async function airdrop(connection: Connection, to: PublicKey, sol: number) {
  const signature = await connection.requestAirdrop(to, sol * LAMPORTS_PER_SOL);
  const latest = await connection.getLatestBlockhash("confirmed");
  await connection.confirmTransaction({ signature, ...latest }, "confirmed");
}

/**
 * Gives `owner` `amount` raw units of a cloned quote mint, opening their token account if needed. Only works on the local
 * chain, where the admin key holds every cloned quote mint's mint authority.
 */
export async function mintLocalQuote(connection: Connection, mint: PublicKey, owner: PublicKey, amount: bigint) {
  const { admin } = localnetKeys();
  const tokenProgram = (await connection.getAccountInfo(mint))?.owner;
  if (!tokenProgram || !TOKEN_PROGRAMS.has(tokenProgram.toBase58())) throw new Error(`${mint.toBase58()} is not a mint on this chain`);
  const account = getAssociatedTokenAddressSync(mint, owner, true, tokenProgram);
  await send(connection, [
    createAssociatedTokenAccountIdempotentInstruction(admin.publicKey, account, owner, mint, tokenProgram),
    createMintToInstruction(mint, account, admin.publicKey, amount, [], tokenProgram),
  ], [admin]);
  return account;
}

/**
 * Makes the chain ready for the platform: SOL for its wallets, the taxed quote mint, and the Platform Lookup Table. There
 * is no account of the platform's to create at the venue (ADR 0031): a launch config is made by the API, from the
 * operations wallet, when a launch first asks for it. Idempotent: what exists is left as it is.
 */
export async function bootstrapPlatform(connection: Connection, rpcUrl: string, graduationTargetLamports: BN, opts: { quotes?: QuoteSet } = {}): Promise<LocalnetState> {
  const set = opts.quotes ?? "cases";
  const { admin, operations, keeper } = localnetKeys();
  if (!(await connection.getAccountInfo(LOCAL_QUOTES.TAXQ, "confirmed"))) {
    await airdrop(connection, admin.publicKey, 100);
    await airdrop(connection, operations.publicKey, 10);
    // Each Graduation costs its sender about 0.025 SOL of rent and fees.
    await airdrop(connection, keeper.publicKey, 100);
    await ensureTaxedQuote(connection);
  }
  const lookupTable = await ensureLookupTable(connection, operations, platformLookupAddresses(lookupQuoteMints(set)));
  return {
    rpcUrl,
    lookupTable: lookupTable.toBase58(),
    operationsWallet: operations.publicKey.toBase58(),
    graduationTargetLamports: graduationTargetLamports.toString(),
    quotes: set,
    quoteMints: localQuoteMints(set).length + 1,
  };
}

/** The next transaction a sold-out curve waits for, and the keys that sign it beside the payer. */
export type GraduationTransaction = { step: "locker" | "migration"; instructions: TransactionInstruction[]; signers: Keypair[]; coin: PublicKey; pool: PublicKey };

/**
 * What any wallet may send next for a sold-out curve (ADR 0031), paid for by `payer`: a Creator Lock's coins into their
 * escrow first where the coin has a lock, then the curve into its DAMM v2 pool. Null when nothing is waiting: the curve
 * has not sold out, or has graduated.
 */
export async function graduationTransaction(connection: Connection, curve: PublicKey, payer: PublicKey): Promise<GraduationTransaction | null> {
  const read = async (address: PublicKey) => {
    const account = await connection.getAccountInfo(address, "confirmed");
    if (!account) throw new Error(`no account at ${address.toBase58()}`);
    return account;
  };
  const sold = decodeCurve((await read(curve)).data);
  const step = graduationStep(sold);
  if (step === "selling" || step === "done") return null;
  const { poolState } = sold;
  const config = decodeCurveConfig((await read(poolState.config)).data);
  const keys: CurveKeys = {
    pool: curve, config: poolState.config, baseMint: poolState.baseMint, quoteMint: config.quoteMint,
    baseTokenProgram: (await read(poolState.baseMint)).owner, quoteTokenProgram: (await read(config.quoteMint)).owner,
  };
  const about = { coin: keys.baseMint, pool: meteoraPdas.damm.pool(keys.baseMint, keys.quoteMint) };
  if (step === "locker") return { step, instructions: createLockerInstructions(keys, { creator: poolState.creator, payer }), signers: [], ...about };
  const [first, second] = [Keypair.generate(), Keypair.generate()];
  return {
    step,
    instructions: [
      ComputeBudgetProgram.setComputeUnitLimit({ units: GRADUATION_COMPUTE_UNITS }),
      graduationIx(keys, { payer, firstPositionNft: first.publicKey, secondPositionNft: second.publicKey }),
    ],
    signers: [first, second],
    ...about,
  };
}

/**
 * Plays somebody else's keeper for one sold-out curve, with every transaction it still waits for. Returns the
 * Graduation's signature and the pool. The API's own keeper is its graduation watch; this one is for a test that needs
 * a coin graduated with nothing of the API's run, or by a wallet that is not ours.
 */
export async function migrateCurve(connection: Connection, curve: PublicKey) {
  const { keeper } = localnetKeys();
  for (;;) {
    const next = await graduationTransaction(connection, curve, keeper.publicKey);
    if (!next) throw new Error(`the curve ${curve.toBase58()} waits for no Graduation`);
    const signature = await send(connection, next.instructions, [keeper, ...next.signers]);
    if (next.step === "migration") return { signature, pool: next.pool };
  }
}

// Address lookup table layout: type (u32), deactivation slot, last extended slot, start index (u8), then the authority
// as an option (u8 tag and 32 bytes).
const LOOKUP_TABLE_AUTHORITY_OFFSET = 4 + 8 + 8 + 1 + 1;

const LOOKUP_EXTEND_BATCH = 20;

/**
 * The Platform Lookup Table, owned by the operations wallet (ADR 0004), holding at least `addresses`: the one this
 * wallet already owns, extended with anything missing, or a new one. Returns once every address is usable, which the
 * validator allows once the last extension is rooted.
 */
export async function ensureLookupTable(connection: Connection, authority: Keypair, addresses: PublicKey[]): Promise<PublicKey> {
  const owned = await connection.getProgramAccounts(AddressLookupTableProgram.programId, {
    commitment: "confirmed",
    filters: [{ memcmp: { offset: LOOKUP_TABLE_AUTHORITY_OFFSET, bytes: authority.publicKey.toBase58() } }],
  });
  let table = owned[0]?.pubkey;
  if (!table) {
    const [create, address] = AddressLookupTableProgram.createLookupTable({
      authority: authority.publicKey,
      payer: authority.publicKey,
      recentSlot: await connection.getSlot("finalized"),
    });
    await send(connection, [create], [authority]);
    table = address;
  }
  const current = (await connection.getAddressLookupTable(table, { commitment: "confirmed" })).value;
  const have = new Set(current?.state.addresses.map((a) => a.toBase58()));
  const missing = addresses.filter((a) => !have.has(a.toBase58()));
  for (let i = 0; i < missing.length; i += LOOKUP_EXTEND_BATCH) {
    await send(connection, [
      AddressLookupTableProgram.extendLookupTable({
        authority: authority.publicKey, payer: authority.publicKey, lookupTable: table, addresses: missing.slice(i, i + LOOKUP_EXTEND_BATCH),
      }),
    ], [authority]);
  }
  const extended = (await connection.getAddressLookupTable(table, { commitment: "confirmed" })).value!;
  while ((await connection.getSlot("finalized")) <= Number(extended.state.lastExtendedSlot)) await new Promise((r) => setTimeout(r, 250));
  return table;
}
