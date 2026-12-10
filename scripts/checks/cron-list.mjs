// Every Cron Trigger of apps/api/wrangler.jsonc is an expression of `CRONS` in the handler, and every one of `CRONS` fires (#39).
//
// Cloudflare fires the Worker once for each expression in `triggers.crons` of apps/api/wrangler.jsonc, and the
// `scheduled` handler picks the jobs to run by comparing that expression, as text, with `CRONS` in
// apps/api/src/index.ts. An expression the wrangler file fires and `CRONS` does not know runs nothing but the alerts'
// delivery; one `CRONS` knows and the wrangler file lacks never fires, and its jobs never run. Neither fails anything:
// the Reward Engine, the Fee Collector or the Burn would simply stop, on a deployed Worker alone. This check fails
// the lint when the two lists differ, for the top level and for every environment.
//
// It also holds the throwaway stack's `*_CRON` constants (tools/stack/src/index.ts) to `CRONS`: the suites run a
// cron's jobs through `/__scheduled?cron=<expression>`, and with an expression `CRONS` does not know such a run
// passes while running no job.
//
// `--root <dir>` checks the three files of another folder (the backend suite uses it, to see the check fail).
/* global console, process */
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const rootArg = process.argv.indexOf("--root");
const root = rootArg === -1 ? resolve(dirname(fileURLToPath(import.meta.url)), "../..") : resolve(process.argv[rootArg + 1]);
const WRANGLER = "apps/api/wrangler.jsonc";
const HANDLER = "apps/api/src/index.ts";
const STACK = "tools/stack/src/index.ts";

function fail(message) {
  console.error(`Cron list: ${message}`);
  process.exit(1);
}

// `CRONS` as the handler declares it: one object literal of names and expressions.
const handler = readFileSync(resolve(root, HANDLER), "utf8");
const declared = handler.match(/\bconst CRONS = \{([^}]*)\} as const;/)?.[1];
if (declared === undefined) fail(`${HANDLER} no longer declares \`const CRONS = { ... } as const;\`, so this check cannot read the handler's expressions`);
const crons = [...declared.matchAll(/(\w+):\s*"([^"]*)"/g)].map((m) => ({ name: m[1], expression: m[2] }));
if (crons.length === 0) fail(`CRONS in ${HANDLER} names no expression`);
const known = new Set(crons.map((c) => c.expression));

const problems = [];
if (known.size !== crons.length) problems.push(`${HANDLER}: two names of CRONS share one expression, so one Cron Trigger would run both blocks' jobs`);

// The wrangler file holds whole-line comments only, so those lines are dropped before it is read as JSON.
const wrangler = JSON.parse(readFileSync(resolve(root, WRANGLER), "utf8").split("\n").filter((line) => !line.trim().startsWith("//")).join("\n"));
// `triggers` is inherited by an environment that does not name its own.
const blocks = [["(top level)", wrangler], ...Object.entries(wrangler.env ?? {})];
for (const [name, block] of blocks) {
  const fired = (block.triggers ?? wrangler.triggers)?.crons;
  if (!Array.isArray(fired)) {
    problems.push(`${WRANGLER}, ${name}: no triggers.crons, so no job would ever run there`);
    continue;
  }
  for (const expression of new Set(fired)) {
    if (fired.filter((f) => f === expression).length > 1) problems.push(`${WRANGLER}, ${name}: "${expression}" is listed twice`);
    if (!known.has(expression)) problems.push(`${WRANGLER}, ${name}: "${expression}" fires, and CRONS in ${HANDLER} has no such expression, so it would run no job`);
  }
  for (const c of crons) {
    if (!fired.includes(c.expression)) problems.push(`${WRANGLER}, ${name}: nothing fires "${c.expression}" (CRONS.${c.name} in ${HANDLER}), so its jobs would never run`);
  }
}

const stack = [...readFileSync(resolve(root, STACK), "utf8").matchAll(/^export const (\w+_CRON) = "([^"]*)";/gm)].map((m) => ({ name: m[1], expression: m[2] }));
if (stack.length === 0) fail(`${STACK} no longer declares its \`export const <NAME>_CRON = "..."\` constants, so this check cannot read the stack's expressions`);
for (const s of stack) {
  if (!known.has(s.expression)) problems.push(`${STACK}: ${s.name} is "${s.expression}", and CRONS in ${HANDLER} has no such expression, so a suite's run of it would run no job`);
}

if (problems.length > 0) {
  for (const p of problems) console.error(`Cron list: ${p}`);
  console.error(`Cron list: the expressions are written in CRONS (${HANDLER}), in every triggers.crons of ${WRANGLER} and in the stack's constants (${STACK}); change them together.`);
  process.exit(1);
}
console.log(`Cron list: ${crons.length} expressions, the same in CRONS, in ${blocks.length} lists of ${WRANGLER} and in the stack's ${stack.length} constants.`);
