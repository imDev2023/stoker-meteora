// The site's own pages for developers and for Curated (owner, 2026-10-25): the header's API link opens the reference
// on the site, never the repository, and Curated is a section of its own.
import { PlatformInfo, REWARD_BURN_SHARES, REWARD_LIQUIDITY_SHARES } from "@launchpad/contract";
import { expect, expectNoHorizontalOverflow, LIQUIDITY_LAUNCH, listLaunches, test } from "./fixtures";

const main = (page: import("@playwright/test").Page) => page.getByRole("navigation", { name: "Main" });

test("the API page is the whole reference, answered live, and the header and footer link to it", async ({ page }) => {
  await page.goto("/api");
  await expect(page.getByRole("heading", { level: 1, name: "The API" })).toBeVisible();
  // Developers left the pill for the footer (owner, 2026-10-30), which lists the page as "API": nothing in the pill is current here.
  await expect(main(page).getByRole("link", { name: "Developers" })).toHaveCount(0);
  await expect(main(page).locator('[aria-current="page"]')).toHaveCount(0);
  // No link out to GitHub for the docs: the footer's Developers group points at the page itself.
  await expect(page.getByRole("contentinfo").getByRole("link", { name: "API" })).toHaveAttribute("href", "/api");
  await expect(page.locator('a[href*="docs/api.md"]')).toHaveCount(0);
  // The quickstart shows the answer the API gave for this page view: the cluster the stack runs on.
  await expect(page.getByRole("region", { name: "Quickstart" }).getByRole("figure", { name: "Answer" }).locator("pre")).toContainText('"cluster": "localnet"');
  // Every section of the reference, each reachable from the contents.
  const sections = ["Reading, no key needed", "Preparing transactions", "Sign, send, report", "Referrals", "API keys and limits", "Errors", "The operator's endpoints"];
  for (const name of sections) await expect(page.getByRole("region", { name })).toBeVisible();
  // Volume rebates (#196): both reads are in the reference, and the job among those the operator can run.
  await expect(page.getByRole("region", { name: "Reading, no key needed" })).toContainText("GET /rebates");
  await expect(page.getByRole("region", { name: "Reading, no key needed" })).toContainText("GET /wallets/:address/rebates");
  // The Holding Weight (#199): a wallet's Holding Lots are a read of their own, and the rules, a round and a payout carry its fields.
  await expect(page.getByRole("region", { name: "Reading, no key needed" })).toContainText("GET /launches/:mint/holdings/:wallet");
  for (const field of ["holdingWeights", "holdingDaySeconds", "weightedHolding", "weightedTotal"])
    await expect(page.getByRole("region", { name: "Reading, no key needed" }).getByText(field, { exact: true }).first()).toBeVisible();
  await expect(page.getByRole("region", { name: "The operator's endpoints" })).toContainText("settles every Rebate Week that has ended");
  await expect(page.getByRole("navigation", { name: "On this page" }).getByRole("link")).toHaveText(["Quickstart", ...sections]);
  // The venue's fields (stoker-meteora #18): the fee model in words no venue owns, the venue's programs, the Creator
  // Lock's steps, the deployment's clocks, a coin's own venue and what the venue kept at its Graduation, and one
  // coin's own Ledger.
  for (const field of ["feeModel", "venuePrograms", "creatorLockSteps", "schedule", "venueKept"])
    await expect(page.getByRole("region", { name: "Reading, no key needed" }).getByText(field, { exact: true }).first()).toBeVisible();
  await expect(page.getByRole("region", { name: "Reading, no key needed" })).toContainText("GET /launches/:mint/ledger");
  // A rate is the Fees page's alone (owner, 2026-10-30): the reference names the fields that carry one and states none (#45).
  expect(await page.getByRole("main").innerText()).not.toMatch(/\d\s?%/);
  await expect(page.getByRole("region", { name: "Referrals" })).toContainText("on Meteora the venue pays it out of its own part of the fee and the trader pays nothing more");
  await expectNoHorizontalOverflow(page);
});

