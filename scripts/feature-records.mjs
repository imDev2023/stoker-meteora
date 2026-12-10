// Feature records (docs/features/) are how a later change finds what a feature is, which rule it follows, every
// setting it reads, where its code is and which tests hold it. A record that names a file which has moved is worse
// than none, so this check fails the lint when a record lacks one of its sections, when its first lines are not the
// ones the index is built from, when a repository path it gives does not exist, or when it cites a place by line
// number.
//
// No file lists the records (#54): a table with a row per feature was the one place every pull request that added or
// moved a feature had to edit, and they collided on it. A record's row is its own first lines instead, the title and
// the two lines under it, and `--index` prints the index from them (`pnpm features`; `--markdown` for a table).
//
// A record cites by name, never by line number (#59): a number is true until someone adds a line above it, and
// nothing can check one, where a name can be looked for. So a line number fails here, and the three ways of citing
// by name that can be read are held to their file: "`name` in `path`" (the file holds the name), "`test file`,
// "title"" (the file holds the title) and "`doc.md`, under "Heading"" (the doc has the heading). A name that moved to
// another file, a test that was retitled and a section that was renamed fail the lint until the record follows.
//
// The check also holds itself, as scripts/web-imports.mjs does: it runs on a record of its own with each mistake made
// once and fails when one passes, and it holds the template in docs/features/README.md to the same shape.
/* global console, process */
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const folder = resolve(root, "docs/features");
const SECTIONS = ["What it does", "The rule it follows", "Settings", "Where the code lives", "What guards it", "How to change it", "History"];
// A path is a backticked word that starts in one of the repository's top folders and has no space or wildcard.
const PATH_WORD = String.raw`(?:apps|packages|tools|tests|scripts|docs|spike|contracts)\/[^\`\s*<>{}]+`;
const PATH = new RegExp(`\`(${PATH_WORD})\``, "g");
// The index's two lines, in this order, straight under the title: what the feature does and what its code runs on.
const ONE_LINE = "In one line";
const VENUE = "Venue";
// The one line is a line: past this many characters it is a paragraph, and belongs under "What it does".
const ONE_LINE_MAX = 200;

// A citation by line number, in the three ways the records made one. A file, then a colon or `#L`, then a number
// (`collector.ts:152`, `collector.ts:152-160`, `collector.ts#L152`): the file is a word with an extension that starts
// with a letter, and does not follow a slash or a colon, so `127.0.0.1:8899`, `localhost:8791`, a URL with a port and
// `postgres:17-alpine` are none.
const FILE_LINE = /(?<![\w/.:-])(?:[\w.()[\]@-]+\/)*[\w.()[\]@-]*\.[A-Za-z]\w*(?::|#L)\d+(?:-L?\d+)?(?![\w.])/g;
// A backticked colon and number, which carried on from the path before it.
const BARE_LINE = /`:\d+(?:-\d+)?`/g;
// "line 12", "lines 12 to 15", "lines 12 and 15".
const WORD_LINE = /\blines? \d+(?:(?:, | to | and |-)\d+)*/gi;

// A citation by name that can be read back. The name is held only when it is one: identifiers joined by dots, each
// with `()` or `[0]` at most, so a route (`GET /v1/platform`) or a call with its arguments is left alone.
const NAMED_IN = new RegExp(`\`([^\`]+)\` in \`(${PATH_WORD})\``, "g");
const NAME = /^[A-Za-z_$][\w$]*(?:\(\)|\[\d+\])?(?:\.[A-Za-z_$][\w$]*(?:\(\)|\[\d+\])?)*$/;
const TITLED = new RegExp(`\`(${PATH_WORD}|CONTEXT\\.md)\`, (under )?"([^"]+)"`, "g");
const TEST_FILE = /\.(?:test|spec)\.[cm]?[jt]sx?$/;

/** A repository file's text, or null when the path is no file: a folder, or a path `missingPaths` reports. */
function readRepository(path) {
  const file = resolve(root, path);
  return existsSync(file) && statSync(file).isFile() ? readFileSync(file, "utf8") : null;
}

/** A path as a record writes it, without the anchor after it or the stop that ends its sentence. */
const cleanPath = (path) => path.replace(/[#:].*$/, "").replace(/[.,;)]+$/, "");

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
    // A path may carry an anchor after it, and may end a sentence; a line number after it is `lineCitations`'s.
    const clean = cleanPath(path);
    if (!existsSync(resolve(root, clean))) problems.push(`it names ${clean}, which does not exist`);
  }
  return problems;
}

/** A record's lines outside its fenced blocks, which hold output and commands as they were, not citations. */
function prose(text) {
  const lines = [];
  let fenced = false;
  for (const line of text.split("\n")) {
    if (/^\s*```/.test(line)) fenced = !fenced;
    else if (!fenced) lines.push(line);
  }
  return lines;
}

/** The citations by line number a record makes, as problems. */
function lineCitations(text) {
  const problems = [];
  for (const line of prose(text)) {
    for (const form of [FILE_LINE, BARE_LINE, WORD_LINE]) {
      for (const [cited] of line.matchAll(form)) problems.push(`it cites by line number, "${cited.replaceAll("`", "")}": cite the place by its name`);
    }
  }
  return problems;
}

