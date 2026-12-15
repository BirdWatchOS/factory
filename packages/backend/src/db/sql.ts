// SQL over node-postgres (pg), written as tagged templates so every value travels as a
// parameter, never as text in the query:
//
//   const m = await ctx.db.maybe<Message>(
//     sql`select * from messages where board_id = ${board.id} and n = ${n}`,
//   );
//
// Rows come back with camelCase keys (board_id -> boardId). A value in a template is one
// parameter: a JS array becomes a Postgres array (for "= any(${ids})"); a jsonb value must be
// wrapped in sql.json(). insert, patch, sql.values and sql.set write objects and arrays as
// jsonb on their own, because no table has a Postgres array column.
import type { NewRow, RowPatch, TableName, Tables } from "./rows";

const QUERY = Symbol("sql.query");

/** A piece of SQL with its parameters. Nest one in another with ${}. */
export interface SqlQuery {
  readonly [QUERY]: true;
  readonly strings: readonly string[];
  readonly values: readonly unknown[];
}

class Json {
  constructor(readonly value: unknown) {}
}

function query(strings: readonly string[], values: readonly unknown[]): SqlQuery {
  return { [QUERY]: true, strings, values };
}

function isQuery(value: unknown): value is SqlQuery {
  return typeof value === "object" && value !== null && QUERY in value;
}

/** SQL with parameters: sql`select * from people where handle = ${handle}`. */
export function sql(strings: TemplateStringsArray, ...values: unknown[]): SqlQuery {
  return query(strings, values);
}

const IDENT = /^[a-z_][a-z0-9_]*$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** SQL text written by us, never by a caller: a table or column name. */
sql.raw = (text: string): SqlQuery => query([text], []);

/** A table or column name, checked to be a plain lowercase identifier. */
sql.ident = (name: string): SqlQuery => {
  if (!IDENT.test(name)) throw new Error(`Not a plain SQL name: ${name}`);
  return sql.raw(name);
};

/** A jsonb parameter. */
sql.json = (value: unknown): Json => new Json(value);

/** Parts joined with a separator: sql.join([sql`a = 1`, sql`b = 2`], " and "). */
sql.join = (parts: readonly SqlQuery[], separator = ", "): SqlQuery => {
  if (parts.length === 0) return sql.raw("");
  const strings: string[] = [""];
  const values: unknown[] = [];
  parts.forEach((part, i) => {
    if (i > 0) strings[strings.length - 1] += separator;
    values.push(part);
    strings.push("");
  });
  return query(strings, values);
};

/** An empty piece, for optional conditions. */
sql.empty = query([""], []);

/** "(col_a, col_b) values ($1, $2)" for one row; objects and arrays go in as jsonb. */
sql.values = (row: Record<string, unknown>): SqlQuery => {
  const keys = Object.keys(row).filter((k) => row[k] !== undefined);
  const columns = sql.join(keys.map((k) => sql.ident(snake(k))));
  const values = sql.join(keys.map((k) => sql`${columnValue(row[k])}`));
  return sql`(${columns}) values (${values})`;
};

/** "col_a = $1, col_b = $2" for an update; objects and arrays go in as jsonb. */
sql.set = (patch: Record<string, unknown>): SqlQuery => {
  const keys = Object.keys(patch).filter((k) => patch[k] !== undefined);
  if (keys.length === 0) throw new Error("sql.set needs at least one column.");
  return sql.join(keys.map((k) => sql`${sql.ident(snake(k))} = ${columnValue(patch[k])}`));
};

function columnValue(value: unknown): unknown {
  if (value === null || typeof value !== "object" || value instanceof Date) return value;
  return new Json(value);
}

