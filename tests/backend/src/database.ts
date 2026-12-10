// A database of a test's own on the stack's Postgres server, beside the suite's: for a test that must write what no
// other file may find (an alert every API on the suite's database would resolve, a Ledger entry nothing can take back)
// or that must migrate as a role the suite's database does not belong to.
import postgres from "postgres";
import { env } from "./client";

export type OwnDatabase = {
  name: string;
  /** The database as its owner: the suite's plain role unless another was named. */
  url: string;
  /** The same database as the server's superuser. */
  adminUrl: string;
  /** Drops the database, and whatever connection is still open on it. */
  drop: () => Promise<void>;
};

/** A copy of a connection URL with another database and, when given, another user. */
export function withDatabase(url: string, name: string, user?: { name: string; password: string }) {
  const next = new URL(url);
  next.pathname = `/${name}`;
  if (user) {
    next.username = user.name;
    next.password = user.password;
  }
  return next.toString();
}

/**
 * Creates an empty database, not migrated, owned by the suite's plain role (the role the API connects as) or by
 * `owner`, a role the test made. The caller drops it: a database outlives the stack wherever `STACK_DATABASE_URL`
 * names the server.
 */
export async function ownDatabase(label: string, owner?: { name: string; password: string }): Promise<OwnDatabase> {
  const suite = env();
  const name = `launchpad_${label}_${process.pid}_${Date.now()}`;
  const admin = postgres(suite.databaseAdminUrl, { max: 1, onnotice: () => {} });
  try {
    await admin.unsafe(`create database "${name}" owner ${owner?.name ?? new URL(suite.databaseUrl).username}`);
  } finally {
    await admin.end();
  }
  return {
    name,
    url: withDatabase(suite.databaseUrl, name, owner),
    adminUrl: withDatabase(suite.databaseAdminUrl, name),
    drop: async () => {
      const server = postgres(suite.databaseAdminUrl, { max: 1, onnotice: () => {} });
      await server.unsafe(`drop database if exists "${name}" with (force)`).catch(() => undefined);
      await server.end();
    },
  };
}
