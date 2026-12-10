// @ts-check
import js from "@eslint/js";
import tseslint from "typescript-eslint";

/**
 * The names of `@launchpad/chain` that belong to no venue (stoker-meteora #21, `docs/features/venue-seam.md`): Solana's
 * and SPL's own plumbing, the launch shape, which is the product's on every venue, and accounts of ours. Every other
 * name is LaunchLab's or CPMM's (a PDA, a coder, a curve, a pool, a rule, a claim), and a venue that is added to
 * `packages/chain` adds none here: `apps/api` reaches a venue's modules through its implementation of `Venue` alone.
 */
const VENUE_NEUTRAL_CHAIN_NAMES = [
  // The cluster and wrapped SOL.
  "Cluster", "WSOL_MINT",
  // Transactions as Solana has them: raw ones for the Indexer, signed and unsigned ones, a trade's steps.
  "RawTransaction", "writableAccounts", "signedTransaction", "UnsignedTransaction", "PreparedTrade", "TradeStep", "TransactionTooLargeError",
  "loadLookupTable", "temporaryTokenAccount",
  // Token accounts, mints and Token-2022's transfer fee.
  "readTokenHoldings", "readQuoteMints", "QuoteMintInfo", "MintControls", "readTransferFees", "transferFeeBps", "transferFeeOf", "withheldFee",
  "grossForNet", "TransferFee", "rewardTaxFee", "minAmountOut",
  // Plain transfers of ours: the sweep, the Creator Forward, an airdrop.
  "sweepInstructions", "SweepToken", "creatorForwardInstructions", "decodeTokenTransfers", "planAirdrop", "prepareAirdrop",
  // The SOL route: Jupiter's swap, and the shape any route source answers in.
  "jupiterSwapIn", "JUPITER_API", "SolSwap", "routedQuoteAccount", "ROUTE_TOLERANCE_BPS",
  // The launch shape and a Creator Lock's figures, the same on every venue.
  "LAUNCH_SHAPE", "supplyShare", "CreatorLock",
  // The operations wallet's own seeded accounts for a coin's liquidity.
  "liquidityCoinAccount", "openSeededTokenAccount", "rewardLiquidityQuoteAccount",
];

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
    // The web app is a pure client of the API: transactions are built server-side only (ADR 0003), and the Raydium
    // SDK is GPL, so none of it may reach the browser bundle. Meteora's SDKs are MIT, and kept out all the same: they
    // are a dependency of packages/chain alone (ADR 0031).
    files: ["apps/web/**"],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          patterns: [
            { group: ["@launchpad/chain", "@launchpad/chain/*"], message: "Transactions are built by the API (ADR 0003); the web app calls it." },
            { group: ["@raydium-io/*"], message: "The Raydium SDK is GPL and server-only (ADR 0003)." },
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
    // (apps/api/src/venues/venue.ts). Only a venue's own implementation may import its DEX's modules of packages/chain;
    // every other file of the API takes the venue-neutral names alone.
    files: ["apps/api/src/**"],
    ignores: ["apps/api/src/venues/launchlab/**", "apps/api/src/venues/meteora/**"],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          paths: [
            {
              name: "@launchpad/chain",
              allowImportNames: VENUE_NEUTRAL_CHAIN_NAMES,
              message:
                "A venue's module of packages/chain is imported only by that venue's folder under apps/api/src/venues; reach the chain through the Venue interface (docs/features/venue-seam.md).",
            },
          ],
          // A venue's own entry of the package (`@launchpad/chain/meteora`) and a file named by its path would slip past
          // the names above: each is its venue's folder's alone, and that folder is added to `ignores` with the venue.
          patterns: [{ group: ["@launchpad/chain/*"], message: "A venue's entry of packages/chain is imported only by that venue's folder under apps/api/src/venues (docs/features/venue-seam.md)." }],
        },
      ],
    },
  },
);
