# The devnet database

- In one line: This project's own Postgres for the devnet rehearsal: on the owner's Mac in Docker, reached by the devnet Workers through a Cloudflare Tunnel and a Hyperdrive, never stoker's database.
- Venue: Any: it holds whatever the devnet API indexes

## What it does

The devnet API (`stoker-meteora-api-devnet`) keeps its rows in a Postgres 17 that runs in Docker on the owner's Mac.
The Worker reaches it through the Hyperdrive `stoker-meteora-devnet`, the Workers VPC service `stoker-meteora-devnet-db` and the Cloudflare Tunnel of the same name, whose `cloudflared` runs beside Postgres in one compose stack.
Three launch agents start the stack at login, keep the Mac awake and dump the database every night.
`ops/devnet-db/devnet-db` runs all of it, and says how to use it when run with no argument.

It costs nothing, which is why it is here: the owner's Supabase free plan was full with stoker's two projects on 2026-12-18, and the owner's Top-pad project had already moved its devnet database to this recipe.
The price is that the rehearsal is down whenever the Mac is off, offline or Docker Desktop is quit.

## The rule it follows

- It is this project's own and shares nothing with stoker's databases (`CLAUDE.md`, "Hard rules").
- The role `stoker_meteora` owns the database, runs the migrations and is the role the API logs in as. It is no superuser and has no `BYPASSRLS`, as `runMigrations` demands, so Row-Level Security means what it says.
- The migrations run from a machine before each deploy of an API that adds one, never from the Worker: `ops/devnet-db/devnet-db migrate`.
- Nothing ever removes the Docker volume `stoker-meteora-devnet-db`.

## Settings

- `ops/devnet-db/compose.yml`: the images, the host port 5443 (this Mac's own tools), the fixed address 172.30.103.10 the VPC service names, the tunnel's metrics port 20242.
- `ops/devnet-db/devnet-db`, its head: the names of the database, the role, the tunnel and the Hyperdrive, where the passwords live (`~/.config/stoker-meteora/devnet/db`, made at the first `install`) and how many backups are kept (7).
- `apps/api/wrangler.jsonc`, `env.devnet`: the Hyperdrive's id.

## Where the code lives

- `ops/devnet-db/devnet-db`: install, cloud-setup, up, stop, status, migrate, psql, backup, restore-check, restore, import, logins.
- `ops/devnet-db/compose.yml` and `ops/devnet-db/initdb/10-roles.sh`: the stack, and what its first start makes (the TLS certificate, the role, the database).
- `tools/mainnet/migrate.ts`: the migrations against any hosted database, the URL from the environment alone.
- `ops/devnet-secrets`: the devnet API's secrets from the checkout's ignored `.keys/devnet/`, for the owner to run.

## What guards it

- `runMigrations` refuses a superuser or a role with `BYPASSRLS`, and fails when a table lacks Row-Level Security (`tests/backend/src/row-security.test.ts`).
- `devnet-db status` says whether the containers, the tunnel, the agents and the installed copy are as the repository has them.
- `devnet-db restore-check` restores the newest dump into a scratch database and compares every table's rows.
- Nothing tests the scripts themselves: they were run once, on 2026-12-18, and the record of that run is on #20.

## How to change it

- **Move to a managed Postgres** (the likely change, before mainnet): make the database and its plain owner role there, `devnet-db logins off`, `devnet-db backup`, restore the dump there, make a Hyperdrive for it and put its id in `env.devnet`, deploy the API, then `devnet-db uninstall` and `devnet-db stop`.
- **A new migration**: `devnet-db migrate`, then deploy the API.
- **Anything in `ops/devnet-db`**: run `devnet-db install` again; the launch agents run the installed copy.
- What cannot change without a new volume: the passwords and the database's locale, which the first start alone reads.

## History

- 2026-12-18 (#20): made for the devnet rehearsal, from the owner's Top-pad recipe.
