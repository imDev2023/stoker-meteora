// Feature records (docs/features/) are how a later change finds what a feature is, which rule it follows, every
// setting it reads, where its code is and which tests hold it. A record that names a file which has moved is worse
// than none, so this check fails the lint when a record lacks one of its sections, when its first lines are not the
// ones the index is built from, or when a repository path it gives does not exist.
//
// No file lists the records (#54): a table with a row per feature was the one place every pull request that added or
// moved a feature had to edit, and they collided on it. A record's row is its own first lines instead, the title and
// the two lines under it, and `--index` prints the index from them (`pnpm features`; `--markdown` for a table).
//
// The check also holds itself, as scripts/web-imports.mjs does: it runs on a record of its own with each mistake made
// once and fails when one passes, and it holds the template in docs/features/README.md to the same shape.
/* global console, process */
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const folder = resolve(root, "docs/features");
const SECTIONS = ["What it does", "The rule it follows", "Settings", "Where the code lives", "What guards it", "How to change it", "History"];
// A path is a backticked word that starts in one of the repository's top folders and has no space or wildcard.
const PATH = /`((?:apps|packages|tools|tests|scripts|docs|spike|contracts)\/[^`\s*<>{}]+)`/g;
// The index's two lines, in this order, straight under the title: what the feature does and what its code runs on.
const ONE_LINE = "In one line";
const VENUE = "Venue";
// The one line is a line: past this many characters it is a paragraph, and belongs under "What it does".
const ONE_LINE_MAX = 200;

/**
 * A record's row of the index, read from the fixed place its first five lines are: the title, a blank line, the one
 * line, the venue, a blank line. `problems` says what keeps the place from being read; the template's `<...>`
 * placeholders are a problem in a record and not in the template itself.
 */
function indexRow(text, { template = false } = {}) {
  const lines = text.split("\n");
  const problems = [];
  const name = /^# (\S.*)$/.exec(lines[0] ?? "")?.[1].trim();
  if (!name) problems.push('its first line is not its title, "# <the feature\'s name>"');
  const field = (at, label) => {
    const value = new RegExp(`^- ${label}: (\\S.*)$`).exec(lines[at] ?? "")?.[1].trim();
    if (!value) problems.push(`line ${at + 1} is not "- ${label}: ...", which the index is built from`);
    else if (!template && /^<.*>$/.test(value)) problems.push(`its "- ${label}:" line still holds the template's placeholder`);
    return value;
  };
  const oneLine = field(2, ONE_LINE);
  const venue = field(3, VENUE);
  if (oneLine && oneLine.length > ONE_LINE_MAX) problems.push(`its "- ${ONE_LINE}:" line is ${oneLine.length} characters, more than the ${ONE_LINE_MAX} a line of the index may be`);
  // Said only of a record that has both lines: without one, every line below it is a line too high.
  if (oneLine && venue && (lines[1] !== "" || (lines[4] ?? "") !== "")) problems.push("its title and its two index lines are not each followed by a blank line");
  return { name, oneLine, venue, problems };
}

/** The sections a record lacks, as problems. */
function missingSections(text) {
  return SECTIONS.filter((section) => !new RegExp(`^## ${section}\\s*$`, "m").test(text)).map((section) => `it has no "## ${section}" section`);
}

