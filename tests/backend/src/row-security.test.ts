// Row-Level Security on every table, with no policy (#201). The API connects as the tables' owner, whom it does not
// apply to, so every other file of this suite is the proof that nothing of ours changed: the stack's database belongs
// to a plain role, as on the hosted databases, and never to a superuser. This file proves the other half: a role that
// was granted everything on the tables, as Supabase grants its Data API's roles, still reads and writes nothing.
//
// Since stoker-meteora #39 it also holds the database's other rules: the migrations refuse to run as a role
// Row-Level Security does not apply to, the lint's check of the schema fails on a table without it, and the Ledger
// takes no update and no delete from the API's own role.
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import postgres from "postgres";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { runMigrations } from "@launchpad/stack";
import { env } from "./client";
import { ownDatabase, type OwnDatabase } from "./database";

const REPO = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..");

describe("Row-Level Security", () => {
  const outsider = `rls_outsider_${process.pid}_${Date.now()}`;
  let owner: postgres.Sql;
  let admin: postgres.Sql;

  beforeAll(async () => {
    const h = env();
    owner = postgres(h.databaseUrl, { max: 1, onnotice: () => {} });
    admin = postgres(h.databaseAdminUrl, { max: 1, onnotice: () => {} });
    // What Supabase gives `anon` and `authenticated` on a new project: the schema, and every privilege on its tables.
    await admin.unsafe(`create role ${outsider} nologin`);
    await admin.unsafe(`grant usage on schema public to ${outsider}`);
    await admin.unsafe(`grant all on all tables in schema public to ${outsider}`);
  });

  afterAll(async () => {
    // A role belongs to the server, which outlives this stack's database wherever `STACK_DATABASE_URL` names one.
    await admin.unsafe(`drop owned by ${outsider}`).catch(() => undefined);
    await admin.unsafe(`drop role if exists ${outsider}`).catch(() => undefined);
    await owner.end();
    await admin.end();
  });

  const tables = async () => (await owner<{ tablename: string }[]>`select tablename from pg_tables where schemaname = 'public' order by tablename`).map((t) => t.tablename);

  it("is on for every table, and no table has a policy", async () => {
    // The issue's acceptance query, word for word.
    const [open] = await owner<{ count: number }[]>`
      select count(*)::int as count from pg_class c join pg_namespace n on n.oid = c.relnamespace
      where n.nspname = 'public' and c.relkind = 'r' and not c.relrowsecurity`;
    expect(open!.count).toBe(0);
    expect((await tables()).length).toBeGreaterThan(30);
    // A policy would open a table to some role; none is planned, so one appearing is a change somebody must mean.
    expect(await owner`select tablename, policyname from pg_policies where schemaname = 'public'`).toEqual([]);
  });

  it("leaves the API as it was: it connects as the tables' owner, a role that is neither a superuser nor exempt", async () => {
    const [me] = await owner<{ rolsuper: boolean; rolbypassrls: boolean }[]>`select rolsuper, rolbypassrls from pg_roles where rolname = current_user`;
    expect(me).toEqual({ rolsuper: false, rolbypassrls: false });
    expect(await owner`select tablename from pg_tables where schemaname = 'public' and tableowner <> current_user`).toEqual([]);
    // Forcing it would apply it to the owner too, and the API would read nothing.
    expect(await owner`select c.relname from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'public' and c.relforcerowsecurity`).toEqual([]);
    // The stack filled the Quote Registry before any test ran, and the owner reads it.
    const [quotes] = await owner<{ count: number }[]>`select count(*)::int as count from quote_assets`;
    expect(quotes!.count).toBeGreaterThan(0);
  });

  it("gives a role with every privilege on the tables no row of any of them", async () => {
    const names = await tables();
    let ownerRows = 0;
    for (const table of names) {
      const [mine] = await owner.unsafe<{ count: number }[]>(`select count(*)::int as count from "${table}"`);
      ownerRows += mine!.count;
      const theirs = await admin.begin(async (tx) => {
        await tx.unsafe(`set local role ${outsider}`);
        const [row] = await tx.unsafe<{ count: number }[]>(`select count(*)::int as count from "${table}"`);
        return row!.count;
      });
      expect(theirs, `${table} as ${outsider}`).toBe(0);
    }
    expect(ownerRows).toBeGreaterThan(0);
  });

  it("refuses that role's writes", async () => {
    const write = (statement: string) =>
      admin.begin(async (tx) => {
        await tx.unsafe(`set local role ${outsider}`);
        return await tx.unsafe(statement);
      });
    await expect(write(`insert into job_locks (job, run_id, expires_at) values ('row-security.test', 'outsider', now())`)).rejects.toMatchObject({
      code: "42501",
      message: expect.stringContaining("row-level security"),
    });
    // An update or a delete finds no row to touch, so it changes none and says so.
    expect((await write(`update quote_assets set symbol = symbol`)).count).toBe(0);
    expect((await write(`delete from quote_assets`)).count).toBe(0);
    const [quotes] = await owner<{ count: number }[]>`select count(*)::int as count from quote_assets`;
    expect(quotes!.count).toBeGreaterThan(0);
    expect(await owner`select job from job_locks where job = 'row-security.test'`).toEqual([]);
  });
});

