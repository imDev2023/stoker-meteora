// Seeds a fixed set of coins and trades through the public API, so what the visual tests see is the same on every run.
// Names and tickers run to the contract's limits to catch text that overflows its box.
import { test as setup } from "@playwright/test";
import { LAMPORTS_PER_SOL } from "@solana/web3.js";
import {
  coinBalance, fund, fundedKeypair, fundQuote, graduate, launchViaApi, payAirdropViaApi, postOnX, runFeeCollector, runMentions, runRewardRounds, SEED_CREATOR, stackEnv,
  SEED_HOLDER, tradeViaApi,
  type LaunchFields,
} from "./fixtures";
import { AIRDROP_CREATOR, AIRDROP_PAID, AIRDROP_SENDING, EARNINGS_COINS, REWARD_CREATOR, REWARD_QUOTE } from "./seedData";

export const SEEDED: LaunchFields[] = [
  // The traded coin carries a website and both socials, so the coin page's shots show where a coin's links go. Its
  // Creator's earnings buy it back and burn it (ADR 0011), so its page carries the Creator earnings card of that rule.
  {
    name: EARNINGS_COINS.burn, symbol: "HRBR", description: "A coin for the night shift at the port.",
    website: "https://example.com/harbor", x: "https://x.com/harborlights", telegram: "https://t.me/harborlights",
    earningsDestination: "burn",
  },
  { name: "Q", symbol: "Q" },
  // Its Creator's earnings are paid to its holders, in USDC.
  {
    name: EARNINGS_COINS.holders, symbol: "USDP", quote: "USDC", description: "Priced and traded in USDC, with its Graduation Target set in USDC.",
    earningsDestination: "holders",
  },
  { name: "Chipmaker Pair", symbol: "CHPX", quote: "NVDAx", description: "Paired with a tokenized stock." },
  {
    name: "Maximum Length Coin Name Here 32",
    symbol: "WWWWWWWWWW",
    description:
      "The longest name and the widest ticker the form allows, with a description long enough to need clamping on the card. " +
      "It keeps going past two lines so the card has to cut it off cleanly rather than growing taller than its neighbours.",
    website: "https://example.com",
  },
  { name: "Signal Fire", symbol: "$FIRE", description: "Short." },
  // Fresh off the form with a website and both socials and no trade yet: the coin page's own shot (it was a flow's coin
  // until the visuals moved ahead of the flows, 2026-10-30).
  // Its Creator's earnings are pointed at liquidity, and with no trade and no pool its card shows a rule still waiting.
  {
    name: EARNINGS_COINS.waiting,
    symbol: "FRST",
    earningsDestination: "liquidity",
    description: "A coin fresh off the form, with a website and both socials, before its first trade.",
    website: "https://example.com/first",
    x: "https://x.com/firstlight",
    telegram: "https://t.me/firstlight",
  },
];

/** A coin that graduated into its pool, which has traded there since; its Creator's earnings are added to that pool as locked liquidity. */
const GRADUATED: LaunchFields = {
  name: EARNINGS_COINS.liquidity, symbol: "GOWN", description: "Graduated, and trading in its Meteora pool.", earningsDestination: "liquidity",
};

/** Trades on the first seeded coin, so its page has a chart, a history and a price. Fixed amounts keep prices fixed. */
const TRADES = [
  { side: "buy", amount: BigInt(0.2 * LAMPORTS_PER_SOL) },
  { side: "buy", amount: BigInt(0.15 * LAMPORTS_PER_SOL) },
  { side: "sell", amount: 20_000_000_000n * 1_000_000n },
  { side: "buy", amount: BigInt(0.05 * LAMPORTS_PER_SOL) },
] as const;

