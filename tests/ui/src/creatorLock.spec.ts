// The Creator Lock on the site, on Meteora (ADR 0023, ADR 0031, #211, stoker-meteora #18): a Creator locks one of the
// venue's steps of the supply on the launch form, a Reward Launch and a Stoke Launch are told plainly they have none,
// every visitor sees a lock as the coin page's fourth trust mark at each of its three stages (before the curve sells
// out, until its release, released), the Creator's own wallet is shown its claim, and the board's card carries a badge
// for a coin with a lock and for no other.
//
// A lock here is released 7 or 30 days after its curve sells out, which no run can wait for: a released lock is shown
// the chain's own answer a week on, and the claim that lands on the chain is `tests/backend/src/meteora-lock.test.ts`,
// on an API whose lock day is seconds long.
import type { Page } from "@playwright/test";
import { LAMPORTS_PER_SOL, type Keypair } from "@solana/web3.js";
import { CreatorLockStatus, PlatformInfo, PreparedLaunch } from "@launchpad/contract";
import { expect, fundedKeypair, graduate, launchViaApi, LIQUIDITY_LAUNCH, listLaunches, stackEnv, test, tradeViaApi } from "./fixtures";
import { connectWallet, fillForm, formAlert, signButton, summary } from "./launchPage";
import { connectTestWallet, installTestWallet } from "./wallet";

const DAY = 86_400;

const marks = (page: Page) => page.getByRole("button", { name: /^Before you buy:/ });
const trustPanel = (page: Page) => page.locator("#trust-panel");
const claimCard = (page: Page) => page.getByRole("region", { name: "Your Creator Lock" });
const lockChoice = (page: Page) => page.getByRole("radiogroup", { name: "Creator Lock" });

/** The lock as the API reads it from the chain; null (404) for a coin without one. */
async function lockOf(mint: string) {
  const res = await fetch(`${stackEnv().apiUrl}/v1/launches/${mint}/lock`);
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`reading the lock of ${mint} failed: ${res.status} ${await res.text()}`);
  return CreatorLockStatus.parse(await res.json());
}

/** The next launch the page prepares, as the API answered it, with the form fields it sent. */
function nextPrepare(page: Page) {
  return page
    .waitForResponse((r) => r.request().method() === "POST" && new URL(r.url()).pathname === "/v1/launches/prepare")
    .then(async (r) => ({ body: r.request().postData() ?? "", ok: r.ok(), json: (await r.json()) as unknown }));
}

/** Sells a curve out with one buy from a trader of its own, then has the graduation watch graduate it. */
async function sellOutAndGraduate(mint: string) {
  await tradeViaApi(await fundedKeypair(5), mint, "buy", BigInt(2 * LAMPORTS_PER_SOL));
  await graduate(mint);
}

async function openTrust(page: Page) {
  await marks(page).click();
  await expect(trustPanel(page)).toBeVisible();
}