describe("the migrations refuse a role Row-Level Security does not apply to (stoker-meteora #39)", () => {
  const bypass = { name: `rls_bypass_${process.pid}_${Date.now()}`, password: "bypass" };
  const made: OwnDatabase[] = [];
  let admin: postgres.Sql;

  beforeAll(async () => {
    admin = postgres(env().databaseAdminUrl, { max: 1, onnotice: () => {} });
    // Not a superuser, and still above Row-Level Security: what a hosted Postgres's admin role can be.
    await admin.unsafe(`create role ${bypass.name} login password '${bypass.password}' nosuperuser bypassrls`);
  });

  afterAll(async () => {
    for (const database of made) await database.drop();
    await admin.unsafe(`drop role if exists ${bypass.name}`).catch(() => undefined);
    await admin.end();
  });

  const database = async (label: string, owner?: typeof bypass) => {
    const own = await ownDatabase(label, owner);
    made.push(own);
    return own;
  };
  /** What a connection finds made in its database: the migrations' own table, and ours. */
  const tablesIn = async (url: string) => {
    const sql = postgres(url, { max: 1, onnotice: () => {} });
    try {
      return (await sql<{ name: string }[]>`select schemaname || '.' || tablename as name from pg_tables where schemaname in ('public', 'drizzle')`).map((t) => t.name);
    } finally {
      await sql.end();
    }
  };

  it("refuses a superuser, saying why and what to do, and makes nothing", async () => {
    const own = await database("superuser");
    const user = decodeURIComponent(new URL(own.adminUrl).username);
    const refused = await runMigrations(own.adminUrl).then(() => null, (e: Error) => e.message);
    expect(refused).toContain(`Not migrated: this connection's role, "${user}", is a superuser`);
    expect(refused).toContain("so Row-Level Security does not apply to it");
    expect(refused).toContain("Run the migrations as a plain role that owns the database");
    expect(refused).toContain("{ throwaway: true }");
    expect(await tablesIn(own.adminUrl)).toEqual([]);
  });

  it("refuses a role with BYPASSRLS that is no superuser, and makes nothing", async () => {
    const own = await database("bypass", bypass);
    const [role] = await admin<{ rolsuper: boolean; rolbypassrls: boolean }[]>`select rolsuper, rolbypassrls from pg_roles where rolname = ${bypass.name}`;
    expect(role).toEqual({ rolsuper: false, rolbypassrls: true });
    const refused = await runMigrations(own.url).then(() => null, (e: Error) => e.message);
    expect(refused).toContain(`Not migrated: this connection's role, "${bypass.name}", has BYPASSRLS, so Row-Level Security does not apply to it`);
    expect(await tablesIn(own.adminUrl)).toEqual([]);
  });

  it("migrates as such a role only a database named a throwaway one, as the dev stack's is", async () => {
    const own = await database("throwaway");
    await runMigrations(own.adminUrl, { throwaway: true });
    const tables = await tablesIn(own.adminUrl);
    expect(tables).toContain("public.ledger_entries");
    expect(tables.length).toBeGreaterThan(30);
  });

  it("migrates as the plain role every stack's database belongs to, with no setting", async () => {
    const own = await database("plain");
    await runMigrations(own.url);
    expect(await tablesIn(own.url)).toContain("public.ledger_entries");
  });
});

