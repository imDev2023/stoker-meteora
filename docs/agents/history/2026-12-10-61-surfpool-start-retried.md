# 2026-12-10: Surfpool's start is made again when it loses a port, and a share's time limit is 20 minutes (#61)

The local chain's start on Surfpool failed once in CI with "Address already in use" on sources that had just passed (run 48512095852, `share (4)`).
Surfpool 1.6.0 finds its two ports free, lets them go and binds them later, and takes no port from its caller, so `startSurfpool` now makes the start again, five tries in all, 200 ms apart (`retryPortTaken` in `tools/localnet/src/index.ts`).
The real loss was made by hand in a Linux container with a shrunken ephemeral range, never on the Mac: the retry brought up a start that had lost its websocket port with CI's exact error.
The same runs found the worse ending, filed as #68: a port lost before Surfpool's own check makes its start print `Error: RPC port N is already in use` and never return, for between a third and nine in ten of the starts that lost a port.
The main session's triage parked the cure (Surfpool in a process of its own) on #68 and asked for the cheap bound here: `timeout-minutes` on `share` went from 30 to 20, about twice the slowest of the 136 shares run to that day (10m13s).
CI had shown no hang in its 128 runs to that day.
