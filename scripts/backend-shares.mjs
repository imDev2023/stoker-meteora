// The backend suite's shares are the whole suite, each file once (issue #35; the record is docs/features/ci.md).
//
// CI runs `pnpm test:backend` as several `share` jobs at once (tests/backend/shares.ts deals the files out). This
// check asks vitest itself which files the whole suite runs and which files each share runs, and fails the lint when
// a file is in no share, a file is in two, a share runs a file the suite does not, or a share is empty. It goes
// through vitest so that it proves what CI will really run: a change to the config's `include`, or a test file under
// a name the dealer does not look for, fails here and not as a test that silently never ran.
//
//   node scripts/backend-shares.mjs                   the check (part of `pnpm lint`)
//   node scripts/backend-shares.mjs show              each share's files, with the time each took on a runner
//   node scripts/backend-shares.mjs summary <report>  one run's report as a Markdown table (CI's job summary)
//   node scripts/backend-shares.mjs record <folder>   write the times of a run's reports into shares.json
//
// The reports are what `BACKEND_REPORT=<file>` writes (tests/backend/times.ts); CI keeps one for each share as the
// artifact `backend-share-<n>`: `gh run download <run> --pattern 'backend-share-*' --dir <folder>`.
//
// `--suite <dir>` checks another folder's vitest config against this repository's number of shares (the backend
// suite uses it, to see the check fail).
/* global console, process */
import { execFile } from "node:child_process";
import { readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { sharePlan, split, testFiles } from "../tests/backend/shares.ts";

const here = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const own = resolve(here, "tests/backend");
const planFile = resolve(own, "shares.json");
const args = process.argv.slice(2);
const suiteArg = args.indexOf("--suite");
const suite = suiteArg === -1 ? own : resolve(args.splice(suiteArg, 2)[1]);
const [command = "check", target] = args;

const minutes = (seconds) => `${Math.floor(seconds / 60)}m${String(Math.round(seconds % 60)).padStart(2, "0")}s`;

/** The files vitest would run, as paths under tests/backend: the whole suite, or one share of it. */
async function vitestFiles(share) {
  const env = { ...process.env };
  delete env.BACKEND_SHARE;
  delete env.BACKEND_REPORT;
  if (share) env.BACKEND_SHARE = share;
  const { stdout } = await promisify(execFile)(resolve(own, "node_modules/.bin/vitest"), ["list", "--filesOnly", "--json"], { cwd: suite, env, maxBuffer: 64 * 1024 * 1024 });
  return JSON.parse(stdout).map(({ file }) => relative(suite, file).split("\\").join("/")).sort();
}

async function check() {
  const { shares: count } = sharePlan();
  const names = Array.from({ length: count }, (_, i) => `${i + 1}/${count}`);
  const [whole, ...shares] = await Promise.all([vitestFiles(), ...names.map((name) => vitestFiles(name))]);
  const problems = [];
  if (whole.length === 0) problems.push(`vitest finds no test file in ${relative(here, suite) || suite}`);
  shares.forEach((files, i) => {
    if (files.length === 0) problems.push(`share ${names[i]} has no test file: lower "shares" in tests/backend/shares.json`);
  });
  for (const file of new Set([...whole, ...shares.flat()])) {
    const inShares = names.filter((_, i) => shares[i].includes(file));
    if (!whole.includes(file)) problems.push(`${file} is in share ${inShares.join(" and ")} and not in the suite vitest runs`);
    else if (inShares.length === 0) problems.push(`${file} is in no share: CI would never run it`);
    else if (inShares.length > 1) problems.push(`${file} is in shares ${inShares.join(" and ")}: CI would run it ${inShares.length} times`);
  }
  if (problems.length) {
    console.error(`backend shares: ${problems.length} problem(s)`);
    for (const problem of problems) console.error(`  ${problem}`);
    console.error("  Every test file must be in exactly one share: see tests/backend/shares.ts and docs/features/ci.md.");
    process.exit(1);
  }
  console.log(`backend shares: ${whole.length} test files, each in exactly one of ${count} shares`);
}

function show() {
  const { shares: count, seconds } = sharePlan();
  const files = testFiles(suite);
  split(files, count, seconds).forEach((share, i) => {
    const total = share.reduce((sum, file) => sum + (seconds[file] ?? 0), 0);
    console.log(`share ${i + 1}/${count}: ${share.length} files, ${minutes(total)} of tests on a runner`);
    for (const file of share) console.log(`  ${String(seconds[file] ?? "new").padStart(4)}  ${file}`);
  });
  const unrecorded = files.filter((file) => seconds[file] === undefined);
  if (unrecorded.length) console.log(`no time on record, counted as the median: ${unrecorded.join(", ")}`);
}

function readReport(path) {
  const report = JSON.parse(readFileSync(path, "utf8"));
  if (typeof report !== "object" || report === null || typeof report.files !== "object") throw new Error(`${path} is not a report of tests/backend/times.ts`);
  return report;
}

function summary() {
  if (!target) throw new Error("summary <report>: name the file BACKEND_REPORT wrote");
  const report = readReport(target);
  const rows = Object.entries(report.files).sort(([, a], [, b]) => b.seconds - a.seconds);
  const tests = rows.reduce((sum, [, file]) => sum + file.seconds, 0);
  console.log(`### ${report.share ? `Backend share ${report.share}` : "The backend suite"}: ${minutes(report.seconds)}, of which ${minutes(tests)} in ${rows.length} test file${rows.length === 1 ? "" : "s"}\n`);
  console.log("| File | Result | Tests | Skipped | Seconds |\n|---|---|---:|---:|---:|");
  for (const [file, { state, tests: n, skipped, seconds }] of rows) console.log(`| \`${file}\` | ${state} | ${n} | ${skipped} | ${seconds.toFixed(1)} |`);
}

function record() {
  if (!target) throw new Error("record <folder>: name the folder the run's reports were downloaded to");
  const reports = [];
  const walk = (path) => {
    if (statSync(path).isDirectory()) for (const name of readdirSync(path)) walk(join(path, name));
    else if (path.endsWith(".json")) reports.push(readReport(path));
  };
  walk(resolve(target));
  if (reports.length === 0) throw new Error(`no report under ${target}`);
  const plan = sharePlan();
  const measured = Object.assign({}, ...reports.map((report) => report.files));
  const files = testFiles(suite);
  const missing = files.filter((file) => !measured[file] && plan.seconds[file] === undefined);
  // A file no report names keeps the time it had; a file that is gone leaves the record.
  const seconds = Object.fromEntries(files.filter((file) => measured[file] || plan.seconds[file] !== undefined).map((file) => [file, measured[file] ? Math.round(measured[file].seconds) : plan.seconds[file]]));
  writeFileSync(planFile, JSON.stringify({ shares: plan.shares, seconds }, null, 2) + "\n");
  console.log(`tests/backend/shares.json: the times of ${Object.keys(measured).length} files from ${reports.length} report(s)`);
  if (missing.length) console.log(`in no report and with no time on record: ${missing.join(", ")}`);
  show();
}

const commands = { check, show, summary, record };
if (!commands[command]) {
  console.error(`backend shares: no command "${command}"; one of ${Object.keys(commands).join(", ")}`);
  process.exit(2);
}
try {
  await commands[command]();
} catch (e) {
  console.error(`backend shares: ${e.message}`);
  process.exit(1);
}
