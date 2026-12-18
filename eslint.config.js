// @ts-check
import js from "@eslint/js";
import tseslint from "typescript-eslint";

export default tseslint.config(
  {
    ignores: [
      "**/node_modules/",
      "**/.next*/",
      "**/.open-next/",
      "**/.wrangler/",
      "**/dist/",
      "**/next-env.d.ts",
      // TradingView's Advanced Charts, fetched at build time and never committed (ADR 0017).
      "apps/web/public/charting_library/",
      "**/test-results/",
      "**/playwright-report/",
      "research/",
      "spike/",
      // The EVM contracts' Foundry dependencies and build output, fetched by contracts/script/deps.sh (#241).
      "contracts/lib/",
      "contracts/out/",
      "contracts/cache/",
      "tools/localnet/.ledger/",
      ".claude/",
    ],
  },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    // The web app is a pure client of the API: transactions are built server-side only (ADR 0003), so nothing
    // that builds one may reach the browser bundle. Meteora's SDKs are a dependency of packages/chain alone (ADR 0031).
    files: ["apps/web/**"],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          patterns: [
            { group: ["@launchpad/chain", "@launchpad/chain/*"], message: "Transactions are built by the API (ADR 0003); the web app calls it." },
            { group: ["@meteora-ag/*", "@meteora-ag/*/*"], message: "Meteora's SDKs are packages/chain's alone (ADR 0003, ADR 0031); the web app calls the API." },
            { group: ["@coral-xyz/anchor", "@coral-xyz/anchor/*"], message: "Instruction building is server-only (ADR 0003)." },
            { group: ["@launchpad/evm", "@launchpad/evm/*"], message: "The EVM chains' transactions and reads are the API's (ADR 0003, #252); the web app calls it." },
          ],
        },
      ],
    },
  },
  {
    // The venue seam (stoker-meteora #21, ADR 0031): the API reaches the chain for a coin through the `Venue` interface
    // (apps/api/src/venues/venue.ts). `@launchpad/chain` holds what belongs to no venue and is anyone's to import; a
    // venue's own entry of the package (`@launchpad/chain/meteora`) is its folder's alone, and so is a file of the
    // package named by its path, which would slip past the entry. A venue that is added brings its folder to `ignores`.
    files: ["apps/api/src/**"],
    ignores: ["apps/api/src/venues/meteora/**"],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          patterns: [{ group: ["@launchpad/chain/*"], message: "A venue's entry of packages/chain is imported only by that venue's folder under apps/api/src/venues; reach the chain through the Venue interface (docs/features/venue-seam.md)." }],
        },
      ],
    },
  },
);
