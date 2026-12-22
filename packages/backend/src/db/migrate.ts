// Applies migrations/*.sql in name order, each once, recorded in schema_migrations. Each file
// runs in its own transaction under an advisory lock, so two deploys never apply one twice.
// A migration may report what it did with `raise notice`; the target prints each notice
// (printNotice), so the counts land in the build log of the deploy that ran it.
import { readdir, readFile } from "node:fs/promises";

export interface Migration {
  name: string;
  sql: string;
}

const DIR = new URL("../../migrations/", import.meta.url);

export async function loadMigrations(): Promise<Migration[]> {
  const names = (await readdir(DIR)).filter((n) => n.endsWith(".sql")).sort();
  return await Promise.all(
    names.map(async (name) => ({ name, sql: await readFile(new URL(name, DIR), "utf8") })),
  );
}

/** One connection: runs SQL text (several statements allowed) and reads rows. */
export interface MigrationTarget {
  exec(text: string): Promise<void>;
  rows(text: string): Promise<Array<Record<string, unknown>>>;
}

/** Prints one Postgres notice a migration raised, for the build log. */
export function printNotice(message: string | undefined): void {
  if (message) console.log(`notice: ${message}`);
}

/** Applies the migrations not applied yet. Returns the names it applied. */
export async function migrate(
  target: MigrationTarget,
  migrations?: Migration[],
): Promise<string[]> {
  const all = migrations ?? (await loadMigrations());
  await target.exec(
    "create table if not exists schema_migrations (name text primary key, applied_at timestamptz not null default now())",
  );
  const applied: string[] = [];
  for (const m of all) {
    await target.exec("begin");
    try {
      await target.exec("select pg_advisory_xact_lock(7020211)");
      const done = await target.rows(
        `select 1 from schema_migrations where name = '${m.name.replace(/'/g, "''")}'`,
      );
      if (done.length === 0) {
        await target.exec(m.sql);
        await target.exec(
          `insert into schema_migrations (name) values ('${m.name.replace(/'/g, "''")}')`,
        );
        applied.push(m.name);
      }
      await target.exec("commit");
    } catch (error) {
      await target.exec("rollback").catch(() => undefined);
      throw new Error(`Migration ${m.name} failed: ${(error as Error).message}`, { cause: error });
    }
  }
  return applied;
}
