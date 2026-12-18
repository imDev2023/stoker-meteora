// No file imports Raydium's SDK or names a LaunchLab, CPMM or LP-lock program, and no feature record names LaunchLab (#19).
//
// Meteora is the only Solana venue since stoker-meteora #19 (ADR 0031). This check keeps it so: it fails the lint when a
// file git tracks, or would take (neither tracked nor ignored), holds
//   - an import or a dependency of a package of the raydium-io scope;
//   - the id of one of Raydium's programs, on mainnet or devnet;
// and when a record under docs/features/ holds the word LaunchLab, whatever its case.
// The ids are kept as hashes, so that this file does not name what no file may.
//
// `--root <dir>` checks another repository's files (the backend suite uses it, to see the check fail).
/* global console, process */
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const rootArg = process.argv.indexOf("--root");
const root = rootArg === -1 ? resolve(dirname(fileURLToPath(import.meta.url)), "../..") : resolve(process.argv[rootArg + 1]);

/** SHA-256 of each program id, as base58 text. */
const PROGRAMS = new Map([
  ["0104dfe44e3236cb4ee8698e4359c1e56bfa3ff0bf85bfe1416f8b579a628a9b", "LaunchLab's program on mainnet"],
  ["1d7d35ff7d43ea701ad6bbfc61a4df7df371b2283aab7fea3d6c978ad9b9379e", "LaunchLab's program on devnet"],
  ["403821fe5fb725ddd557afa0581039655667af7414d3fc01517e2837e97d602e", "CPMM's program on mainnet"],
  ["ac23e3aa1e41f5be2469d2bbba97b0bec97259adfc5bf85bf401b99b79eea955", "CPMM's program on devnet"],
  ["09cb277962ccc30cb1745f20c226e4a863a95fb31cf2e96b504f81b6cbf4dde2", "Raydium's LP-lock program on mainnet"],
  ["9f9346cba4bc9f60ba63eea98942b5b96d1221fe902eeef99ced158dc8c1e891", "Raydium's LP-lock program on devnet"],
]);
const SDK = /["'`]@raydium-io\//;
const BASE58_ID = /[1-9A-HJ-NP-Za-km-z]{43,44}/g;

const files = execFileSync("git", ["ls-files", "-z", "--cached", "--others", "--exclude-standard"], { cwd: root, maxBuffer: 64 * 1024 * 1024 })
  .toString()
  .split("\0")
  .filter(Boolean);

const problems = [];
for (const path of files) {
  let text;
  try {
    text = readFileSync(resolve(root, path), "latin1");
  } catch {
    continue; // listed by git and gone from disk: a deletion not yet staged
  }
  // Any one of these may be a name an id sits in (a file called for its address), so the path is read too.
  for (const id of new Set(`${path}\n${text}`.match(BASE58_ID) ?? [])) {
    const program = PROGRAMS.get(createHash("sha256").update(id).digest("hex"));
    if (program) problems.push(`${path} names ${program}`);
  }
  if (SDK.test(text)) problems.push(`${path} names Raydium's SDK`);
  if (path.startsWith("docs/features/") && /launchlab/i.test(text)) problems.push(`${path} names LaunchLab, and a feature record says what the product is now`);
}

if (problems.length) {
  for (const p of problems) console.error(`Raydium: ${p}`);
  console.error("Raydium: Meteora is the only Solana venue (ADR 0031, stoker-meteora #19). What ran on LaunchLab is in this repository's history and in imDev2023/stoker.");
  process.exit(1);
}
console.log(`Raydium: ${files.length} files, none names its SDK or one of its programs, and no feature record names LaunchLab.`);
