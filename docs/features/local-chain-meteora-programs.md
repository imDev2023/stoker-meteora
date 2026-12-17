# Meteora's programs on the local chain

- In one line: Every local chain this repository starts carries Meteora's DBC, DAMM v2 and Locker as devnet runs them, fetched at start and never in git.
- Venue: Meteora: the local chain and CI

## What it does

Every local chain this repository starts carries Meteora's three programs as devnet runs them: DBC, DAMM v2 and the Locker.
That is the development chain (`pnpm localnet`), the throwaway stack of both suites, and CI's stack, on `solana-test-validator` and on Surfpool alike.
Beside them the chain has DAMM v2's customizable migration config, cloned from devnet, and DBC's pool authority with 100 SOL of its own.
Nothing of the programs is in git.
The chain fetches them from devnet when it starts, into an ignored cache, `.cache/meteora` under `tools/localnet`.
A start with a warm cache asks devnet one small question, when each program was last deployed, and downloads a program again only when devnet redeployed it.
With devnet out of reach a warm cache starts the chain as it is and says so in one line.
With devnet out of reach and a cold cache the chain does not start, and the error says why and what to do.
Raydium's programs stay beside them, from the committed fixtures, until the LaunchLab code leaves.

## The rule it follows

ADR 0031, "The local chain (owner: clone at start)", the owner's verdict of 2026-12-09: the local chain and CI fetch Meteora's deployed programs from devnet when they start, and no binary of Meteora's is ever committed.
The reason is Meteora's licence: its program source is non-commercial and its binaries may not be redistributed, and this repository is public (`spike/meteora-dbc-devnet/README.md`, question 6).
ADR 0031 also says the pool authority is "cloned or funded".

Agent's calls, issue #8, 2026-12-10, the owner's to overrule:

- The pool authority is funded with a fixed 100 SOL, not cloned: it is a plain system account, and a chain that copies devnet's balance would start differently from day to day.
- Only the customizable migration config is cloned, of DAMM v2's seven: ADR 0031 gives every graduated pool a fee the DBC config chooses.
- The cache is a folder of the checkout, so each worktree fetches once; `LOCALNET_PROGRAM_CACHE` points several at one folder.
- CI keeps no cache between runs and fetches on every run: a cache in GitHub Actions would be a copy of Meteora's binaries held by a public repository.
  Since issue #35 CI runs the backend suite in five shares, each on a runner and a chain of its own, so one push fetches the programs five times, a second each; the fetch tries five times before it gives up.
- A source that is not devnet is refused by its genesis hash, so a mainnet RPC named by mistake fetches nothing.

## Settings

| Setting | Where | Today | Who may change it |
|---|---|---|---|
| The programs fetched, by name and id | `tools/localnet/meteora.json`, `programs` | DBC, DAMM v2, the Locker | A slice that needs another deployed program |
| The accounts cloned from devnet | `tools/localnet/meteora.json`, `accounts` | DAMM v2's customizable migration config | A slice that needs another account only Meteora can create |
| The accounts given SOL | `tools/localnet/meteora.json`, `funded` | DBC's pool authority, 100 SOL | Anyone; it is the local chain's alone |
| The cluster and its genesis hash | `tools/localnet/meteora.json`, `cluster` and `genesisHash` | devnet | The owner (ADR 0031 says devnet) |
| The RPC fetched from | `LOCALNET_DEVNET_RPC_URL`, else `rpcUrl` in `tools/localnet/meteora.json` | the public devnet RPC | Anyone, for their own machine or for CI |
| Where the cache is kept | `LOCALNET_PROGRAM_CACHE`, else `.cache/meteora` under `tools/localnet` | the checkout's own folder | Anyone, for their own machine |
| The program files git may hold | `ALLOWED` in `scripts/meteora-binaries.mjs` | Raydium's three and Metaplex's | Nobody adds one; the list shrinks when LaunchLab leaves |

## Where the code lives

- `tools/localnet/src/meteora.ts` owns it.
  Its interface is `meteoraPrograms(source)`, which returns the programs as files and the accounts as fixture files, and says whether devnet or the cache answered.
  It also exports the addresses: `METEORA_PROGRAMS`, `DAMM_V2_MIGRATION_CONFIG`, `DBC_POOL_AUTHORITY`.
- `tools/localnet/src/index.ts` calls it once in `startLocalnet` and hands the result to both runtimes: `--bpf-program` and `--account` for `solana-test-validator`, `deploy` and `setAccount` for Surfpool.
  `startLocalnet` takes a `meteora` option, the same `source`, which only tests use.
- `tools/stack/src/index.ts` starts every suite's chain through `startLocalnet`, so the stacks need no code of their own.
- `scripts/meteora-binaries.mjs` is the lint check; it reads the ids from `tools/localnet/meteora.json`.
- `.github/workflows/ci.yml`: each `share` job runs its part of the suite on Surfpool, which fetches the programs as its stack starts (`docs/features/ci.md`).

