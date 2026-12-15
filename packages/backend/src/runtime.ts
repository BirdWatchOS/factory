// What the server functions run against: the database, live update publishing and background
// work. Production builds it from the environment on first use; tests set their own
// (src/test/setup.ts).
import { attachDatabasePool, waitUntil } from "@vercel/functions";
import pg from "pg";

import { type Database, pgDatabase } from "./db/database";
import { publishChanges } from "./realtime";

export interface Runtime {
  database: Database;
  /**
   * What Better Auth stores its rows through (src/auth.ts): the pg pool in production, a
   * stand-in with the same connect() in tests.
   */
  authPool: pg.Pool;
  /** Publishes "something changed" on these live update channels. Never throws. */
  publish(channels: string[], origin: string | null): Promise<void>;
  /** Keeps work going after the response is sent (emails, publishing). */
  waitUntil(work: Promise<unknown>): void;
}

let current: Runtime | undefined;

export function setRuntime(runtime: Runtime | undefined): void {
  current = runtime;
}

export function getRuntime(): Runtime {
  current ??= productionRuntime();
  return current;
}

/** One pg pool per server instance, from DATABASE_URL. */
function productionRuntime(): Runtime {
  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) throw new Error("DATABASE_URL is not set.");
  const pool = new pg.Pool({ connectionString, max: 5, idleTimeoutMillis: 10_000 });
  // On Vercel, idle connections close before the instance is suspended.
  attachDatabasePool(pool);
  return {
    database: pgDatabase(pool),
    authPool: pool,
    publish: publishChanges,
    waitUntil: (work) => waitUntil(work),
  };
}