test("a Creator locks part of the supply on the form, and the coin carries the lock on-chain, in the API and on its page", async ({ page, wallet }) => {
  expect(wallet.requests).toHaveLength(0);
  await page.goto("/launch");
  await connectWallet(page);
  await fillForm(page, { name: "Vault Keeper", symbol: "VLTK" });

  // Off by default: a launch without a lock is today's launch.
  await expect(lockChoice(page).getByRole("radio", { name: /^No lock/ })).toBeChecked();
  await expect(page.getByRole("group", { name: "Lock size" })).toHaveCount(0);
  await expect(summary(page)).not.toContainText("Creator Lock");

  // On, the form offers the venue's own steps and nothing between (`creatorLockSteps` on GET /v1/platform), starting
  // at the smallest size and the longest time, each released all at once, so there is no choice of how it unlocks.
  const steps = PlatformInfo.parse(await (await fetch(`${stackEnv().apiUrl}/v1/platform`)).json()).creatorLockSteps;
  expect(steps).toEqual({ sizesBps: [500, 1_000, 2_000], cliffSeconds: [7 * DAY, 30 * DAY] });
  await lockChoice(page).getByText("Lock coins for yourself").click();
  const sizes = page.getByRole("group", { name: "Lock size" });
  const times = page.getByRole("group", { name: "Locked for" });
  await expect(sizes.getByRole("button")).toHaveText(["5%", "10%", "20%"]);
  await expect(times.getByRole("button")).toHaveText(["7 days", "30 days"]);
  await expect(page.getByRole("group", { name: "Unlocks" })).toHaveCount(0);
  await expect(sizes.getByRole("button", { name: "5%", exact: true })).toHaveAttribute("aria-pressed", "true");
  await expect(times.getByRole("button", { name: "30 days" })).toHaveAttribute("aria-pressed", "true");
  await sizes.getByRole("button", { name: "10%", exact: true }).click();
  await times.getByRole("button", { name: "7 days" }).click();

  // The summary says the lock in one sentence, and the form what it does to the opening price, from two launch quotes.
  await expect(summary(page)).toContainText("Creator Lock10% of the supply is locked for the Creator; all of it unlocks 7 days after the curve sells out.");
  await expect(page.getByText(/the same raise buys fewer VLTK, so the curve opens about \d+% higher\. The price at graduation is the same\./)).toBeVisible();

  const prepared = nextPrepare(page);
  await signButton(page).click();
  const answer = await prepared;
  expect(answer.ok).toBe(true);
  expect(answer.body).toMatch(/name="lockBps"\r\n\r\n1000\r\n/);
  expect(answer.body).toMatch(/name="lockCliffSeconds"\r\n\r\n604800\r\n/);
  expect(answer.body).not.toContain('name="lockUnlockSeconds"');
  const launch = PreparedLaunch.parse(answer.json);
  await page.waitForURL(`**/coin/${launch.mint}`);

  // On-chain (read back through the API's chain reader) and in the coin's listing.
  const terms = { bps: 1_000, amount: "100000000000000000", cliffSeconds: 7 * DAY, unlockSeconds: 0 };
  expect((await listLaunches()).find((l) => l.mint === launch.mint)?.creatorLock).toEqual(terms);
  expect(await lockOf(launch.mint)).toMatchObject({ terms, curve: "live", unlockStartsAt: null, stillLocked: terms.amount });

  // Its page: the fourth mark, and its row in the card, in the words before the curve sells out.
  await expect(marks(page)).toContainText("10% locked");
  await openTrust(page);
  await expect(trustPanel(page)).toContainText("10% of the supply is locked for the Creator; all of it unlocks 7 days after the curve sells out.");
  await expect(trustPanel(page)).toContainText("A coin that never sells out never unlocks.");
  // The Creator sees their claim waiting for the sell-out, which is what starts the lock's clock.
  await expect(claimCard(page)).toContainText("The clock starts when VLTK's curve sells out. Nothing unlocks for 7 days after that.");
  await expect(claimCard(page).getByRole("button", { name: "Claim VLTK" })).toBeDisabled();
});