setup("seed the board", async () => {
  // Two coins launched with a First Buy and an Airdrop, one still to send and one paid, by a Creator of their own so the
  // seed Creator's page stays as it is. They go first, so the rest of the board and its latest coin are unchanged.
  await fund(AIRDROP_CREATOR.publicKey, 20);
  await launchViaApi(AIRDROP_CREATOR, AIRDROP_SENDING);
  await payAirdropViaApi(AIRDROP_CREATOR, await launchViaApi(AIRDROP_CREATOR, AIRDROP_PAID));
  // A Reward Launch paid in SOL (#43): one holder buys; the Reward Engine's one run, at the seed's end, sells a slice of
  // the tax and pays the round.
  await fund(REWARD_CREATOR.publicKey, 5);
  const rewardCoin = await launchViaApi(REWARD_CREATOR, REWARD_QUOTE);
  await tradeViaApi(await fundedKeypair(5), rewardCoin, "buy", BigInt(0.3 * LAMPORTS_PER_SOL));

  // One fixed Creator, so the visual tests can open the creator earnings page as that Creator.
  const creator = await fundedKeypair(20, SEED_CREATOR);
  const mints = new Map<string, string>();
  for (const coin of SEEDED) mints.set(coin.name, await launchViaApi(creator, coin));
  const trader = await fundedKeypair(5);
  for (const t of TRADES) await tradeViaApi(trader, mints.get("Harbor Lights")!, t.side, t.amount);
  // Dollar Paired is bought in USDC, so a non-SOL coin page has a trade and the Creator earns USDC too.
  await fundQuote(trader.publicKey, "USDC", 30_000_000n);
  await tradeViaApi(trader, mints.get("Dollar Paired")!, "buy", 30_000_000n);

  // Cap and Gown sells out, the graduation watch moves it to its pool as the platform's keeper, and it trades there.
  // Its trader is fixed, so a visual test can hand the test wallet some of its coins without moving the pool.
  const graduated = await launchViaApi(creator, GRADUATED);
  const holder = await fundedKeypair(5, SEED_HOLDER);
  await tradeViaApi(holder, graduated, "buy", BigInt(2 * LAMPORTS_PER_SOL));
  await graduate(graduated);
  await tradeViaApi(holder, graduated, "buy", BigInt(0.5 * LAMPORTS_PER_SOL));
  await tradeViaApi(holder, graduated, "sell", (await coinBalance(holder, graduated)) / 4n);

  // Signal Fire sells out its curve (the local Graduation Target is 1 SOL), so a closed trade panel is on show too. It
  // sells out only now, after the watch's one run of the seed: the watch graduates every sold-out curve it finds, and
  // no cron fires by itself on the stack, so the coin stays graduating until a flow next runs the watch, after the shots.
  await tradeViaApi(trader, mints.get("Signal Fire")!, "buy", BigInt(2 * LAMPORTS_PER_SOL));

  // The Fee Collector's hourly run takes in the platform's revenue: the Platform Fee of every curve so far, and what Cap
  // and Gown's one locked position collected in its pool, so the revenue page shows both streams. The Creator Forward then sends each
  // Creator their share, so the creator page has a payment from the platform in SOL, and applies the rule of the three
  // coins whose earnings go elsewhere (ADR 0011, `EARNINGS_COINS`): it buys Harbor Lights back on its curve and burns
  // it, buys Cap and Gown in its pool and adds the pair as locked liquidity, and opens a round that pays Dollar Paired's
  // holders in USDC, so the creator page's USDC went to a rule rather than the wallet.
  await runFeeCollector();
  // The Reward Engine runs once, after the Creator Forward, as its cron follows the collector's: it pays the earnings
  // round just opened, and sells the Reward Launch's tax and pays its round. Run before the collector as well, it would
  // sell and pay the Reward Launch a second time here.
  await runRewardRounds();

  // A post on X names Harbor Lights after its trades, and the mentions job finds it in the stand-in (#160), so the coin's
  // chart carries a post's mark at a market cap that follows from the fixed trades.
  await postOnX({
    id: "1900000000000000001",
    // Named by its page's link, not its mint in the text: the mint differs every run, and the tooltip's shot shows the text.
    text: "Harbor Lights is lit tonight, the night shift is buying.",
    urls: [`${new URL(stackEnv().webUrl!).host}/coin/${mints.get("Harbor Lights")}`],
    author: { id: "5501", userName: "harbor_watch", name: "Harbor Watch" },
  });
  await runMentions();
});
