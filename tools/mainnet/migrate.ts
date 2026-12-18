// Applies the database migrations to a hosted database, as the runbook's section 4 asks: from a machine, never from the
// Worker, and as the plain role that owns the database (runMigrations refuses a superuser and a role with BYPASSRLS).
//
//   DATABASE_URL=postgres://<role>:<password>@<host>:<port>/<database> pnpm --filter @launchpad/mainnet migrate
//
// The URL carries a password, so it comes from the environment alone and only its host and database are ever printed.
import { runMigrations } from "@launchpad/db/migrate";

const url = process.env.DATABASE_URL;
if (!url) {
  console.error("DATABASE_URL is not set: the database's URL, as the role that owns it (never printed)");
  process.exit(2);
}
let where: string;
try {
  const parsed = new URL(url);
  where = `${parsed.hostname}:${parsed.port || "5432"}${parsed.pathname} as ${decodeURIComponent(parsed.username)}`;
} catch {
  console.error("DATABASE_URL is not a URL");
  process.exit(2);
}
try {
  await runMigrations(url);
  console.log(`migrated ${where}: every migration is applied and every table has Row-Level Security`);
} catch (error) {
  // A driver's error can quote the connection string: say what failed without it.
  const message = error instanceof Error ? error.message : String(error);
  console.error(`not migrated (${where}): ${message.split(url).join("<the database's URL>")}`);
  process.exit(1);
}
