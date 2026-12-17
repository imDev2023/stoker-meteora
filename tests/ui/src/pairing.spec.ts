// Asset Pairing in the web app: choosing a Quote Asset from the form's rows and its picker, launching against it at the exact Graduation Target, being refused
// one without a price, and trading a coin paired with something other than SOL.
import type { Page } from "@playwright/test";
import { PlatformInfo, PreparedLaunch } from "@launchpad/contract";
import { QUOTES, coinImage, expect, fundQuote, fundedKeypair, launchViaApi, listLaunches, test } from "./fixtures";
import { chooseQuote, expectChosen, openPicker, pairRows, signButton, signing } from "./launchPage";
import { connectTestWallet } from "./wallet";

const group = (page: Page) => page.getByRole("radiogroup", { name: "Pair with" });
const cards = (page: Page) => group(page).getByRole("radio");
/** One asset's card, by its ticker at the start of its name (the card's whole text names the radio). */
const card = (page: Page, ticker: string) => group(page).getByRole("radio", { name: new RegExp(`^${ticker}\\b`) });
const search = (page: Page) => page.getByRole("searchbox", { name: "Search Quote Assets" });
const kinds = (page: Page) => page.getByRole("group", { name: "Kind" });
const terms = (page: Page) => page.getByRole("definition").filter({ hasText: "raised" });

async function connectWallet(page: Page) {
  await connectTestWallet(page, page.getByRole("main").getByRole("button", { name: "Connect wallet" }));
}

async function fillCoin(page: Page, name: string, symbol: string) {
  // A picture of its own per ticker: Copy Protection refuses a second coin with a launched coin's image.
  await page.locator('input[type="file"]').setInputFiles({ name: "coin.png", mimeType: "image/png", buffer: coinImage(symbol) });
  await page.getByLabel("Name").fill(name);
  await page.getByLabel("Ticker").fill(symbol);
}

async function choose(page: Page, ticker: string) {
  await chooseQuote(page, ticker);
  await expectChosen(page, ticker);
}

