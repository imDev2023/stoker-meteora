// A share card is drawn by Satori in the Worker, which reads no stylesheet, so `CARD` in src/lib/share.tsx writes
// Teal's dark colours out a second time. This check holds that copy to its source: every colour of `CARD` must be the
// token of Teal's dark block in globals.css that it stands for, or the lint fails and names the two values. Until
// 2026-12-10 nothing compared them, and three of the nine had drifted when the dark inks were lifted.
// Run: node apps/web/scripts/card.mjs
/* global console, process, URL */
import { readFileSync } from "node:fs";
import { rgba, variant } from "./tokens.mjs";

/** Each colour of `CARD` and the role token it copies. */
const ROLES = {
  canvas: "bg",
  surface: "surface",
  line: "line",
  ink: "ink",
  ink2: "ink-2",
  ink3: "ink-3",
  accent: "accent",
  heatLow: "heat-low",
  heatHigh: "heat-high",
};

const source = readFileSync(new URL("../src/lib/share.tsx", import.meta.url), "utf8");
const block = source.match(/export const CARD = \{([^}]*)\} as const;/)?.[1];
if (!block) {
  console.error("card.mjs: src/lib/share.tsx no longer declares `export const CARD = { ... } as const;`, so its colours cannot be checked");
  process.exit(1);
}
const card = Object.fromEntries([...block.matchAll(/(\w+):\s*"([^"]+)"/g)].map((m) => [m[1], m[2]]));
const tokens = variant("teal", true);

const same = (a, b) => a.every((c, i) => Math.abs(c - b[i]) < 0.001);
const problems = [];
for (const key of new Set([...Object.keys(ROLES), ...Object.keys(card)])) {
  const role = ROLES[key];
  if (!role) problems.push(`CARD.${key} copies no token this check knows: name its token in ROLES (apps/web/scripts/card.mjs)`);
  else if (!(key in card)) problems.push(`CARD.${key} is gone from src/lib/share.tsx, but this check still holds it to --${role}`);
  else {
    const mine = rgba(card[key]);
    const theirs = rgba(tokens[role] ?? "");
    if (!mine) problems.push(`CARD.${key} is "${card[key]}", which is not a colour this check can read`);
    else if (!theirs) problems.push(`--${role} did not resolve to a colour in Teal's dark block`);
    else if (!same(mine, theirs)) problems.push(`CARD.${key} is ${card[key]}, and --${role} in Teal's dark block is ${tokens[role]}`);
  }
}

if (problems.length) {
  console.error(`The share card's colours differ from Teal's dark block of globals.css:\n${problems.map((p) => `  ${p}`).join("\n")}`);
  console.error("Change CARD in apps/web/src/lib/share.tsx to the block's values and re-shoot the four share-*.png baselines.");
  process.exit(1);
}
console.log(`share card: ${Object.keys(ROLES).length} colours match Teal's dark block.`);
