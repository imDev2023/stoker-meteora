"use client";

import { useEffect, useMemo, useState } from "react";
import {
  AIRDROP_MAX_RECIPIENTS, EARNINGS_DESTINATIONS, REWARD_BURN_SHARES, REWARD_LIQUIDITY_SHARES, REWARD_SALE_MAX_RESERVE_BPS, REWARD_SHARES_MAX_BPS,
  REWARD_TAX_RATES, type CreatorEarningsDestination, type RewardBurnBps, type RewardLiquidityBps, type RewardPayoutAsset, type RewardTaxBps, type TradeQuote,
} from "@launchpad/contract";
import { getLaunchPermissions, getLaunchQuote } from "@/lib/api";
import { parseAirdropList } from "@/lib/airdrop";
import { DESTINATION_NAMES, destinationChoiceLine } from "@/lib/earnings";
import { LIQUIDITY_LAUNCH, liquidityLine } from "@/lib/liquidityLaunch";
import { burnShareTitle } from "@/lib/rewardBurn";
import { LOCK_TIME_STEPS, lockSchedule, lockSentence, lockShare, lockSizes, lockTime, lockTimes, type LockSteps, type LockUnlock } from "@/lib/creatorLock";
import { COIN_DECIMALS, COIN_SUPPLY, formatUnits, parseUnits } from "@/lib/format";
import { OptionRow } from "./OptionRow";
import styles from "./LaunchOptions.module.css";

const QUOTE_DEBOUNCE_MS = 250;
const LIST_MIN_ROWS = 4;
const LIST_MAX_ROWS = 12;

/**
 * The Quote Asset a launch pairs with, as the launch options need it: `lockCapBps` is the largest Creator Lock its curve
 * rule admits (`creatorLockCapBps` on GET /v1/quotes), 0 where it admits none.
 */
export type OptionsQuote = { mint: string; symbol: string; decimals: number; lockCapBps: number };

/** A share of a new coin's supply, to two decimals: 34,567,890,000 coins is 3.46%, and a trace under 0.01% says so. */
export function supplyShare(raw: bigint) {
  const basisPoints = Number((raw * 10_000n) / (BigInt(COIN_SUPPLY) * 10n ** BigInt(COIN_DECIMALS)));
  if (raw > 0n && basisPoints === 0) return "<0.01%";
  return `${(basisPoints / 100).toLocaleString("en-US", { maximumFractionDigits: 2 })}%`;
}

/**
 * The launch modes on the launch form: the launch type (a standard coin, a Reward Launch or a Liquidity Launch, #215),
 * where the Creator's earnings on the coin go (ADR 0011), a first buy inside the launch transaction, and an airdrop paid
 * from it.
 * Holds their state, the live first-buy quote, and what (if anything) stops the launch from being prepared.
 * `lockSteps` are the Creator Locks the venue offers where they come in steps (`creatorLockSteps` on `GET /v1/platform`,
 * a coin on Meteora): the form then offers exactly those, each released all at once, and none on a coin with a tax,
 * which such a venue cannot lock (ADR 0031). Null where the venue takes any lock within its limits.
 */