test("the Quote Asset chooser finds assets by kind, ticker, name or mint, and shows unpriced ones without letting them be chosen", async ({ page }) => {
  await page.goto("/launch");
  // The recommended three lead as rows, SOL chosen; the full picker opens from "Any other asset" (#172).
  await expect(pairRows(page).getByRole("radio", { name: /^SOL\b/ })).toBeChecked();
  await expect(terms(page)).toHaveText("1 SOL raised");
  await openPicker(page);
  await expect(card(page, "SOL")).toBeChecked();

  // SOL first, then what can be launched against, then the rest, each card with what a coin raises in it.
  await expect(cards(page)).toHaveCount(6);
  await expect(cards(page).first()).toHaveAccessibleName(/^SOL\b/);
  await expect(card(page, "USDC")).toHaveAccessibleName(/graduates at 150 USDC/);
  await expect(card(page, "JTO")).toHaveAccessibleName(/graduates at 60 JTO/);
  // The Token-2022 quote with a 1% transfer fee is listed and cannot be chosen: Meteora's curve takes such a mint only
  // with its approval, which it has not given (#71), and the card says so.
  await expect(card(page, "TAXQ")).toBeDisabled();
  await expect(card(page, "TAXQ")).toHaveAccessibleName(/TAXQ is a Token-2022 asset whose features Meteora has to approve before a coin can be paired with it, and it hasn't yet\./);
  await expect(card(page, "BULLWHALE")).toBeDisabled();
  await expect(card(page, "BULLWHALE")).toHaveAccessibleName(/No reliable price for BULLWHALE yet, so its Graduation Target can't be set\./);
  await expect(cards(page).last()).toHaveAccessibleName(/^BULLWHALE\b/);

  // The kinds narrow the cards, each with its count; "All" brings every asset back.
  await expect(kinds(page).getByRole("button")).toHaveText(["All 6", "xStocks 1", "Solana 1", "Currencies 1", "DeFi 1", "Memes 1", "Community 1"]);
  await kinds(page).getByRole("button", { name: /^Currencies/ }).click();
  await expect(cards(page)).toHaveCount(1);
  await expect(card(page, "USDC")).toBeVisible();
  await kinds(page).getByRole("button", { name: /^All/ }).click();
  await expect(cards(page)).toHaveCount(6);

  // By name, by the start of a mint address, and by ticker.
  await search(page).fill("nvidia");
  await expect(cards(page)).toHaveCount(1);
  await expect(card(page, "NVDAx")).toBeVisible();
  await search(page).fill(QUOTES.USDC.toBase58().slice(0, 6));
  await expect(cards(page)).toHaveCount(1);
  await expect(card(page, "USDC")).toBeVisible();
  await search(page).fill("zzzz");
  await expect(page.getByText("No Quote Asset matches “zzzz”.")).toBeVisible();

  // An unpriced asset stays unchosen: its card is disabled, however it is clicked, and the choice stays on SOL.
  await search(page).fill("bull");
  await card(page, "BULLWHALE").click({ force: true });
  await search(page).fill("");
  await expect(card(page, "SOL")).toBeChecked();

  // Keyboard choice: a focused card takes Space, and the choice closes the picker and shows among the recommended three.
  await card(page, "USDC").focus();
  await page.keyboard.press("Space");
  await expect(page.getByRole("dialog", { name: "Pair with" })).toBeHidden();
  await expectChosen(page, "USDC");
  await expect(terms(page)).toHaveText("150 USDC raised");
  await expect(page.getByRole("complementary", { name: "Launch summary" })).toContainText("TICKER paired with USDC");
});

test("a Creator launches a coin paired with a tokenized stock at the exact Graduation Target the transaction fixes", async ({ page, wallet }) => {
  await page.goto("/launch");
  await connectWallet(page);
  await fillCoin(page, "Chip Stock Pair", "CHIP");
  await choose(page, "NVDAx");
  await expect(terms(page)).toHaveText("0.8333 NVDAx raised");

  const prepared = page.waitForResponse((r) => r.url().endsWith("/v1/launches/prepare"));
  await signButton(page).click();
  const target = PreparedLaunch.parse(await (await prepared).json()).graduationTarget;
  // 1 SOL at 150 USD is 150 USD of NVDAx at 180 USD: 0.83333333 at 8 decimals, which the transaction fixes.
  expect(target.raw).toBe("83333333");
  await page.waitForURL(/\/coin\/[1-9A-HJ-NP-Za-km-z]{32,44}$/);
  // One action, one signature: the button prepared, simulated and had the wallet sign the launch once (#172).
  expect(wallet.requests).toHaveLength(1);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(/CHIP paired with NVDAx/);
  await expect(page.getByText("0 of 0.8333 NVDAx raised")).toBeVisible();
  const launch = (await listLaunches()).find((l) => l.mint === page.url().split("/").pop());
  expect(launch).toMatchObject({ graduationTarget: "83333333", quote: { symbol: "NVDAx", decimals: 8 } });
});

test("a Quote Asset that lost its price by launch time is refused with the reason, and nothing is signed", async ({ page, wallet, expectedHttpErrors }) => {
  expectedHttpErrors.push(/\/v1\/launches\/prepare$/);
  const before = await listLaunches();
  await page.goto("/launch");
  await connectWallet(page);
  await fillCoin(page, "Too Late", "LATE");
  await choose(page, "USDC");
  // The page was loaded while the asset had a price; by the time the Creator launches, the API has none for it.
  await page.route("**/v1/launches/prepare", async (route) => {
    const body = route.request().postDataBuffer()!.toString("latin1");
    await route.continue({ postData: Buffer.from(body.replace(QUOTES.USDC.toBase58(), QUOTES.BULLWHALE.toBase58()), "latin1") });
  });
  const refused = page.waitForResponse((r) => r.url().endsWith("/v1/launches/prepare"));
  await signButton(page).click();
  expect((await refused).status()).toBe(422);

  await expect(page.getByRole("main").getByRole("alert")).toHaveText(
    "No reliable price for BULLWHALE yet, so its Graduation Target can't be set.",
  );
  await expect(signing(page)).toBeHidden();
  await expect(signButton(page)).toBeEnabled();
  expect(wallet.requests).toHaveLength(0);
  expect(await listLaunches()).toHaveLength(before.length);
});

test("a trader buys and sells a USDC-paired coin in USDC", async ({ page, wallet, stack }) => {
  const mint = await launchViaApi(await fundedKeypair(), { name: "Dollar Pair", symbol: "DLRP", quote: "USDC" });
  await fundQuote(wallet.keypair.publicKey, "USDC", 50_000_000n);
  await page.goto(`/coin/${mint}`);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(/DLRP paired with USDC/);
  await expect(page.getByText("0 of 150 USDC raised")).toBeVisible();
  await connectTestWallet(page, page.getByRole("main").getByRole("button", { name: "Connect wallet" }));

  // Buying spends the wallet's USDC; the presets are worth about 0.1, 0.5 and 1 SOL.
  const panel = page.getByRole("region", { name: "Trade DLRP" });
  await expect(panel.getByText("Balance 50 USDC")).toBeVisible();
  await expect(panel.getByText("Paid in USDC, fees included.")).toBeVisible();
  for (const preset of ["15 USDC", "75 USDC", "150 USDC"]) await expect(panel.getByRole("button", { name: preset })).toBeVisible();
  await panel.getByRole("button", { name: "15 USDC" }).click();
  // The curve's one fee on 15 USDC, as the API states it for the venue (`feeModel`): Meteora's part and the Platform Fee together.
  const { curve } = PlatformInfo.parse(await (await fetch(`${stack.apiUrl}/v1/platform`)).json()).feeModel;
  const fee = (15_000_000 * curve.traderBps) / 10_000 / 1e6;
  await expect(panel.getByRole("definition").filter({ hasText: new RegExp(`^${String(fee).replace(".", "\\.")} USDC$`) })).toBeVisible();
  await panel.getByRole("button", { name: "Review buy" }).click();
  const buyReview = panel.getByRole("region", { name: "Review your trade" });
  await expect(buyReview).toContainText(/^Your wallet pays 15 USDC and 0\.\d+ SOL in network fees and any account rent\./);
  expect(wallet.requests).toHaveLength(0);
  await buyReview.getByRole("button", { name: "Sign and buy" }).click();
  await expect(panel.getByRole("status")).toHaveText(/^Bought [\d,]+ DLRP\. View transaction$/);
  await expect(panel.getByText("Balance 35 USDC")).toBeVisible();
  // Fees stay out of what the curve raised.
  await expect(page.getByText(`${15 - fee} of 150 USDC raised`)).toBeVisible();
  const history = page.getByRole("region", { name: "Trades" }).getByRole("table");
  await expect(history.getByRole("columnheader", { name: "USDC" })).toBeVisible();
  await expect(history.getByRole("row").nth(1).getByRole("cell").nth(2)).toHaveText("15");

  // Selling pays out USDC.
  await panel.getByRole("button", { name: "Sell", exact: true }).click();
  await panel.getByRole("button", { name: "All" }).click();
  await expect(panel.getByText(/^You get about/)).toBeVisible();
  await panel.getByRole("button", { name: "Review sell" }).click();
  const sellReview = panel.getByRole("region", { name: "Review your trade" });
  await expect(sellReview).toContainText(/^Your wallet receives about 14\.\d+ USDC and pays 0\.\d+ SOL in network fees and any account rent\./);
  await sellReview.getByRole("button", { name: "Sign and sell" }).click();
  await expect(panel.getByRole("status")).toHaveText(/^Sold [\d,]+ DLRP\. View transaction$/);
  await expect(history.getByRole("row")).toHaveCount(3);
  await expect(history.getByRole("row").nth(1).getByRole("cell").nth(0)).toHaveText("Sell");
  expect(wallet.requests).toHaveLength(2);
  // A round trip costs the curve's fee each way, in USDC: about twice the fee on 15 USDC; the network fees were paid in SOL.
  await panel.getByRole("button", { name: "Buy", exact: true }).click();
  const lost = async () => 50 - Number(/[\d.]+/.exec((await panel.getByText(/^Balance [\d.]+ USDC$/).textContent())!)![0]);
  await expect.poll(lost).toBeGreaterThan(2 * fee * 0.95);
  expect(await lost()).toBeLessThan(2 * fee * 1.05);
});
