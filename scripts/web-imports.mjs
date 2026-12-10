// The web app is a pure client of the API (ADR 0003): it may import neither the chain package, nor a DEX's SDK, nor
// Anchor, nor the EVM package. ESLint's `no-restricted-imports` rule in eslint.config.js says so, and this check holds
// the rule itself: it lints one line for each import that must be refused, as a file of apps/web, and fails when any of
// them passes. Part of `pnpm lint`, so the rule cannot be dropped or narrowed without the lint saying so.
/* global console, process */
import { ESLint } from "eslint";

const REFUSED = [
  "@launchpad/chain",
  "@launchpad/chain/meteora",
  "@launchpad/evm",
  "@raydium-io/raydium-sdk-v2",
  "@coral-xyz/anchor",
  // Meteora's SDKs are a dependency of packages/chain alone (ADR 0031).
  "@meteora-ag/dynamic-bonding-curve-sdk",
  "@meteora-ag/dynamic-bonding-curve-sdk/math",
  "@meteora-ag/cp-amm-sdk",
];

const eslint = new ESLint();
const passed = [];
for (const specifier of REFUSED) {
  const [result] = await eslint.lintText(`import * as refused from "${specifier}";\nexport default refused;\n`, { filePath: "apps/web/src/web-imports-check.ts" });
  if (!result.messages.some((m) => m.ruleId === "no-restricted-imports" && m.severity === 2)) passed.push(specifier);
}
if (passed.length) {
  console.error(`apps/web may import ${passed.join(", ")}: eslint.config.js no longer refuses it (ADR 0003).`);
  process.exit(1);
}
console.log(`web imports: ${REFUSED.length} server-only imports are refused in apps/web`);