export function useLaunchOptions(quote: OptionsQuote | null, creator: string | null, lockSteps: LockSteps | null = null) {
  const [rewardTax, setRewardTaxState] = useState<RewardTaxBps | null>(null);
  // A Liquidity Launch's tax (#215), all of it added to the coin's pool: null unless that type is chosen, and then the
  // Reward Tax is null, since a coin's tax pays its holders or deepens its pool, never both.
  const [liquidityTax, setLiquidityTaxState] = useState<RewardTaxBps | null>(null);
  // What a Reward Launch pays its holders in: the coin itself, or the Quote Asset bought with the tax (ADR 0006).
  const [rewardPayout, setRewardPayout] = useState<RewardPayoutAsset>("coin");
  // The share of every harvested tax burned instead of paid out (the Reward Burn, #183): none unless the Creator picks one.
  const [rewardBurn, setRewardBurn] = useState<RewardBurnBps>(0);
  // The share added to the coin's pool as locked liquidity once it graduates (the Reward Liquidity, #214): none unless picked.
  const [rewardLiquidity, setRewardLiquidity] = useState<RewardLiquidityBps>(0);
  // Where the Creator's earnings on the coin go, for good (ADR 0011): their wallet unless they point them elsewhere.
  const [earningsDestination, setEarningsDestination] = useState<CreatorEarningsDestination>("wallet");
  // The Creator Lock (ADR 0023): off unless the Creator turns it on; then a size of the supply, a lock time and how it
  // unlocks within that time, as steps.
  const [lockOn, setLockOn] = useState(false);
  const [lockBpsChosen, setLockBps] = useState<number>(0);
  const [lockSeconds, setLockSeconds] = useState<number>(LOCK_TIME_STEPS[2]);
  const [lockUnlock, setLockUnlockState] = useState<LockUnlock>("once");
  const [firstBuyText, setFirstBuyText] = useState("");
  const [airdropChosen, setAirdropOn] = useState(false);
  const [airdropText, setAirdropText] = useState("");
  // An airdrop at launch is only offered to wallets the operator has allowed; until the answer is in, to nobody.
  const [airdropAllowedFor, setAirdropAllowedFor] = useState<string | null>(null);
  const [firstBuyQuote, setFirstBuyQuote] = useState<TradeQuote | null>(null);
  const [quoteError, setQuoteError] = useState<string | null>(null);

  const quoteMint = quote?.mint ?? null;
  const firstBuy = quote ? parseUnits(firstBuyText, quote.decimals) : null;
  const firstBuyInvalid = quote !== null && firstBuyText.trim() !== "" && firstBuy === null;
  const airdrop = useMemo(() => parseAirdropList(airdropText, COIN_DECIMALS, creator), [airdropText, creator]);
  // The sizes the chosen pair allows; with none (its rule admits no lock) the lock is left out of the form and the launch.
  const lockCap = quote?.lockCapBps ?? 0;
  const sizes = lockSizes(lockCap, lockSteps);
  const lockOffered = sizes.length > 0;
  // Where locks come in steps a coin with a tax has none: the section stays and says so, and the launch carries no lock.
  const lockRuledOut = lockSteps !== null && (rewardTax !== null || liquidityTax !== null);
  const lockActive = lockOffered && lockOn && !lockRuledOut;
  // The times on offer, and the one in force: a time the venue's steps do not hold gives way to the longest that they do.
  const times = lockTimes(lockUnlock, lockSteps);
  const lockSecondsChosen = times.includes(lockSeconds) ? lockSeconds : (times.at(-1) ?? lockSeconds);
  // Steps are released all at once; the choice of how a lock unlocks is a range's alone.
  const unlockChosen: LockUnlock = lockSteps ? "once" : lockUnlock;
  // A size the pair no longer allows (the Creator chose another pair after it) is refused here, before the wallet is asked.
  const lockBps = lockActive && lockBpsChosen > 0 ? lockBpsChosen : null;
  const lockProblem = lockActive && lockBpsChosen > lockCap
    ? `Paired with ${quote!.symbol}, a coin can lock up to ${lockShare(lockCap)} of its supply. Choose a smaller lock.`
    : lockActive && lockBpsChosen <= 0
      ? "Choose how much of the supply to lock, or turn the lock off."
      : null;
  // The size quoted and launched: only one the pair allows.
  const lockQuoted = lockProblem ? null : lockBps;
  // Holders keep at least half of every reward: the two shares together are half at most, refused here before the API would.
  const sharesProblem = rewardTax !== null && rewardBurn + rewardLiquidity > REWARD_SHARES_MAX_BPS
    ? "Holders keep at least half of every reward: burned and to liquidity can be half of it together, at most. Choose smaller shares."
    : null;

  useEffect(() => {
    if (creator === null) return;
    const abort = new AbortController();
    getLaunchPermissions(creator, abort.signal)
      .then((p) => setAirdropAllowedFor(p.airdrop ? creator : null))
      .catch(() => undefined);
    return () => abort.abort();
  }, [creator]);
  const airdropAllowed = creator !== null && airdropAllowedFor === creator;
  const airdropOn = airdropAllowed && airdropChosen;

  // A live quote while the Creator types, so they see the coins they get before preparing anything. On a Reward Launch
  // the Reward Tax comes off the first buy's coins too, and on a Liquidity Launch its tax, so the quote follows the
  // chosen type and rate.
  useEffect(() => {
    setFirstBuyQuote(null);
    setQuoteError(null);
    if (firstBuy === null || quoteMint === null) return;
    const abort = new AbortController();
    const timer = setTimeout(async () => {
      try {
        const tax = liquidityTax !== null ? { kind: "liquidity" as const, bps: liquidityTax } : rewardTax !== null ? { kind: "reward" as const, bps: rewardTax } : null;
        setFirstBuyQuote((await getLaunchQuote(quoteMint, firstBuy.toString(), tax, lockQuoted, abort.signal)).firstBuy);
      } catch (e) {
        if (!abort.signal.aborted) setQuoteError((e as Error).message);
      }
    }, QUOTE_DEBOUNCE_MS);
    return () => {
      abort.abort();
      clearTimeout(timer);
    };
  }, [firstBuy, quoteMint, rewardTax, liquidityTax, lockQuoted]);

  const bought = firstBuyQuote ? BigInt(firstBuyQuote.amountOut) : null;
  // Shown as an error as soon as it is true: something in the list the Creator has to fix.
  const airdropProblem = !airdropOn
    ? null
    : airdrop.problem ??
      (bought !== null && airdrop.total > bought
        ? "The airdrop gives away more coins than your first buy gets. Buy more or airdrop less."
        : null);
  // Still to do rather than wrong: it only stops the launch when the Creator tries to go ahead.
  const airdropMissing = !airdropOn
    ? null
    : firstBuy === null
      ? "An airdrop is paid from your first buy. Add a first buy."
      : airdrop.recipients.length === 0
        ? "Add the wallets to airdrop to, or turn the airdrop off."
        : null;
  const firstBuyProblem = firstBuyInvalid
    ? `Enter a first buy above zero with up to ${quote!.decimals} decimal places.`
    : quoteError;

  return {
    quote,
    rewardTax, rewardPayout, setRewardPayout, rewardBurn, setRewardBurn, rewardLiquidity, setRewardLiquidity, sharesProblem,
    /** A Reward Launch at this rate, or with null a standard coin: either way the coin is no Liquidity Launch. */
    setRewardTax: (bps: RewardTaxBps | null) => {
      setRewardTaxState(bps);
      setLiquidityTaxState(null);
    },
    liquidityTax,
    /**
     * A Liquidity Launch at this rate, so no Reward Launch. It pays its holders nothing, so its Creator's earnings can't
     * go to them either: a choice of the holders made before falls back to the wallet, as the API would refuse it.
     */
    setLiquidityTax: (bps: RewardTaxBps) => {
      setLiquidityTaxState(bps);
      setRewardTaxState(null);
      if (earningsDestination === "holders") setEarningsDestination("wallet");
    },
    earningsDestination, setEarningsDestination,
    lockOffered, lockRuledOut, lockSizes: sizes, lockTimes: times, lockStepped: lockSteps !== null, lockOn: lockActive, setLockOn: (on: boolean) => {
      setLockOn(on);
      // Turning the lock on starts at the smallest size the pair allows, unless a size it allows is already chosen.
      if (on && !sizes.includes(lockBpsChosen)) setLockBps(sizes[0] ?? 0);
    },
    lockBpsChosen, setLockBps, lockSeconds: lockSecondsChosen, setLockSeconds, lockProblem,
    lockUnlock: unlockChosen, setLockUnlock: (unlock: LockUnlock) => {
      setLockUnlockState(unlock);
      // Gradually needs a time past its first 7 days: a time it does not offer moves to the shortest one it does.
      const offered = lockTimes(unlock, lockSteps);
      if (!offered.includes(lockSeconds)) setLockSeconds(offered[0]!);
    },
    /** The lock the launch will carry, or null: a size the pair allows, its time and how it unlocks, from the sell-out. */
    lock: lockQuoted === null ? null : { bps: lockQuoted, ...lockSchedule(lockSecondsChosen, unlockChosen) },
    firstBuyText, setFirstBuyText, firstBuyInvalid, firstBuyQuote, firstBuyProblem,
    airdropAllowed, airdropOn, setAirdropOn, airdropText, setAirdropText, airdrop, airdropProblem, airdropMissing, bought,
    /** What stops the launch from being prepared, if anything. */
    problem: sharesProblem ?? lockProblem ?? firstBuyProblem ?? airdropProblem ?? airdropMissing,
    /** The form fields these options add to the prepare request. */
    fields(): [string, string][] {
      const out: [string, string][] = [];
      // A Liquidity Launch carries its tax alone: the API refuses a Payout Asset, a Reward Burn or a Reward Liquidity with it.
      if (liquidityTax !== null) out.push(["liquidityTax", String(liquidityTax)]);
      else if (rewardTax !== null) out.push(
          ["rewardTax", String(rewardTax)], ["rewardPayout", rewardPayout], ["rewardBurn", String(rewardBurn)], ["rewardLiquidity", String(rewardLiquidity)],
        );
      // The wallet is what the API takes a launch without the field to mean.
      if (earningsDestination !== "wallet") out.push(["earningsDestination", earningsDestination]);
      // All at once is a cliff alone; gradually is a 7-day cliff, then a linear unlock until the lock time ends.
      if (lockQuoted !== null) {
        const { cliffSeconds, unlockSeconds } = lockSchedule(lockSecondsChosen, unlockChosen);
        out.push(["lockBps", String(lockQuoted)], ["lockCliffSeconds", String(cliffSeconds)]);
        if (unlockSeconds > 0) out.push(["lockUnlockSeconds", String(unlockSeconds)]);
      }
      if (firstBuy !== null) out.push(["firstBuy", firstBuy.toString()]);
      if (airdropOn && airdrop.recipients.length > 0)
        out.push(["airdrop", JSON.stringify(airdrop.recipients.map((r) => ({ wallet: r.wallet, amount: r.amount.toString() })))]);
      return out;
    },
  };
}

