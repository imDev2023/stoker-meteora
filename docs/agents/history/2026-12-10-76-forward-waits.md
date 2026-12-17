# 2026-12-10: #76, a Creator Forward its Creator's own account cannot take waits, and no longer fails the job on every run

A Creator whose account for the Quote Asset could not take a payment (handed to another key, frozen by the asset's issuer, or asking for a memo) failed the `creator-forward` job on every run.
Nobody else waited and no money was lost, but the job's one open alert stayed open for good, raised by a Creator for one transaction's fee, and hid every real failure of the job.
The tests were written first and run against the forward as it stood: the run answered 500 with `forward to <creator> of <mint>: failed`, the other Creators paid.

The forward now simulates each transaction before it writes its row.
One that would fail on the Creator's own account waits: nothing is sent or written, the amount stays owed and in the operations wallet, the run succeeds, and the first run after the account can take it pays it, once.
One that passed its simulation and failed on chain for the same cause waits the same, its failed transaction on its row.
Anything else that would fail is a problem of the run and fails the job, as before.
The failures that count are the Reward Engine's list from #62, moved whole to `apps/api/src/recipientFaults.ts` and asked by both, never copied.

The two cases the issue left open were read from the code.
A Creator Earnings Destination pays no wallet that is not ours except through a Reward Round, which #62 covers; the sweep's destination is the treasury, ours, and its failure stays an alert.
A rebate is SOL alone and `config()` refuses a minimum under an empty account's rent, which had no test and has one now (`tests/backend/src/config.test.ts`).

Whether the Creator is told, and where, is the owner's to say; `/creator` goes on showing the amount as still to be sent.
The records are `docs/features/creator-earnings.md` and `docs/features/reward-rounds.md`; the tests are `tests/backend/src/creator-forward-faults.test.ts`, on a stack of its own.