test("a Reward Launch and a Stoke Launch are told plainly that they have no Creator Lock, and launch without one", async ({ page, wallet }) => {
  expect(wallet.requests).toHaveLength(0);
  await page.goto("/launch");
  await connectWallet(page);
  await fillForm(page, { name: "Taxed Not Locked", symbol: "TXNL" });
  const type = page.getByRole("radiogroup", { name: "Launch type" });
  const section = page.getByRole("region", { name: "Creator Lock" });

  // A standard coin with a lock chosen: the summary carries it.
  await lockChoice(page).getByText("Lock coins for yourself").click();
  await page.getByRole("group", { name: "Lock size" }).getByRole("button", { name: "10%", exact: true }).click();
  await expect(summary(page)).toContainText("Creator Lock10% of the supply is locked for the Creator");

  // A Reward Launch: the choice gives way to one plain sentence, and the summary's row goes with it.
  await type.getByText("Reward Launch, paid in the coin").click();
  await expect(section).toContainText("A Reward Launch has no Creator Lock: a coin with a tax can't hold coins back for its Creator. Choose Standard to lock coins for yourself.");
  await expect(lockChoice(page)).toHaveCount(0);
  await expect(page.getByRole("group", { name: "Lock size" })).toHaveCount(0);
  await expect(summary(page)).not.toContainText("Creator Lock");

  // A Stoke Launch says the same in its own name.
  await type.getByText(LIQUIDITY_LAUNCH.name).click();
  await expect(section).toContainText(`A ${LIQUIDITY_LAUNCH.name} has no Creator Lock: a coin with a tax can't hold coins back for its Creator.`);
  await expect(summary(page)).not.toContainText("Creator Lock");

  // Back on Standard the lock the Creator had chosen is there again, as they left it.
  await type.getByText("Standard", { exact: true }).click();
  await expect(lockChoice(page).getByRole("radio", { name: /^Lock coins for yourself/ })).toBeChecked();
  await expect(page.getByRole("group", { name: "Lock size" }).getByRole("button", { name: "10%", exact: true })).toHaveAttribute("aria-pressed", "true");
  await expect(summary(page)).toContainText("Creator Lock10% of the supply is locked for the Creator");

  // Launched as a Reward Launch, it carries no lock: none is sent, none is on the chain, and its page has three marks.
  await type.getByText("Reward Launch, paid in the coin").click();
  const prepared = nextPrepare(page);
  await signButton(page).click();
  const answer = await prepared;
  expect(answer.ok).toBe(true);
  expect(answer.body).toMatch(/name="rewardTax"\r\n\r\n100\r\n/);
  expect(answer.body).not.toContain('name="lockBps"');
  expect(answer.body).not.toContain('name="lockCliffSeconds"');
  const launch = PreparedLaunch.parse(answer.json);
  await page.waitForURL(`**/coin/${launch.mint}`);
  expect((await listLaunches()).find((l) => l.mint === launch.mint)).toMatchObject({ venue: "meteora", creatorLock: null, rewardTax: { bps: 100 } });
  expect(await lockOf(launch.mint)).toBeNull();
  await expect(marks(page)).not.toContainText("locked");
  await expect(claimCard(page)).toHaveCount(0);
});

test("a coin launched from the form without a lock has none on-chain, and its page shows three marks and no claim", async ({ page, wallet }) => {
  expect(wallet.requests).toHaveLength(0);
  await page.goto("/launch");
  await connectWallet(page);
  await fillForm(page, { name: "Open Hand", symbol: "OPHD" });
  const prepared = nextPrepare(page);
  await signButton(page).click();
  const answer = await prepared;
  expect(answer.body).not.toContain('name="lockBps"');
  const launch = PreparedLaunch.parse(answer.json);
  await page.waitForURL(`**/coin/${launch.mint}`);
  expect((await listLaunches()).find((l) => l.mint === launch.mint)?.creatorLock).toBeNull();
  expect(await lockOf(launch.mint)).toBeNull();
  await expect(marks(page)).toContainText("Top 10");
  await expect(marks(page)).not.toContainText("locked");
  await expect(claimCard(page)).toHaveCount(0);
});

