"use client";

import Link from "next/link";
import type { LaunchSummary, LaunchTrust, PlatformInfo } from "@launchpad/contract";
import { destinationSentence } from "@/lib/earnings";
import { firstBuyShare, indexedTaxBps } from "@/lib/coinTax";
import { explorerUrl, formatDuration, formatUnits, formatUtc, quoteTicker, SOL_DECIMALS } from "@/lib/format";
import { TIER_NAMES, tierProgress } from "@/lib/ladder";
import { LINK_KINDS, type LinkKind } from "@/lib/links";
import { Address } from "./Address";
import { CopyButton } from "./CopyButton";
import { LinkIcon, LinkName } from "./LinkIcon";
import styles from "./CoinFacts.module.css";
import { LIQUIDITY_LAUNCH, liquidityLine } from "@/lib/liquidityLaunch";
import { burnShareWords } from "@/lib/rewardBurn";
import { venueOf } from "@/lib/venue";

/**
 * The About block and the addresses, under the trade panel and the pair card (owner, 2026-10-31): the description, the
 * launch's details (its type, and a Reward Launch's or a Liquidity Launch's tax with where it goes), what the Creator
 * earns (in words: the Fees page is the one place a fee figure is shown, owner 2026-10-30; after graduation the coin's
 * tier on the Creator Ladder with its Active Days, ADR 0020; and where those earnings go, the Creator's wallet or the
 * rule they fixed at launch, ADR 0011) and the Graduation Fee once there is one, the liquidity's state, the dates, the
 * Copy Protection's length and end, the coin's own links and the aggregators, then every address with its copy button.
 * Drawn on the client from data like the rest of the market: a server-rendered tree handed through the client boundary
 * as a prop warned about missing keys on the page with an Airdrop to send (2026-10-31), the same trap the pair card met.
 */
