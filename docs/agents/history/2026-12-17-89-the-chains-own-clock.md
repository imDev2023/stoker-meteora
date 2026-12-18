# 2026-12-17: what a block dated is counted on the chain's clock (#89)

The graduation watch, Copy Protection's window and the Rebate Week being traded compared a block time with the server's clock; they now read the chain's, through `apps/api/src/chainClock.ts`.
A Graduation Fee's Ledger entry, dated by the server, is now dated by the chain too: it could fall under a later Budget Table version than the collection it came out of.
Found by #82's whole backend run on the Mac on Surfpool, whose clock loses about 2% on the wall clock: after tens of minutes a sold-out curve was alerted at once, a coin just launched was free to copy, and the current Rebate Week held none of its trades.
Five of that run's six files had been read as an Indexer that had not caught up; a chain held a minute behind (`TEST_CHAIN_LAG_SECONDS=60`) failed the same tests in a few minutes, so it was the clock in all of them.
The stack's API also starts again when its port was taken between being found free and being bound, met once in CI on the way.
The list of every other such comparison, each with its verdict, is on the ticket.
