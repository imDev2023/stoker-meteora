"use client";

import { useCallback, useEffect, useState, type FormEvent } from "react";
import {
  API_KEY_RATE_LIMIT_DEFAULT, API_KEY_RATE_LIMIT_MAX, type ApiKeyInfo, type FeeAnnouncement, type IssuedApiKey, type OperatorAlert,
  type OperatorLaunchConfig, type OperatorOverview, type PlatformInfo,
} from "@launchpad/contract";
import {
  ApiRequestError, createApiKey, getOperatorOverview, listAnnouncements, listApiKeys, listOperatorAlerts, listOperatorConfigs, revokeApiKey,
  runOperatorJob,
} from "@/lib/api";
import { formatDuration, formatUnits, formatUtc, SOL_DECIMALS } from "@/lib/format";
import { siteVenue } from "@/lib/venue";
import { Address } from "./Address";
import { CopyButton } from "./CopyButton";
import { RegionGatesEditor } from "./RegionGatesEditor";
import styles from "./OperatorView.module.css";

const TOKEN_KEY = "launchpad-operator-token";

/** Takes the operator token out of the session's storage: on "Forget the token", and the moment the API refuses it. */
function forgetToken() {
  try {
    sessionStorage.removeItem(TOKEN_KEY);
  } catch {
    // no session storage: nothing was kept
  }
}
const REFRESH_MS = 10_000;
// The Creator Forward also applies every coin's earnings rule (ADR 0011), so it is run by hand like the collector it follows;
// so are the Volume Rebates (ADR 0021), which settle a Rebate Week that has ended and pay what has reached the minimum.
const JOBS = ["quote-registry", "fee-collector", "creator-forward", "rebates", "reward-rounds", "burn", "metadata-upload"] as const;

type Loaded = { overview: OperatorOverview; alerts: OperatorAlert[]; announcements: FeeAnnouncement[]; keys: ApiKeyInfo[]; configs: OperatorLaunchConfig[] };

/**
 * Everything the operator needs at a glance (#22): Launches by status, rounds, burns, the latest run of each job, open
 * alerts, the launch configs the platform has made (stoker-meteora #11), the fee-change announcements, and the API keys (#21), each shown once when issued. The operator token stays in this
 * browser session only.
 */
