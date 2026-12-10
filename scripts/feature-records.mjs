// Feature records (docs/features/) are how a later change finds what a feature is, which rule it follows, every
// setting it reads, where its code is and which tests hold it. A record that names a file which has moved is worse
// than none, so this check fails the lint when a record lacks one of its sections, when the index does not list it,
// or when a repository path it gives does not exist.
/* global console, process */
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const folder = resolve(root, "docs/features");
const SECTIONS = ["What it does", "The rule it follows", "Settings", "Where the code lives", "What guards it", "How to change it", "History"];
// A path is a backticked word that starts in one of the repository's top folders and has no space or wildcard.
const PATH = /`((?:apps|packages|tools|tests|scripts|docs|spike|contracts)\/[^`\s*<>{}]+)`/g;

const problems = [];
const index = readFileSync(resolve(folder, "README.md"), "utf8");
const records = readdirSync(folder).filter((f) => f.endsWith(".md") && f !== "README.md").sort();
for (const file of records) {
  const say = (what) => problems.push(`docs/features/${file}: ${what}`);
  const text = readFileSync(resolve(folder, file), "utf8");
  if (!/^# \S/m.test(text)) say("it has no title");
  for (const section of SECTIONS) {
    if (!new RegExp(`^## ${section}\\s*$`, "m").test(text)) say(`it has no "## ${section}" section`);
  }
  if (!index.includes(`(${file})`)) say("the index in docs/features/README.md does not list it");
  for (const [, path] of text.matchAll(PATH)) {
    // A path may carry a line or an anchor after it, and may end a sentence.
    const clean = path.replace(/[#:].*$/, "").replace(/[.,;)]+$/, "");
    if (!existsSync(resolve(root, clean))) say(`it names ${clean}, which does not exist`);
  }
}

if (problems.length > 0) {
  for (const p of problems) console.error(`Feature records: ${p}`);
  console.error("Feature records: a record names real files and has every section (docs/features/README.md).");
  process.exit(1);
}
console.log(`Feature records: ${records.length} record${records.length === 1 ? "" : "s"}, each whole, listed and naming files that exist.`);
