// Graduation in the web app, on Meteora (ADR 0031): a trader buys out a curve, the coin page follows the coin into its
// DAMM v2 pool, and the same page then trades there. The graduation watch graduates the coin, as the platform's keeper.
import type { Page } from "@playwright/test";
import type { VersionedTransaction } from "@solana/web3.js";
import { PlatformInfo } from "@launchpad/contract";
import { coinBalance, expect, fundedKeypair, graduate, launchViaApi, listLaunches, stackEnv, test, tradeViaApi } from "./fixtures";
import { connectTestWallet } from "./wallet";

/**
 * The venue's own programs, as the read API names them (`venuePrograms`): which one a trade invokes shows where it
 * traded, the Dynamic Bonding Curve while the coin is on its curve and DAMM v2 once it has graduated.
 */
const venuePrograms = async () => PlatformInfo.parse(await (await fetch(`${stackEnv().apiUrl}/v1/platform`)).json()).venuePrograms;

const invokes = (tx: VersionedTransaction) =>
  tx.message.compiledInstructions.map((ix) => tx.message.staticAccountKeys[ix.programIdIndex]!.toBase58());

const panel = (page: Page) => page.getByRole("region", { name: /^Trade( |$)/ });
const progress = (page: Page) => page.getByRole("region", { name: "Graduation" });
const review = (page: Page) => page.getByRole("region", { name: "Review your trade" });

async function connectWallet(page: Page) {
  await connectTestWallet(page, page.getByRole("main").getByRole("button", { name: "Connect wallet" }));
  await expect(page.getByRole("button", { name: "Review buy" })).toBeVisible();
}

/** Types an amount, reviews, signs in the wallet, and waits for the confirmation. */
async function tradeOnPage(page: Page, side: "buy" | "sell", amount: string | "All", confirm: RegExp) {
  await page.getByRole("group", { name: "Buy or sell" }).getByRole("button", { name: side === "buy" ? "Buy" : "Sell" }).click();
  if (amount === "All") await page.getByRole("button", { name: "All", exact: true }).click();
  else await page.getByLabel("You pay").fill(amount);
  await expect(page.getByText("You get about")).toBeVisible();
  await page.getByRole("button", { name: side === "buy" ? "Review buy" : "Review sell" }).click();
  await review(page).getByRole("button", { name: side === "buy" ? "Sign and buy" : "Sign and sell" }).click();
  await expect(page.getByRole("status")).toHaveText(confirm);
}

