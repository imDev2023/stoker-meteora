// This repository is a copy of imDev2023/stoker, whose Workers, domains, databases and buckets are live.
//
// Its wrangler files arrived naming them, so one `wrangler deploy --env devnet` from this folder would have replaced
// stoker's devnet rehearsal, and `--env production` its mainnet API. This check fails the lint when a wrangler file
// here names a Worker, a route, a Hyperdrive, a bucket or a URL of stoker's, so the rule in CLAUDE.md ("nothing here
// is deployed over stoker's") does not rest on a session remembering it. An environment of this project is named
// `stoker-meteora-...` and has no custom domain until the owner names one.
/* global console, process */
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const FILES = ["apps/api/wrangler.jsonc", "apps/web/wrangler.jsonc"];

const STOKER_WORKERS = new Set(["stoker-api", "stoker-api-devnet", "stoker-web", "stoker-web-devnet"]);
// Stoker's two Hyperdrives (its devnet database and Supabase `stoker-mainnet`) and its two buckets.
const STOKER_HYPERDRIVES = new Set(["2efc4f50e7fc42c5aba3d523b1d5e096", "01fb2d350e084d64b496759343705c51"]);
const STOKER_BUCKETS = new Set(["stoker-metadata", "stoker-metadata-devnet"]);
const STOKER_DOMAIN = /(^|[./@])stoker\.markets\b/;
const OWN_PREFIX = "stoker-meteora-";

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
      if (typeof value === "string" && STOKER_DOMAIN.test(value)) say(`${key} names stoker's domain (${value})`);
    }
  }
}

if (problems.length > 0) {
  for (const p of problems) console.error(`Deploy targets: ${p}`);
  console.error("Deploy targets: this copy deploys to Workers, databases and buckets of its own, never stoker's (CLAUDE.md, Hard rules).");
  process.exit(1);
}
console.log(`Deploy targets: ${FILES.length} wrangler files, none names a Worker, route, database or bucket of stoker's.`);
