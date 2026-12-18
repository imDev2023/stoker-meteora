import Link from "next/link";
import type { FeeAnnouncement } from "@launchpad/contract";
import { formatUtc } from "@/lib/format";
import styles from "./FeeChangeBanner.module.css";

/**
 * An announced change of the fees new coins launch with, shown on every page from the moment it is announced until they
 * launch with it (#22). It gives no figure: the Announcements page has them, and every live coin keeps its own fees.
 */
export function FeeChangeBanner({ announcement }: { announcement: FeeAnnouncement }) {
  return (
    <aside className={styles.banner} role="status">
      <div className={`shell ${styles.inner}`}>
        <strong>Fee change {announcement.state === "due" ? "due" : "announced"}:</strong>{" "}
        {announcement.state === "due" ? "coins launched from now on will pay new fees once it is in place." : `coins launched from ${formatUtc(announcement.effectiveAt)} on pay new fees.`}{" "}
        Coins already launched keep theirs.
        {announcement.note && <> {announcement.note}</>}{" "}
        <Link href="/announcements">Every announcement</Link>
      </div>
    </aside>
  );
}
