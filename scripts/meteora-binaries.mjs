// Meteora's programs are never in git (ADR 0031, "The local chain"; CLAUDE.md, Hard rules).
//
// Their binaries may not be redistributed and this repository is public, so the local chain fetches DBC, DAMM v2 and
// the Locker from devnet when it starts and keeps them in an ignored cache (tools/localnet/src/meteora.ts). Raydium's
// programs, which stoker commits under tools/localnet/fixtures/programs, are the only program files git may hold.
// This check fails the lint when git tracks, or is about to track (a file neither tracked nor ignored), either
//   - a file named for one of Meteora's program ids that is a program (`<id>.so`, or any file of that name with a
//     program's first bytes), or
//   - any program file at all that is not one of the fixtures named below, whatever it is called.
// The ids come from tools/localnet/meteora.json, the one list of what the chain fetches.
//
// `--root <dir>` checks another repository's files against this one's list (the backend suite uses it).
/* global Buffer, console, process */
import { execFileSync } from "node:child_process";
import { closeSync, openSync, readFileSync, readSync } from "node:fs";
import { basename, dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const here = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const rootArg = process.argv.indexOf("--root");
const root = rootArg === -1 ? here : resolve(process.argv[rootArg + 1]);

const listed = JSON.parse(readFileSync(resolve(here, "tools/localnet/meteora.json"), "utf8"));
const METEORA = new Map(listed.programs.map((p) => [p.id, p.name]));

// The program files git holds: Raydium's three devnet programs and Metaplex Token Metadata (fixtures/README.md).
// They leave with the last of the LaunchLab code, and nothing is to be added here: a program this project may not
// redistribute is fetched at start, as Meteora's are.
const ALLOWED = new Set([
  "tools/localnet/fixtures/programs/DRay25Usp3YJAi7beckgpGUC7mGJ2cR1AVPxhYfwVCUX.so",
  "tools/localnet/fixtures/programs/DRay6fNdQ5J82H7xV6uq2aV3mNrUZ1J4PgSKsWgptcm6.so",
  "tools/localnet/fixtures/programs/DRaycpLY18LhpbydsBWbVJtxpNv9oXPgjRSfpF2bWpYb.so",
  "tools/localnet/fixtures/programs/metaqbxxUerdq28cj1RbAWkYQm3ybzjb6a8bt518x1s.so",
]);

// Every Solana program is an ELF file, which opens with these four bytes.
const ELF = Buffer.from([0x7f, 0x45, 0x4c, 0x46]);
function isProgram(path) {
  let fd;
  try {
    fd = openSync(resolve(root, path), "r");
    const head = Buffer.alloc(4);
    return readSync(fd, head, 0, 4, 0) === 4 && head.equals(ELF);
  } catch {
    // Listed by git and gone from disk (a deletion not yet staged): nothing to read, nothing to keep out.
    return false;
  } finally {
    if (fd !== undefined) closeSync(fd);
  }
}

// Tracked files, and files that `git add` would take: untracked and not ignored.
const files = execFileSync("git", ["ls-files", "-z", "--cached", "--others", "--exclude-standard"], { cwd: root, maxBuffer: 64 * 1024 * 1024 })
  .toString()
  .split("\0")
  .filter(Boolean);

const problems = [];
for (const path of files) {
  const program = [...METEORA].find(([id]) => basename(path).includes(id));
  const so = path.endsWith(".so");
  if (program && (so || isProgram(path))) {
    problems.push(`${path} is ${program[1]}'s program (${program[0]}), which is Meteora's and may not be redistributed`);
  } else if (!ALLOWED.has(path) && (so || isProgram(path))) {
    problems.push(`${path} is a program file, and the only ones git holds are Raydium's and Metaplex's fixtures`);
  }
}

if (problems.length > 0) {
  for (const p of problems) console.error(`Meteora's binaries: ${p}`);
  console.error(
    "Meteora's binaries: this repository is public and never holds a program of Meteora's. The local chain fetches them from devnet " +
      "into the ignored tools/localnet/.cache when it starts (docs/agents/run-and-test.md); take the file out of git (git rm --cached) and leave it to the cache.",
  );
  process.exit(1);
}
console.log(`Meteora's binaries: ${files.length} files, none is a program of Meteora's (${[...METEORA.values()].join(", ")}) or a program file outside the fixtures.`);