/** Text with $1, $2, ... and the parameter list. */
export function compile(q: SqlQuery): { text: string; values: unknown[] } {
  let text = "";
  const values: unknown[] = [];
  const walk = (part: SqlQuery) => {
    part.strings.forEach((s, i) => {
      text += s;
      if (i >= part.values.length) return;
      const value = part.values[i];
      if (isQuery(value)) walk(value);
      else {
        values.push(value instanceof Json ? JSON.stringify(value.value) : value);
        text += `$${values.length}`;
      }
    });
  };
  walk(q);
  return { text, values };
}

export function snake(key: string): string {
  return key.replace(/[A-Z]/g, (c) => `_${c.toLowerCase()}`);
}

export function camel(key: string): string {
  return key.replace(/_([a-z0-9])/g, (_m, c: string) => c.toUpperCase());
}

/** A row with camelCase keys. Values (jsonb included) are left as they are. */
export function camelRow<T>(row: Record<string, unknown>): T {
  const out: Record<string, unknown> = {};
  for (const key of Object.keys(row)) out[camel(key)] = row[key];
  return out as T;
}

/** Anything that runs one query: a pg client, a pg pool or PGlite. */
export interface Queryable {
  query(
    text: string,
    values?: unknown[],
  ): Promise<{ rows: Record<string, unknown>[]; rowCount?: number | null; affectedRows?: number }>;
}

/**
 * The database inside one transaction (ctx.db). Every function runs in one: a query in a
 * read-only snapshot, a mutation in a serializable transaction that is retried on a conflict.
 */
export interface Db {
  /** Every row. */
  many<T>(q: SqlQuery): Promise<T[]>;
  /** The one row, or null when there is none. Throws when there is more than one. */
  maybe<T>(q: SqlQuery): Promise<T | null>;
  /** The one row. Throws when there is none or more than one. */
  one<T>(q: SqlQuery): Promise<T>;
  /** Runs a statement and returns how many rows it changed. */
  exec(q: SqlQuery): Promise<number>;
  /** A row by id from an app table, or null. */
  get<T extends TableName>(table: T, id: string): Promise<Tables[T] | null>;
  /** Inserts one row and returns it as stored. */
  insert<T extends TableName>(table: T, row: NewRow<T>): Promise<Tables[T]>;
  /** Updates columns of one row by id. */
  patch<T extends TableName>(table: T, id: string, patch: RowPatch<T>): Promise<void>;
  /** Deletes one row by id. */
  delete(table: TableName, id: string): Promise<void>;
}

export function dbOn(client: Queryable): Db {
  const run = async (q: SqlQuery) => {
    const { text, values } = compile(q);
    return await client.query(text, values);
  };
  const many = async <T>(q: SqlQuery): Promise<T[]> =>
    (await run(q)).rows.map((row) => camelRow<T>(row));
  const maybe = async <T>(q: SqlQuery): Promise<T | null> => {
    const rows = await many<T>(q);
    if (rows.length > 1) throw new Error(`Expected at most one row, got ${rows.length}.`);
    return rows[0] ?? null;
  };
  return {
    many,
    maybe,
    async one<T>(q: SqlQuery): Promise<T> {
      const rows = await many<T>(q);
      if (rows.length !== 1) throw new Error(`Expected one row, got ${rows.length}.`);
      return rows[0]!;
    },
    async exec(q: SqlQuery): Promise<number> {
      const result = await run(q);
      return result.rowCount ?? result.affectedRows ?? 0;
    },
    async get(table, id) {
      // Every app table's ID is a UUID: any other text names no row (and would make Postgres
      // refuse the query).
      if (!UUID.test(id)) return null;
      return await maybe(sql`select * from ${sql.ident(table)} where id = ${id}`);
    },
    async insert(table, row) {
      const rows = await many<Tables[typeof table]>(
        sql`insert into ${sql.ident(table)} ${sql.values(row)} returning *`,
      );
      return rows[0]!;
    },
    async patch(table, id, patch) {
      await run(sql`update ${sql.ident(table)} set ${sql.set(patch)} where id = ${id}`);
    },
    async delete(table, id) {
      await run(sql`delete from ${sql.ident(table)} where id = ${id}`);
    },
  };
}
