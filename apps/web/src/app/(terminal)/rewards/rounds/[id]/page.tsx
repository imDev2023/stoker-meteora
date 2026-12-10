import type { Metadata } from "next";
import { pageMeta } from "@/lib/meta";
import Link from "next/link";
import { notFound } from "next/navigation";
import { getLaunch, getPlatform, getRewardRound } from "@/lib/api";
import { COIN_DECIMALS, explorerUrl, formatUnits, formatUtc, shortAddress, WSOL_MINT } from "@/lib/format";
import { countedMore, DIAMOND_HANDS_HREF, payoutWeightBps, weightMultiple } from "@/lib/holding";
import styles from "../../page.module.css";
import { Address } from "@/components/Address";

type Props = { params: Promise<{ id: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { id } = await params;
  return pageMeta({ path: `/rewards/rounds/${id}`, title: "Reward Round", description: "One Reward Round: the coin whose holders it paid, its snapshot of them, the pot and every payout." });
}

/**
 * One Reward Round, of either source (ADR 0011): a Reward Launch's collected Reward Tax, in the coin or in its Quote
 * Asset, or the Creator's earnings on a coin whose Creator pointed them at its holders, always in the Quote Asset. The
 * snapshot, the rules and the payouts read the same; the pot says where it came from.
 *
 * Once any payout of the round counted for more than once (the Holding Weight, ADR 0022), every payout shows what its
 * holding counted for and a line under the list says how a payout is worked out. A round where every coin counted
 * once, which is every round from before the rule and every round under rules without steps, reads as it always has.
 */
export default async function RewardRoundPage({ params }: Props) {
  const { id } = await params;
  const round = await getRewardRound(id);
  if (!round) notFound();
  const [launch, platform] = await Promise.all([getLaunch(round.mint), getPlatform()]);
  const symbol = launch?.symbol ?? shortAddress(round.mint);
  const coins = (raw: string) => formatUnits(raw, COIN_DECIMALS, 2);
  // Holdings are in the coin; the pot and every payout in the round's Payout Asset.
  const amount = (raw: string) => formatUnits(raw, round.payout.decimals, Math.min(round.payout.decimals, 4));
  const paid = (raw: string) => `${amount(raw)} ${round.payout.symbol}`;
  const weighed = round.payouts.some(countedMore);
  return (
    <div className={`shell ${styles.page}`}>
      <h1 className={`t-h1 ${styles.title}`}>
        <Link href={`/coin/${round.mint}`}>{symbol}</Link> round of <time dateTime={round.startedAt}>{formatUtc(round.startedAt)}</time>
      </h1>
      {round.source === "earnings" && (
        <p className={styles.lead}>
          At launch, the Creator of {symbol} pointed their earnings on this coin at its holders. This round pays what the platform had
          collected for the Creator to every eligible holder, in {round.payout.symbol}.
        </p>
      )}
      <section className={`card ${styles.card}`} aria-labelledby="round-title">
        {/* A finished round paid everyone unless a payout was returned to the pot: then it is finished, and not paid in full. */}
        <h2 id="round-title" className={`t-h3 ${styles.cardTitle}`}>
          {round.status !== "paid" ? "Paying out" : round.payouts.some((p) => p.status === "returned") ? "Finished" : "Paid in full"}
        </h2>
        <dl className={styles.rules}>
          {/* The pot is the round's one key figure. */}
          {round.source === "earnings" ? (
            <div className={styles.key}>
              <dt>Creator&apos;s earnings</dt>
              {/* The unit beside the figure, never inside it: at the figure's size a ticker wrapped onto a line of its own. */}
              <dd><span className="mono">{amount(round.pot)}</span> {round.payout.symbol}</dd>
            </div>
          ) : round.sold !== null ? (
            <>
              <div className={styles.key}>
                <dt>Pot</dt>
                <dd><span className="mono">{amount(round.pot)}</span> {round.payout.symbol}</dd>
              </div>
              <div>
                <dt>Tax sold for it</dt>
                <dd><span className="mono">{coins(round.sold)}</span> {symbol}</dd>
              </div>
            </>
          ) : (
            <div className={styles.key}>
              <dt>Collected tax</dt>
              <dd><span className="mono">{coins(round.pot)}</span> {symbol}</dd>
            </div>
          )}
          <div>
            <dt>Paid in</dt>
            <dd>{round.payout.symbol}</dd>
          </div>
          <div>
            <dt>Eligible holders</dt>
            <dd>{round.eligibleHolders}</dd>
          </div>
          <div>
            <dt>Snapshot slot</dt>
            <dd><span className="mono">{round.snapshotSlot}</span></dd>
          </div>
          <div>
            <dt>Rules version</dt>
            <dd>{round.rulesVersion}</dd>
          </div>
          {round.finishedAt && (
            <div>
              <dt>Finished</dt>
              <dd><time dateTime={round.finishedAt}>{formatUtc(round.finishedAt)}</time></dd>
            </div>
          )}
        </dl>
      </section>
      <section className={`card ${styles.card}`} aria-labelledby="payouts-title">
        <h2 id="payouts-title" className={`t-h3 ${styles.cardTitle}`}>Payouts</h2>
        <ul className={styles.list}>
          {round.payouts.map((p) => (
            <li key={p.wallet} className={p.status === "paid" ? "" : styles.pending}>
              <span>
                <Address value={p.wallet} href={`/rewards/${p.wallet}`} /> held{" "}
                <span className="mono">{coins(p.holding)}</span>
                {weighed && <>, counted <span data-weight>{weightMultiple(payoutWeightBps(p))}</span></>}
                {p.status === "paid" && p.signature ? (
                  <>
                    {" "}·{" "}
                    <a href={explorerUrl("tx", p.signature, platform)} target="_blank" rel="noreferrer">paid</a>
                  </>
                ) : p.status === "returned" ? (
                  // A SOL payout is returned for one reason. A token payout is set aside when the holder's own account
                  // refuses it (stoker-meteora #62); what the page says of that beyond this is the owner's to decide.
                  round.payout.mint === WSOL_MINT ? " · returned to the pot: too little SOL for an empty wallet to hold" : " · returned to the pot"
                ) : (
                  " · paying"
                )}
              </span>
              <span className={`mono ${styles.amount}`}>{paid(p.amount)}</span>
            </li>
          ))}
        </ul>
        {weighed && (
          <p className={styles.note} data-weighing>
            A payout is its wallet&apos;s share of the pot by Weighted Holding: the coins it held at the snapshot, each counted at its
            Diamond Hands weight, over every paid wallet&apos;s coins counted the same way. The figure beside a holding is that wallet&apos;s
            weight across all its coins. <Link href={DIAMOND_HANDS_HREF}>How Diamond Hands works</Link>
          </p>
        )}
      </section>
      <Link href="/rewards" className={`button button-ghost ${styles.back}`}>Rules and lookup</Link>
    </div>
  );
}
