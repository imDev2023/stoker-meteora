// The colour tokens of globals.css as a browser resolves them, for the lints that read them (contrast.mjs, card.mjs):
// every `:root` rule at the top level of the stylesheet, matched against a variant's `data-theme` and `data-scheme`
// and laid over one another by specificity and then by source order, which is the cascade. A dark variant therefore
// starts from everything the bare `:root` rules declare (the on-pairs, the mark's tile) and takes the dark blocks over
// it, exactly as the page does; reading the dark blocks alone left five text-on-fill pairs unchecked in every dark
// scheme until 2026-12-10.
/* global URL */
import { readFileSync } from "node:fs";

// Resolved from this file, never from the cwd, so it runs from any directory.
const css = readFileSync(new URL("../src/app/globals.css", import.meta.url), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");

/** The directions the stylesheet carries; `src/lib/theme.ts` holds the same list for the site. */
export const THEMES = ["teal", "cobalt", "violet"];

/** The stylesheet's top-level rules as [selector, body], in source order; an at-rule's block (a media query, keyframes) is passed over whole. */
function topLevelRules() {
  const out = [];
  let at = 0;
  while (at < css.length) {
    const open = css.indexOf("{", at);
    if (open < 0) break;
    const selector = css.slice(at, open).trim();
    let depth = 1;
    let close = open + 1;
    for (; close < css.length && depth > 0; close++) {
      if (css[close] === "{") depth += 1;
      else if (css[close] === "}") depth -= 1;
    }
    if (!selector.startsWith("@")) out.push([selector, css.slice(open + 1, close - 1)]);
    at = close;
  }
  return out;
}

/**
 * Every rule that sets custom properties on the root, with the conditions of each of its selectors: the theme and the
 * scheme it asks for (null for either one it does not name) and its specificity, the number of attributes it names.
 */
function rootRules() {
  const out = [];
  for (const [selectorList, body] of topLevelRules()) {
    const selectors = [];
    for (const selector of selectorList.split(",").map((s) => s.replace(/\s+/g, " ").trim())) {
      const m = selector.match(/^:root((?:\[data-(?:theme|scheme)="\w+"\])*)$/);
      if (!m) continue;
      const attrs = [...m[1].matchAll(/\[data-(theme|scheme)="(\w+)"\]/g)];
      selectors.push({
        theme: attrs.find((a) => a[1] === "theme")?.[2] ?? null,
        scheme: attrs.find((a) => a[1] === "scheme")?.[2] ?? null,
        specificity: attrs.length,
      });
    }
    if (!selectors.length) continue;
    const vars = {};
    for (const v of body.matchAll(/--([\w-]+):\s*([^;]+);/g)) vars[v[1]] = v[2].trim();
    if (Object.keys(vars).length) out.push({ selectors, vars });
  }
  return out;
}

const RULES = rootRules();
if (!RULES.length) throw new Error("globals.css has no :root rule that sets a custom property: the token reader no longer understands the stylesheet");

/** The resolved token set of one variant: what `<html data-theme={theme} data-scheme={dark ? "dark" : "light"}>` computes. */
export function variant(theme, dark) {
  const scheme = dark ? "dark" : "light";
  const matched = [];
  RULES.forEach((rule, order) => {
    const hits = rule.selectors.filter((s) => (s.theme === null || s.theme === theme) && (s.scheme === null || s.scheme === scheme));
    if (hits.length) matched.push({ specificity: Math.max(...hits.map((s) => s.specificity)), order, vars: rule.vars });
  });
  matched.sort((a, b) => a.specificity - b.specificity || a.order - b.order);
  const vars = {};
  for (const m of matched) Object.assign(vars, m.vars);
  // The on-pairs point at other roles; follow them.
  for (let pass = 0; pass < 4; pass++) {
    for (const [k, v] of Object.entries(vars)) {
      const ref = v.match(/^var\(--([\w-]+)\)$/);
      if (ref && vars[ref[1]]) vars[k] = vars[ref[1]];
    }
  }
  return vars;
}

const hex = (s) => s.match(/^#([0-9a-f]{6})$/i)?.[1];
/** A colour as [r, g, b, alpha], from a hex, an `rgb(r g b / a%)` or an `rgba(r, g, b, a)`; null for anything else. */
export const rgba = (s) => {
  const h = hex(s);
  if (h) return [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16)).concat(1);
  const modern = s.match(/^rgb\((\d+) (\d+) (\d+)(?: \/ (\d+)%)?\)$/);
  if (modern) return [+modern[1], +modern[2], +modern[3], modern[4] ? +modern[4] / 100 : 1];
  const legacy = s.match(/^rgba\((\d+), (\d+), (\d+), ([\d.]+)\)$/);
  return legacy ? [+legacy[1], +legacy[2], +legacy[3], +legacy[4]] : null;
};
