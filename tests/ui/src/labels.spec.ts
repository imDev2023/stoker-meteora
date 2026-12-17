// Quote Risk Labels in the web app (#11): never beside an asset's name (owner, 2026-10-10), only as further information:
// a section on the coin page of every Launch paired with something other than SOL, and the asset's own page
// (assets.spec.ts). The launch form carries none (owner, 2026-10-25: its "Further information" disclosure was removed).
// Labels inform; none stops a launch or a trade.
import type { Page } from "@playwright/test";
import { coinImage, expect, fundedKeypair, launchViaApi, QUOTES, test } from "./fixtures";
import { chooseQuote, connectWallet, openPicker, pairRows, signButton } from "./launchPage";

const group = (page: Page) => page.getByRole("radiogroup", { name: "Pair with" });
const card = (page: Page, ticker: string) => group(page).getByRole("radio", { name: new RegExp(`^${ticker}\\b`) });

test("the chooser names each Quote Asset's kind and never a label, and choosing a labelled asset stops nothing", async ({ page, wallet }) => {
  await page.goto("/launch");
  await openPicker(page);
  await expect(group(page).getByRole("radio")).toHaveCount(6);

  // No warning sits beside an asset's name: each card says what kind of asset it is (ADR 0010), a fact and not a verdict,
  // in the words of the chips above the cards.
  await expect(page.getByLabel("Quote Risk Labels")).toHaveCount(0);
  await expect(page.getByText("Can freeze wallets")).toHaveCount(0);
  await expect(card(page, "NVDAx")).toHaveAccessibleName(/xStocks/);
  await expect(card(page, "USDC")).toHaveAccessibleName(/Currencies/);
  await expect(card(page, "JTO")).toHaveAccessibleName(/DeFi/);
  await expect(card(page, "BULLWHALE")).toHaveAccessibleName(/Memes/);
  await expect(card(page, "TAXQ")).toHaveAccessibleName(/Community/);

  // Choosing a labelled asset is like choosing any other: the form shows no label and no disclosure for it (the picker
  // closes on the choice; the deepest stock is one of the recommended three, chosen there).
  await page.getByRole("dialog", { name: "Pair with" }).getByRole("button", { name: "Close" }).click();
  await chooseQuote(page, "NVDAx");
  await expect(pairRows(page).getByRole("radio", { name: /^NVDAx\b/ })).toBeChecked();
  await expect(page.locator("details", { hasText: /label|risk|freeze/i })).toHaveCount(0);
  await expect(page.getByRole("list", { name: "NVDAx risk labels" })).toHaveCount(0);

  await connectWallet(page);
  await expect(signButton(page)).toBeEnabled();
  expect(wallet.requests).toHaveLength(0);
});

test("a coin page shows what is known about its Quote Asset, and a SOL-paired coin page shows nothing of the kind", async ({ page, stack }) => {
  const creator = await fundedKeypair();
  // A tokenized stock, whose issuer holds every power a Token-2022 mint can give: Meteora takes it by its token badge.
  const stock = await launchViaApi(creator, { name: "Stock Pair", symbol: "STKP", quote: "NVDAx" });
  await page.goto(`/coin/${stock}`);
  const section = page.getByRole("region", { name: "Paired with NVDAx" });
  await expect(section).toContainText("Every trade of STKP is paid in NVDAx.");
  const labels = section.getByRole("list", { name: "NVDAx risk labels" }).getByRole("listitem");
  await expect(labels).toHaveCount(6);
  await expect(labels.nth(0)).toContainText("Can freeze wallets");
  await expect(labels.nth(0)).toContainText("can freeze any wallet's NVDAx");
  await expect(labels.nth(0)).toContainText("Read from the mint on-chain");
  await expect(labels.nth(1)).toContainText("Issuer can move tokens");
  await expect(labels.nth(2)).toContainText("Can pause transfers");
  // The ticker in the heading is the way to the asset's page (owner, 2026-10-31: no "Everything about" link).
  await expect(section.getByRole("heading", { level: 2 }).getByRole("link", { name: "NVDAx" })).toHaveAttribute("href", `/assets/${QUOTES.NVDAx.toBase58()}`);
  await expect(page.getByRole("region", { name: "NVDAx", exact: true }).getByRole("heading", { level: 2 }).getByRole("link", { name: "NVDAx" })).toHaveAttribute("href", `/assets/${QUOTES.NVDAx.toBase58()}`);

  // An asset that charges a fee on transfers is listed and cannot be paired on Meteora (#71): the API refuses a launch
  // against it in words, so no coin's page ever carries its labels, and its own page does.
  const form = new FormData();
  form.set("creator", creator.publicKey.toBase58());
  form.set("quoteMint", QUOTES.TAXQ.toBase58());
  form.set("name", "Taxed Pair");
  form.set("symbol", "TXP");
  form.set("image", new Blob([new Uint8Array(coinImage("TXP"))], { type: "image/png" }), "coin.png");
  const refused = await fetch(`${stack.apiUrl}/v1/launches/prepare`, { method: "POST", body: form });
  expect(refused.status).toBe(422);
  expect(((await refused.json()) as { error: string }).error).toMatch(/^TAXQ is a Token-2022 asset whose features Meteora has to approve/);
  await page.goto(`/assets/${QUOTES.TAXQ.toBase58()}`);
  const own = page.getByRole("list", { name: "TAXQ risk labels" }).getByRole("listitem");
  await expect(own).toHaveCount(3);
  await expect(own.nth(0)).toContainText("Not on the verified list");
  await expect(own.nth(0)).toContainText("From the local token list");
  await expect(own.nth(1)).toContainText("Low liquidity");
  await expect(own.nth(2)).toContainText("1% transfer fee");
  await expect(own.nth(2)).toContainText("The issuer withholds 1% of every transfer of TAXQ");
  await expect(own.nth(2)).toContainText("Read from the mint on-chain");
  await expect(page.getByRole("main")).toContainText("TAXQ is a Token-2022 asset whose features Meteora has to approve before a coin can be paired with it, and it hasn't yet.");

  const plain = await launchViaApi(creator, { name: "Plain Pair", symbol: "PLN" });
  await page.goto(`/coin/${plain}`);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(/PLN paired with SOL/);
  await expect(page.getByRole("region", { name: /^Paired with/ })).toHaveCount(0);
});
