#!/usr/bin/env bash
# The devnet database's first start (#20): the image runs this once, as the `postgres` user, when its volume is empty.
# It makes what belongs to the server rather than to a dump: the TLS certificate, the plain role the API connects and
# migrates as, and the database that role owns.
set -Eeuo pipefail

# Hyperdrive connects only over TLS. Workers VPC cannot trust a private CA yet, so the certificate is self-signed and the
# VPC service does not verify it: the tunnel carries the connection encrypted as far as cloudflared, whose last hop to
# this server is the compose network inside Docker's VM.
openssl req -new -x509 -days 3650 -nodes -subj "/CN=stoker-meteora-devnet-db" \
  -keyout "$PGDATA/server.key" -out "$PGDATA/server.crt" 2>/dev/null
chmod 600 "$PGDATA/server.key"

app_password="$(<"$APP_PASSWORD_FILE")"

psql --no-psqlrc -v ON_ERROR_STOP=1 --username="$POSTGRES_USER" --dbname=postgres \
  -v app_password="$app_password" <<'SQL'
-- Read when the entrypoint restarts the server after these scripts.
ALTER SYSTEM SET ssl = on;

-- The role that runs the migrations, owns every table and is the role the API logs in as through Hyperdrive. It is
-- neither a superuser nor a role that passes Row-Level Security: runMigrations refuses either (#39), and under such a
-- role no check of Row-Level Security would prove anything.
CREATE ROLE stoker_meteora LOGIN NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE PASSWORD :'app_password';

-- UTF-8 with Postgres's builtin C.UTF-8 locale, which no libc version can change.
CREATE DATABASE stoker_meteora OWNER stoker_meteora TEMPLATE template0 ENCODING 'UTF8'
  LOCALE_PROVIDER builtin BUILTIN_LOCALE 'C.UTF-8' LOCALE 'C.UTF-8';
SQL