/** The repository paths a record names that do not exist, as problems. */
function missingPaths(text) {
  const problems = [];
  for (const [, path] of text.matchAll(PATH)) {
    // A path may carry a line or an anchor after it, and may end a sentence.
    const clean = path.replace(/[#:].*$/, "").replace(/[.,;)]+$/, "");
    if (!existsSync(resolve(root, clean))) problems.push(`it names ${clean}, which does not exist`);
  }
  return problems;
}

/**
 * The check on itself: a whole record passes, and the same record with one mistake in its first lines is refused. A
 * string per case that went the wrong way.
 */
function selfCheck() {
  const record = (head) => `${head}\n${SECTIONS.map((section) => `## ${section}\n\nText.\n`).join("\n")}`;
  const whole = ["# A feature", "", `- ${ONE_LINE}: What it does, in a sentence.`, `- ${VENUE}: Any: names no venue`, ""];
  const without = (at) => whole.filter((_, i) => i !== at);
  const withLine = (at, line) => whole.map((was, i) => (i === at ? line : was));
  const refused = {
    "a record with no title": withLine(0, "A feature"),
    'a record without its "In one line" line': without(2),
    'a record without its "Venue" line': without(3),
    "a record whose two lines are in the wrong order": [whole[0], whole[1], whole[3], whole[2], whole[4]],
    "a record whose two lines come after its opening paragraph": [whole[0], "", "An opening paragraph.", "", whole[2], whole[3], ""],
    "a record with an empty one line": withLine(2, `- ${ONE_LINE}: `),
    "a record that kept the template's placeholder": withLine(3, `- ${VENUE}: <what its code runs on today>`),
    "a record whose one line is a paragraph": withLine(2, `- ${ONE_LINE}: ${"long ".repeat(ONE_LINE_MAX / 5)}line.`),
    "a record with no blank line under its two lines": withLine(4, "Text straight under them."),
  };
  const wrong = [];
  const good = record(whole.join("\n"));
  if (indexRow(good).problems.length > 0 || missingSections(good).length > 0) wrong.push("a whole record is refused");
  for (const [what, head] of Object.entries(refused)) {
    if (indexRow(record(head.join("\n"))).problems.length === 0) wrong.push(`${what} passes`);
  }
  if (missingSections(whole.join("\n")).length !== SECTIONS.length) wrong.push("a record with no section passes");
  return wrong;
}

const problems = [];
const rows = [];
const records = readdirSync(folder).filter((f) => f.endsWith(".md") && f !== "README.md").sort();
for (const file of records) {
  const text = readFileSync(resolve(folder, file), "utf8");
  const row = indexRow(text);
  rows.push({ file, ...row });
  for (const what of [...row.problems, ...missingSections(text), ...missingPaths(text)]) problems.push(`docs/features/${file}: ${what}`);
}

if (process.argv.includes("--index") || process.argv.includes("--markdown")) {
  // The index, whatever the records' state: a record whose first lines cannot be read is listed with what it lacks.
  const or = (value) => value ?? "(missing: run pnpm lint)";
  if (process.argv.includes("--markdown")) {
    const cell = (value) => or(value).replaceAll("|", "\\|");
    console.log("| Feature | Record | In one line | Venue |\n|---|---|---|---|");
    for (const row of rows) console.log(`| ${cell(row.name)} | \`docs/features/${row.file}\` | ${cell(row.oneLine)} | ${cell(row.venue)} |`);
  } else {
    console.log(`Feature records: ${rows.length}, each listed by its own first lines (docs/features/README.md).`);
    for (const row of rows) console.log(`\n${or(row.name)} - docs/features/${row.file}\n  ${or(row.oneLine)}\n  ${VENUE}: ${or(row.venue)}`);
  }
  process.exit(rows.some((row) => row.problems.length > 0) ? 1 : 0);
}

for (const what of selfCheck()) problems.push(`scripts/feature-records.mjs: the check no longer holds, ${what}`);
// The template is what a new record is copied from, so it has every section and its first lines where the index reads them.
const readme = readFileSync(resolve(folder, "README.md"), "utf8");
const template = /^```markdown\n([\s\S]*?)^```$/m.exec(readme)?.[1];
if (!template) problems.push("docs/features/README.md: it has no template, a ```markdown block");
else for (const what of [...indexRow(template, { template: true }).problems, ...missingSections(template)]) problems.push(`docs/features/README.md: in the template, ${what}`);

if (problems.length > 0) {
  for (const p of problems) console.error(`Feature records: ${p}`);
  console.error(`Feature records: a record opens with its title, a blank line, "- ${ONE_LINE}: ..." and "- ${VENUE}: ...", has every section and names real files (docs/features/README.md).`);
  process.exit(1);
}
console.log(`Feature records: ${records.length} record${records.length === 1 ? "" : "s"}, each whole, indexed by its own first lines and naming files that exist (pnpm features prints the index).`);
