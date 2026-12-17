import styles from "./ClusterNotice.module.css";

/**
 * The devnet rehearsal's notice, on every page while the site runs on devnet (owner, 2026-10-15): few assets are listed
 * and priced there, so the pages say "any of the 2 assets" where the mainnet site names hundreds, and a visitor sent
 * here before go-live should know the few pairs are devnet's, not the product. It names no count of mainnet's, since
 * this site cannot read mainnet and the list is the venue's own (ADR 0031).
 */
export function ClusterNotice() {
  return (
    <aside className={styles.banner} role="status">
      <div className={`shell ${styles.inner}`}>
        <strong>Not live yet.</strong> This is Stoker&apos;s devnet rehearsal: only a few assets are listed on devnet, so the site
        offers few pairs. At launch on mainnet you pair your coin with any listed asset, SOL, stablecoins and tokenized stocks among
        them.
      </div>
    </aside>
  );
}
