// Announces new fees through the API as the operator, and shows where each announcement stands (#22, ADR 0031). A coin
// keeps the fees of the launch config it launched on for good, so a change is for the coins launched after it, and no
// transaction makes it: once its time has come the operator releases the API with the new figures (`METEORA_FEES` in
// `packages/chain/src/meteora/config.ts`), and the next launch of each Quote Asset makes a config with them.
// Read-only on secrets: the operator token is read from a file and never printed.
//
//   pnpm --filter @launchpad/mainnet fee-change announce --api https://... --token-file operator.token \
//     --curve-bps 125 --pool-bps 125 --effective-at 2027-02-10T12:00:00Z [--note "..."]
//   pnpm --filter @launchpad/mainnet fee-change list --api https://...
import { readFileSync } from "node:fs";
import type { FeeAnnouncement, FeeAnnouncementList } from "@launchpad/contract";
import { flags, run } from "./args";

export type FeeChangeApi = { url: string; token: string };

/** Announces the change; the API refuses one due sooner than its lead time. */
export async function announceFeeChange(api: FeeChangeApi, change: { curveBps: number; poolBps: number; effectiveAt: Date; note?: string }): Promise<FeeAnnouncement> {
  const res = await fetch(`${api.url}/v1/operator/fees/announce`, {
    method: "POST",
    headers: { authorization: `Bearer ${api.token}`, "content-type": "application/json" },
    body: JSON.stringify({ curveBps: change.curveBps, poolBps: change.poolBps, effectiveAt: change.effectiveAt.toISOString(), ...(change.note ? { note: change.note } : {}) }),
  });
  const text = await res.text();
  if (!res.ok) throw new Error(`the announcement was answered ${res.status}: ${text}`);
  return JSON.parse(text) as FeeAnnouncement;
}

/** Every announcement, newest first, each with where it stands. */
export async function listFeeChanges(url: string): Promise<FeeAnnouncement[]> {
  const res = await fetch(`${url}/v1/announcements`);
  if (!res.ok) throw new Error(`the announcements were answered ${res.status}: ${await res.text()}`);
  return ((await res.json()) as FeeAnnouncementList).announcements;
}

const line = (a: FeeAnnouncement) => `${a.id}: ${a.curveBps / 100}% on the curve and ${a.poolBps / 100}% in the pool from ${a.effectiveAt}, ${a.state}`;

async function main() {
  const [command, ...rest] = process.argv.slice(2);
  const f = flags(rest);
  const url = f.need("api").replace(/\/$/, "");
  if (command === "list") {
    const announcements = await listFeeChanges(url);
    console.log(announcements.length ? announcements.map(line).join("\n") : "No fee change was ever announced.");
    return;
  }
  if (command !== "announce") throw new Error("usage: fee-change announce|list --api <url> ...");
  const effectiveAt = new Date(f.need("effective-at"));
  if (Number.isNaN(effectiveAt.getTime())) throw new Error("--effective-at must be a date, such as 2027-02-10T12:00:00Z");
  const announced = await announceFeeChange({ url, token: readFileSync(f.need("token-file"), "utf8").trim() }, {
    curveBps: Number(f.need("curve-bps")), poolBps: Number(f.need("pool-bps")), effectiveAt, note: f.get("note"),
  });
  console.log(`Announced ${line(announced)}.`);
}

run("fee-change.ts", main);