test.describe("a lock the API refuses", () => {
  test.use({ expectedHttpErrors: [/\/v1\/launches\/prepare$/] });

  test("is refused in the form before the wallet is asked to sign", async ({ page, wallet }) => {
    // The rule's cap can move between the page's load and the prepare (a Quote Registry refresh): the API refuses, and
    // the form says so where the action is, with nothing signed.
    await page.route("**/v1/launches/prepare", (route) =>
      route.fulfill({ status: 400, contentType: "application/json", body: JSON.stringify({ error: "A Creator can lock 10% of the supply at most." }) }),
    );
    await page.goto("/launch");
    await connectWallet(page);
    await fillForm(page, { name: "Cap Moved", symbol: "CAPM" });
    await lockChoice(page).getByText("Lock coins for yourself").click();
    await page.getByRole("group", { name: "Lock size" }).getByRole("button", { name: "20%", exact: true }).click();
    await signButton(page).click();
    await expect(formAlert(page)).toHaveText("A Creator can lock 10% of the supply at most.");
    expect(wallet.requests).toHaveLength(0);
  });
});

/**
 * The page's next reads of a coin's lock, answered with the chain's own answer a moment after the lock's release: every
 * coin unlocked and claimable. The page reads its lock on a timer, so a read can be under way when the test ends: a
 * test that calls this ends with `page.unrouteAll({ behavior: "ignoreErrors" })`, which lets that one go.
 */
async function released(page: Page, mint: string) {
  await page.route(`**/v1/launches/${mint}/lock`, async (route) => {
    const response = await route.fetch();
    const real = CreatorLockStatus.parse(await response.json());
    const json = {
      ...real, asOf: new Date(Date.parse(real.unlockEndsAt!) + 1_000).toISOString(),
      creatorShare: { ...real.creatorShare!, unlocked: real.terms.amount, claimable: real.terms.amount },
    };
    await route.fulfill({ response, json });
  });
}

