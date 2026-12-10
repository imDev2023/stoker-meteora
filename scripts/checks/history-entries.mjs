// The history log grows by one file an entry under docs/agents/history/, so two entries never meet on one line (#58).
//
// Until 2026-12-10 every lane appended its dated line after the same last line of docs/agents/history.md, and two
// pull requests that each did conflicted there (PRs #46, #55 and #60 did, pair by pair). An entry is a file of its
// own now: `docs/agents/history/<date>-<a few words>.md`, opening with `# <date>` and what happened, and the log is
// read in the order of the names. docs/agents/history.md keeps every line it had and takes no new one.
// This check fails the lint when
//   - something under docs/agents/history/ is not such a file: its name does not start with a real date, or is not in
//     lower case with hyphens, or its first line is not a title that starts with the date of its name;
//   - docs/agents/history.md's log holds a line dated after the day the folder began, which belongs in the folder.
// A line of that same day is let through: the pull requests open that day had theirs written already.
//
// `--root <dir>` checks another repository's log.
/* global console, process */
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const LOG = "docs/agents/history.md";
const FOLDER = "docs/agents/history";
// The last day whose entries may be lines of the log's file.
const LINES_UNTIL = "2026-12-10";
const NAME = /^(\d{4}-\d{2}-\d{2})-[a-z0-9]+(?:-[a-z0-9]+)*\.md$/;

const here = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const rootArg = process.argv.indexOf("--root");
const root = rootArg === -1 ? here : resolve(process.argv[rootArg + 1]);

/** Whether `date` (YYYY-MM-DD) is a day of the calendar. */
function realDate(date) {
  const day = new Date(`${date}T00:00:00Z`);
  return !Number.isNaN(day.getTime()) && day.toISOString().slice(0, 10) === date;
}

/** What is wrong with an entry of the folder, given its name and its text; nothing when it is whole. */
function entryProblems(name, text) {
  const date = NAME.exec(name)?.[1];
  if (!date) return [`its name is not \`<YYYY-MM-DD>-<a few words in lower case, with hyphens>.md\``];
  if (!realDate(date)) return [`its name starts with ${date}, which is no day of the calendar`];
  const title = text.split("\n")[0];
  if (!new RegExp(`^# ${date}\\b.*\\S`).test(title) || title.trim() === `# ${date}`) {
    return [`its first line is not \`# ${date}\` and what happened, the date its name starts with`];
  }
  return [];
}

/** The lines of the log's file that are dated after the day the folder began, as problems. */
function lateLines(text) {
  const problems = [];
  text.split("\n").forEach((line, i) => {
    const date = /^- (\d{4}-\d{2}-\d{2})\b/.exec(line)?.[1];
    if (date && date > LINES_UNTIL) problems.push(`line ${i + 1} is an entry of ${date}: since ${LINES_UNTIL} an entry is a file of its own, \`${FOLDER}/${date}-<a few words>.md\``);
  });
  return problems;
}

/** The check on itself: a whole entry passes and each mistake is refused. A string per case that went the wrong way. */
function selfCheck() {
  const wrong = [];
  const good = "# 2026-12-11: what happened\n\nMore of it.\n";
  const cases = [
    ["a whole entry", "2026-12-11-58-what-happened.md", good, true],
    ["an entry that is its title alone", "2026-12-11-what-happened.md", "# 2026-12-11, the evening: what happened\n", true],
    ["an entry with no date in its name", "what-happened.md", good, false],
    ["an entry named for a day that does not exist", "2026-02-30-what-happened.md", "# 2026-02-30: what happened\n", false],
    ["an entry with capitals in its name", "2026-12-11-What-Happened.md", good, false],
    ["an entry that is not Markdown", "2026-12-11-what-happened.txt", good, false],
    ["an entry with no title", "2026-12-11-what-happened.md", "What happened.\n", false],
    ["an entry whose title has another date", "2026-12-12-what-happened.md", good, false],
    ["an entry whose title is its date alone", "2026-12-11-what-happened.md", "# 2026-12-11\n", false],
  ];
  for (const [what, name, text, allowed] of cases) {
    if ((entryProblems(name, text).length === 0) !== allowed) wrong.push(`${what} is ${allowed ? "refused" : "allowed"}`);
  }
  const next = new Date(new Date(`${LINES_UNTIL}T00:00:00Z`).getTime() + 86_400_000).toISOString().slice(0, 10);
  if (lateLines(`- ${LINES_UNTIL}: a line of the last day.\n- ${LINES_UNTIL}, later: another.\n`).length !== 0) wrong.push("a line of the log's last day is refused");
  if (lateLines(`- ${next}: a line of the day after.\n`).length !== 1) wrong.push("a line dated after the log's last day is allowed");
  return wrong;
}

const problems = selfCheck().map((what) => `scripts/checks/history-entries.mjs: the check no longer holds, ${what}`);
const entries = existsSync(resolve(root, FOLDER)) ? readdirSync(resolve(root, FOLDER), { withFileTypes: true }).sort((a, b) => (a.name < b.name ? -1 : 1)) : [];
for (const entry of entries) {
  const path = `${FOLDER}/${entry.name}`;
  if (!entry.isFile()) problems.push(`${path}: it is not a file, and every entry is a file of this folder`);
  else for (const what of entryProblems(entry.name, readFileSync(resolve(root, path), "utf8"))) problems.push(`${path}: ${what}`);
}
for (const what of lateLines(readFileSync(resolve(root, LOG), "utf8"))) problems.push(`${LOG}: ${what}`);

if (problems.length > 0) {
  for (const problem of problems) console.error(`History: ${problem}`);
  console.error(`History: an entry is one file, \`${FOLDER}/<YYYY-MM-DD>-<a few words>.md\`, that opens with \`# <that date>\` and what happened (${LOG} says how).`);
  process.exit(1);
}
console.log(`History: ${entries.length} entr${entries.length === 1 ? "y" : "ies"} under ${FOLDER}, each a file named by its date; ${LOG} holds the log through ${LINES_UNTIL}.`);
