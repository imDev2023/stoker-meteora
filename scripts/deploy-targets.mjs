// This repository is a copy of imDev2023/stoker, whose Workers, domains, databases and buckets are live.
//
// Its wrangler files arrived naming them, so one `wrangler deploy --env devnet` from this folder would have replaced
// stoker's devnet rehearsal, and `--env production` its mainnet API. This check fails the lint when a wrangler file
// here names a Worker, a route, a Hyperdrive, a bucket or a URL of stoker's, so the rule in CLAUDE.md ("nothing here
// is deployed over stoker's") does not rest on a session remembering it. An environment of this project is named
// `stoker-meteora-...` and has no custom domain until the owner names one.
//
// It also fails when a variable names a contract of stoker's EVM rehearsal (#34). The copy's devnet environment carried
// testnet 46630's `EVM_DEPLOYMENTS` block: nothing is deployed over anything by reading a chain, but a Worker of this
// project given the RPC secret would have indexed stoker's contracts as its own, and with the key secrets run a Keeper
// against them. A deployment of this project's own has other addresses and passes.
//
// `--root <dir>` checks the wrangler files of another folder (the backend suite uses it).
/* global console, process */
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const rootArg = process.argv.indexOf("--root");
const root = rootArg === -1 ? resolve(dirname(fileURLToPath(import.meta.url)), "..") : resolve(process.argv[rootArg + 1]);
const FILES = ["apps/api/wrangler.jsonc", "apps/web/wrangler.jsonc"];

const STOKER_WORKERS = new Set(["stoker-api", "stoker-api-devnet", "stoker-web", "stoker-web-devnet"]);
// Stoker's two Hyperdrives (its devnet database and Supabase `stoker-mainnet`) and its two buckets.
const STOKER_HYPERDRIVES = new Set(["2efc4f50e7fc42c5aba3d523b1d5e096", "01fb2d350e084d64b496759343705c51"]);
const STOKER_BUCKETS = new Set(["stoker-metadata", "stoker-metadata-devnet"]);
const STOKER_DOMAIN = /(^|[./@])stoker\.markets\b/;
const OWN_PREFIX = "stoker-meteora-";
// The nine contracts of stoker's rehearsal on Robinhood Chain's testnet (46630), deployed 2026-11-28, as this copy's
// packages/evm/deployments/46630.json records them. Written out, not read from that file: the record is rewritten by a
// deployment (contracts/script/deploy.sh), and this project's own on the same testnet must not be taken for stoker's.
// Stoker has no other EVM deployment (its mainnet one is still owed); when it has, its addresses join this list.
const STOKER_EVM_CONTRACTS = {
  factory: "0x4376741dC70084Bc9c22936C73fE8c44c0136C2f",
  hook: "0x57E6071f6646d617E2e2B29BdBd5d78b284d2AEc",
  registry: "0x5336a1De559AD7e7A16730BCC2624265c5eB1043",
  keys: "0x878Af4E1FB407Dc96CeF4E194FDbe4B08B96FBc0",
  taxVault: "0x652C63cAAAE8D39dd2B8463864C82Bd55fd52607",
  distributor: "0x309289C333dDFcCF27584D9cc08AA29fA63e0062",
  holdersDestination: "0xd8CC5fCf525b2b33082C9F6a9B5DA578986A9a99",
  burnDestination: "0x937e7A966A1200368eaCB562d05f6588c156E037",
  liquidityDestination: "0xf7B3016619353bF59E532eDcAacA16ed4D512760",
};

const problems = [];
for (const file of FILES) {
  // The wrangler files hold whole-line comments only, so those lines are dropped before each is read as JSON.
  const text = readFileSync(resolve(root, file), "utf8");
  const config = JSON.parse(text.split("\n").filter((line) => !line.trim().startsWith("//")).join("\n"));
  const blocks = [["(top level)", config], ...Object.entries(config.env ?? {})];
  for (const [name, block] of blocks) {
    const say = (what) => problems.push(`${file}, ${name}: ${what}`);
    if (STOKER_WORKERS.has(block.name)) say(`the Worker "${block.name}" is stoker's`);
    if (name !== "(top level)" && !String(block.name ?? "").startsWith(OWN_PREFIX)) {
      say(`an environment's Worker is named ${OWN_PREFIX}..., and this one is "${block.name}"`);
    }
    for (const route of block.routes ?? []) {
      const pattern = typeof route === "string" ? route : route.pattern;
      if (STOKER_DOMAIN.test(pattern ?? "")) say(`the route ${pattern} is stoker's domain`);
    }
    for (const h of block.hyperdrive ?? []) {
      if (STOKER_HYPERDRIVES.has(h.id)) say(`the Hyperdrive ${h.id} is one of stoker's databases`);
    }
    for (const b of block.r2_buckets ?? []) {
      if (STOKER_BUCKETS.has(b.bucket_name)) say(`the bucket ${b.bucket_name} is stoker's`);
    }
    for (const [key, value] of Object.entries(block.vars ?? {})) {
      if (typeof value !== "string") continue;
      if (STOKER_DOMAIN.test(value)) say(`${key} names stoker's domain (${value})`);
      // An address is the same contract in any letter case.
      for (const [contract, address] of Object.entries(STOKER_EVM_CONTRACTS)) {
        if (value.toLowerCase().includes(address.toLowerCase())) say(`${key} names stoker's ${contract} on testnet 46630 (${address})`);
      }
    }
  }
}

if (problems.length > 0) {
  for (const p of problems) console.error(`Deploy targets: ${p}`);
  console.error("Deploy targets: this copy deploys to Workers, databases and buckets of its own, never stoker's (CLAUDE.md, Hard rules).");
  process.exit(1);
}
console.log(`Deploy targets: ${FILES.length} wrangler files, none names a Worker, route, database, bucket or EVM deployment of stoker's.`);