test("the Curated page says what a Curated launch is before one exists", async ({ page }) => {
  await page.goto("/curated");
  await expect(page.getByRole("heading", { level: 1, name: "Curated" })).toBeVisible();
  await expect(main(page).getByRole("link", { name: "Curated" })).toHaveAttribute("aria-current", "page");
  await expect(page.getByRole("region", { name: "How an allocation is earned" }).getByRole("listitem")).toHaveCount(3);
  await expect(page.getByRole("region", { name: "No Curated launch yet" }).getByRole("link", { name: "Explore the board" })).toHaveAttribute("href", "/coins");
  await expectNoHorizontalOverflow(page);
});

// The two footers and the legal pages (#131): the landing's grouped footer with its status line and the one-row footer
// on every terminal page, both linking the legal pages, which answer; and the one filled action marked current on its page.
test("the landing ends with the full footer, every terminal page with one row, and the legal pages answer", async ({ page }) => {
  await page.goto("/");
  const foot = page.getByRole("contentinfo");
  await expect(foot.getByRole("heading", { level: 2 })).toHaveText(["Trade", "Create", "Platform", "Legal"]);
  await expect(foot.getByText("Localnet · API online")).toBeVisible();
  await expect(foot.getByRole("link", { name: "Read the risk disclosure" })).toHaveAttribute("href", "/risk");
  // One risk sentence on the whole site (`RISK_SENTENCE`): the landing's footer opens with it in bold, every terminal
  // page's one-row footer says the same words, and the risk disclosure begins with them.
  const sentence = (await foot.locator("strong").textContent())!;
  expect(sentence).toBe("Coins launched here are speculative and can lose all their value.");
  await page.goto("/risk");
  await expect(page.getByRole("main").locator("strong").first()).toHaveText(sentence);
  await expect(page.getByRole("contentinfo").locator("strong")).toHaveText(sentence);
  await page.goto("/coins");
  await expect(page.getByRole("contentinfo").locator("strong")).toHaveText(sentence);
  await expect(page.getByRole("contentinfo").getByRole("heading")).toHaveCount(0);
  await expect(page.getByRole("contentinfo").getByRole("link", { name: "Terms" })).toHaveAttribute("href", "/terms");
  await expect(page.getByRole("contentinfo").getByText("Localnet · API online")).toBeVisible();
  await expect(page.getByRole("contentinfo").getByRole("link", { name: "Fees" })).toHaveAttribute("href", "/fees");
  for (const [path, title] of [["/terms", "Terms of use"], ["/privacy", "Privacy"], ["/risk", "Risk disclosure"], ["/fees", "Fees"]] as const) {
    await page.goto(path);
    await expect(page.getByRole("heading", { level: 1, name: title })).toBeVisible();
    await expectNoHorizontalOverflow(page);
  }
  await page.goto("/launch");
  await expect(page.getByRole("banner").getByRole("link", { name: "Stoke a coin" })).toHaveAttribute("aria-current", "page");
});

// The header (owner, 2026-10-30, on #133: H9's structure with H4's pill kept): six words in the pill with the current one
// marked, Developers in the footer, no search of its own (the board's is the site's, reached by "/" from any page since
// 2026-10-31), and under 768px the bottom tab bar with the launch in the middle and the account sheet in place of a menu overlay.
test("the header: six words in the pill with the current one marked, Developers in the footer, and no search of its own", async ({ page }) => {
  await page.goto("/coins");
  // Each word is set twice for the hover slide (the twin aria-hidden), so the links are matched by word, not whole text.
  await expect(main(page).getByRole("link")).toHaveText([/^Explore/, /^Swap/, /^Assets/, /^Rewards/, /^Stats/, /^Curated/]);
  await expect(main(page).getByRole("link", { name: "Explore" })).toHaveAttribute("aria-current", "page");
  await expect(page.getByRole("link", { name: "Developers" })).toHaveCount(0);
  await expect(page.getByRole("contentinfo").getByRole("link", { name: "API" })).toHaveAttribute("href", "/api");
  // "/" reaches the board's search from anywhere but a field; the header carries none.
  await expect(page.getByRole("banner").getByRole("button", { name: "Search", exact: true })).toHaveCount(0);
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  await page.keyboard.press("/");
  await expect(page.getByRole("searchbox", { name: "Search coins" })).toBeFocused();
  // A coin's page is under Explore; Burns is under Stats.
  await page.goto("/burns");
  await expect(main(page).getByRole("link", { name: "Stats" })).toHaveAttribute("aria-current", "page");
  await expectNoHorizontalOverflow(page);
});