describe("the lint's check of the schema's snapshot (scripts/row-security.mjs)", () => {
  const meta = join(REPO, "packages", "db", "migrations", "meta");
  const check = (...args: string[]) => {
    const run = spawnSync(process.execPath, [join(REPO, "scripts", "row-security.mjs"), ...args], { encoding: "utf8" });
    return { status: run.status, said: run.stdout + run.stderr };
  };
  type Snapshot = { tables: Record<string, { name: string; isRLSEnabled?: boolean }> };
  const latest = () => {
    const { entries } = JSON.parse(readFileSync(join(meta, "_journal.json"), "utf8")) as { entries: { idx: number }[] };
    const idx = Math.max(...entries.map((e) => e.idx));
    return JSON.parse(readFileSync(join(meta, `${String(idx).padStart(4, "0")}_snapshot.json`), "utf8")) as Snapshot;
  };
  /** Runs the check on a changed copy of the latest snapshot. */
  const checkChanged = (change: (snapshot: Snapshot) => void) => {
    const dir = mkdtempSync(join(tmpdir(), "launchpad-row-security-"));
    try {
      const snapshot = latest();
      change(snapshot);
      writeFileSync(join(dir, "snapshot.json"), JSON.stringify(snapshot));
      return check(join(dir, "snapshot.json"));
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  };

  it("passes on the repository's latest snapshot", () => {
    const clean = check();
    expect(clean.said).toMatch(/^Row-Level Security: on all \d+ tables in packages\/db\/migrations\/meta\/\d{4}_snapshot\.json\.\n$/);
    expect(clean.status).toBe(0);
  });

  it("fails on a table declared without it, naming each one and what to do", () => {
    const found = checkChanged((snapshot) => {
      snapshot.tables["public.ledger_entries"]!.isRLSEnabled = false;
      delete snapshot.tables["public.operator_alerts"]!.isRLSEnabled;
    });
    expect(found.status).toBe(1);
    expect(found.said).toMatch(/Row-Level Security: 2 of \d+ tables in .*snapshot\.json lack it:\n {2}ledger_entries\n {2}operator_alerts\n/);
    expect(found.said).toContain("Declare each with .enableRLS() in packages/db/src/schema.ts");
  });

  it("fails on a file that names no table, which is no snapshot", () => {
    const found = checkChanged((snapshot) => void (snapshot.tables = {}));
    expect(found.status).toBe(1);
    expect(found.said).toContain("names no table, so there is nothing to check");
  });
});

describe("the Ledger is append-only (stoker-meteora #39)", () => {
  const APPEND_ONLY = { message: expect.stringContaining("ledger_entries is append-only") };

  it("refuses an update and a delete from the API's own role on the API's own database, whatever rows they name", async () => {
    // The rule is a trigger on the statement, so it speaks before any row is looked at: these two name no row, change
    // nothing where the rule is missing, and are refused where it stands. The suite's Ledger is other files' to add up.
    const owner = postgres(env().databaseUrl, { max: 1, onnotice: () => {} });
    try {
      const [me] = await owner<{ role: string; owns: boolean }[]>`
        select current_user as role, (select tableowner = current_user from pg_tables where schemaname = 'public' and tablename = 'ledger_entries') as owns`;
      expect(me).toEqual({ role: new URL(env().databaseUrl).username, owns: true });
      await expect(owner`update ledger_entries set amount = amount where false`).rejects.toMatchObject(APPEND_ONLY);
      await expect(owner`delete from ledger_entries where false`).rejects.toMatchObject(APPEND_ONLY);
    } finally {
      await owner.end();
    }
  });

  it("keeps an entry as it was written through an update, a delete and a truncate by the tables' owner", async () => {
    // On a database of the test's own, migrated as the suite's is and by the same role: an entry written here could
    // never be taken out of the suite's Ledger again.
    const own = await ownDatabase("ledger");
    const owner = postgres(own.url, { max: 1, onnotice: () => {} });
    try {
      await runMigrations(own.url);
      const entry = { signature: "append-only-test", event_index: 0, kind: "platform_fee", asset_mint: "So11111111111111111111111111111111111111112", asset_decimals: 9, amount: "1000", source: "a-vault", destination: "the-operations-wallet", slot: 1, block_time: new Date().toISOString() };
      await owner`insert into ledger_entries ${owner(entry)}`;
      const read = () => owner<{ signature: string; amount: string; kind: string }[]>`select signature, amount, kind from ledger_entries`;
      const written = await read();
      expect(written).toEqual([{ signature: "append-only-test", amount: "1000", kind: "platform_fee" }]);

      await expect(owner`update ledger_entries set amount = 0 where signature = 'append-only-test'`).rejects.toMatchObject(APPEND_ONLY);
      await expect(owner`update ledger_entries set kind = 'sweep'`).rejects.toMatchObject(APPEND_ONLY);
      await expect(owner`delete from ledger_entries where signature = 'append-only-test'`).rejects.toMatchObject(APPEND_ONLY);
      await expect(owner`delete from ledger_entries`).rejects.toMatchObject(APPEND_ONLY);
      await expect(owner`truncate ledger_entries`).rejects.toMatchObject(APPEND_ONLY);
      expect(await read()).toEqual(written);
      // A wrong entry is put right by another entry, which the Ledger takes.
      await owner`insert into ledger_entries ${owner({ ...entry, event_index: 1, amount: "5" })}`;
      expect(await read()).toHaveLength(2);
    } finally {
      await owner.end();
      await own.drop();
    }
  });
});

describe("the migration that leaves one Solana venue (0047, stoker-meteora #19)", () => {
  const MIGRATIONS = join(REPO, "packages", "db", "migrations");
  const ALONE = "0047_meteora_alone";
  let database: OwnDatabase;
  afterAll(() => database?.drop());

  /** A database as the release before 0047 left it: every earlier migration applied, and on record as applied. */
  async function before0047() {
    database = await ownDatabase("before_0047");
    const { entries } = JSON.parse(readFileSync(join(MIGRATIONS, "meta", "_journal.json"), "utf8")) as { entries: { tag: string; when: number }[] };
    const earlier = entries.slice(0, entries.findIndex((e) => e.tag === ALONE));
    expect(earlier.length).toBeGreaterThan(40);
    const sql = postgres(database.url, { max: 1, onnotice: () => {} });
    for (const { tag } of earlier) for (const statement of readFileSync(join(MIGRATIONS, `${tag}.sql`), "utf8").split("--> statement-breakpoint")) await sql.unsafe(statement);
    await sql`create schema drizzle`;
    await sql`create table drizzle.__drizzle_migrations (id serial primary key, hash text not null, created_at bigint)`;
    await sql`insert into drizzle.__drizzle_migrations (hash, created_at) values (${earlier.at(-1)!.tag}, ${earlier.at(-1)!.when})`;
    return sql;
  }

  it("refuses a database that still holds a coin of the venue that left, changes nothing in it, and migrates it once it holds none", async () => {
    const sql = await before0047();
    try {
      const columns = async () => (await sql<{ column_name: string }[]>`select column_name from information_schema.columns where table_name = 'quote_assets' order by 1`).map((c) => c.column_name);
      const before = await columns();
      expect(before).toContain("global_config");
      await sql`
        insert into launches (mint, pool, creator, quote_mint, venue, config, name, symbol, name_key, symbol_key, metadata_uri, decimals, supply, total_base_sell, graduation_target,
          created_signature, created_slot, created_at)
        values ('m', 'p', 'c', 'q', 'launchlab', 'g', 'n', 's', 'n', 's', 'u', 6, 1, 1, 1, 'sig', 1, now())`;
      await expect(runMigrations(database.url)).rejects.toMatchObject({ cause: expect.objectContaining({ message: expect.stringMatching(/this database holds coins or drafts made on LaunchLab/) }) });
      expect(await columns()).toEqual(before);
      expect((await sql`select mint from launches`).map((r) => r.mint)).toEqual(["m"]);

      await sql`delete from launches`;
      await runMigrations(database.url);
      expect(await columns()).toContain("launch_config");
      expect(await columns()).not.toContain("global_config");
    } finally {
      await sql.end();
    }
  });
});