test("the coin page's mark reads at each of the lock's three stages, and another wallet sees no claim", async ({ page }) => {
  const creator = await fundedKeypair(5);
  const mint = await launchViaApi(creator, { name: "Long Winter", symbol: "LWNT", lockBps: "2000", lockCliffSeconds: String(7 * DAY) });

  // Before the sell-out: the clock has not started.
  await page.goto(`/coin/${mint}`);
  await expect(marks(page)).toContainText("20% locked");
  await openTrust(page);
  await expect(trustPanel(page)).toContainText("20% of the supply is locked for the Creator; all of it unlocks 7 days after the curve sells out.");
  await expect(claimCard(page)).toHaveCount(0);

  // Until the release, dated from the buy that sold the curve out: one moment for the whole lock, so the chain's two
  // dates are the same and the page never speaks of unlocking evenly.
  await sellOutAndGraduate(mint);
  const lock = (await lockOf(mint))!;
  expect(lock).toMatchObject({ curve: "graduated", terms: { bps: 2_000, cliffSeconds: 7 * DAY, unlockSeconds: 0 } });
  expect(lock.unlockStartsAt).not.toBeNull();
  expect(lock.unlockEndsAt).toBe(lock.unlockStartsAt);
  await page.reload();
  await expect(marks(page)).toContainText("20% locked");
  await openTrust(page);
  await expect(trustPanel(page)).toContainText(/20% of the supply is locked for the Creator until \w{3} \d{1,2}, \d{4}, .+ UTC\./);
  await expect(trustPanel(page)).toContainText("Then all of it unlocks at once.");
  await expect(trustPanel(page)).not.toContainText("evenly");
  await expect(trustPanel(page).locator("time")).toHaveCount(1);
  // The holder list names what holds the locked coins after Graduation: the Locker's escrow, as "Creator Lock".
  await page.keyboard.press("Escape");
  await page.getByRole("tab", { name: "Holders" }).click();
  await expect(page.getByRole("region", { name: "Top holders" })).toContainText("Creator Lock");

  // Released: a week can't pass in a test, so the page's next read is answered with the chain's own answer a week on.
  await released(page, mint);
  await expect(marks(page)).toContainText("Lock ended", { timeout: 30_000 });
  await openTrust(page);
  await expect(trustPanel(page)).toContainText(/The Creator's 20% has all unlocked, since \w{3} \d{1,2}, \d{4}/);
  await expect(claimCard(page)).toHaveCount(0);
  await page.unrouteAll({ behavior: "ignoreErrors" });
});

test.describe("the Creator's own card", () => {
  // The chain refuses a claim before the release, which is this test's last step: the browser logs the API's 409.
  test.use({ expectedHttpErrors: [/\/v1\/launches\/[^/]+\/lock\/claim$/] });

  test("says when the lock is released, offers the claim once it is, and shows the chain's refusal while it is not", async ({ page }) => {
    const creator: Keypair = await fundedKeypair(5);
    const mint = await launchViaApi(creator, { name: "First Thaw", symbol: "FTHW", lockBps: "1000", lockCliffSeconds: String(7 * DAY) });
    await sellOutAndGraduate(mint);
    const wallet = await installTestWallet(page, creator);
    await page.goto(`/coin/${mint}`);
    await connectTestWallet(page, page.getByRole("main").getByRole("button", { name: "Connect wallet" }));

    // Until the release the card dates it and the claim waits.
    const card = claimCard(page);
    await expect(card).toContainText("0 of 100,000,000,000 claimed");
    await expect(card).toContainText("Nothing to claim right now.");
    await expect(card).toContainText(/Nothing unlocks until \w{3} \d{1,2}, \d{4}, .+ UTC\./);
    await expect(card.getByRole("button", { name: "Claim FTHW" })).toBeDisabled();

    // Shown the chain's answer a week on, the card offers the whole lock.
    await released(page, mint);
    await expect(card).toContainText("You can claim 100,000,000,000 FTHW now.", { timeout: 30_000 });
    const claim = card.getByRole("button", { name: "Claim FTHW" });
    await expect(claim).toBeEnabled();

    // The claim goes to the API, which reads the real chain, where the lock is not released yet: it refuses with the
    // reason, the card says it, and the wallet was never asked to sign.
    const asked = page.waitForResponse((r) => r.request().method() === "POST" && new URL(r.url()).pathname === `/v1/launches/${mint}/lock/claim`);
    await claim.click();
    expect((await asked).status()).toBe(409);
    await expect(card.getByRole("alert")).toContainText(/unlock/i);
    expect(wallet.requests).toHaveLength(0);
    await page.unrouteAll({ behavior: "ignoreErrors" });
  });
});

test("the board's card and the share card carry a badge for a coin with a lock and for no other", async ({ page, stack }) => {
  const creator = await fundedKeypair(5);
  const locked = await launchViaApi(creator, { name: "Badge Holder", symbol: "BDGH", lockBps: "2000", lockCliffSeconds: String(30 * DAY) });
  await launchViaApi(creator, { name: "Badge Free", symbol: "BDGF" });
  await launchViaApi(creator, { name: "Badge Burn", symbol: "BDGB", rewardTax: "300", rewardBurn: "1000" });
  await page.goto("/coins?view=cards");
  const card = (name: string) => page.locator("[data-coin-card]").filter({ hasText: name });
  await expect(card("Badge Holder").locator("[data-lock-badge]")).toHaveText("20% lock");
  await expect(card("Badge Free")).toBeVisible();
  await expect(card("Badge Free").locator("[data-lock-badge]")).toHaveCount(0);
  // A Reward Launch's tag says its Reward Burn too, in words (the owner's review of #213).
  await expect(card("Badge Burn")).toContainText("3% tax, a tenth burned");

  // The share card names the lock, its size and its time; a coin without one keeps the card `seo.spec.ts` pins.
  await page.goto(`/coin/${locked}`);
  const named = await page.locator('meta[property="og:image"]').getAttribute("content");
  const url = new URL(named!);
  const res = await page.request.get(`${stack.webUrl}${url.pathname}${url.search}`);
  expect(res.status()).toBe(200);
  expect(res.headers()["content-type"]).toBe("image/png");
  expect(await res.body()).toMatchSnapshot("share-coin-lock.png");
});
