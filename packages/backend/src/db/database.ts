// Transactions. A query runs in a read-only snapshot (repeatable read), so everything it reads
// belongs to one moment. A mutation runs serializable, as if no other write ran beside it, except
// board writes, which run read committed behind the board's row lock (lib/board.ts lockBoard). A
// write is run again from the start when Postgres reports a conflict, so a handler must not do
// anything outside the database itself: side effects go through ctx.after (src/functions.ts).
import type { PGlite } from "@electric-sql/pglite";
import pg from "pg";

import { type Db, dbOn } from "./sql";

/** How a write sees the writes running beside it. */
export type Isolation = "serializable" | "read committed";

export interface Database {
  read<T>(fn: (db: Db) => Promise<T>): Promise<T>;
  write<T>(fn: (db: Db) => Promise<T>, isolation?: Isolation): Promise<T>;
  close(): Promise<void>;
}

// bigint columns are times in milliseconds and counts: well within a JS number.
pg.types.setTypeParser(pg.types.builtins.INT8, (value) => Number(value));

/** Postgres error codes worth running a transaction again for. */
const RETRY_CODES = new Set([
  "40001", // serialization_failure
  "40P01", // deadlock_detected
  // unique_violation: two writes that each checked a key was free, then both added it. Run
  // again, the loser sees the winner's row and answers as it would have.
  "23505",
]);
const MAX_ATTEMPTS = 8;

function retryable(error: unknown): boolean {
  const code = (error as { code?: unknown } | null)?.code;
  return typeof code === "string" && RETRY_CODES.has(code);
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** Waits a little longer after each conflict, with jitter so retries spread out. */
function backoff(attempt: number): number {
  return Math.min(10 * 2 ** attempt, 500) * (0.5 + Math.random());
}

/** The database behind a pg pool: production and the scripts. */
export function pgDatabase(pool: pg.Pool): Database {
  async function inTransaction<T>(
    begin: string,
    retry: boolean,
    fn: (db: Db) => Promise<T>,
  ): Promise<T> {
    for (let attempt = 1; ; attempt++) {
      const client = await pool.connect();
      try {
        await client.query(begin);
        const result = await fn(dbOn(client));
        await client.query("commit");
        client.release();
        return result;
      } catch (error) {
        // A connection that cannot even roll back is dropped from the pool, not reused.
        const broken = await client.query("rollback").then(
          () => false,
          () => true,
        );
        client.release(broken);
        if (!(retry && attempt < MAX_ATTEMPTS && retryable(error))) throw error;
      }
      await sleep(backoff(attempt));
    }
  }
  return {
    read: (fn) => inTransaction("begin isolation level repeatable read read only", false, fn),
    write: (fn, isolation = "serializable") =>
      inTransaction(`begin isolation level ${isolation}`, true, fn),
    close: () => pool.end(),
  };
}

/**
 * The database behind PGlite (Postgres in memory) for tests. PGlite has one connection, so
 * transactions take turns.
 */
export function pgliteDatabase(db: PGlite): Database {
  let turn: Promise<unknown> = Promise.resolve();
  const inTurn = <T>(fn: () => Promise<T>): Promise<T> => {
    const next = turn.then(fn, fn);
    turn = next.catch(() => undefined);
    return next;
  };
  const client = dbOn({ query: (text, values) => db.query(text, values) });
  return {
    read: (fn) => inTurn(() => fn(client)),
    write: (fn, isolation = "serializable") =>
      inTurn(async () => {
        await db.query(`begin isolation level ${isolation}`);
        try {
          const result = await fn(client);
          await db.query("commit");
          return result;
        } catch (error) {
          await db.query("rollback").catch(() => undefined);
          throw error;
        }
      }),
    close: () => db.close(),
  };
}