export type LaunchOptionsState = ReturnType<typeof useLaunchOptions>;

/**
 * The launch type on the launch form (#172, after kiln's launch page): four rows, a standard coin, a Reward Launch
 * paid in the coin, one paid in the Quote Asset, and a Liquidity Launch (#215, named in `@/lib/liquidityLaunch`); a
 * Reward Launch then asks its Reward Tax and its Reward Burn (#183), the share of every harvest burned instead of paid
 * out, and its Reward Liquidity (#214); a Liquidity Launch asks its tax alone, since all of it goes to the coin's pool,
 * and says so in its line. All of it is fixed at launch. `labelId` names the section's heading, which the form renders
 * above. Paying holders out of the Creator's earnings, once announced here as a type of its own, is a choice of
 * `EarningsChoice` below (ADR 0011).
 */
export function LaunchType({ options: o, coin, labelId }: { options: LaunchOptionsState; coin: string; labelId: string }) {
  const coinLabel = coin || "the coin";
  const quoteLabel = o.quote?.symbol ?? null;
  const reward = o.rewardTax !== null;
  const liquidity = o.liquidityTax !== null;
  // A rate picked under one type stays picked under the other: the Creator changed what the tax is for, not its size.
  const rate = o.rewardTax ?? o.liquidityTax ?? REWARD_TAX_RATES[0];
  const chooseReward = (payout: RewardPayoutAsset) => {
    o.setRewardTax(rate);
    o.setRewardPayout(payout);
  };

  return (
    <div className={styles.type}>
      <div className={styles.types} role="radiogroup" aria-labelledby={labelId}>
        <OptionRow name="launch-type" value="standard" checked={!reward && !liquidity} onChange={() => o.setRewardTax(null)}>
          <span><b>Standard</b></span>
        </OptionRow>
        <OptionRow name="launch-type" value="coin" checked={reward && o.rewardPayout === "coin"} onChange={() => chooseReward("coin")}>
          <span><b>Reward Launch</b>, paid in the coin</span>
        </OptionRow>
        <OptionRow name="launch-type" value="quote" checked={reward && o.rewardPayout === "quote"} onChange={() => chooseReward("quote")} disabled={!quoteLabel}>
          <span><b>Reward Launch</b>, paid in {quoteLabel ?? "its pair"}</span>
        </OptionRow>
        <OptionRow name="launch-type" value="liquidity" checked={liquidity} onChange={() => o.setLiquidityTax(rate)}>
          <span><b>{LIQUIDITY_LAUNCH.name}</b>, {LIQUIDITY_LAUNCH.short}</span>
        </OptionRow>
      </div>
      {liquidity && (
        <div className={styles.rates} role="group" aria-label={LIQUIDITY_LAUNCH.tax}>
          <span className={styles.ratesLabel} aria-hidden>{LIQUIDITY_LAUNCH.tax}</span>
          <div className={`segmented ${styles.segmented}`}>
            {REWARD_TAX_RATES.map((bps) => (
              <button key={bps} type="button" aria-pressed={o.liquidityTax === bps} onClick={() => o.setLiquidityTax(bps)}>
                {bps / 100}%
              </button>
            ))}
          </div>
          {/* One string, so one text node: the line, then when it is added and that it is fixed. */}
          <p className={styles.hint}>
            {`${coin ? liquidityLine(coin) : LIQUIDITY_LAUNCH.line} It waits until ${coinLabel} graduates and is added from then on. Fixed at launch, like the rate.`}
          </p>
        </div>
      )}
      {reward && (
        <div className={styles.rates} role="group" aria-label="Reward Tax">
          <span className={styles.ratesLabel} aria-hidden>Reward Tax</span>
          <div className={`segmented ${styles.segmented}`}>
            {REWARD_TAX_RATES.map((bps) => (
              <button key={bps} type="button" aria-pressed={o.rewardTax === bps} onClick={() => o.setRewardTax(bps)}>
                {bps / 100}%
              </button>
            ))}
          </div>
          <p className={styles.hint}>
            {o.rewardPayout === "coin" ? (
              <>Holders are paid in {coinLabel} itself, never sold. Fixed at launch, like the rate.</>
            ) : (
              <>
                The tax is sold for {quoteLabel} in small slices, at most {REWARD_SALE_MAX_RESERVE_BPS / 100}% of the coins in the market
                per run, and holders are paid in {quoteLabel}. Fixed at launch, like the rate.
              </>
            )}
          </p>
        </div>
      )}
      {reward && (
        <div className={styles.rates} role="group" aria-label="Reward Burn">
          <span className={styles.ratesLabel} aria-hidden>Burned</span>
          <div className={`segmented ${styles.segmented}`}>
            {REWARD_BURN_SHARES.map((bps) => (
              <button key={bps} type="button" aria-pressed={o.rewardBurn === bps} onClick={() => o.setRewardBurn(bps)}>
                {bps === 0 ? "None" : `${bps / 100}%`}
              </button>
            ))}
          </div>
          <p className={styles.hint}>
            {o.rewardBurn === 0 ? (
              <>Burn a share of every reward instead of paying it out, to take {coinLabel} out of circulation. Fixed at launch.</>
            ) : o.rewardPayout === "coin" ? (
              <>{burnShareTitle(o.rewardBurn)} of every reward is burned before holders are paid the rest. Fixed at launch.</>
            ) : (
              <>{burnShareTitle(o.rewardBurn)} of every reward is burned before the rest is sold. Fixed at launch.</>
            )}
          </p>
        </div>
      )}
      {reward && (
        <div className={styles.rates} role="group" aria-label="Reward Liquidity">
          <span className={styles.ratesLabel} aria-hidden>To liquidity</span>
          <div className={`segmented ${styles.segmented}`}>
            {REWARD_LIQUIDITY_SHARES.map((bps) => (
              <button key={bps} type="button" aria-pressed={o.rewardLiquidity === bps} onClick={() => o.setRewardLiquidity(bps)}>
                {bps === 0 ? "None" : `${bps / 100}%`}
              </button>
            ))}
          </div>
          {o.sharesProblem ? (
            <p className={styles.hintError} role="alert">{o.sharesProblem}</p>
          ) : (
            <p className={styles.hint}>
              {o.rewardLiquidity === 0 ? (
                <>Add a share of every reward to {coinLabel}&apos;s pool as locked liquidity, to deepen its market. Fixed at launch.</>
              ) : (
                <>{burnShareTitle(o.rewardLiquidity)} of every reward is added to {coinLabel}&apos;s pool once it graduates, locked for good. Fixed at launch.</>
              )}
            </p>
          )}
        </div>
      )}
    </div>
  );
}

