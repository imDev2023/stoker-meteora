# 2026-12-10: a payout its holder's own account refuses is set aside, and no longer stalls its Reward Round (#62, lane `tests`)

A token payout batch that could not land failed every run of the Reward Engine: up to five other holders went unpaid, the job failed, the round stalled and the coin's tax was not collected, for as long as one holder's account stayed as it was.
A holder could bring it about for one transaction's fee, by handing a classic SPL Token account to another key; an issuer's freeze did the same, and so did a Token-2022 account that asks for a memo, which is how a payout in the coin itself could be blocked.
All three were run on a local chain before the fix and are tests now (`tests/backend/src/reward-engine-faults.test.ts`).

The engine simulates a payout transaction before it claims its payouts, sends a failed batch again one payout a transaction in the same run, and sets aside (`returned`, back in the pot) a payout that fails on its holder's own account.
The failures that count are named in one place, `RECIPIENT_FAULTS` in `apps/api/src/rewards/engine.ts`, each with a check of the two accounts: a frozen account fails a transfer with one error whether it pays or receives, so our own frozen account is read before a payout is called the holder's fault.
A failure that is ours or the network's stays unpaid, fails the run and is tried again, as before.

Left to the owner: what a holder is told about a payout set aside, and whether a later round tries it again.
Until then the amount is in the pot for the next round, and the round's page says "returned to the pot".
The record is `docs/features/reward-rounds.md`.
