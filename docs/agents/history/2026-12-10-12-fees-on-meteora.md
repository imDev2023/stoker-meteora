# 2026-12-10: fees on Meteora (#12, lane `fees`): the Fee Collector, Creator Earnings, rebates and referrals on what the platform collects

The Fee Collector claims coin by coin on Meteora: a curve's trading fees (`platform_fee`, the coin named), the fees of the one locked position after Graduation (`pool_fee`) and a Graduation's surplus (`graduation_surplus`, a new Ledger kind), from what the index and the Ledger say is due, 25 claims of a kind a run.
A curve trade's fee counts as collected by its own coin's claim (`Venue.curveClaims`), so a Creator's share on either venue is a share of what the platform collected and one database can hold coins of both venues.
A referred curve trade pays its referrer through DBC's referral account, a fifth of Meteora's part of the fee; a `burn` Destination buys with the programs' exact-out swap; `GET /v1/platform` carries `feeModel` with what Meteora keeps.
One copy each of the unswept-revenue sum, of what a Creator is owed, and of a Rebate Week's pot.
Found on the local chain: DBC refuses a buy that would take a curve of ours past its Graduation Target (`InsufficientLiquidity`, 6033), so a surplus is a raw unit of rounding at most.
The owner's open question stands (a curve fee of 1.00% or 1.25%): the configs keep 1.00%, one constant.
