// The `lint` line of the root package.json starts the runner and nothing else, so no check is chained on it (#58).
//
// scripts/lint.mjs runs every check it finds in scripts/checks/. A check chained on the line again (`&& node ...`)
// would bring back the one line that every pull request adding a check had to edit, and a merge that met a conflict
// there is the likeliest way for it to come back: this check says what to do instead.
/* global console, process */
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const RUNNER = "node scripts/lint.mjs";
const root = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const line = JSON.parse(readFileSync(resolve(root, "package.json"), "utf8")).scripts?.lint;

if (line !== RUNNER) {
  console.error(
    `package.json: the \`lint\` script is \`${line}\`, and it is \`${RUNNER}\` alone.\n` +
      "A check is a file in scripts/checks/, which the runner finds: put the check there and leave the line as it is.\n" +
      "After a merge conflict on the line, take main's and move the check the branch was adding into that folder (pnpm lint --list shows what runs).",
  );
  process.exit(1);
}
console.log(`The lint line: \`${RUNNER}\`, with no check chained on it.`);
