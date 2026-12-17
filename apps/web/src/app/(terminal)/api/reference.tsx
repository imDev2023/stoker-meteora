import { Fragment, type ReactNode } from "react";
import { LINK_HOSTS, LINK_MAX_LENGTH, linkHostsText, type HostedLinkKind } from "@launchpad/contract";
import { LIQUIDITY_LAUNCH } from "@/lib/liquidityLaunch";
import { SITE_LINKS } from "@/lib/site";
import styles from "./page.module.css";

/**
 * The public API's reference, the whole of it, as the page's content (owner, 2026-10-25: everything on the page,
 * nothing left in the repository to link out to). The zod contract in `packages/contract` is the source of truth for
 * every shape; this is the map. Keep it to what the API really answers: a row names an endpoint and says what it
 * answers or prepares, and the errors section lists only the statuses `apps/api/src` sends.
 */

export type Row = { endpoint: string | readonly string[]; text: ReactNode };
export type Section = { id: string; title: string; lead?: ReactNode; rows?: readonly Row[]; body?: ReactNode };

/** The kinds of link that take their own site's hosts alone (#223), as the contract lists them. */
const HOSTED_LINKS = Object.keys(LINK_HOSTS) as HostedLinkKind[];

const C = ({ children }: { children: ReactNode }) => <code className={styles.code}>{children}</code>;

const SIGN_SEND_REPORT = `import { Connection, VersionedTransaction } from "@solana/web3.js";

const api = "https://api.stoker.markets/v1";
const prepared = await (await fetch(\`\${api}/trades/prepare\`, {
  method: "POST",
  headers: { "content-type": "application/json" },
  body: JSON.stringify({ mint, trader: wallet.publicKey.toBase58(), side: "buy", amount: "100000000", slippageBps: 100 }),
})).json();

const tx = VersionedTransaction.deserialize(Buffer.from(prepared.transaction, "base64"));
tx.sign([wallet]);
const connection = new Connection(rpcUrl, "confirmed"); // your own RPC, or rpcUrl from GET /platform
const signature = await connection.sendTransaction(tx);
await connection.confirmTransaction({ signature, blockhash: tx.message.recentBlockhash, lastValidBlockHeight: prepared.lastValidBlockHeight }, "confirmed");
await fetch(\`\${api}/transactions/\${signature}\`, { method: "POST" });`;