test("on a phone the tab bar carries the launch with its name and the account sheet the sections it leaves out", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/coins");
  const tabs = page.getByRole("navigation", { name: "Sections" });
  await expect(tabs.getByRole("link")).toHaveText(["Explore", "Assets", "Stoke", "Rewards"]);
  await expect(tabs.getByRole("link", { name: "Stoke a coin" })).toBeVisible();
  await expect(tabs.getByRole("link", { name: "Explore" })).toHaveAttribute("aria-current", "page");
  // The bar keeps the lockup alone; the pill and the launch button are the tab bar's.
  await expect(main(page)).toBeHidden();
  await expect(page.getByRole("banner").getByRole("link", { name: "Stoke a coin" })).toBeHidden();
  // A click before hydration does nothing, so the sheet is asked for until it opens.
  const sheet = page.getByRole("dialog", { name: "Account" });
  await expect(async () => {
    if (!(await sheet.isVisible())) await tabs.getByRole("button", { name: "Account" }).click();
    await expect(sheet).toBeVisible({ timeout: 1_000 });
  }).toPass({ timeout: 30_000 });
  await expect(sheet.getByRole("button", { name: "Connect wallet" })).toBeVisible();
  await expect(sheet.getByRole("navigation", { name: "More" }).getByRole("link")).toHaveText(["Swap", "Stats", /Curated/]);
  await expect(sheet.getByRole("link", { name: "Developers" })).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(sheet).toHaveCount(0);
  await expectNoHorizontalOverflow(page);
});

