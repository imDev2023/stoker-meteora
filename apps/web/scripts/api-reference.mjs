// The site's /api page lists the operator's endpoints "so what the operator can do is public", and that list is
// written by hand in src/app/(terminal)/api/reference.tsx. This check holds it to the API: every route the API serves
// under /v1/operator, every job it runs by hand and every kind of alert it raises must be named in the reference, and
// the reference must name no operator endpoint the API does not serve. Until 2026-12-10 nothing compared them, and the
// page had fallen six endpoints and six jobs behind and described four of the eight alert kinds.
//
// It reads the API's and the contract's source as text, never as modules: apps/web stays a pure client (ADR 0003).
// Run: node apps/web/scripts/api-reference.mjs
/* global console, process */
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");
const API_SRC = join(root, "apps/api/src");
const REFERENCE = join(root, "apps/web/src/app/(terminal)/api/reference.tsx");
const CONTRACT = join(root, "packages/contract/src/index.ts");

function fail(message) {
  console.error(`api-reference.mjs: ${message}`);
  process.exit(1);
}

/** Every TypeScript file under a folder. */
function sources(dir) {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
    e.isDirectory() ? sources(join(dir, e.name)) : e.name.endsWith(".ts") ? [join(dir, e.name)] : [],
  );
}

// What the API serves under /v1/operator: the routes written on the app itself, and those of every router it mounts there.
const files = sources(API_SRC).map((f) => readFileSync(f, "utf8"));
const index = readFileSync(join(API_SRC, "index.ts"), "utf8");
const mounted = [...index.matchAll(/app\.route\(\s*"\/v1\/operator",\s*(\w+)\s*\)/g)].map((m) => m[1]);
if (!mounted.length) fail("apps/api/src/index.ts mounts no router at /v1/operator any more: this check no longer understands how the API declares its routes");

const served = new Set();
for (const text of files) {
  for (const m of text.matchAll(/\bapp\.(get|post|put|delete|patch)\(\s*"\/v1\/operator(\/[^"]*)"/g)) served.add(`${m[1].toUpperCase()} /operator${m[2]}`);
  for (const m of text.matchAll(/\b(\w+)\.(get|post|put|delete|patch)\(\s*"(\/[^"]*)"/g)) {
    if (mounted.includes(m[1])) served.add(`${m[2].toUpperCase()} /operator${m[3]}`);
  }
}
for (const router of mounted) {
  if (!files.some((text) => new RegExp(`\\b${router}\\.(get|post|put|delete|patch)\\(`).test(text))) fail(`the router ${router} is mounted at /v1/operator, but none of its routes was found`);
}

// A job run by hand is one route a job; the reference writes them as one row that names each job.
const JOB_ROUTE = /^POST \/operator\/jobs\/([\w-]+)$/;
const jobs = [...served].flatMap((r) => r.match(JOB_ROUTE)?.[1] ?? []);
const endpoints = [...served].filter((r) => !JOB_ROUTE.test(r));
if (!jobs.length || endpoints.length < 10) fail(`found ${jobs.length} manual jobs and ${endpoints.length} other operator routes in apps/api/src, too few to be the whole API`);

const kinds = readFileSync(CONTRACT, "utf8").match(/export const OperatorAlert = z\.object\(\{[\s\S]*?kind: z\.enum\(\[([^\]]+)\]\)/)?.[1];
if (!kinds) fail("packages/contract/src/index.ts no longer declares OperatorAlert's kind as a z.enum([...]) of literals");
const alertKinds = [...kinds.matchAll(/"(\w+)"/g)].map((m) => m[1]);

// What the reference names: its operator section runs from its id to the end of the sections.
const reference = readFileSync(REFERENCE, "utf8");
const start = reference.indexOf('id: "operator"');
if (start < 0) fail('reference.tsx has no section with id: "operator"');
const section = reference.slice(start);
/** An endpoint as the reference writes it, less a query string it shows (`GET /operator/jobs?job=`). */
const named = new Set([...section.matchAll(/"((?:GET|POST|PUT|DELETE|PATCH) \/operator\/[^"]*)"/g)].map((m) => m[1].replace(/\?.*$/, "")));
const inCode = (word) => section.includes(`<C>${word}</C>`);

const problems = [];
for (const e of endpoints.sort()) if (!named.has(e)) problems.push(`the API serves ${e.replace("/operator", "/v1/operator")}, and the reference has no row for it`);
if (!named.has("POST /operator/jobs/:job")) problems.push("the reference has no POST /operator/jobs/:job row");
for (const j of jobs.sort()) if (!inCode(j)) problems.push(`the API runs the job ${j} by hand (POST /v1/operator/jobs/${j}), and the reference does not name it`);
for (const k of alertKinds) if (!inCode(k)) problems.push(`the API raises the alert kind ${k}, and the reference does not name it`);
for (const n of [...named].sort()) {
  if (n !== "POST /operator/jobs/:job" && !endpoints.includes(n)) problems.push(`the reference lists ${n}, which the API does not serve`);
}

if (problems.length) {
  console.error(`The operator section of the /api reference does not match the API:\n${problems.map((p) => `  ${p}`).join("\n")}`);
  console.error("Edit the section with id \"operator\" in apps/web/src/app/(terminal)/api/reference.tsx.");
  process.exit(1);
}
console.log(`api reference: ${endpoints.length} operator endpoints, ${jobs.length} manual jobs and ${alertKinds.length} alert kinds are all named.`);