/**
 * Where the Creator's earnings on the coin go (ADR 0011, #113, #184), right after the launch type: four rows, the
 * Creator's wallet unless they choose otherwise, the coin's holders, a buyback that burns, or liquidity locked in the
 * coin's pool, each with one line on what it does. Any coin may take any of them, a Reward Launch included, and the
 * choice is fixed at launch; a Liquidity Launch (#215) alone is not offered its holders, since it pays them nothing.
 * `labelId` names the section's heading, which the form renders above.
 */
export function EarningsChoice({ options: o, coin, labelId }: { options: LaunchOptionsState; coin: string; labelId: string }) {
  const coinLabel = coin || "the coin";
  const quoteLabel = o.quote?.symbol ?? "its pair";
  return (
    <div className={styles.type}>
      <div className={styles.types} role="radiogroup" aria-labelledby={labelId}>
        {EARNINGS_DESTINATIONS.filter((destination) => destination !== "holders" || o.liquidityTax === null).map((destination) => (
          <OptionRow
            key={destination}
            name="earnings-destination"
            value={destination}
            checked={o.earningsDestination === destination}
            onChange={() => o.setEarningsDestination(destination)}
          >
            <span className={styles.choice}>
              <b>{DESTINATION_NAMES[destination]}</b>{" "}
              <span className={styles.choiceLine}>{destinationChoiceLine(destination, coinLabel, quoteLabel)}</span>
            </span>
          </OptionRow>
        ))}
      </div>
      <p className={styles.hint}>
        Fixed at launch: where a coin&apos;s earnings go can never be changed.
        {o.earningsDestination === "liquidity" && <> A coin has no pool until it graduates, so until then your earnings wait.</>}
      </p>
    </div>
  );
}