// The Fees page (owner, 2026-10-30): the one place the site shows a fee figure, every one of them read from the API.
test("the Fees page lists every fee from the platform facts, Meteora's part of each among them, and the landing's footer leads to it", async ({ page, stack }) => {
  const platform = PlatformInfo.parse(await (await fetch(`${stack.apiUrl}/v1/platform`)).json());
  const { feeModel: fm, schedule } = platform;
  // The stack's new launches are on Meteora (ADR 0031), so these are its figures, read from the launch configs.
  expect(fm.venue).toBe("meteora");
  await page.goto("/fees");
  await expect(page.getByRole("heading", { level: 1, name: "Fees" })).toBeVisible();
  const table = page.getByRole("region", { name: "Every fee" }).getByRole("table");
  await expect(table.getByRole("columnheader")).toHaveText(["Fee", "Who pays", "When", "In", "Who receives it"]);
  const rows = table.getByRole("rowgroup").last().getByRole("row");
  // Fourteen: creating a coin, the Graduation Fee, three on the curve, the referral, two in the pool, what Meteora
  // keeps at a Graduation, the two taxes, buying with SOL, the Swap page and the network's own.
  await expect(rows).toHaveCount(14);
  await expect(rows.locator("th > span:first-child")).toHaveText([
    "Creating a coin", "Graduation Fee", "Platform Fee on the curve", "Creator Fee on the curve", "Meteora’s curve fee", "Referral share",
    "Platform Fee in the pool", "Meteora’s pool fee", "Meteora’s part at Graduation", "Reward Tax", LIQUIDITY_LAUNCH.tax,
    "Buying with SOL a coin paired with another asset", "Swapping any Solana token on the Swap page", "Network fees and rent",
  ]);
  // Rounded as the page rounds, to a thousandth of a percent.
  const pct = (bps: number) => `${Number((bps / 100).toFixed(3))}%`;
  const row = (name: string) => rows.filter({ hasText: name });
  // The curve: what the platform collects, what a trader pays in all, the Creator's half of the platform's part, the
  // on-chain Creator Fee of nothing, and Meteora's own part as a share of the fee.
  await expect(row("Platform Fee on the curve")).toContainText(`${pct(fm.curve.platformBps)} of every trade`);
  await expect(row("Platform Fee on the curve")).toContainText(`which is ${pct(fm.curve.traderBps)} of the trade in all`);
  await expect(row("Platform Fee on the curve")).toContainText(`Half of it, ${pct(platform.creatorForward.curveBps)} of the trade`);
  await expect(row("Creator Fee on the curve")).toContainText(`${pct(fm.curve.creatorBps)} of every trade`);
  await expect(row("Creator Fee on the curve")).toContainText("none on Stoker");
  await expect(row("Meteora’s curve fee")).toContainText(`${pct(fm.curve.venueBps)} of every trade`);
  await expect(row("Meteora’s curve fee")).toContainText(`${pct(fm.venueKeeps.feeShareBps!)} of it, kept by its Dynamic Bonding Curve program`);
  expect(fm.curve.platformBps + fm.curve.venueBps).toBe(fm.curve.traderBps);
  // The referral: Meteora gives it up out of its own part, so the trader pays nothing more.
  expect(fm.referral.paidBy).toBe("venue");
  await expect(row("Referral share")).toContainText(`${pct(fm.referral.bps)} of a referred trade`);
  await expect(row("Referral share")).toContainText("out of Meteora's own part of the fee: the trader pays nothing more for it");
  await expect(row("Referral share").getByRole("cell").first()).toHaveText("Meteora, out of its part of the fee");
  // The pool: the same shape, the fee taken in the Quote Asset on a buy and on a sell (#45: a sell pays nothing in the coin).
  await expect(row("Platform Fee in the pool")).toContainText(`${pct(fm.pool.platformBps)} of every trade`);
  await expect(row("Platform Fee in the pool")).toContainText(`which is ${pct(fm.pool.traderBps)} of the trade in all`);
  await expect(row("Platform Fee in the pool")).toContainText(`Half of it, ${pct(platform.creatorForward.poolBps)} of the trade`);
  await expect(row("Platform Fee in the pool").getByRole("cell").nth(2)).toHaveText("The coin’s Quote Asset, on a buy and on a sell");
  await expect(row("Meteora’s pool fee")).toContainText(`${pct(fm.pool.venueBps)} of every trade`);
  await expect(row("Meteora’s pool fee")).toContainText("kept by its DAMM v2 program");
  expect(fm.pool.platformBps + fm.pool.venueBps).toBe(fm.pool.traderBps);
  // What Meteora keeps at a Graduation, beside its part of each trade (ADR 0031: the page says both).
  await expect(row("Meteora’s part at Graduation")).toContainText(`${pct(fm.venueKeeps.graduationLiquidityBps)} of the liquidity that moves to the pool`);
  await expect(row("Meteora’s part at Graduation")).toContainText(`Meteora keeps ${pct(fm.venueKeeps.graduationSurplusShareBps)}`);
  expect(fm.venueKeeps.taxedRaiseShare).toBe(true);
  await expect(row("Meteora’s part at Graduation")).toContainText(`On a Reward Launch or a ${LIQUIDITY_LAUNCH.name} it also keeps the tax rate's share of what the curve raised`);
  // The taxes: the Reward Burn's steps and the Reward Liquidity's, each from its own list (#43), and the name of the
  // Liquidity Launch's from the one place the suite says it.
  const steps = (bps: readonly number[]) => bps.filter((b) => b > 0).map(pct).join(", ").replace(/, ([^,]+)$/, " or $1");
  await expect(row("Reward Tax")).toContainText(`a Reward Burn at launch: ${steps(REWARD_BURN_SHARES)} of every harvested tax`);
  await expect(row("Reward Tax")).toContainText(`a Reward Liquidity, ${steps(REWARD_LIQUIDITY_SHARES)} of it added to the coin's pool`);
  await expect(row(`Only on a ${LIQUIDITY_LAUNCH.name}`)).toContainText("the pair is added to the pool's one locked position, which nobody can ever withdraw");
  // Nothing on the page names the venue this one replaced.
  await expect(page.getByRole("main")).not.toContainText(/Raydium|LaunchLab|CPMM|Fee Key/);
  await expect(rows.filter({ hasText: "Graduation Fee" })).toContainText(`${Number(platform.graduationFeeLamports) / 1e9} SOL's worth, once`);
  await expect(rows.filter({ hasText: "Creating a coin" })).toContainText("No platform fee");
  await expect(rows.filter({ hasText: "Swapping any Solana token" })).toContainText("0.5% of every swap");
  // Dated, and pointing at the announcements for changes.
  await expect(page.getByText(/^Figures as of /).locator("time")).toHaveCount(1);
  await expect(page.getByText(/^Figures as of /).getByRole("link", { name: "Announcements" })).toHaveAttribute("href", "/announcements");
  // On Meteora a fee is each launch config's for good, so a change is for the coins launched after it.
  await expect(page.getByText(/^Figures as of /)).toContainText("A coin keeps the fees of the launch config it was launched on for good.");
  // The Budget Table (#187, ADR 0019): how the platform's own share is divided, every row with its share from the API,
  // the trader programs present at nothing until they are built, and the shares summing to the whole.
  const shares = platform.budgetTable.inForce.shares;
  const budget = page.getByRole("list", { name: "How the platform's share is divided" }).getByRole("listitem");
  await expect(budget).toHaveCount(6);
  for (const [name, row] of [["The Burn", "burn"], ["The Flywheel", "flywheel"], ["Volume rebates", "rebates"], ["Referrals on every pair", "referrals"], ["Integrator share", "integrators"], ["Treasury", "treasury"]] as const)
    await expect(budget.filter({ hasText: name })).toContainText(`${shares[row]! / 100}%`);
  expect(Object.values(shares).reduce((sum, bps) => sum + bps, 0)).toBe(10_000);
  // Volume Rebates are built (#196, ADR 0021) and wait for their first share: the row says what it pays and that nothing
  // is set aside yet, where the two programs still to come say they are not built.
  await expect(budget.filter({ hasText: "Volume rebates" })).toContainText("Paid back to traders in SOL after each Rebate Week, in proportion to the Platform Fees their trades paid.");
  await expect(budget.filter({ hasText: "Volume rebates" })).toContainText("Nothing is set aside yet: no trade earns a rebate until a share is announced.");
  await expect(budget.filter({ hasText: "Volume rebates" })).not.toContainText("Not built yet");
  await expect(budget.filter({ hasText: "Referrals on every pair" })).toContainText("Not built yet");
  const card = page.getByRole("region", { name: "What the platform does with its share" });
  // The rebates' own figures belong here and are the API's: the week (a minute on this stack, `global-setup.ts`; a UTC
  // week anywhere else), the limit on a rebate and the minimum payout.
  const rebates = (await (await fetch(`${stack.apiUrl}/v1/rebates`)).json()) as { program: { weekSeconds: number; minPayoutLamports: string } };
  expect(rebates.program.weekSeconds).toBe(60);
  const terms = card.locator("[data-rebates-terms]");
  await expect(terms).toContainText("A Volume Rebate is counted over a Rebate Week, which lasts 1 minute on this deployment.");
  await expect(terms).toContainText("A rebate is paid in SOL and is never more than the row's own share of the fees the trader paid; a trade made while the row has no share earns none.");
  await expect(terms).toContainText(`once together they reach ${Number(rebates.program.minPayoutLamports) / 1e9} SOL`);
  await expect(terms.getByRole("link", { name: "Rewards page" })).toHaveAttribute("href", "/rewards#volume-rebates");
  // The clocks are the deployment's own (`schedule` on GET /v1/platform), never fixed words (#45): the Fee Collector's
  // hour, and the lead a change is announced with, which is three seconds on this stack and a day deployed.
  expect(schedule).toEqual({ feeChangeLeadSeconds: stack.feeChangeLeadSeconds, feeCollectorSeconds: 3600, rewardRoundsSeconds: 600 });
  await expect(card).toContainText("within about an hour of collection");
  await expect(card).toContainText("A change to this table is announced at least 3 seconds ahead under Announcements");
  await expect(budget.filter({ hasText: "Treasury" })).toContainText("for the treasury every hour");
  await expect(card.getByRole("link", { name: "Announcements" })).toHaveAttribute("href", "/announcements");
  // The Creator Ladder (#188, ADR 0020): the three tiers with their shares from the API, the Active Days that reach
  // each, and what a pool trade then pays the Creator; the pool creator fee's row leads to it.
  const { tiers, activeDayFloorBps } = platform.creatorForward.ladder.inForce;
  const ladder = page.getByRole("region", { name: "What a Creator earns: the Creator Ladder" });
  const rungs = ladder.getByRole("list", { name: "The Creator's share by tier" }).getByRole("listitem");
  await expect(rungs).toHaveCount(3);
  // A tier's share of what the platform collects in the pool for Creators: the first tier's figure at the tier's own share.
  const ofPoolTrade = (shareBps: number) => pct((fm.pool.platformBps * shareBps) / 10_000);
  for (const [i, name] of ["First tier", "Second tier", "Top tier"].entries()) {
    await expect(rungs.nth(i)).toContainText(name);
    await expect(rungs.nth(i)).toContainText(pct(tiers[i]!.shareBps));
    await expect(rungs.nth(i)).toContainText(`${ofPoolTrade(tiers[i]!.shareBps)} of every trade in the pool`);
    if (i > 0) await expect(rungs.nth(i)).toContainText(`After ${tiers[i]!.activeDays} Active Days`);
  }
  expect(tiers.map((t) => t.shareBps)).toEqual([5000, 6000, 7000]);
  await expect(ladder).toContainText(`at least ${pct(activeDayFloorBps)} of the coin's own Graduation Target`);
  await expect(ladder).toContainText("a tier, once reached, is never lost");
  await expect(ladder).toContainText("A higher tier raises the Creator's share of what the platform collects in the pool from then on");
  await expect(ladder).toContainText("A tier's share is of the Platform Fee the pool pays, after Meteora's part.");
  await expect(ladder).toContainText("A change to the ladder is announced at least 3 seconds ahead under Announcements");
  await expect(row("Platform Fee in the pool").getByRole("link", { name: "Creator Ladder" })).toHaveAttribute("href", "#creator-ladder");
  await expectNoHorizontalOverflow(page);
  // A change to the table or to the ladder is announced beside the fee changes; none has been.
  await page.goto("/announcements");
  await expect(page.getByRole("region", { name: "The platform's share" })).toContainText("The division has not changed since the start.");
  await expect(page.getByRole("region", { name: "The Creator's share" })).toContainText("The ladder has not changed since the start.");
  // The landing's footer lists it with the legal pages.
  await page.goto("/");
  await expect(page.getByRole("contentinfo").getByRole("link", { name: "Fees" })).toHaveAttribute("href", "/fees");
});