## What guards it

`tests/backend/src/meteora-programs.test.ts`, on the suite's own stack, on whichever runtime the suite runs (`solana-test-validator` on the Mac, Surfpool in CI):

- The three programs are executable, the migration config is DAMM v2's, and the pool authority holds SOL.
- "really runs each of them: an empty instruction is refused by the program itself, never by a runtime that cannot run it": the chain the suite is on runs all three (#82).
- One `create_config2`, the spike's standard config replayed from `tests/backend/src/fixtures/dbc-standard-config.json`, creates a config whose 1,048 bytes equal what devnet's DBC stored for the same instruction, the launch shape's figures among them.
- Against a stand-in for devnet's RPC: a cold cache fetches all three, a second start downloads none, a redeployed program is fetched again alone, and a dead RPC falls back to the cache with a line that says so.
- A chain starts on the warm cache with devnet out of reach.
- A cold cache with devnet out of reach refuses to start, and the message names the cache, the host and the remedy.
- An RPC of another cluster is refused.
- The lint check passes on the fixtures and an ignored cache, and fails on a `.so` named for each of the three ids, on a program under another name, and on any program file outside the fixtures.

Not tested: the first fetch from the real devnet has no test of its own, since every start of a suite on a cold cache is one (CI's every run).
Not tested here: a launch, a trade and a Graduation on these programs, which the tracer bullet (issue #10) brings; the spike's whole flow was run by hand on both runtimes for issue #8 and is recorded there.

## How to change it

- Devnet redeploys a program: nothing to do, the next start fetches it and says so.
  Devnet's programs can move ahead of an installed validator: on 2026-12-17 DAMM v2 had been redeployed as SBPF v3 (slot 533619916), which `solana-test-validator` 2.2.20 loads and then refuses to run ("Program is not deployed", #82).
  `startLocalnet` in `tools/localnet/src/index.ts` asks each program one empty instruction once the validator is up (`programsNotRun`); where one will not run and the validator was only the default runtime, the chain starts on Surfpool, which is pinned with the repository and runs them, and says so in one line.
  With `LOCALNET_RUNTIME=solana-test-validator` the start fails with the reason instead; a newer Agave on the machine brings the validator back.
  A chain says which runtime it is really on (`runtime` on `Localnet`).
  If the suite then fails, the program changed under the code: read Meteora's changelog, move the SDK and the code, and record the fixture of `tests/backend/src/meteora-programs.test.ts` again if DBC now stores a config differently.
  There is no going back to the old program: the cache holds one version.
- Another program or account: add it to `tools/localnet/meteora.json`.
  A program also takes a line in `METEORA_PROGRAMS`; the lint reads the list by itself.
- More or less SOL for the pool authority: the `sol` figure in `tools/localnet/meteora.json`.
- Another devnet RPC, when the public one limits a machine or CI: `LOCALNET_DEVNET_RPC_URL`; a provider's URL carries a key, so it goes in the environment and never in the file, and the code prints its host alone.
- One cache for every worktree: `LOCALNET_PROGRAM_CACHE=<a folder outside any checkout>`.
- Start over: delete `.cache` under `tools/localnet`.
- CI keeping the programs between runs is the owner's call, since it stores Meteora's binaries on GitHub.
- When `packages/chain` holds the program ids (issue #9), `tools/localnet/meteora.json` stays the list of what is fetched; a test should hold the two equal.

What cannot change: no file of Meteora's program bytes may be committed, under any name, and nothing is built from Meteora's source.
What depends on it: every backend and UI test of a coin on DBC or DAMM v2, and the development chain.

## History

- 2026-12-10, issue #8: built. The spike's recipe (`spike/meteora-dbc-devnet/localnet.sh`) cloned at every start with `--clone-upgradeable-program`; this keeps a cache so a start needs devnet only for a first fetch or a redeploy, and so Surfpool, which has no clone flag, loads the same files.
  Surfpool can also take a program as bytes in memory (`deploy` with `soBytes`), which settles the spike's open question; the cache is kept because it is what lets a chain start with devnet out of reach.
- 2026-12-10, issue #35: CI's five shares each fetch the programs; still no cache in CI, which stays the owner's call.
- 2026-12-10, #11: the chain also plants Meteora's token badge for its stock token (`tokenBadgeFixtures` in `tools/localnet/src/meteora.ts`, an account of the chain's own making, never a byte of a program), and seeds DAMM v2 pools for buys paid with SOL (`docs/features/test-bed.md`).
- 2026-12-17, #82 (found on #18): devnet's DAMM v2 became SBPF v3 and the Mac's validator could not run it; `startLocalnet` checks that each program runs and falls back to Surfpool where the validator was the default.