export const SECTIONS: readonly Section[] = [
  {
    id: "reading",
    title: "Reading, no key needed",
    lead: <>Every read is open. Everything the site shows comes from these, in this order: the platform, the assets, the coins, what holders and Creators earn, and the platform&apos;s own books.</>,
    rows: [
      {
        endpoint: "GET /platform",
        text: (
          <>
            The cluster, an RPC for browsers, the Graduation Target in lamports, and what a trade pays on the venue new coins launch on, as the chain has it now. <C>feeModel</C> states it in words no venue owns: the <C>venue</C> (<C>meteora</C> or <C>launchlab</C>), and for a trade on the <C>curve</C> and in the <C>pool</C> all a trader pays (<C>traderBps</C>), the venue&apos;s own part (<C>venueBps</C>) and what the platform collects (<C>platformBps</C>; on the curve also the on-chain Creator Fee, <C>creatorBps</C>, 0 on this platform); the <C>referral</C> a referred curve trade pays and who gives it up (<C>paidBy</C>: the <C>trader</C> on top, or the <C>venue</C> out of its own part); and <C>venueKeeps</C>, what the venue keeps beside its part of each trade: its share of every fee, of the liquidity a Graduation moves, of a curve&apos;s surplus, and whether it keeps a taxed coin&apos;s share of the raise. <C>venuePrograms</C> are that venue&apos;s own programs, the <C>curve</C>&apos;s and the <C>pool</C>&apos;s, for anyone checking a coin against the chain. The older fields (<C>platformFeeBps</C>, <C>creatorFeeBps</C>, <C>poolCreatorFeeBps</C>, <C>poolCreatorFeeShareBps</C>, <C>raydiumFee</C>, <C>launchlabProgram</C>, <C>platformConfig</C>) carry the same figures under LaunchLab&apos;s names and stay until LaunchLab leaves. <C>creatorLockSteps</C> are the Creator Locks a new launch may ask for where they come in steps (<C>sizesBps</C> and <C>cliffSeconds</C>; null where a launch may take any lock within its limits). <C>creatorForward</C> is the Creator&apos;s share of what the platform collects on their coin&apos;s trades on the first tier (<C>shareBps</C>), also as basis points of curve and pool volume, with its minimum, and <C>ladder</C>, the Creator Ladder in force and any announced for later: three <C>tiers</C>, each with the Active Days that reach it and its share of what the platform collects in the pool, and <C>activeDayFloorBps</C>, the part of a coin&apos;s Graduation Target its pool must trade in a UTC day for the day to count. Then the Graduation Fee in lamports (<C>graduationFeeLamports</C>, ADR 0015), the route&apos;s slippage limit for buys paid with SOL (<C>solRouteToleranceBps</C>), and <C>schedule</C>, the deployment&apos;s clocks in seconds: how far ahead a change is announced (<C>feeChangeLeadSeconds</C>) and how often the Fee Collector and the Reward Engine run. The site&apos;s Fees page is drawn from this answer.
          </>
        ),
      },
      {
        endpoint: "GET /region",
        text: (
          <>
            The region gate: the visitor&apos;s <C>country</C> as the edge read it (null when it could not) and the features <C>withheld</C> there, from a table the operator keeps per feature; empty until a feature is withheld somewhere. The answer is one visitor&apos;s own and never cached, so ask it from the browser, not a server.
          </>
        ),
      },
      {
        endpoint: ["GET /quotes", "GET /quotes/:mint"],
        text: (
          <>
            The Quote Registry: every Quote Asset with its <C>category</C> and, for a tokenized stock, its <C>issuer</C> (from the mint&apos;s address and authorities and the token list&apos;s tags, never a name), its price, the Graduation Target a coin launched against it now would carry (<C>graduationTarget</C>; on Meteora the one target the asset&apos;s launch configs offer, which stays put while the price stays close to it), whether it can be launched against (<C>launchable</C>, with the <C>reason</C> in words when it can&apos;t: no reliable price, a price read too long ago, or a mint the venue does not take), whether a referral share applies on it, <C>creatorLockCapBps</C>, the largest Creator Lock a launch paired with it may have in basis points of the supply (2000, a fifth, where the venue leaves room, less where it doesn&apos;t, 0 where none is allowed), its <C>liquidityUsd</C> from the token list (null when the list doesn&apos;t know the mint; SOL comes first, then what can be launched against, the deepest markets first), and its Quote Risk Labels (<C>labels</C>: <C>kind</C>, <C>severity</C>, <C>title</C>, <C>detail</C>, <C>source</C>; null until the Quote Registry refresh has checked the mint, an empty list when there is nothing to flag). Labels come from the mint&apos;s authorities and Token-2022 extensions and from the token list; they inform and never block. Its <C>market</C> is the market behind it as TradingView names it (<C>symbol</C>, <C>venue</C>, <C>ticker</C>: the stock or fund a tokenized stock tracks, from its issuer and ticker, or a coin&apos;s own market, from its mint; null when none is known), which the asset&apos;s page charts.
          </>
        ),
      },
      {
        endpoint: "GET /launches",
        text: (
          <>
            The board. <C>sort</C> (<C>new</C>, <C>trending</C>, <C>market_cap</C>, <C>graduation</C>), <C>q</C> (a search: a name or ticker containing it in any case, or a mint address starting with it; up to 64 characters), <C>quote</C>, <C>category</C> (<C>sol</C>, <C>stablecoin</C>, <C>tokenized_stock</C>, <C>rwa</C>, <C>wrapped</C>, <C>defi</C>, <C>leveraged</C>, <C>collectible</C>, <C>meme</C>, <C>community</C>), <C>issuer</C> (<C>xstocks</C>, <C>prestocks</C>, <C>tessera</C>, <C>backpack</C>: the stock issuer of the Quote Asset, finer than <C>category=tokenized_stock</C>), <C>status</C>, <C>limit</C>, <C>offset</C>, and <C>fields</C>, extra figures by name: <C>fields=sparkline</C> adds each Launch&apos;s <C>sparkline</C>, its price over the last 24 hours as 24 points an hour apart in the Quote Asset, the latest last and equal to the price now, an empty list for a coin nobody has traded (the board&apos;s cards draw it).
          </>
        ),
      },
      { endpoint: "GET /launches/quotes", text: <>The Quote Assets that have Launches, for filters; each with its <C>category</C>, for a tokenized stock its <C>issuer</C>, how many <C>launches</C> it has and their <C>volume24h</C>.</> },
      {
        endpoint: "GET /launches/:mint",
        text: (
          <>
            One Launch: the <C>venue</C> it launched on (<C>meteora</C> or <C>launchlab</C>, for good; null on an EVM chain) and the on-chain <C>config</C> it launched on there, its <C>supply</C> in raw units (1 trillion coins at 6 decimals; a coin launched on the earlier 1 billion keeps it), curve progress, Graduation (with its <C>sender</C>, the wallet that sent it, <C>venueKept</C>, what the venue itself kept of the raise in the Quote Asset&apos;s raw units, its <C>fee</C>, the Graduation Fee and how much of it has been withheld, and <C>creatorTier</C>, the coin&apos;s place on the Creator Ladder: its <C>tier</C>, its <C>activeDays</C>, when the tier was recorded and the <C>next</C> tier with the Active Days it takes; null in a list), Reward Tax (with its <C>payout</C> asset, <C>coin</C> or <C>quote</C>), <C>liquidityTax</C> (a {LIQUIDITY_LAUNCH.name}&apos;s {LIQUIDITY_LAUNCH.tax}, all of it added to the coin&apos;s pool as locked liquidity, with holders paid nothing from it: its <C>bps</C> and <C>locked</C>, the transaction from which nobody can change the tax: the launch itself on Meteora, the one that gave the tax authority up after Graduation on LaunchLab, null until then; null for any other coin, and a {LIQUIDITY_LAUNCH.name}&apos;s <C>rewardTax</C> is null), <C>earningsDestination</C> (where its Creator&apos;s earnings go, fixed at launch: <C>wallet</C>, <C>holders</C>, <C>burn</C> or <C>liquidity</C>; a coin launched without this API pays the wallet), <C>creatorLock</C> (the Creator Lock as the launch transaction set it: <C>bps</C> of the supply, the <C>amount</C> in raw units, <C>cliffSeconds</C> and <C>unlockSeconds</C>; null for a coin that locked nothing), market (<C>price</C>, <C>marketCap</C>, <C>volume24h</C>, <C>change24h</C> and <C>change5m</C>, the price change over the day and over five minutes as fractions, null until the first trade, and <C>holders</C>, the wallets whose indexed buys exceed their sells (never the platform&apos;s operations wallet, which burns or locks what it buys for a Creator), a floor on the chain&apos;s count), Copy Protection (<C>protection.until</C>, and <C>copyOf</C> when the coin took an earlier coin&apos;s name, ticker or image).
          </>
        ),
      },
      { endpoint: "GET /stats", text: <>The platform&apos;s figures: <C>since</C> (when the first coin launched), <C>launches</C>, <C>graduated</C>, and <C>volume24h</C> across every coin in SOL and USD at the Quote Registry&apos;s latest prices.</> },
      {
        endpoint: ["GET /launches/:mint/trades", "GET /launches/:mint/candles?interval=", "GET /launches/:mint/holders"],
        text: <>Indexed trades (with any referral fee paid), price candles, and the top holders read from the chain. Trades come newest first, <C>limit</C> at a time (100 at most), and <C>next</C> is the cursor to pass as <C>before</C> for the page after. Candles come newest last, up to <C>limit</C> (500 at most) of one <C>interval</C> (<C>1m</C>, <C>5m</C>, <C>15m</C>, <C>1h</C>, <C>4h</C> or <C>1d</C>); with <C>before</C> (Unix seconds) only those that start before it, to page back through a coin&apos;s history.</>,
      },
      {
        endpoint: ["GET /launches/:mint/trust"],
        text: (
          <>
            The coin&apos;s trust figures, computed from the indexed trades and launches on every request so anyone can recompute them (ADR 0013). <C>creator</C>: how many coins the Creator launched here and how many graduated, and their First Buy in the launch transaction. <C>snipers</C>, Bundle Radar: every wallet but the Creator and the platform&apos;s operations wallet that bought in the Snipe Window (<C>windowSlots</C>, the launch&apos;s slot and five after it deployed), largest buy first, each with the slot it landed in after the launch&apos;s, what it bought and what it holds by its trades since, and how many others paid exactly the same amount; the totals as shares of the supply, and how many wallets landed in the launch&apos;s own slot or matched another&apos;s amount. A label informs; none stops a trade.
          </>
        ),
      },
      {
        endpoint: ["GET /launches/:mint/marks?interval=&from=&to="],
        text: (
          <>
            The marks on the coin&apos;s chart, on the candles of one <C>interval</C> that start from <C>from</C> to <C>to</C> (Unix seconds). <C>trades</C>: one mark per wallet, side and candle, with how many trades it stands for, what they bought or sold and paid, the market cap right after the last of them, and the wallet&apos;s picture. By default (<C>trades=key</C>) only the key wallets&apos;, each with its <C>roles</C>: the Creator, the snipers, the ten largest holders by their trades, the wallets known by an X account, and the wallet named in <C>wallet</C>; <C>trades=all</C> marks every trade and <C>trades=none</C> none, ten at most a candle, the key wallets first. <C>mentions</C>: the posts on X that named the coin, each on the candle it falls in, with its author, its text, a link to it and the market cap when it was posted; <C>mentions=false</C> leaves them out. Pictures are served from <C>/avatars/</C> on this API.
          </>
        ),
      },
      {
        endpoint: "GET /launches/:mint/quote",
        text: (
          <>
            A trade quote. <C>side</C>, <C>amount</C>, <C>slippageBps</C>, <C>payWith</C> (<C>quote</C> or <C>sol</C>), <C>referrer</C>. A buy paid with SOL on a coin paired with another asset carries <C>route</C>: the swap takes exactly <C>solIn</C>, the trade spends <C>quoteOut</C> (the least the swap may deliver, <C>slippageBps.route</C> under the current price), and about <C>kept</C> of the Quote Asset stays in the trader&apos;s wallet.
          </>
        ),
      },
      { endpoint: "GET /launches/:mint/airdrop", text: <>An Airdrop&apos;s recipients and which are paid.</> },
      {
        endpoint: "GET /launches/:mint/lock",
        text: (
          <>
            A coin&apos;s Creator Lock read from the chain: its <C>terms</C>, the <C>curve</C>&apos;s state, <C>unlockStartsAt</C> and <C>unlockEndsAt</C> (null until the curve sells out, since the clock starts at the buy that sells it out), <C>asOf</C>, the chain&apos;s time the figures are counted at, the Creator&apos;s share (<C>creatorShare</C>: its <C>amount</C>, what has <C>unlocked</C>, what is <C>claimed</C> and what is <C>claimable</C> now, which is 0 before Graduation), <C>stillLocked</C>, and a Reward Launch&apos;s <C>rewardTaxBps</C> (or a {LIQUIDITY_LAUNCH.name}&apos;s tax, under the same name), which a claim pays like any transfer. 404 for a coin without a lock.
          </>
        ),
      },
      {
        endpoint: ["GET /launches/:mint/rewards", "GET /rewards/rules", "GET /rewards/rounds/:id", "GET /wallets/:address/rewards"],
        text: (
          <>
            Holder Rewards: the Payout Asset, tax waiting, the pot, the rules in force and announced, every round, a wallet&apos;s payouts; for a Quote Asset payout also the Reward Sales (<C>sales</C>: the bounds, totals, and the latest sales with their transactions); the Reward Burn (<C>burn</C>: its share, what it has burned and the latest burns) and the Reward Liquidity (<C>liquidity</C>: its share, the coins and Quote Asset kept for the pool and not added yet, what every addition has added, and the latest additions with their locked positions). Amounts of a pot or payout are in the round&apos;s <C>payout</C> asset. A round carries its <C>source</C>: <C>tax</C>, a Reward Launch&apos;s Reward Tax, or <C>earnings</C>, a Creator&apos;s earnings paid to their coin&apos;s holders in its Quote Asset. <C>/launches/:mint/rewards</C> lists a Reward Launch&apos;s tax rounds only; <C>/rewards/rounds/:id</C> answers any round, a standard coin&apos;s earnings round included, and each of a wallet&apos;s payouts names its round&apos;s <C>source</C>. The Holding Weight: each rules version carries its <C>holdingWeights</C>, the steps shortest first (<C>afterDays</C> and <C>weightBps</C>, 10000 being once; empty when every coin counts once), and the rules answer <C>holdingDaySeconds</C>, the length of the day a step counts (86400 on every public deployment). Every payout carries <C>weightedHolding</C> beside its <C>holding</C> (raw units times basis points), and a round its <C>weightedTotal</C>, so a payout is <C>pot * weightedHolding / weightedTotal</C>, rounded down; <C>weightedTotal</C> is null for a round from before the Holding Weight, whose payouts are pro rata of their holdings.
          </>
        ),
      },
      {
        endpoint: "GET /launches/:mint/liquidity-tax",
        text: (
          <>
            A {LIQUIDITY_LAUNCH.name}&apos;s {LIQUIDITY_LAUNCH.tax}: <C>taxBps</C>; what waits for the coin&apos;s pool, read from the chain (<C>waiting</C>: <C>inAccounts</C>, withheld in holders&apos; accounts, <C>inMint</C>, harvested to the mint, <C>kept</C>, withdrawn to the tax&apos;s own account, where it waits for Graduation and for enough to be worth a locked position, their <C>total</C>, and <C>quote</C>, the Quote Asset an addition&apos;s sale left over for the next); <C>coinsAdded</C> and <C>quoteAdded</C>, what every addition has put into the pool; and <C>recent</C>, the latest additions, newest first, each with its <C>signature</C>, <C>coins</C>, <C>quote</C>, locked <C>position</C> and <C>time</C>. Amounts are raw units. The whole tax goes to the pool, so the coin has no Reward Round, Payout Asset or Reward Sale: <C>/launches/:mint/rewards</C> answers 404 for it, and this answers 404 for any other coin.
          </>
        ),
      },
      {
        endpoint: "GET /launches/:mint/holdings/:wallet",
        text: (
          <>
            One wallet&apos;s Holding Lots of a coin, as the coin&apos;s latest Holding Check left them (<C>check</C>, with its <C>checkedAt</C> and <C>slot</C>; null for a coin that can have no Reward Round, which is never checked): <C>lots</C>, oldest first, each an <C>amount</C>, the <C>since</C> its coins&apos; age runs from and the <C>weightBps</C> they count for now under the rules in force (<C>rulesVersion</C>); what they add up to (<C>held</C>), the wallet&apos;s <C>weightedHolding</C> and its weight as one figure (<C>weightBps</C>, 10000 with no lots). Balances are read once in a Holding Day, so coins bought since the last check are in no lot yet and count once. <C>flat</C> is true for the treasury, whose coins always count once. The lots are as they are now, never as they were at a past round, whose own page carries the result.
          </>
        ),
      },
      {
        endpoint: "GET /launches/:mint/earnings",
        text: (
          <>
            Where one coin&apos;s Creator Earnings go and what has become of them: its <C>destination</C> and, in the coin&apos;s Quote Asset, what the platform has <C>collected</C> for the Creator on it, the Graduation Fee <C>withheld</C> out of that, what the rule has <C>applied</C> (paid out or spent, or committed to) and what is <C>waiting</C> for its next run, which comes once that is worth <C>minLamports</C>; <C>waitsForGraduation</C> is true while a <C>liquidity</C> coin has no pool yet. <C>rounds</C> are the latest ten earnings rounds of a <C>holders</C> coin, and <C>buybacks</C> the latest ten of a <C>burn</C> or <C>liquidity</C> coin: each with its transaction, its <C>venue</C> (<C>curve</C> or <C>pool</C>), its <C>status</C> (<C>sending</C> or <C>landed</C>) and, once landed, what it <C>spent</C>, the <C>coins</C> it bought and those it <C>burned</C>, or for <C>liquidity</C> what went into the pool, the LP tokens locked, the locked position and its Fee Key. <C>totals</C> count all that has landed. A coin that pays its Creator&apos;s wallet has no rule: <C>applied</C> and <C>waiting</C> are null and both lists empty. The rule is applied by the platform&apos;s Creator Forward job, not by a program, and every action is on the Ledger.
          </>
        ),
      },
      {
        endpoint: ["GET /creators/:address/earnings", "GET /creators/:address/forwards"],
        text: (
          <>
            Creator Earnings: per Quote Asset what the Creator&apos;s Launches earned (their share of what the platform collected on their trades: half, and more of a graduated coin&apos;s pool fees by its tier), what Graduation Fees kept of it (<C>withheld</C>), what was forwarded to their wallet, what went to the rules of the coins they pointed elsewhere instead (<C>toRule</C>) and what is still pending; per Launch what its curve and pool earned, its <C>destination</C> and, for a coin with a rule, what the rule has <C>applied</C> (null for a coin that pays the wallet), its <C>tier</C> on the Creator Ladder with its Active Days, and its <C>graduationFee</C> once it has graduated (the fee in lamports, what has been withheld toward it in the Quote Asset and its worth, and when it was settled); and every forward with its transaction. Nothing to claim.
          </>
        ),
      },
      { endpoint: "GET /creators/:address/launch-permissions", text: <>What the launch form offers this wallet: <C>airdrop</C> is true only for wallets the operator has allowed.</> },
      {
        endpoint: ["GET /revenue", "GET /ledger"],
        text: (
          <>
            Platform revenue per asset and per day, with what of it has left for Creators (forwarded to their wallets, or paid out or spent by their coins&apos; rules) and what is still owed them, and the Ledger page by page (<C>kind</C>, <C>limit</C>, <C>before</C>). A <C>platform_fee</C> entry is what a claim brought in from a curve, a <C>pool_fee</C> from a graduated pool, and a <C>graduation_surplus</C> the platform&apos;s part of what a curve raised above its Graduation Target; a <C>launch_config</C> is what a launch config cost the operations wallet to make, a cost and never revenue. A <C>creator_forward</C> entry is a payment to a Creator, an <C>arweave_top_up</C> SOL sent to ArDrive Turbo for upload credits, a <C>metadata_upload</C> what one Launch&apos;s permanent metadata cost in those credits, in lamports, against its launch transaction, a <C>reward_sale</C> a Reward Launch&apos;s tax sold for its holders: the coins out and the Quote Asset in, two entries of one transaction, a <C>holder_dividend</C> a Creator&apos;s share paid to their coin&apos;s holders, one entry per payout transaction of an earnings round, a <C>creator_burn</C> or a <C>creator_liquidity</C> a Creator&apos;s share spent on a buyback that burns what it buys or adds it to the pool as locked liquidity, two entries of one transaction: the Quote Asset spent, then the coins burned or added, the second with the coin itself as its <C>asset</C>, and a <C>graduation_fee</C> a Graduation Fee (ADR 0015) withheld from a Creator&apos;s share in the coin&apos;s Quote Asset, keyed by the graduation transaction from event index 1000 up; nothing moves, so it is never added to a total, and each asset&apos;s <C>graduationFee</C> on <C>GET /revenue</C> is the sum of them. A <C>rebate</C> is a trader&apos;s Volume Rebates paid in SOL from the operations wallet, one entry per wallet a payment transaction paid, and the spending of the Budget Table&apos;s <C>rebates</C> row. A <C>burn_liquidity</C> or a <C>flywheel_liquidity</C> is the Burn&apos;s or the Flywheel&apos;s budget added to a coin&apos;s pool as locked liquidity instead of burned, two entries of one transaction: the SOL that went into the pool, then the coins, with the locked position as its <C>destination</C>. A <C>reward_liquidity</C> is a Reward Launch&apos;s Reward Liquidity added to its pool, up to three entries of one transaction: the coins its sale took into the pool (index 0), then the coins and the Quote Asset that went into the locked position (indexes 1 and 2); the holders&apos; tax, never revenue. A {LIQUIDITY_LAUNCH.name}&apos;s additions are recorded the same way: its whole tax, which is the pool&apos;s and never revenue.
          </>
        ),
      },
      { endpoint: "GET /launches/:mint/ledger", text: <>One coin&apos;s own entries on the Ledger, on either chain, with the same paging as <C>GET /ledger</C>.</> },
      { endpoint: "GET /burns", text: <>Burn and Flywheel: shares, where each budget&apos;s buys go (<C>destinations</C>, <C>burn</C> or <C>liquidity</C>), rule, budgets, picks, every buy and burn, and the protocol-owned liquidity they added (<C>liquidity</C>).</> },
      {
        endpoint: "GET /creator-ladder",
        text: (
          <>
            The Creator Ladder: every version with its three tiers (the Active Days that reach each and its share of a pool creator fee collection, in basis points), the floor of an Active Day and the time the version takes effect, and which is <C>inForce</C>. A coin&apos;s tier is recorded by the Fee Collector before it collects, a collection is shared at the tier the coin held when it landed under the version then in force, and a tier never falls: with the Ledger&apos;s <C>pool_fee</C> entries and each coin&apos;s <C>creatorTier</C>, enough to redo any Creator&apos;s share.
          </>
        ),
      },
      {
        endpoint: "GET /budgets",
        text: (
          <>
            The Budget Table: what the platform keeps after the Creators&apos; share (<C>netLamports</C>, valued in SOL at the latest prices), every version of the table with its shares in basis points and the time it takes effect, and each row&apos;s allotment, spending and remainder. A version&apos;s shares apply to what Ledger entries collected while it was in force, so the allotments can be redone from the Ledger and the versions alone. The version in force and any announced for later are also on <C>GET /platform</C> as <C>budgetTable</C>.
          </>
        ),
      },
      {
        endpoint: ["GET /rebates", "GET /wallets/:address/rebates"],
        text: (
          <>
            Volume Rebates: the Budget Table&apos;s <C>rebates</C> row paid back to traders, every amount in lamports. <C>program</C> is how it stands: the row&apos;s share in force (<C>shareBps</C>, 0 while it is not running, when no trade earns), the next announced version that changes it (<C>upcoming</C>, with its <C>effectiveAt</C>), the length of a Rebate Week (<C>weekSeconds</C>: 604800, a UTC week from Monday 00:00), what a wallet&apos;s waiting rebates must reach to be paid (<C>minPayoutLamports</C>), everything paid and everything still waiting, and <C>current</C>, the week being traded as it would be settled at this moment (its <C>start</C> and <C>end</C>, the Platform Fees paid so far and the pot; an estimate, and null while the row has no share). <C>weeks</C> are the settled weeks, the latest first: each with its <C>capBps</C> (the largest share the row had in force during it), the budget the row had left, the Platform Fees the week&apos;s trades paid, valued in SOL at the settlement&apos;s prices, the pot it split (the budget, or the cap&apos;s share of the fees where that is less), the <C>traders</C> given a rebate, what they were credited and how much of it has been paid. A week is split in proportion to the fees each wallet&apos;s trades paid, on the curve and in the pool, buys and sells; the platform&apos;s own wallets earn nothing. A wallet&apos;s read lists its rebate for each settled week, with the fees it paid, its <C>status</C> (<C>waiting</C> until the wallet&apos;s waiting rebates reach the minimum, <C>sending</C> while its payment is in flight, <C>paid</C>) and the payment&apos;s <C>signature</C>, which several weeks can share, beside what is waiting and paid in all and, under <C>current</C>, the fees its trades have paid this week and what they would earn now. Each payment is a <C>rebate</C> entry on the Ledger.
          </>
        ),
      },
      { endpoint: "GET /announcements", text: <>Every announced Platform Fee or Creator Fee change, with the transaction that applied it once it has.</> },
      {
        endpoint: ["GET /metadata/:mint.json", "GET /metadata/:mint/image"],
        text: (
          <>
            A coin&apos;s metadata JSON and image as the platform&apos;s own cache serves them. The address on the chain is the Arweave one, where both are posted once the launch is indexed; this copy answers under the platform&apos;s domain meanwhile and after.
          </>
        ),
      },
      { endpoint: "GET /health", text: <>Outside <C>/v1</C>. Answers only when the deployment&apos;s configuration is valid, so a misconfigured deploy never looks ready.</> },
    ],
  },
  {
    id: "preparing",
    title: "Preparing transactions",
    lead: (
      <>
        Each returns an unsigned transaction (base64) for the user&apos;s wallet to sign and send, with its <C>lastValidBlockHeight</C>. Nothing is custodied: the API never holds a key of yours, and a transaction it prepares does only what its endpoint says.
      </>
    ),
    rows: [
      {
        endpoint: ["POST /launches/prepare (multipart)", "POST /launches/:mint/prepare"],
        text: (
          <>
            A launch: <C>creator</C>, <C>quoteMint</C>, <C>name</C>, <C>symbol</C>, <C>description</C>, <C>website</C>, <C>x</C>, <C>telegram</C>, <C>discord</C>, <C>tiktok</C>, <C>instagram</C>, <C>youtube</C> (each an optional web address over https or http, of up to {LINK_MAX_LENGTH} characters; every one but <C>website</C> must be on its own site, with or without <C>www.</C>, <C>m.</C> or <C>mobile.</C> before the host: {HOSTED_LINKS.map((kind, i) => (
              <Fragment key={kind}>{i > 0 && ", "}<C>{kind}</C> on {linkHostsText(kind)}</Fragment>
            ))}; a link on any other host is refused with 400, its field named by the <C>path</C> of the one entry in <C>details</C>), <C>image</C>, and the launch modes <C>firstBuy</C>, <C>airdrop</C>, <C>rewardTax</C> and, with it, <C>rewardPayout</C> (<C>coin</C> or <C>quote</C>; <C>coin</C> unless set, refused with 400 without <C>rewardTax</C>) and <C>rewardBurn</C>, the Reward Burn (<C>0</C>, <C>1000</C>, <C>2500</C> or <C>5000</C> basis points of every harvested tax, burned instead of paid out; <C>0</C> unless set, refused with 400 without <C>rewardTax</C>) and <C>rewardLiquidity</C>, the Reward Liquidity (the same steps, added to the coin&apos;s pool as locked liquidity once it graduates; <C>0</C> unless set, refused with 400 without <C>rewardTax</C> and when it and <C>rewardBurn</C> add up to more than <C>5000</C>), or in place of those four <C>liquidityTax</C> (<C>100</C> to <C>500</C> basis points in steps of 100, as <C>rewardTax</C>), which makes the coin a {LIQUIDITY_LAUNCH.name}: the whole tax is added to the coin&apos;s pool as locked liquidity once it graduates, and holders are paid nothing from it (refused with 400 together with <C>rewardTax</C>, <C>rewardPayout</C>, <C>rewardBurn</C> or <C>rewardLiquidity</C>, a <C>0</C> included, and with <C>earningsDestination</C> <C>holders</C>), and <C>earningsDestination</C>, where the Creator&apos;s earnings on the coin go for good (<C>wallet</C>, <C>holders</C>, <C>burn</C> or <C>liquidity</C>; <C>wallet</C> unless set, any coin may take any of them but a {LIQUIDITY_LAUNCH.name}, which may not take <C>holders</C>, and any other value is refused with 400), and a Creator Lock: <C>lockBps</C>, the share of the supply kept back from the sale for the Creator&apos;s wallet (up to the Quote Asset&apos;s <C>creatorLockCapBps</C>), with <C>lockCliffSeconds</C> and <C>lockUnlockSeconds</C>, the time after the curve sells out before anything unlocks and the time it then unlocks evenly over (each 0 unless set; together at least 7 days, each at most four years; a schedule without <C>lockBps</C>, or a lock past these limits, is refused with 400). Where <C>GET /platform</C> answers <C>creatorLockSteps</C>, a lock is one of those sizes with one of those cliffs, released all at once, so <C>lockUnlockSeconds</C> is left out; a lock between the steps is refused with 400, and so is any lock on a Reward Launch or a {LIQUIDITY_LAUNCH.name}, which has none there. An <C>airdrop</C> from a wallet the operator has not allowed is refused with 403. The mint address and the coin&apos;s <C>metadataUri</C> on Arweave are fixed at first prepare; the second form rebuilds the same launch for a retry, so a retry never mints a second coin. The image and metadata JSON are uploaded to Arweave once the launch is indexed; until then the URI answers 404. A name, ticker or image that a coin launched inside its Copy Protection window already has is refused with 409 and the verdict (<C>copy</C>), as <C>POST /launches/check</C> would have said.
          </>
        ),
      },
      {
        endpoint: "POST /launches/check (multipart)",
        text: (
          <>
            Copy Protection before the form is sent: <C>name</C>, <C>symbol</C> and <C>image</C>, each optional, and <C>creator</C>, whose own coins never count. Answers a verdict per field sent (<C>free</C>, <C>taken</C> with the protected coin and the sentence prepare would refuse with, or <C>unchecked</C> for an image the API can&apos;t read) and <C>protectionSeconds</C>, the window every launch gets.
          </>
        ),
      },
      {
        endpoint: "GET /launch-quote",
        text: <>What a First Buy would get before anything is prepared: <C>quoteMint</C>, <C>firstBuy</C>, a Reward Launch&apos;s <C>rewardTax</C> or, in its place, a {LIQUIDITY_LAUNCH.name}&apos;s <C>liquidityTax</C>, and <C>lockBps</C> for a Creator Lock, whose coins come out of the sale, so the same buy gets fewer and the curve opens higher. <C>rewardBurn</C> and <C>rewardLiquidity</C> move no price and are refused with 400 as prepare refuses them, <C>liquidityTax</C> with any of the three included, so a form can say so first.</>,
      },
      { endpoint: "POST /launches/:mint/airdrop/prepare", text: <>The Creator&apos;s airdrop payments, however many transactions they take.</> },
      {
        endpoint: "POST /launches/:mint/lock/claim",
        text: <>The claim of what has unlocked of a Creator Lock, for the wallet holding the share (<C>wallet</C>) to sign and pay for; the answer&apos;s <C>amount</C> is what it takes out of the lock and <C>received</C> what reaches the wallet after a Reward Launch&apos;s Reward Tax. Refused with 403 for a wallet with no share, and with 409 before Graduation, while the cliff runs (<C>details.unlockStartsAt</C>) or when nothing new has unlocked.</>,
      },
      {
        endpoint: "POST /trades/prepare",
        text: (
          <>
            A buy or sell, on the curve or in the pool: <C>mint</C>, <C>trader</C>, <C>side</C>, <C>amount</C>, <C>slippageBps</C>, <C>payWith</C>, <C>referrer</C>. <C>amount</C> is in raw units of what is paid: the Quote Asset for a buy (lamports when <C>payWith</C> is <C>sol</C>), the coin for a sell.
          </>
        ),
      },
      { endpoint: "POST /transactions/:signature", text: <>Reports a confirmed transaction so it shows up at once, without waiting for the webhook.</> },
    ],
  },
  {
    id: "sign-send-report",
    title: "Sign, send, report",
    lead: (
      <>
        The same three steps for a launch, a trade or an airdrop: deserialize the transaction, sign it with the wallet it was prepared for, send it to the chain, then report its signature so it shows up at once rather than when the webhook delivers it. A launch transaction already carries the new mint&apos;s signature; the Creator&apos;s wallet signs as fee payer. In a browser a Wallet Standard wallet signs with <C>signTransaction</C>, and the rest is the same.
      </>
    ),
    body: (
      <figure className={styles.figure}>
        <figcaption className={styles.caption}>A buy, in JavaScript with web3.js</figcaption>
        <pre className={styles.block}>{SIGN_SEND_REPORT}</pre>
      </figure>
    ),
  },
  {
    id: "referrals",
    title: "Referrals",
    body: (
      <p className={styles.prose}>
        A curve trade prepared with <C>referrer</C> pays that wallet a referral share, on-chain, in the Quote Asset, where the Quote Asset allows one (<C>referralShare</C> on <C>GET /quotes</C>, with its rate; the rate new coins launch with is <C>feeModel.referral</C> on <C>GET /platform</C>, and the site shows it on its Fees page alone). Who gives it up is the venue&apos;s rule, <C>feeModel.referral.paidBy</C>: on Meteora the venue pays it out of its own part of the fee and the trader pays nothing more; on LaunchLab the trader pays it on top. The quote says whether it applies and what it pays (<C>referral</C>), the trade records it (<C>referral</C> on each trade), and the referrer&apos;s Quote Asset account is opened by the trader if it doesn&apos;t exist. A trader can&apos;t refer themselves, and a pool trade after Graduation pays no referral fee. The web app takes the referrer from <C>?ref=&lt;wallet&gt;</C> on a coin page.
      </p>
    ),
  },
  {
    id: "keys",
    title: "API keys and limits",
    body: (
      <>
        <p className={styles.prose}>
          Reads are open, and a caller without a key is bounded per IP address: 300 requests a minute, and 25 prepare requests a minute, answered past the limit with 429 and <C>retry-after</C>. The Helius webhook and the operator&apos;s endpoints are not counted. A key identifies an integrator, meters its usage and bounds it: send it in <C>x-api-key</C> on every request. Past the key&apos;s per-minute limit (60 unless the operator set another) the API answers 429 with <C>retry-after</C>; an unknown or revoked key is refused with 401. <C>GET /keys/me</C> shows the key&apos;s limit and its last hour of usage by minute, and stays reachable past the limit.
        </p>
        <p className={styles.prose}>
          Keys are issued by hand: write to <a href={`mailto:${SITE_LINKS.email}`}>{SITE_LINKS.email}</a> with what you are building and the rate you need. The operator issues them from the <C>/operator</C> page or directly: <C>POST /operator/api-keys</C> (<C>name</C>, <C>rateLimitPerMinute</C>, 60 by default) answers with the key once and never again; <C>GET /operator/api-keys</C> lists them without the key; <C>DELETE /operator/api-keys/:id</C> revokes one.
        </p>
      </>
    ),
  },
  {
    id: "errors",
    title: "Errors",
    lead: <>An error answers <C>{"{ \"error\": \"<one sentence>\" }"}</C>, with the status that says what kind it is.</>,
    rows: [
      {
        endpoint: "400",
        text: (
          <>
            The body or query isn&apos;t what the contract asks (<C>details</C> carries the validation issues, each with its <C>path</C> and <C>message</C>), an address that isn&apos;t a wallet address, a mint that is no Quote Asset, or a launch mode that can&apos;t be set up as given.
          </>
        ),
      },
      { endpoint: "401", text: <>An unknown or revoked key in <C>x-api-key</C>; the operator&apos;s endpoints without their token.</> },
      { endpoint: "403", text: <>A launch with an airdrop from a wallet the operator hasn&apos;t allowed one; a Creator Lock claim from a wallet with no share of the lock.</> },
      {
        endpoint: "404",
        text: <>No such coin, Quote Asset, round or key; <C>/rewards</C> of a coin that is no Reward Launch; <C>/airdrop</C> or <C>/lock</C> of a coin launched without one; a reported transaction not found or not confirmed yet.</>,
      },
      {
        endpoint: "409",
        text: (
          <>
            A launch whose name, ticker or image a coin inside its Copy Protection window already has (<C>copy</C> carries the verdict); a retry of a coin that has already launched (<C>details.mint</C>); an airdrop that can&apos;t be sent right now: every wallet paid, the coin not launched yet, or transactions handed out a moment ago that can still land (<C>details.retryAfterSeconds</C>); a Creator Lock claim before Graduation, while the cliff runs or with nothing new unlocked; a pool that is paused or that opens in a moment; a fee or rules change announced with too short a lead.
          </>
        ),
      },
      {
        endpoint: "422",
        text: <>Well-formed, but not as asked: a Quote Asset the curve rules don&apos;t admit at today&apos;s price, or a buy paid with SOL where no route exists or none fits one transaction.</>,
      },
      { endpoint: "429", text: <>Past a rate limit; <C>retry-after</C> says how many seconds to wait.</> },
      {
        endpoint: ["500", "503"],
        text: <>Ours: an internal error, or a dependency down for the moment (the price source, the SOL route, reading holders or a Creator Lock from the chain). Try again in a minute.</>,
      },
    ],
  },
  {
    id: "operator",
    title: "The operator's endpoints",
    lead: <>Behind <C>Authorization: Bearer &lt;OPERATOR_TOKEN&gt;</C>. Listed so what the operator can do is public; nothing here moves a user&apos;s funds.</>,
    rows: [
      {
        endpoint: "GET /operator/overview",
        text: <>Launches by status, rounds, burns, Launches with their metadata on Arweave and still waiting (<C>metadataUploads</C>), the latest run of each job, open alerts, the fees on-chain.</>,
      },
      {
        endpoint: "GET /operator/alerts",
        text: (
          <>
            The newest 200 alerts, open and resolved, each of one <C>kind</C>: <C>graduation_stuck</C> (a curve sold out and not yet migrated), <C>reward_tax_unlocked</C> (a graduated Reward Launch whose Reward Tax is not locked), <C>job_failed</C> (a job&apos;s run failed), <C>reward_round_stalled</C> (a Reward Round still paying an hour after it opened), <C>keeper_low</C> (the wallet that pays for the jobs under its least: the Operations Wallet on Solana, the Keeper on an EVM chain), and on an EVM chain <C>indexer_skipped</C> (a transaction the Indexer set aside), <C>indexer_behind</C> (the Indexer further behind the chain&apos;s head than it may be) and <C>round_root_mismatch</C> (a posted Round Root the API&apos;s own index does not reproduce). Each is resolved when its cause goes away.
          </>
        ),
      },
      {
        endpoint: "GET /operator/configs",
        text: <>Every launch config the platform has made, newest first: the Quote Asset, the launch options and the Graduation Target it pins, its age, what it cost (<C>costLamports</C>, as the Ledger&apos;s <C>launch_config</C> entry has it), the coins launched on it, and whether new launches are still prepared on it (<C>offered</C>).</>,
      },
      { endpoint: "GET /operator/jobs?job=", text: <>Job runs and unsettled job transactions.</> },
      {
        endpoint: "POST /operator/jobs/:job",
        text: (
          <>
            Runs a job now, or with <C>?fail=simulated</C> makes it fail on purpose to see the alert path: <C>quote-registry</C>, <C>fee-collector</C>, <C>creator-forward</C>, <C>rebates</C> (settles every Rebate Week that has ended and pays the wallets whose rebates reach the minimum), <C>reward-rounds</C>, <C>burn</C>, <C>metadata-upload</C>, <C>mentions</C> (the search of X for the coins that traded lately, which calls nothing until the owner sets its key), <C>indexer</C> (the Indexer of every chain the API polls), and for the EVM chains <C>keeper</C> (the calls anyone may make), <C>evm-ladder</C> (the Creator Ladder&apos;s tier raises), <C>evm-rebates</C> (their Volume Rebates), <C>evm-rewards</C> (the Holding Checks and each round&apos;s Round Root) or <C>evm-quotes</C> (their Quote Assets&apos; prices).
          </>
        ),
      },
      {
        endpoint: "GET /operator/indexer/failures",
        text: <>The transactions an EVM chain&apos;s Indexer could not write and has not written since: those it is trying again and those it has set aside (<C>setAsideAt</C>), each with its <C>error</C> and <C>attempts</C>; <C>?chain=</C> names one chain.</>,
      },
      {
        endpoint: "POST /operator/indexer/replay",
        text: <>Reads one <C>transaction</C>, or the blocks from <C>fromBlock</C> to <C>toBlock</C>, of an EVM chain (<C>chain</C>) again and writes what is missing: the way back for a transaction the Indexer set aside. Answers what it wrote, what still <C>failed</C>, and the block to go on from (<C>next</C>) when it stopped before the range&apos;s end; 409 while the Indexer&apos;s own run is under way. With <C>chain</C> <C>solana</C> and a <C>transaction</C> signature it indexes that one transaction again and sets the rows it wrote to what the decoder gives now, the way back after a decoder change; it answers what it <C>launched</C>, <C>traded</C>, <C>graduated</C>, <C>airdropped</C> and <C>corrected</C>, and never writes the Ledger.</>,
      },
      { endpoint: "POST /operator/rewards/rules", text: <>Announces the next version of the Reward Round rules, effective no sooner than the announced lead ahead (never under a minute). A version states every rule: <C>minHolding</C>, <C>roundThreshold</C> and <C>holdingWeights</C>, the Holding Weight&apos;s steps (at most six, each after more days and heavier than the one before, none above five times), named every time, the empty list included.</> },
      { endpoint: "PUT /operator/platform-token", text: <>Names the Platform Token the Burn buys.</> },
      { endpoint: "PUT /operator/budget-destinations", text: <>Points the Burn&apos;s or the Flywheel&apos;s budget at <C>burn</C> or <C>liquidity</C>, from the next run.</> },
      { endpoint: "POST /operator/creator-ladder", text: <>Announces the next version of the Creator Ladder: the second and the top tier&apos;s share and Active Days (both climbing from the first tier&apos;s half) and the floor of an Active Day, effective no sooner than a fee change&apos;s lead ahead and after every earlier version. A coin keeps every tier it has already reached.</> },
      { endpoint: "POST /operator/budget-table", text: <>Announces the next version of the Budget Table: every row&apos;s share (summing to 10000 basis points), effective no sooner than a fee change&apos;s lead ahead and after every earlier version.</> },
      {
        endpoint: ["GET /operator/notable-wallets", "POST /operator/notable-wallets", "DELETE /operator/notable-wallets/:wallet"],
        text: <>The wallets known by an X account, whose trades the chart marks with the account&apos;s handle and picture: <C>wallet</C>, <C>handle</C>, an optional <C>name</C> and <C>avatarUrl</C> (a picture copied once, under 1 MB). A post replaces what is known of a wallet.</>,
      },
      {
        endpoint: ["GET /operator/airdrop-creators", "POST /operator/airdrop-creators", "DELETE /operator/airdrop-creators/:wallet"],
        text: <>The Creator wallets allowed an airdrop at launch (<C>wallet</C>). The list starts empty, so nobody is offered one until the operator names a wallet.</>,
      },
      {
        endpoint: ["GET /operator/mint-keys", "POST /operator/mint-keys", "DELETE /operator/mint-keys/:mint"],
        text: (
          <>
            Mint keys chosen for a Creator wallet&apos;s next launch (<C>creator</C>, <C>secretKey</C>: a keypair file&apos;s 64 bytes), kept encrypted; the list says which a draft has taken, never the secret. A taken key can&apos;t be removed; a stored address that is already a coin or draft here is refused.
          </>
        ),
      },
      {
        endpoint: ["POST /operator/fees/announce", "POST /operator/fees/prepare"],
        text: (
          <>
            Announces a Platform Fee or Creator Fee change, effective no sooner than the lead ahead (<C>schedule.feeChangeLeadSeconds</C> on <C>GET /platform</C>, a day at least on mainnet), and once due prepares the <C>update_platform_config</C> transaction for the cold admin key. The Indexer marks the announcement applied when the change lands. Where new coins launch on Meteora a fee is each launch config&apos;s, fixed when it is made, and <C>prepare</C> answers 409: new fees are new configs for the coins launched after.
          </>
        ),
      },
      { endpoint: ["POST /operator/api-keys", "GET /operator/api-keys", "DELETE /operator/api-keys/:id"], text: <>See API keys and limits.</> },
      {
        endpoint: ["GET /operator/region-gates", "PUT /operator/region-gates"],
        text: <>The region gate&apos;s table, read and replaced whole: <C>gates</C> names, for each feature, the countries it is withheld in, by their two-letter codes. A feature the table leaves out is shown everywhere, and <C>GET /region</C> answers every visitor from it.</>,
      },
      {
        endpoint: "GET /operator/evm-keys",
        text: <>Each EVM chain&apos;s Admin and server keys (<C>round_key</C>, <C>ladder_key</C>, <C>keeper</C>): the address, whether the API holds its key (<C>heldByApi</C>), what it can do and what it can never do, and the Keeper&apos;s balance against its least (<C>low</C>). Addresses only, never a key.</>,
      },
      {
        endpoint: "POST /operator/burn-carries",
        text: <>Records an EVM chain&apos;s Burn budget carried to Solana by hand: <C>chain</C>, the <C>evmTransaction</C> that left the Admin&apos;s address with its <C>amount</C>, and the <C>solanaSignature</C> that paid the operations wallet with its <C>lamports</C>. Both transactions are read from their chains first and a figure that differs is refused with 400; the record is one entry on the Ledger for each chain.</>,
      },
    ],
  },
];