/**
 * The citations by name whose file no longer holds the name, as problems: a name the file lacks, a test file with no
 * such title, a doc with no such heading. `read` gives a path's text, or null for what is not a file.
 */
function missingNames(text, read = readRepository) {
  const problems = [];
  const holds = (source, word) => new RegExp(`(?<![\\w$])${word.replaceAll("$", "\\$")}(?![\\w$])`).test(source);
  for (const line of prose(text)) {
    for (const [, name, path] of line.matchAll(NAMED_IN)) {
      const source = read(cleanPath(path));
      if (source === null || !NAME.test(name)) continue;
      const lacking = name.match(/[A-Za-z_$][\w$]*/g).filter((word) => !holds(source, word));
      if (lacking.length > 0) problems.push(`it cites \`${name}\` in ${cleanPath(path)}, which holds no \`${lacking.join("` and no `")}\``);
    }
    for (const [, path, under, words] of line.matchAll(TITLED)) {
      const clean = cleanPath(path);
      const source = read(clean);
      if (source === null) continue;
      if (under) {
        // A section's heading, or the term a glossary's entry opens with (`**Term**:` in CONTEXT.md).
        const headed = (line) => (/^#{1,6} /.test(line) && line.replace(/^#{1,6} /, "").trim() === words) || line.startsWith(`**${words}**`);
        if (clean.endsWith(".md") && !source.split("\n").some(headed)) problems.push(`it cites ${clean} under "${words}", which is no heading there`);
      } else if (TEST_FILE.test(clean) && !words.includes("...") && !source.includes(words)) {
        problems.push(`it cites the test "${words}" of ${clean}, which has no test of that title`);
      }
    }
  }
  return problems;
}

/**
 * The check on itself: a whole record passes, and the same record with one mistake in its first lines is refused, as
 * is each way of citing by line number and each name its file does not hold. A string per case that went the wrong
 * way.
 */
function selfCheck() {
  const record = (head, body = "Text.") => `${head}\n${SECTIONS.map((section) => `## ${section}\n\n${body}\n`).join("\n")}`;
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

  // Citations: each sentence is a record's body. The file names are made up; `files` is what they hold.
  const files = {
    "apps/api/src/fees/collector.ts": "const POLL_MS = 400;\nexport function sweep() {}\nconst shape = { ammFeeOn: 1 };\n",
    "tests/backend/src/fee-collector.test.ts": 'it("sweeps above the float", async () => {});\n',
    "docs/runbooks/mainnet.md": "# Going live\n\n## 1. Keys and wallets (owner)\n\nText.\n",
    "CONTEXT.md": "# Stoker\n\n**Graduation Fee**:\nWhat a coin pays when it graduates.\n",
  };
  const read = (path) => files[path] ?? null;
  const byNumber = {
    "a file and a line": "The sweep is `apps/api/src/fees/collector.ts:152`.",
    "a file and a range of lines": "The sweep is `apps/api/src/fees/collector.ts:152-160`.",
    "a file and a line with no backticks": "The sweep is apps/api/src/fees/collector.ts:152, as said.",
    "a file's name alone and a line": "The sweep is `collector.ts:152`.",
    "a file and a line as a link's anchor": "The sweep is `apps/api/src/fees/collector.ts#L152`.",
    "a line that carries on from the path before it": "The sweep is in `apps/api/src/fees/collector.ts`, `:152`.",
    'the word "line" and a number': "The sweep is in `apps/api/src/fees/collector.ts` line 152.",
    'the word "lines" and two numbers': "The float is in `docs/runbooks/mainnet.md` (lines 48 to 50).",
  };
  for (const [what, body] of Object.entries(byNumber)) {
    if (lineCitations(record(whole.join("\n"), body)).length === 0) wrong.push(`a record that cites by ${what} passes`);
  }
  const byName = [
    "`POLL_MS` and `sweep()` in `apps/api/src/fees/collector.ts`, and `shape.ammFeeOn` in `apps/api/src/fees/collector.ts`.",
    '`tests/backend/src/fee-collector.test.ts`, "sweeps above the float", and `docs/runbooks/mainnet.md`, under "1. Keys and wallets (owner)".',
    '`CONTEXT.md`, under "Graduation Fee", says what it is.',
    "The stack listens on `localhost:8791` and `http://127.0.0.1:8899`, on `postgres:17-alpine`, at a contrast of 8.26:1.",
    "The first five lines are the index, one line each; `GET /v1/platform` in `apps/api/src/fees/collector.ts` is a route.",
    "```\ncollector.ts:152 failed at line 3\n```",
  ];
  for (const body of byName) {
    const text = record(whole.join("\n"), body);
    if (lineCitations(text).length > 0 || missingNames(text, read).length > 0) wrong.push(`a record that cites by name is refused: ${body}`);
  }
  const gone = {
    "a name its file does not hold": "`SWEEP_MS` in `apps/api/src/fees/collector.ts`.",
    "a name that is only part of one its file holds": "`POLL` in `apps/api/src/fees/collector.ts`.",
    "a field its file does not hold": "`shape.ammFeeOff` in `apps/api/src/fees/collector.ts`.",
    "a test its file does not hold": '`tests/backend/src/fee-collector.test.ts`, "sweeps below the float".',
    "a heading its doc does not have": '`docs/runbooks/mainnet.md`, under "2. Keys and wallets".',
    "a term the glossary does not define": '`CONTEXT.md`, under "Graduation Tax".',
  };
  for (const [what, body] of Object.entries(gone)) {
    if (missingNames(record(whole.join("\n"), body), read).length === 0) wrong.push(`a record that cites ${what} passes`);
  }
  return wrong;
}

const problems = [];
const rows = [];
const records = readdirSync(folder).filter((f) => f.endsWith(".md") && f !== "README.md").sort();
for (const file of records) {
  const text = readFileSync(resolve(folder, file), "utf8");
  const row = indexRow(text);
  rows.push({ file, ...row });
  for (const what of [...row.problems, ...missingSections(text), ...missingPaths(text), ...lineCitations(text), ...missingNames(text)]) problems.push(`docs/features/${file}: ${what}`);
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
else for (const what of [...indexRow(template, { template: true }).problems, ...missingSections(template), ...lineCitations(template)]) problems.push(`docs/features/README.md: in the template, ${what}`);

if (problems.length > 0) {
  for (const p of problems) console.error(`Feature records: ${p}`);
  console.error(`Feature records: a record opens with its title, a blank line, "- ${ONE_LINE}: ..." and "- ${VENUE}: ...", has every section, names real files and cites a place by a name its file holds, never by line number (docs/features/README.md).`);
  process.exit(1);
}
console.log(`Feature records: ${records.length} record${records.length === 1 ? "" : "s"}, each whole, indexed by its own first lines, naming files that exist and citing by name (pnpm features prints the index).`);