export function OperatorView({ platform }: { platform: PlatformInfo }) {
  const [token, setToken] = useState<string | null>(null);
  const [tokenText, setTokenText] = useState("");
  const [data, setData] = useState<Loaded | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [keyForm, setKeyForm] = useState({ name: "", rateLimitPerMinute: String(API_KEY_RATE_LIMIT_DEFAULT) });
  const [issued, setIssued] = useState<IssuedApiKey | null>(null);

  useEffect(() => {
    try {
      setToken(sessionStorage.getItem(TOKEN_KEY));
    } catch {
      // no session storage: the operator types the token each visit
    }
  }, []);

  const load = useCallback(async () => {
    if (!token) return;
    try {
      const [overview, alerts, announcements, keys, configs] = await Promise.all([
        getOperatorOverview(token), listOperatorAlerts(token), listAnnouncements(), listApiKeys(token), listOperatorConfigs(token),
      ]);
      setData({ overview, alerts: alerts.alerts, announcements: announcements.announcements, keys: keys.keys, configs: configs.configs });
      setError(null);
    } catch (e) {
      if (e instanceof ApiRequestError && e.status === 401) {
        // A refused token is dropped at once, from the session's storage too: kept there, the next load of the page
        // would send it again.
        forgetToken();
        setToken(null);
        setError("That token was refused.");
      } else setError((e as Error).message);
    }
  }, [token]);

  useEffect(() => {
    void load();
    const id = setInterval(() => void load(), REFRESH_MS);
    return () => clearInterval(id);
  }, [load]);

  function signIn(e: FormEvent) {
    e.preventDefault();
    const t = tokenText.trim();
    if (!t) return;
    try {
      sessionStorage.setItem(TOKEN_KEY, t);
    } catch {
      // kept in memory only
    }
    setToken(t);
    setTokenText("");
  }

  async function act(label: string, work: () => Promise<void>) {
    setBusy(label);
    setError(null);
    try {
      await work();
      await load();
    } catch (e) {
      setError((e as Error).message);
    }
    setBusy(null);
  }

  if (!token) {
    return (
      <div className={`shell ${styles.page}`}>
        <h1 className={`t-h1 ${styles.title}`}>Operator</h1>
        <form className={styles.signIn} onSubmit={signIn}>
          <label htmlFor="operator-token">Operator token</label>
          <input id="operator-token" type="password" value={tokenText} onChange={(e) => setTokenText(e.target.value)} autoComplete="off" />
          <button type="submit" className="button button-primary">Open</button>
          {error && <p className={styles.error} role="alert">{error}</p>}
        </form>
      </div>
    );
  }

  const o = data?.overview;
  const open = data?.alerts.filter((a) => a.resolvedAt === null) ?? [];
  const venue = siteVenue(platform);
  return (
    <div className={`shell ${styles.page}`}>
      <div className={styles.head}>
        <h1 className={`t-h1 ${styles.title}`}>Operator</h1>
        <button type="button" className="button button-text" onClick={() => { forgetToken(); setToken(null); }}>
          Forget the token
        </button>
      </div>
      {error && <p className={styles.error} role="alert">{error}</p>}

      {o && (
        <section className={`card ${styles.card}`} aria-labelledby="glance-title">
          <h2 id="glance-title" className={`t-h3 ${styles.cardTitle}`}>At a glance</h2>
          <dl className={styles.facts}>
            <div><dt>Launches</dt><dd>{o.launches.total} ({o.launches.byStatus.live} live, {o.launches.byStatus.graduating} graduating, {o.launches.byStatus.graduated} graduated; {o.launches.reward} Reward Launches)</dd></div>
            <div><dt>Reward Rounds</dt><dd>{o.rewardRounds.paying} paying, {o.rewardRounds.paid} paid</dd></div>
            <div><dt>Burns</dt><dd>{o.burns} transactions</dd></div>
            <div><dt>Permanent metadata</dt><dd>{o.metadataUploads.uploaded} on Arweave, {o.metadataUploads.pending} waiting</dd></div>
            <div><dt>Platform Fee on-chain</dt><dd>{o.fees.curveBps / 100}% on the curve, {o.fees.poolBps / 100}% in the pool</dd></div>
            <div><dt>Open alerts</dt><dd>{o.openAlerts}</dd></div>
          </dl>
        </section>
      )}

      <section className={`card ${styles.card}`} aria-labelledby="alerts-title">
        <h2 id="alerts-title" className={`t-h3 ${styles.cardTitle}`}>Alerts</h2>
        {open.length === 0 ? (
          <p className={styles.note}>Nothing needs attention.</p>
        ) : (
          <ul className={styles.list}>
            {open.map((a) => (
              <li key={`${a.kind}:${a.subject}`}>
                <span><strong>{a.kind.replace(/_/g, " ")}</strong> · {a.message}</span>
                <span className={styles.when}>{formatUtc(a.raisedAt)}</span>
              </li>
            ))}
          </ul>
        )}
      </section>

      {o && (
        <section className={`card ${styles.card}`} aria-labelledby="jobs-title">
          <h2 id="jobs-title" className={`t-h3 ${styles.cardTitle}`}>Jobs</h2>
          <ul className={styles.list}>
            {o.jobs.map((j) => (
              <li key={j.id}>
                <span>
                  <strong>{j.job}</strong> · {j.status} · started {formatUtc(j.startedAt)}
                  {j.error && <> · {j.error}</>}
                </span>
              </li>
            ))}
          </ul>
          <div className={styles.actions}>
            {JOBS.map((job) => (
              <button key={job} type="button" className="button button-ghost button-sm" disabled={busy !== null} onClick={() => act(job, async () => { await runOperatorJob(token, job); })}>
                {busy === job ? "Running…" : `Run ${job} now`}
              </button>
            ))}
          </div>
        </section>
      )}

      {data && data.configs.length > 0 && (
        <section className={`card ${styles.card}`} aria-labelledby="configs-title">
          <h2 id="configs-title" className={`t-h3 ${styles.cardTitle}`}>Launch configs</h2>
          <p className={styles.note}>
            Every config the operations wallet has made, newest first: one for each Quote Asset, set of launch options and Graduation Target, made
            the first time a launch asks for it and never changed or closed. A config no longer offered still holds the coins launched on it.
          </p>
          <ul className={styles.list}>
            {data.configs.map((c) => (
              <li key={c.config} data-config={c.options}>
                <span>
                  <strong>{c.quote.symbol ?? "Unlisted asset"}</strong> · {c.options} · graduates at{" "}
                  {c.quote.decimals === null ? `${c.graduationTarget} raw units` : formatUnits(c.graduationTarget, c.quote.decimals, c.quote.decimals)} ·{" "}
                  {c.launches} {c.launches === 1 ? "coin" : "coins"} · {c.offered ? "offered" : "no longer offered"}
                  {c.costLamports !== null && <> · cost {formatUnits(c.costLamports, SOL_DECIMALS, 6)} SOL</>} · made {formatDuration(c.ageSeconds * 1000)} ago ·{" "}
                  <Address value={c.config} platform={platform} />
                </span>
              </li>
            ))}
          </ul>
        </section>
      )}

      <section className={`card ${styles.card}`} aria-labelledby="fees-title">
        <h2 id="fees-title" className={`t-h3 ${styles.cardTitle}`}>Fee changes</h2>
        <p className={styles.note}>
          On {venue.name} a fee is each launch config&apos;s, fixed when the config is made: no transaction changes the fees of the coins already
          launched. New fees are new configs for the coins launched after, which is a release of the API, announced ahead like any change.
        </p>
        {data && data.announcements.length > 0 && (
          <ul className={styles.list}>
            {data.announcements.map((a) => (
              <li key={a.id}>
                <span>
                  {a.curveBps / 100}% on the curve, {a.poolBps / 100}% in the pool from {formatUtc(a.effectiveAt)} · {a.state.replace("_", " ")}
                  {a.note && <> · {a.note}</>}
                </span>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className={`card ${styles.card}`} aria-labelledby="keys-title">
        <h2 id="keys-title" className={`t-h3 ${styles.cardTitle}`}>API keys</h2>
        <p className={styles.note}>
          A key identifies an integrator (a bot, a terminal) and bounds it to so many requests a minute; reads need no key. The key is
          shown once, here, when it is issued.
        </p>
        <form
          className={styles.feeForm}
          onSubmit={(e) => {
            e.preventDefault();
            void act("issue-key", async () => {
              setIssued(await createApiKey(token, { name: keyForm.name, rateLimitPerMinute: Number(keyForm.rateLimitPerMinute) }));
              setKeyForm({ name: "", rateLimitPerMinute: String(API_KEY_RATE_LIMIT_DEFAULT) });
            });
          }}
        >
          <label>Name <input type="text" value={keyForm.name} onChange={(e) => setKeyForm({ ...keyForm, name: e.target.value })} required maxLength={80} /></label>
          <label>
            Requests a minute{" "}
            <input
              type="number"
              min={1}
              max={API_KEY_RATE_LIMIT_MAX}
              value={keyForm.rateLimitPerMinute}
              onChange={(e) => setKeyForm({ ...keyForm, rateLimitPerMinute: e.target.value })}
              required
            />
          </label>
          <button type="submit" className="button button-primary" disabled={busy !== null}>{busy === "issue-key" ? "Issuing…" : "Issue a key"}</button>
        </form>
        {issued && (
          <div className={styles.prepared} role="status">
            <p>The key for <strong>{issued.name}</strong>, shown this once. Copy it now; it can only be revoked, never shown again.</p>
            <div className={styles.code}>
              <CopyButton value={issued.key} label="Copy the key" />
              <pre tabIndex={0}>{issued.key}</pre>
            </div>
          </div>
        )}
        {data && data.keys.length > 0 && (
          <ul className={styles.list}>
            {data.keys.map((k) => (
              <li key={k.id}>
                <span>
                  <strong>{k.name}</strong> · {k.rateLimitPerMinute} a minute · issued {formatUtc(k.createdAt)}
                  {k.revokedAt && <> · revoked {formatUtc(k.revokedAt)}</>}
                </span>
                {!k.revokedAt && (
                  <button type="button" className="button button-ghost button-sm" disabled={busy !== null} onClick={() => act(k.id, async () => { await revokeApiKey(token, k.id); })}>
                    {busy === k.id ? "Revoking…" : "Revoke"}
                  </button>
                )}
              </li>
            ))}
          </ul>
        )}
      </section>

      <RegionGatesEditor token={token} />
    </div>
  );
}