/**
 * The Creator Lock on the launch form (ADR 0023, #211): off by default, as a launch without one is today's launch; on,
 * the share of the supply kept back from the sale for the Creator and how long it stays locked after the curve sells
 * out, each as steps, with what the lock does to the opening price. Where the venue's own locks come in steps (ADR
 * 0031) those are the steps, each released all at once, and a Reward Launch or a Liquidity Launch is told plainly that
 * it has no lock. The form leaves the section out where the pair's rule admits no lock.
 * `opening` is the curve's opening price with the lock and without it, from launch quotes, null until both answered.
 */
export function LockChoice({ options: o, coin, labelId, opening }: {
  options: LaunchOptionsState;
  coin: string;
  labelId: string;
  opening: { locked: number; unlocked: number } | null;
}) {
  const coinLabel = coin || "your coin";
  const rise = opening && opening.unlocked > 0 ? Math.round((opening.locked / opening.unlocked - 1) * 100) : null;
  // A coin with a tax has no lock where locks come in steps: said once, in place of a choice that could not be kept.
  if (o.lockRuledOut)
    return (
      <div className={styles.type} data-lock-ruled-out="">
        <p className={styles.hint}>
          {`A ${o.liquidityTax !== null ? LIQUIDITY_LAUNCH.name : "Reward Launch"} has no Creator Lock: a coin with a tax can't hold coins back for its Creator. Choose Standard to lock coins for yourself.`}
        </p>
      </div>
    );
  return (
    <div className={styles.type}>
      <div className={styles.types} role="radiogroup" aria-labelledby={labelId}>
        <OptionRow name="creator-lock" value="none" checked={!o.lockOn} onChange={() => o.setLockOn(false)}>
          <span className={styles.choice}>
            <b>No lock</b> <span className={styles.choiceLine}>Every coin the curve offers is for sale.</span>
          </span>
        </OptionRow>
        <OptionRow name="creator-lock" value="lock" checked={o.lockOn} onChange={() => o.setLockOn(true)}>
          <span className={styles.choice}>
            <b>Lock coins for yourself</b>{" "}
            <span className={styles.choiceLine}>The chain holds them out of the sale and pays them to your wallet once they unlock.</span>
          </span>
        </OptionRow>
      </div>
      {o.lockOn && (
        <div className={styles.rates} role="group" aria-label="Lock size">
          <span className={styles.ratesLabel} aria-hidden>Lock</span>
          <div className={`segmented ${styles.segmented}`}>
            {o.lockSizes.map((bps) => (
              <button key={bps} type="button" aria-pressed={o.lockBpsChosen === bps} onClick={() => o.setLockBps(bps)}>
                {lockShare(bps)}
              </button>
            ))}
          </div>
        </div>
      )}
      {o.lockOn && (
        <div className={styles.rates} role="group" aria-label="Locked for">
          <span className={styles.ratesLabel} aria-hidden>Locked for</span>
          <div className={`segmented ${styles.segmented} ${styles.times}`}>
            {o.lockTimes.map((seconds) => (
              <button key={seconds} type="button" aria-pressed={o.lockSeconds === seconds} onClick={() => o.setLockSeconds(seconds)}>
                {lockTime(seconds)}
              </button>
            ))}
          </div>
        </div>
      )}
      {o.lockOn && !o.lockStepped && (
        <div className={styles.rates} role="group" aria-label="Unlocks">
          <span className={styles.ratesLabel} aria-hidden>Unlocks</span>
          <div className={`segmented ${styles.segmented}`}>
            <button type="button" aria-pressed={o.lockUnlock === "once"} onClick={() => o.setLockUnlock("once")}>All at once</button>
            <button type="button" aria-pressed={o.lockUnlock === "gradual"} onClick={() => o.setLockUnlock("gradual")}>Gradually after 7 days</button>
          </div>
        </div>
      )}
      {o.lockOn && o.lockProblem ? (
        <p className={styles.hintError} role="alert">{o.lockProblem}</p>
      ) : o.lock ? (
        <p className={styles.hint}>
          {lockSentence(o.lock)} A coin that never sells out never unlocks. The locked
          coins come out of the sale: the same raise buys fewer {coinLabel}
          {rise !== null && rise > 0 ? `, so the curve opens about ${rise}% higher` : ""}. The price at graduation is the same.
        </p>
      ) : (
        <p className={styles.hint}>Fixed at launch: a lock can never be shortened or taken back.</p>
      )}
    </div>
  );
}

