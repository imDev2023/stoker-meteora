// `pnpm lint`: eslint, then every check of the repository, each a file that exits 0 or says what is wrong (#58).
//
// A check is a file in scripts/checks/, and this runner finds it there: adding a check is adding a file, and no pull
// request edits a line that another one edits. Until 2026-12-10 the checks were chained on the `lint` line of the
// root package.json, so two pull requests that each added one conflicted on that line (PRs #46 and #48 did), and each
// conflict cost another run of CI. The docs listed the checks in two more places, which collided the same way; the
// list is `--list` now, built from the files.
//
//   node scripts/lint.mjs               eslint and every check; all of them run, and every failure is named at the end
//   node scripts/lint.mjs --list        what runs, in order, with what each check holds
//   node scripts/lint.mjs <name> ...    only these: `eslint`, or a check by its file's name without `.mjs`
//
// A check in scripts/checks/ opens with one `// ` line that says what it holds, which `--list` prints; it finds the
// repository from its own location, is started with no argument from the repository's root, prints one line when
// it passes and exits with a status other than 0 when it does not. Every file in that folder is run, so a helper
// that several checks share lives outside it.
//
// `--root <dir>` runs the checks of another repository's scripts/checks/ alone, with no eslint and none of the checks
// named below (the backend suite uses it, to see the runner find, list, run and refuse).
/* global console, process */
import { spawnSync } from "node:child_process";
import { readdirSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { basename, dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const here = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const args = process.argv.slice(2);
const rootArg = args.indexOf("--root");
const root = rootArg === -1 ? here : resolve(args.splice(rootArg, 2)[1]);
const FOLDER = "scripts/checks";

// The checks that were there before the folder, and those of the pull requests that were open the day it began. They
// stay where they are because feature records, tests and CI name them by path, and a move would have failed every
// branch open that day; each is named here with what it holds, since its own first line was not written to be listed.
// Nothing else is added to this list: a new check is a file in the folder.
const PREDATING = [
  ["apps/web/scripts/type.mjs", "The web's CSS modules take type, radii, shadows and motion from the shared tokens alone (docs/design/principles.md)."],
  ["apps/web/scripts/contrast.mjs", "Every text colour of the web meets WCAG AA and APCA on every ground it can sit on, and Teal's accent stays clear of its up colour."],
  ["apps/web/scripts/card.mjs", "Every colour of the share card is the token of Teal's dark block that it copies (#33)."],
  ["apps/web/scripts/api-reference.mjs", "The /api page names every operator endpoint, job and alert kind the API has, and none it has not (#33)."],
  ["scripts/row-security.mjs", "Every table of the latest migration snapshot has Row-Level Security (stoker#201)."],
  ["scripts/evm-deployments.mjs", "Every published EVM deployment record is whole and held to the API's type (stoker#251)."],
  ["scripts/deploy-targets.mjs", "No wrangler file names a Worker, a domain, a database or a bucket of stoker's, nor a contract of its EVM rehearsal (#34)."],
  ["scripts/feature-records.mjs", "Every feature record has its sections and its index lines, names files that exist, and cites a place by a name its file holds, never by line number (docs/features/README.md)."],
  ["scripts/meteora-binaries.mjs", "Git holds no program of Meteora's, nor any program file outside the local chain's fixtures (#8)."],
  ["scripts/web-imports.mjs", "ESLint still refuses every server-only import in apps/web (ADR 0003)."],
  ["scripts/backend-shares.mjs", "CI's shares of the backend suite are the whole suite, each test file in exactly one (#35)."],
];

/** The folder's checks in name order, each with its first line; `problems` says what in the folder is not a check. */
function folderChecks() {
  const checks = [];
  const problems = [];
  for (const entry of readdirSync(resolve(root, FOLDER), { withFileTypes: true }).sort((a, b) => (a.name < b.name ? -1 : 1))) {
    const path = `${FOLDER}/${entry.name}`;
    if (!entry.isFile() || !entry.name.endsWith(".mjs")) {
      problems.push(`${path} is not a check: every file in ${FOLDER} is one, a \`.mjs\` file the lint runs, so anything else lives outside it`);
      continue;
    }
    const holds = /^\/\/ (\S.*)$/.exec(readFileSync(resolve(root, path), "utf8").split("\n")[0])?.[1].trim();
    if (!holds) problems.push(`${path} does not open with a \`// \` line that says what it holds, which \`pnpm lint --list\` prints`);
    checks.push({ name: basename(entry.name, ".mjs"), path, holds: holds ?? "(no first line)" });
  }
  return { checks, problems };
}

const { checks: found, problems } = folderChecks();
/** This repository's own steps before the folder's: eslint, then the checks that predate the folder. */
function ownSteps() {
  const eslintBin = resolve(dirname(createRequire(import.meta.url).resolve("eslint/package.json")), "bin/eslint.js");
  return [
    { name: "eslint", path: "eslint.config.js", holds: "ESLint's rules, over every file it is not told to ignore.", command: [eslintBin, "."] },
    ...PREDATING.map(([path, holds]) => ({ name: basename(path, ".mjs"), path, holds })),
  ];
}
const steps = [...(root === here ? ownSteps() : []), ...found].map((step) => ({ command: [resolve(root, step.path)], ...step }));
for (const step of steps) {
  const twins = steps.filter((other) => other.name === step.name);
  if (twins.length > 1 && twins[0] === step) problems.push(`${twins.map((twin) => twin.path).join(" and ")} share the name "${step.name}": a check is named by its file, so rename the new one`);
}

const checks = steps.filter((step) => step.name !== "eslint").length;
if (args.includes("--list")) {
  console.log(`pnpm lint runs ${checks === steps.length ? "" : "eslint, then "}${checks} check${checks === 1 ? "" : "s"}, in this order (a new check is a new file in ${FOLDER}):\n`);
  for (const step of steps) console.log(`${step.name} - ${step.path}\n  ${step.holds}`);
  for (const problem of problems) console.error(`\nlint: ${problem}`);
  process.exit(problems.length > 0 ? 1 : 0);
}

const unknown = args.filter((arg) => !steps.some((step) => step.name === arg));
if (unknown.length > 0) {
  console.error(`lint: no check is named ${unknown.join(" or ")}. The names: ${steps.map((step) => step.name).join(", ")}.`);
  process.exit(2);
}
const chosen = args.length > 0 ? steps.filter((step) => args.includes(step.name)) : steps;

// Every check runs, whatever failed before it: one run of CI then names all that is wrong, not the first of it.
const failed = [];
for (const step of chosen) {
  const { status, signal, error } = spawnSync(process.execPath, step.command, { cwd: root, stdio: "inherit" });
  if (status !== 0) {
    failed.push(step.name);
    console.error(`lint: ${step.name} failed (${error ? error.message : signal ? `stopped by ${signal}` : `exit ${status}`}): ${step.path}`);
  }
}
for (const problem of problems) console.error(`lint: ${problem}`);
if (failed.length > 0 || problems.length > 0) {
  const parts = [];
  if (failed.length > 0) parts.push(`${failed.length} of ${chosen.length} failed (${failed.join(", ")})`);
  if (problems.length > 0) parts.push(`${FOLDER} is not in order`);
  console.error(`lint: ${parts.join(", and ")}. One alone: pnpm lint <name>.`);
  process.exit(1);
}
console.log(`lint: ${chosen.length === steps.length ? `${checks === steps.length ? "" : "eslint and "}all ${checks} checks` : chosen.map((step) => step.name).join(", ")} passed.`);