export function CoinFacts({ launch, platform, trust, renderedAt }: {
  launch: LaunchSummary;
  platform: PlatformInfo;
  /** Null until the API answered; the First Buy fact waits for it. */
  trust: LaunchTrust | null;
  /** The server's clock at render, so whether the window is over reads the same on the server and at hydration. */
  renderedAt: number;
}) {
  const quote = quoteTicker(launch.quote);
  // The coin's own venue (ADR 0031): whose pool it graduates into, and what its programs do with a tax.
  const venue = venueOf(launch);
  // The First Buy as it reached the Creator's wallet, the share the launch summary promised (#221).
  const firstBuy = trust && firstBuyShare(trust, indexedTaxBps(launch));
  // A graduated coin's place on the Creator Ladder (ADR 0020); null on the curve, where every coin is on the first tier.
  const tier = launch.graduation?.creatorTier ?? null;
  // Where the Creator's earnings go (ADR 0011): their wallet, in the words the page has always used, or the rule's own.
  const rule = launch.earningsDestination === "wallet" ? null : launch.earningsDestination;
  const ruleLine = rule && destinationSentence(rule, { symbol: launch.symbol, quote, graduated: launch.graduation !== null });
  const protectionOpen = new Date(launch.protection.until).getTime() <= renderedAt;
  // The window's length as well as its end: a short window ends the minute the coin launched, which read as the same date twice (owner, 2026-10-31).
  const protectionLength = formatDuration(new Date(launch.protection.until).getTime() - new Date(launch.createdAt).getTime());
  const addresses: (readonly [label: string, value: string, kind: "address" | "tx"])[] = [
    ["Creator", launch.creator, "address"],
    ["Coin", launch.mint, "address"],
    ["Curve", launch.pool, "address"],
    ["Launch transaction", launch.createdSignature, "tx"],
    ...(launch.graduation
      ? ([[venue.pool, launch.graduation.pool, "address"], ["Graduation transaction", launch.graduation.signature, "tx"]] as const)
      : []),
  ];
  // The coin's own links, the seven kinds of the contract in the form's order with each network's mark (owner, 2026-11-02), where a visitor looks for them and where a coin without any says so; the aggregators, which know mainnet alone, after them (#41).
  const links = LINK_KINDS.map((k) => [k, launch.links[k]] as const).filter((l): l is readonly [LinkKind, string] => Boolean(l[1]));
  const elsewhere: [string, string][] = [
    ["DEX Screener", `https://dexscreener.com/solana/${launch.mint}`],
    ["Jupiter", `https://jup.ag/swap/${launch.quote.mint}-${launch.mint}`],
  ];
  const liquidity = launch.curve.status === "graduated"
    ? `Locked in its ${venue.pool} since graduation; its price is not.`
    : launch.curve.status === "graduating"
      ? venue.moving
      : `On its bonding curve until the Graduation Target is raised; then locked in a ${venue.pool}.`;

  return (
    <>
      <div className={`card ${styles.aboutCard}`}>
        <h2 className={`t-h3 ${styles.aboutTitle}`}>About {launch.symbol}</h2>
        {launch.description && <p className={styles.description}>{launch.description}</p>}
        <dl className={styles.facts}>
          <div>
            <dt>Launch type</dt>
            <dd>{launch.liquidityTax ? LIQUIDITY_LAUNCH.name : launch.rewardTax ? "Reward Launch" : "Standard coin"}</dd>
          </div>
          {/* A Liquidity Launch's tax (#215): where it goes, in the type's own line, so nobody reads it as a Reward Tax. */}
          {launch.liquidityTax && (
            <div data-liquidity-tax="">
              <dt>{LIQUIDITY_LAUNCH.tax}</dt>
              <dd>
                {launch.liquidityTax.bps / 100}% of every transfer, all of it added to its pool
                <span>{launch.graduation ? liquidityLine(launch.symbol) : `${liquidityLine(launch.symbol)} It waits until ${launch.symbol} graduates.`}</span>
                {launch.liquidityTax.locked ? (
                  <span>
                    Fixed for good:{" "}
                    <a href={explorerUrl("tx", launch.liquidityTax.locked.signature, platform)} target="_blank" rel="noreferrer">
                      {venue.tax.fixed}
                    </a>
                  </span>
                ) : (
                  venue.tax.open && <span>{venue.tax.open}</span>
                )}
              </dd>
            </div>
          )}
          {launch.rewardTax && (
            <div>
              <dt>Reward tax</dt>
              <dd>
                {launch.rewardTax.bps / 100}% of every transfer, paid out to holders in {launch.rewardTax.payout === "coin" ? launch.symbol : quote}
                {burnShareWords(launch.rewardTax.burnBps) && <>, {burnShareWords(launch.rewardTax.burnBps)} of it burned first</>}
                {burnShareWords(launch.rewardTax.liquidityBps) && <>, {burnShareWords(launch.rewardTax.liquidityBps)} of it added to its pool, locked</>}
                {launch.rewardTax.locked ? (
                  <span>
                    Fixed for good:{" "}
                    <a href={explorerUrl("tx", launch.rewardTax.locked.signature, platform)} target="_blank" rel="noreferrer">
                      {venue.tax.fixed}
                    </a>
                  </span>
                ) : (
                  venue.tax.open && <span>{venue.tax.open}</span>
                )}
              </dd>
            </div>
          )}
          {trust && (
            <div>
              <dt>First Buy</dt>
              <dd>{firstBuy ? `${firstBuy} of the supply, bought by the Creator at launch` : "None: the Creator bought nothing at launch"}</dd>
            </div>
          )}
          <div>
            <dt>Creator earns</dt>
            {tier ? (
              // Graduated: the coin's place on the Creator Ladder, in words (ADR 0020); the shares are the Fees page's.
              <dd data-creator-tier={tier.tier} data-earnings={launch.earningsDestination}>
                {tier.tier === 1 ? "Half of what the platform collects on this coin" : `${TIER_NAMES[tier.tier]} of the Creator Ladder: more than half of this coin’s pool fees`}
                <span>
                  {tier.tier === 1 ? (
                    `${TIER_NAMES[1]} of the Creator Ladder, ${tierProgress(tier)}.`
                  ) : (
                    <>
                      Reached{tier.reachedAt && <> <time dateTime={tier.reachedAt}>{formatUtc(tier.reachedAt)}</time></>}
                      {tier.next ? `; ${tierProgress(tier)}.` : `, after ${tier.activeDays} Active Days.`}
                    </>
                  )}{" "}
                  {`${ruleLine ?? "Sent to the Creator's wallet with nothing to claim."} `}<Link href="/fees#creator-ladder">Every fee, explained</Link>
                </span>
              </dd>
            ) : (
              <dd data-earnings={launch.earningsDestination}>
                Half of what the platform collects on this coin
                {/* The sentence and the space before the link are one string, so one text node: shaped apart, the link sits a fraction of a pixel off. */}
                <span>{`${ruleLine ?? "Sent to the Creator's wallet with nothing to claim, on the curve and after graduation."} `}<Link href="/fees">Every fee, explained</Link></span>
              </dd>
            )}
          </div>
          {launch.graduation?.fee && (
            <div>
              <dt>Graduation Fee</dt>
              <dd>
                {formatUnits(launch.graduation.fee.lamports, SOL_DECIMALS, 4)} SOL&apos;s worth
                <span>
                  {launch.graduation.fee.settledAt
                    ? `Withheld from the Creator's earnings in full: ${formatUnits(launch.graduation.fee.withheld, launch.quote.decimals, launch.quote.decimals)} ${quote}.`
                    : launch.graduation.fee.withheld === "0"
                      ? "Withheld from the Creator's next earnings, in the coin's Quote Asset, once something is collected for them."
                      : `${formatUnits(launch.graduation.fee.withheld, launch.quote.decimals, launch.quote.decimals)} ${quote} withheld from the Creator's earnings so far; the rest comes out of their next ones.`}
                </span>
              </dd>
            </div>
          )}
          <div>
            <dt>Liquidity</dt>
            <dd>{liquidity}</dd>
          </div>
          <div>
            <dt>Launched</dt>
            <dd>
              <time dateTime={launch.createdAt}>{formatUtc(launch.createdAt)}</time>
            </dd>
          </div>
          {launch.graduation && (
            <div>
              <dt>Graduated</dt>
              <dd>
                <time dateTime={launch.graduation.graduatedAt}>{formatUtc(launch.graduation.graduatedAt)}</time>
                {/* What the venue itself kept of the raise (ADR 0031), as an amount: its rate is the Fees page's. */}
                {launch.graduation.venueKept !== null && launch.graduation.venueKept !== "0" && (
                  <span data-venue-kept="">
                    {`${venue.name} kept ${formatUnits(launch.graduation.venueKept, launch.quote.decimals, launch.quote.decimals)} ${quote} of the raise at Graduation. `}
                    <Link href="/fees">Every fee, explained</Link>
                  </span>
                )}
              </dd>
            </div>
          )}
          <div>
            <dt>Copy protection</dt>
            {/* `data-until`: the suite sizes the time inside this sentence to the date's width for its mask. */}
            <dd data-until>
              {protectionLength} from launch
              <span>
                {protectionOpen ? "Ended " : "Until "}
                <time dateTime={launch.protection.until}>{formatUtc(launch.protection.until)}</time>
                {protectionOpen
                  ? ". Anyone may use this coin's name, ticker and image again."
                  : ": nobody else can launch a coin here with this name, ticker or image."}
                {launch.copyOf && (
                  <>
                    {" "}
                    {copyKind(launch.copyOf.kind)}{" "}
                    <Link href={`/coin/${launch.copyOf.mint}`}>{launch.copyOf.name} ({launch.copyOf.symbol})</Link>, launched{" "}
                    <time dateTime={launch.copyOf.launchedAt}>{formatUtc(launch.copyOf.launchedAt)}</time>
                  </>
                )}
              </span>
            </dd>
          </div>
          <div>
            <dt>Links</dt>
            <dd className={styles.elsewhere}>
              {links.length === 0 && <span>None given by the Creator.</span>}
              {links.map(([kind, href]) => (
                <a key={kind} href={href} className={`chip ${styles.social}`} target="_blank" rel="noreferrer nofollow">
                  <LinkIcon kind={kind} size={14} />
                  <LinkName kind={kind} />
                </a>
              ))}
            </dd>
          </div>
          <div>
            <dt>Elsewhere</dt>
            <dd className={styles.elsewhere}>
              {elsewhere.map(([label, href]) => (
                <a key={label} href={href} className="chip" target="_blank" rel="noreferrer">{label}</a>
              ))}
            </dd>
          </div>
        </dl>
      </div>

      <dl className={`card ${styles.addresses}`} aria-label="Addresses">
        {addresses.map(([label, value, kind]) => (
          <div key={label}>
            <dt>{label}</dt>
            <dd>
              <Address value={value} kind={kind} platform={platform} />
              <CopyButton value={value} label={`Copy ${label.toLowerCase()}`} />
            </dd>
          </div>
        ))}
      </dl>
    </>
  );
}

/** How a coin took an earlier coin's identity, as the label's opening words. */
function copyKind(kind: "ticker" | "name" | "image" | "near") {
  return { ticker: "Its ticker is", name: "Its name is", image: "Its image is", near: "Its name or ticker is a near copy of" }[kind] + (kind === "near" ? "" : " that of");
}