test("a coin graduates from the curve to its Meteora pool and keeps trading on the same page", async ({ page, wallet }) => {
  const { curve: CURVE, pool: POOL } = await venuePrograms();
  const creator = await fundedKeypair();
  const mint = await launchViaApi(creator, { name: "Summit Push", symbol: "SUMT", description: "Bought out in one go." });
  await page.goto(`/coin/${mint}`);
  await connectWallet(page);

  // The buy that takes the rest of the curve says so before signing.
  await page.getByLabel("You pay").fill("2");
  await expect(page.getByText(/takes the last coins on the curve and starts graduation/)).toBeVisible();
  await page.getByRole("button", { name: "Review buy" }).click();
  await review(page).getByRole("button", { name: "Sign and buy" }).click();
  await expect(page.getByRole("status")).toHaveText(/^Bought [\d,]+ SUMT\. View transaction$/);
  expect(invokes(wallet.requests.at(-1)!)).toContain(CURVE);

  // Sold out: the page shows the Launch graduating and trading paused while the coin moves, and names no other venue.
  await expect(progress(page).getByText("100%")).toBeVisible();
  await expect(progress(page)).toContainText("The coin is moving to its own Meteora pool, which takes about a minute.");
  await expect(panel(page)).toContainText("Trading pauses while the coin moves to its Meteora pool, and opens here again within about a minute.");
  await expect(page.getByLabel("You pay")).toBeHidden();
  await expect(page.getByRole("main")).not.toContainText(/Raydium|LaunchLab|CPMM/);

  // The graduation watch graduates it; the page picks that up by itself.
  await graduate(mint);
  await expect(progress(page).getByText("Graduated", { exact: true })).toBeVisible({ timeout: 20_000 });
  await expect(progress(page).getByRole("link", { name: "Meteora pool" })).toBeVisible();
  await expect(page.getByLabel("You pay")).toBeVisible();
  await expect(panel(page)).toContainText("This coin trades in its Meteora pool now.");

  // A buy now goes through the pool, with the pool's fees: one amount, the rates on the Fees page alone (owner, 2026-10-30).
  await page.getByLabel("You pay").fill("0.1");
  const quote = page.locator("dl").filter({ hasText: "You get about" });
  await expect(quote).toContainText("Meteora's pool fee and the platform's");
  await expect(quote.getByRole("link", { name: "Every fee, explained" })).toHaveAttribute("href", "/fees");
  for (const row of ["Meteora keeps", "Meteora 0.", "Platform fee", "Creator fee"]) await expect(quote).not.toContainText(row);
  await expect(page.getByText(/takes the last coins on the curve/)).toBeHidden();
  const before = await coinBalance(wallet.keypair, mint);
  const requests = wallet.requests.length;
  await tradeOnPage(page, "buy", "0.1", /^Bought [\d,]+ SUMT\. View transaction$/);
  expect(wallet.requests).toHaveLength(requests + 1);
  expect(invokes(wallet.requests.at(-1)!)).toContain(POOL);
  expect(invokes(wallet.requests.at(-1)!)).not.toContain(CURVE);
  expect(await coinBalance(wallet.keypair, mint)).toBeGreaterThan(before);

  // A sell pays every fee in SOL too: a Meteora pool of ours takes its fee in the Quote Asset on a buy and on a sell,
  // so the line names no coins.
  await page.getByRole("group", { name: "Buy or sell" }).getByRole("button", { name: "Sell" }).click();
  await page.getByRole("button", { name: "50%", exact: true }).click();
  await expect(page.getByText("The coins you sell go to the coin's Meteora pool.")).toBeVisible();
  await expect(quote).toContainText(/Fees[\d.,\s]+SOL/);
  await expect(quote).not.toContainText(/Fees[\d.,\s]+SOL \+/);
  await expect(quote).toContainText("Meteora's pool fee and the platform's");
  const held = await coinBalance(wallet.keypair, mint);
  await page.getByRole("button", { name: "Review sell" }).click();
  await review(page).getByRole("button", { name: "Sign and sell" }).click();
  await expect(page.getByRole("status")).toHaveText(/^Sold [\d,]+ SUMT\. View transaction$/);
  expect(invokes(wallet.requests.at(-1)!)).toContain(POOL);
  expect(await coinBalance(wallet.keypair, mint)).toBe(held - held / 2n);

  // The history keeps the curve trades and marks where the pool's begin.
  const history = page.getByRole("region", { name: "Trades" }).locator("tbody tr");
  await expect(history).toHaveCount(4);
  await expect(history.nth(2)).toHaveText("Graduated to its Meteora pool");
  await expect(history.nth(0)).toContainText("Sell");
  await expect(history.nth(1)).toContainText("Buy");
  await expect(history.nth(3)).toContainText("Buy");

  // The board shows it graduated too.
  await page.goto("/coins");
  // A row is a list item whose coin link is the coin cell alone (the CA and explorer controls close the row, #161).
  const row = page.getByRole("list", { name: "Coins" }).getByRole("listitem").filter({ has: page.locator(`a[href="/coin/${mint}"]`) });
  await expect(row).toContainText("Graduated");
  const [launch] = (await listLaunches()).filter((l) => l.mint === mint);
  expect(launch?.curve.status).toBe("graduated");
});

test("a trader can sell out of a graduated coin they bought on the curve", async ({ page, wallet }) => {
  // The wallet buys on the curve, then someone else buys it out and the graduation watch graduates it.
  const creator = await fundedKeypair();
  const mint = await launchViaApi(creator, { name: "Early Bird", symbol: "EARLY" });
  await page.goto(`/coin/${mint}`);
  await connectWallet(page);
  await page.getByLabel("You pay").fill("0.2");
  await page.getByRole("button", { name: "Review buy" }).click();
  await review(page).getByRole("button", { name: "Sign and buy" }).click();
  await expect(page.getByRole("status")).toHaveText(/^Bought [\d,]+ EARLY\. View transaction$/);

  const whale = await fundedKeypair(5);
  await tradeViaApi(whale, mint, "buy", 2_000_000_000n);
  await graduate(mint);
  await expect(progress(page).getByText("Graduated", { exact: true })).toBeVisible({ timeout: 20_000 });

  await tradeOnPage(page, "sell", "All", /^Sold [\d,]+ EARLY\. View transaction$/);
  expect(invokes(wallet.requests.at(-1)!)).toContain((await venuePrograms()).pool);
  expect(await coinBalance(wallet.keypair, mint)).toBe(0n);
});