/**
 * The First Buy (#172, after kiln's launch page): one large amount in the Quote Asset, whose live quote the summary
 * shows, and for a Creator the operator has allowed, an airdrop paid from it.
 */
export function LaunchOptions({ options: o, coin }: { options: LaunchOptionsState; coin: string }) {
  const coinLabel = coin || "coins";
  const kept = o.bought !== null && o.airdropOn && !o.airdrop.problem ? o.bought - o.airdrop.total : null;

  return (
    <div className={styles.options}>
      <label className={`${styles.amount} ${o.firstBuyProblem ? styles.invalid : ""}`}>
        <input
          id="first-buy"
          className="mono"
          inputMode="decimal"
          autoComplete="off"
          placeholder="0"
          aria-label="First buy"
          value={o.firstBuyText}
          onChange={(e) => o.setFirstBuyText(e.target.value.replace(",", "."))}
          aria-invalid={Boolean(o.firstBuyProblem)}
          aria-describedby={o.firstBuyProblem ? "first-buy-error" : undefined}
        />
        <span className={styles.unit}>{o.quote?.symbol}</span>
      </label>
      {o.firstBuyProblem && (
        <p id="first-buy-error" className={styles.hintError}>
          {o.firstBuyProblem}
        </p>
      )}

      {o.airdropAllowed && (
        <div className={styles.airdrop}>
          <label className={styles.toggle}>
            <input type="checkbox" checked={o.airdropOn} onChange={(e) => o.setAirdropOn(e.target.checked)} />
            <span>Airdrop part of your first buy to other wallets</span>
          </label>
          {o.airdropOn && (
            <div className={styles.field}>
              <label htmlFor="airdrop-list">Wallets and amounts</label>
              <textarea
                id="airdrop-list"
                className={`${styles.list} ${o.airdropProblem ? styles.invalid : ""}`}
                // One wallet per line; on a phone its amount wraps under the address, which the type is sized to keep whole.
                // The box grows with the list up to a point, then scrolls (by wrapped lines where CSS `field-sizing` works).
                rows={Math.min(Math.max(o.airdropText.split("\n").length, LIST_MIN_ROWS), LIST_MAX_ROWS)}
                spellCheck={false}
                autoComplete="off"
                placeholder={"Wallet address, coins\nOne wallet per line"}
                value={o.airdropText}
                onChange={(e) => o.setAirdropText(e.target.value)}
                aria-invalid={Boolean(o.airdropProblem)}
                aria-describedby="airdrop-hint"
              />
              <p id="airdrop-hint" className={o.airdropProblem ? styles.hintError : styles.hint}>
                {o.airdropProblem ? (
                  o.airdropProblem
                ) : o.airdrop.recipients.length === 0 ? (
                  `One wallet per line: its address, then the coins it gets. Up to ${AIRDROP_MAX_RECIPIENTS} wallets.`
                ) : o.airdropMissing ? (
                  o.airdropMissing
                ) : (
                  <>
                    {o.airdrop.recipients.length} {o.airdrop.recipients.length === 1 ? "wallet gets" : "wallets get"}{" "}
                    <span className="mono">{formatUnits(o.airdrop.total.toString(), COIN_DECIMALS, COIN_DECIMALS)}</span> {coinLabel},{" "}
                    {supplyShare(o.airdrop.total)} of the supply
                    {kept !== null && (
                      <>
                        . You keep <span className="mono">{formatUnits(kept.toString(), COIN_DECIMALS, 0)}</span>
                      </>
                    )}
                    . Sent from your wallet right after the launch.
                  </>
                )}
              </p>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