// The site on Meteora (stoker-meteora #18, ADR 0031): a deployment whose coins live on Meteora says so wherever it
// names a venue, and nowhere names the one it replaced.
test("no page names Raydium, LaunchLab or CPMM where the coins live on Meteora, and the site says Meteora where it names a venue", async ({ page }) => {
  const launches = await listLaunches();
  expect(launches.length).toBeGreaterThan(0);
  expect(new Set(launches.map((l) => l.venue))).toEqual(new Set(["meteora"]));
  const live = launches.find((l) => l.curve.status === "live")!;
  const graduated = launches.find((l) => l.curve.status === "graduated")!;
  // Every page a visitor reaches without a wallet. The API reference is left out on purpose: it documents the API's
  // own field names and both values of a coin's `venue`, which is a fact about the API and not about any coin here.
  const paths = [
    "/", "/coins", "/coins?view=cards", "/launch", "/fees", "/risk", "/terms", "/privacy", "/assets", "/assets/all", "/rewards", "/revenue", "/burns",
    "/announcements", "/creator", "/swap", "/curated", `/coin/${live.mint}`, `/coin/${graduated.mint}`,
  ];
  for (const path of paths) {
    await page.goto(path);
    await expect(page.getByRole("contentinfo")).toBeVisible();
    expect(await page.locator("body").innerText(), path).not.toMatch(/Raydium|LaunchLab|CPMM/);
  }
  // Where a venue is named it is Meteora: the landing's trust section and its footer, with the programs' addresses.
  await page.goto("/");
  await expect(page.getByRole("main")).toContainText("Every coin trades on Meteora's programs, with no program of our own in the way.");
  const footer = page.getByRole("contentinfo");
  await expect(footer).toContainText("Stoker is an interface to Meteora's programs on Solana and never holds your funds.");
  await expect(footer.getByText("Dynamic Bonding Curve program")).toBeVisible();
  await expect(footer.getByText("DAMM v2 program")).toBeVisible();
  await expect(footer.getByText("PlatformConfig")).toHaveCount(0);
  // The graduated coin's own page names its pool, and what Meteora kept of its raise as an amount, never a rate.
  await page.goto(`/coin/${graduated.mint}`);
  await expect(page.getByRole("region", { name: "Graduation" }).getByRole("link", { name: "Meteora pool" })).toBeVisible();
  await expect(page.locator("[data-venue-kept]")).toHaveText(/^Meteora kept [\d.,]+ \S+ of the raise at Graduation\. Every fee, explained$/);
  // The file written for language models says the same.
  const llms = await (await page.request.get("/llms.txt")).text();
  expect(llms).toContain("built on Meteora");
  expect(llms).not.toMatch(/Raydium|LaunchLab|CPMM/);
});

