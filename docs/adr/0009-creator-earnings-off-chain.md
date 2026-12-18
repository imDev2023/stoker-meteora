# Creators earn half of what the platform collects, all of it forwarded: 1.00% Platform Fee and 0% Creator Fee on the curve

Status: accepted by the owner on 2026-10-08 (#85), implemented on the local chain.
Supersedes ADR 0007.
Amended by ADR 0020 (2026-11-10): the half below is the Creator Ladder's first tier, and a graduated coin's share of its pool creator fee climbs with its Active Days.
Note (2026-12-10, issue #53 of `imDev2023/stoker-meteora`): under Consequences, "0.125% on the local chain, 0.5% on mainnet" is not what the code gives.
The local chain has carried a clone of mainnet's 1% CPMM config since 2026-10-25 (`CPSWAP_CONFIG` in `tools/localnet/src/index.ts`), and the figure is half of the pool creator fee less the share Raydium keeps of it, 5% of that config's (`creatorForward.poolBps` in `apps/api/src/index.ts`).
So the first tier's figure is 0.475% on the local chain and on mainnet alike, said as about 0.5%; `tests/backend/src/creator-forward.test.ts` reads 47.5 basis points.
The decision below is unchanged.
Note (2026-12-10, issue #76 of `imDev2023/stoker-meteora`, the owner's triage): ADR 0007's "a forward that fails or expires, or one the wallet cannot cover, fails the job", kept by this ADR, has one exception since.
A forward its Creator's own account cannot take (the account at the Creator's address is another key's, its issuer froze it, or it takes no transfer without a memo) waits and fails no run, as SOL under the rent minimum waits for an empty wallet: the job has one open alert, and a Creator could otherwise hold it open for good for one transaction's fee and hide a real failure behind it.
The first run after the account can take the forward pays it; a failure that is ours or the network's fails the job as before.
The failures are the ones a Reward Round's payout is set aside for (ADR 0006's note of the same day), from one list.
Whether the Creator is told, and where, is not decided.
Note (2026-12-18, issue #19 of `imDev2023/stoker-meteora`): on Meteora (ADR 0031) the split stands in every launch config: a trader pays 1.25% on the curve and in the pool, Meteora keeps a fifth, the platform collects 1.00%, and the on-chain Creator Fee is 0.
So the first tier's half is 0.5% of a trade, before and after Graduation, and the figure of 0.475% in the note of issue #53 above is LaunchLab's.
The Platform Fee is claimed coin by coin from each curve, the pool's fees through the coin's one locked position, and a trade names no vault of the Creator's.

ADR 0007 split the curve's 1.00% between a 0.75% Platform Fee and a 0.25% on-chain Creator Fee, and topped the Creator up to about 0.5% by forwarding a match of that fee out of the Platform Fee; after Graduation it forwarded half of the pool creator fee.
StonkFun sets `fee_rate` 10000 and `creator_fee_rate` 0 and pays its creators about 0.5% off-chain (`research/onchain/README.md` in `imDev2023/stoker`).
The owner's reasoning: StonkFun chose that split with its numbers in front of it, there must be a reason, and matching it keeps the two platforms comparable trade for trade.
A trader still pays 1.25% on the curve, the same as at StonkFun.

## The split

On the curve the PlatformConfig sets `fee_rate` 10000 and `creator_fee_rate` 0 (LaunchLab's 1e6 denominator): 0.25% to Raydium and a 1.00% Platform Fee, nothing on-chain for the Creator.
Every trade still names the Creator's LaunchLab vault, as the program requires, but nothing is ever paid into it, so there is nothing to claim.

After Graduation nothing changes on-chain from ADR 0001: the platform is every pool's creator (`platform_cp_creator`), collects the pool's creator fee (1% with the CPMM config the runbook picks, of which Raydium keeps its `creator_fee_share_rate`, 5% on that config, at collection, so 0.95% arrives) and holds every Fee Key.

## The Creator's share

One rule for both venues: half of what the platform collects on a coin's trades is its Creator's.

- On the curve, half of each trade's Platform Fee: about 0.5% of curve volume.
- After Graduation, half of each pool creator fee collection from the coin's pool: about 0.5% of pool volume with the 1% config.
- Fee Key collections are the platform's alone.

Each half is rounded down on its own, so a sum per Creator, per Launch or per Quote Asset comes out the same whichever way the fees are grouped.
A Reward Launch's Creator earns the same as any other Creator.
The Creator is the wallet that launched the coin, for good.

Everything else about the Creator Forward is as ADR 0007 set it: paid in the Quote Asset the fee was earned in, SOL as plain SOL, by the `creator-forward` job right after the Fee Collector; a share counts as owed once the platform has collected the fee it comes from (a curve trade's once a Platform Fee claim for its Quote Asset has landed at or after the trade's slot, a pool's once its collection is on the Ledger); paid once worth `CREATOR_FORWARD_MIN_LAMPORTS` at the Quote Registry's price; one `creator_forwards` row written before the transaction is sent, so a retry never pays twice; every landed forward a `creator_forward` Ledger entry; a failed one a `job_failed` alert.
Money owed to Creators is not the platform's revenue: the sweep leaves it in the operations wallet, and the Burn and Flywheel budgets (ADR 0006) are shares of revenue net of it.

`GET /v1/platform` carries the share as `creatorForward.shareBps` (5000) with `curveBps` and `poolBps` derived from the fees the chain has, so a fee change (#22) moves what Creators earn with it and the copy follows.

## What goes

The claim card, `POST /v1/creator-fees/prepare`, the "claim without this website" page and the footer link to it, the Indexer's claim tracking (`creator_fee_claims`) and the webhook's watch on the creator fee vault authority: there is nothing to claim.
The creator page keeps what each Quote Asset and each coin earned, what has been sent and what is still to come, and is the connected Creator's own (owner, 2026-10-08): no public per-address page and no nav or footer entry; the account menu leads to it once the wallet has launched a coin, and the coin page and the Ledger name the Creator without linking to it (the Ledger links the explorer).
The user-facing term is Creator Earnings; "Creator Fee" stays LaunchLab's on-chain term, 0 on our platform, which the fee-change flow and the announcements still name.

## Considered Options

- Keep ADR 0007 (0.25% on-chain, the rest forwarded): a broken forward would halve a Creator's curve earnings instead of ending them, but the two platforms would not compare trade for trade, and the claim flow is a second payment path for Creators to learn.
- Forward exactly 0.5% of indexed volume: depends on the Indexer seeing every trade and could exceed what a transfer-fee Quote Asset actually delivered; half of what was collected cannot.
- Half per trade rather than half of each collection for pool fees: the Indexer would have to see every pool trade; a collection is what the Ledger knows.

## Consequences

- A Creator's whole earnings now depend on a job of ours running.
  The Ledger, the creator page (earned, sent, still to be sent) and the `job_failed` alert make a stall visible within the hour, and what is owed is reproducible from indexed trades and the Ledger alone.
- The copy says "about 0.5%": the forward follows collection by up to an hour and waits for the minimum, and after Graduation the figure is half of the CPMM config's creator fee (0.125% on the local chain, 0.5% on mainnet).
- The first trade that names a Creator's LaunchLab vault still has the program open it, so that trader pays its rent as before; nothing is ever paid into it.
- The devnet rehearsal's PlatformConfig, created under ADR 0007, moves to the new rates through the fee-change flow (#22) with its announcement, signed by its file admin key (`tools/mainnet/fee-change.ts`); the mainnet PlatformConfig is created with them from the start.
- Mainnet Postgres needs migration `0019_creator_earnings_offchain` (it drops `creator_fee_claims`) before the API that follows it is deployed.
