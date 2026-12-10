import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { drizzle } from "drizzle-orm/postgres-js";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import postgres from "postgres";

export type MigrateOptions = {
  /**
   * The database is a throwaway one on the developer's own machine, such as the dev stack's container, whose only
   * user is a superuser: migrate it whatever the role. Never for a hosted database, and never set by the suites'
   * stack, whose database belongs to a plain role so that a run proves Row-Level Security holds (#201).
   */
  throwaway?: boolean;
};

/**
 * Applies the SQL migrations in `packages/db/migrations`. Used by tests and deploys, never by the Worker.
 *
 * It first refuses to run as a role Row-Level Security does not apply to, a superuser or one with `BYPASSRLS`
 * (stoker-meteora #39), unless the database is a throwaway one (`opts.throwaway`): the tables belong to the role that
 * migrates and the API connects as it, so under such a role nothing run against the database could show that
 * Row-Level Security holds, and nobody would notice.
 *
 * It then refuses a database where any table of the `public` schema lacks Row-Level Security (#201): the API connects
 * as the tables' owner, whom it does not apply to, and with no policy every other role reads and writes nothing, so
 * a hosted Postgres's own HTTP API (Supabase's Data API) has nothing to give away over the same schema. The lint
 * checks the schema's snapshot for the same; this catches a table that only hand-written SQL made.
 */
export async function runMigrations(connectionString: string, opts: MigrateOptions = {}) {
  const client = postgres(connectionString, { max: 1, onnotice: () => {} });
  try {
    if (!opts.throwaway) {
      const role = await roleAboveRowSecurity(client);
      if (role) {
        throw new Error(
          `Not migrated: this connection's role, "${role.name}", ${role.why}, so Row-Level Security does not apply to it. ` +
            "The tables would belong to it and the API would connect as it, and nothing run as that role can show that Row-Level Security holds (#201). " +
            "Run the migrations as a plain role that owns the database (create role <name> login nosuperuser nobypassrls, then alter database <database> owner to <name>), and have the API connect as that role. " +
            "For a throwaway database on your own machine, such as the dev stack's, pass { throwaway: true } to runMigrations.",
        );
      }
    }
    await migrate(drizzle(client), { migrationsFolder: join(dirname(fileURLToPath(import.meta.url)), "..", "migrations") });
    const open = await tablesWithoutRowSecurity(client);
    if (open.length) {
      throw new Error(
        `Migrated, but ${open.length === 1 ? "a table lacks" : "tables lack"} Row-Level Security: ${open.join(", ")}. ` +
          "Declare it in packages/db/src/schema.ts with .enableRLS() and generate the migration (#201).",
      );
    }
  } finally {
    await client.end();
  }
}

/**
 * The role a connection acts as when Row-Level Security does not apply to it whatever the tables say, with why; null
 * for a plain role. A superuser passes it always, and so does a role with `BYPASSRLS`.
 */
export async function roleAboveRowSecurity(client: postgres.Sql) {
  const [role] = await client<{ name: string; superuser: boolean; bypass: boolean }[]>`
    select rolname as name, rolsuper as superuser, rolbypassrls as bypass from pg_roles where rolname = current_user`;
  if (!role) throw new Error("the connection's own role is not in pg_roles, so it cannot be checked");
  if (!role.superuser && !role.bypass) return null;
  const why = [role.superuser ? "is a superuser" : null, role.bypass ? "has BYPASSRLS" : null].filter(Boolean).join(" and ");
  return { name: role.name, why };
}

/** The tables of the `public` schema without Row-Level Security, by name; none on a database these migrations made. */
export async function tablesWithoutRowSecurity(client: postgres.Sql) {
  const rows = await client<{ relname: string }[]>`
    select c.relname
    from pg_class c
    join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public' and c.relkind in ('r', 'p') and not c.relrowsecurity
    order by c.relname`;
  return rows.map((r) => r.relname);
}