// The legal pages (owner, 2026-12-10, from #30): a rate is the Fees page's alone, so the risk disclosure and the terms
// say what a fee is for and link there, and the three pages carry the date they last changed.
test("the risk and terms pages state no rate and link to the Fees page, and the three legal pages carry one date", async ({ page }) => {
  const dates: string[] = [];
  for (const path of ["/risk", "/terms", "/privacy"]) {
    await page.goto(path);
    const main = page.getByRole("main");
    const text = await main.innerText();
    expect(text, `${path} states a percentage`).not.toMatch(/\d\s?%/);
    expect(text, `${path} states a share`).not.toMatch(/\bhalf\b/i);
    const dated = (await main.getByText(/^Last updated /).textContent())!;
    expect(dated).toMatch(/^Last updated \d{1,2} [A-Z][a-z]+ \d{4}\.$/);
    expect(dated).not.toBe("Last updated 29 October 2026.");
    dates.push(dated);
    if (path !== "/privacy") await expect(main.getByRole("link", { name: "Fees page" }).first()).toHaveAttribute("href", "/fees");
  }
  expect(new Set(dates).size).toBe(1);
  // The risk disclosure says what each tax is for, and where its rates are.
  await page.goto("/risk");
  await expect(page.getByRole("main")).toContainText("What each tax is for, and the rates a creator can choose from, are on the Fees page.");
  await expect(page.getByRole("main")).toContainText("A share of what the platform collects on a coin's trades is forwarded to its creator");
});
