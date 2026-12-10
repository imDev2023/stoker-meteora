import type { Metadata } from "next";
import { pageMeta } from "@/lib/meta";
import Link from "next/link";
import { REWARD_SALE_MAX_RESERVE_BPS, REWARD_SALE_SLIPPAGE_BPS } from "@launchpad/contract";
import { getPlatform, getRebates, getRewardRules } from "@/lib/api";
import { COIN_DECIMALS, formatUnits, formatUtc } from "@/lib/format";
import { diamondHands, stepsLine } from "@/lib/holding";
import { LIQUIDITY_LAUNCH } from "@/lib/liquidityLaunch";
import { aboutOnce } from "@/lib/schedule";
import { siteVenue } from "@/lib/venue";
import { WalletLookup } from "@/components/WalletLookup";
import styles from "./page.module.css";
import { EmptyState } from "@/components/EmptyState";
import { DiamondHandsRules } from "@/components/DiamondHandsRules";
import { VolumeRebates } from "@/components/VolumeRebates";

export const metadata: Metadata = pageMeta({
  path: "/rewards",
  title: "Holder rewards",
  description:
    "How Reward Rounds pay a coin's holders, from a Reward Launch's tax or from its Creator's earnings, the rules in force, where any wallet's rewards are, and how Volume Rebates pay traders back part of the fees their trades paid.",
});

export default async function RewardsPage() {
  // Holder rewards are the page; the Volume rebates under them say so themselves when their own read fails.
  const [rules, platform, rebates] = await Promise.all([getRewardRules(), getPlatform(), getRebates().catch(() => null)]);
  const coins = (raw: string) => formatUnits(raw, COIN_DECIMALS, 0);
  // Diamond Hands (the Holding Weight, ADR 0022): while the rules in force have steps a wallet's share is by its coins
  // as weighed, and an announced version that changes the steps says so in its line. With no steps in force or
  // announced, nothing on the page mentions it.
  const hands = diamondHands(rules);
  const weighed = hands?.inForce != null;
  const changing = new Set(hands?.changes.map((r) => r.version));
  return (
    <div className={`shell ${styles.page}`}>
      <h1 className={`t-h1 ${styles.title}`}>Holder rewards</h1>
      <p className={styles.lead}>
        A Reward Launch&apos;s coin withholds its Reward Tax on every transfer. Reward Rounds collect it and pay it to holders pro rata
        in the asset its Creator fixed at launch: the coin itself, never sold, or the coin&apos;s Quote Asset, bought with the tax in
        small, published sales. A Creator can also have a share of every collected tax burned instead, or added to the coin&apos;s pool
        as locked liquidity, fixed at launch; holders always keep at least half. Every round&apos;s snapshot, rules, sales, burns,
        additions and payout transactions are public.
      </p>
      <p className={styles.lead}>
        A coin can also pay its holders from its Creator&apos;s earnings: a Creator can point their share of what the platform collects
        on the coin at its holders when they launch it, and the same rounds pay it out in the coin&apos;s Quote Asset.
      </p>
      {/* A Liquidity Launch (#215) is named here so nobody looks for its rewards: one string, so one text node. */}
      <p className={styles.lead}>
        {`A ${LIQUIDITY_LAUNCH.name} is not a Reward Launch: its coin withholds a ${LIQUIDITY_LAUNCH.tax} the same way, and no Reward Round ever pays it out. ${LIQUIDITY_LAUNCH.line}`}
      </p>

      <section className={`card ${styles.card}`} aria-labelledby="lookup-title">
        <h2 id="lookup-title" className={`t-h3 ${styles.cardTitle}`}>Where are my rewards?</h2>
        <WalletLookup />
      </section>

      <section className={`card ${styles.card}`} aria-labelledby="rules-title">
        <h2 id="rules-title" className={`t-h3 ${styles.cardTitle}`}>Rules in force</h2>
        {rules.inForce ? (
          <dl className={styles.rules}>
            <div>
              <dt>Version</dt>
              <dd>{rules.inForce.version}{rules.inForce.note ? ` · ${rules.inForce.note}` : ""}</dd>
            </div>
            <div>
              <dt>Minimum holding to be paid</dt>
              <dd><span className="mono">{coins(rules.inForce.minHolding)}</span> coins</dd>
            </div>
            <div>
              <dt>A round runs once</dt>
              <dd><span className="mono">{coins(rules.inForce.roundThreshold)}</span> coins of tax have collected</dd>
            </div>
            <div>
              <dt>In force since</dt>
              <dd><time dateTime={rules.inForce.effectiveAt}>{formatUtc(rules.inForce.effectiveAt)}</time></dd>
            </div>
          </dl>
        ) : (
          <EmptyState bare title="The rules are set before the first Reward Launch">No rules are in force yet. They are announced here ahead of the first round.</EmptyState>
        )}
        <p className={styles.note}>
          {/* One string either way, so the sentence stays one text node: split in two, the browser shapes each part on its own and the line moves by a fraction of a pixel. */}
          {weighed
            ? "Each wallet's share is its holding over every eligible holding at the round's snapshot, each coin counted at its Diamond Hands weight. The curve's and pool's own accounts and the platform's operations wallet never count as holders."
            : "Each wallet's share is its holding over every eligible holding at the round's snapshot. The curve's and pool's own accounts and the platform's operations wallet never count as holders."}
        </p>
        <p className={styles.note}>
          {`The platform's treasury does count. ${siteVenue(platform).treasuryHolds} Its address and everything it receives are on the `}
          <Link href="/revenue">revenue page</Link>.
        </p>
        <p className={styles.note}>
          {`Where a coin pays in its Quote Asset, the tax is sold into the coin's own market one slice per run, ${aboutOnce(platform.schedule.rewardRoundsSeconds)}: `}
          at most {REWARD_SALE_MAX_RESERVE_BPS / 100}% of the coins the market holds, with a {REWARD_SALE_SLIPPAGE_BPS / 100}% slippage limit, and a
          round opens once the coins sold reach the threshold. Each sale is on the coin&apos;s page with its transaction.
        </p>
      </section>

      {rules.upcoming.length > 0 && (
        <section className={`card ${styles.card}`} aria-labelledby="upcoming-title">
          <h2 id="upcoming-title" className={`t-h3 ${styles.cardTitle}`}>Announced changes</h2>
          <ul className={styles.list}>
            {rules.upcoming.map((r) => (
              <li key={r.version}>
                <span>
                  Version {r.version}{r.note ? `: ${r.note}` : ""}. Minimum holding <span className="mono">{coins(r.minHolding)}</span>, round from{" "}
                  <span className="mono">{coins(r.roundThreshold)}</span> collected.
                  {changing.has(r.version) &&
                    (r.holdingWeights.length > 0 ? ` Diamond Hands: ${stepsLine(r.holdingWeights)}.` : " Diamond Hands ends: every coin counts once.")}
                </span>
                <span className={styles.when}>From <time dateTime={r.effectiveAt}>{formatUtc(r.effectiveAt)}</time></span>
              </li>
            ))}
          </ul>
          <p className={styles.note}>A change is announced at least a day before it applies, so it never surprises a holder.</p>
        </section>
      )}

      <DiamondHandsRules rules={rules} />

      <VolumeRebates rebates={rebates} explorer={{ cluster: platform.cluster, rpcUrl: platform.rpcUrl }} schedule={platform.schedule} />
    </div>
  );
}
