// What the server functions run against: the database, live update publishing, background
// work and the rate limit counts. Production builds it from the environment on first use; tests
// set their own (src/test/setup.ts).
import { Redis } from "@upstash/redis";
import { attachDatabasePool, waitUntil } from "@vercel/functions";
import pg from "pg";

import { type Database, pgDatabase } from "./db/database";
import type { FileStore } from "./lib/fileStore";
import { type Limiter, openLimiter, upstashLimiter } from "./lib/limiter";
import { productionFileStore } from "./lib/s3";
import { publishChanges, publishHint, realtimeNamespace } from "./realtime";
import type { LiveHint } from "./realtime-channels";

export interface Runtime {
  database: Database;
  /**
   * What Better Auth stores its rows through (src/auth.ts): the pg pool in production, a
   * stand-in with the same connect() in tests.
   */
  authPool: pg.Pool;
  /** Publishes "something changed" on these live update channels. Never throws. */
  publish(channels: string[], origin: string | null): Promise<void>;
  /**
   * Publishes a light hint on one live update channel (realtime-channels.ts LiveHint), such as
   * "Maya is typing" or a description autosave. Never throws. Missing: no hints are published.
   */
  publishHint?(channel: string, hint: LiveHint): Promise<void>;
  /** Keeps work going after the response is sent (emails, publishing). */
  waitUntil(work: Promise<unknown>): void;
  /** The rate limit counts (src/rateLimits.ts), shared by every server instance. */
  limiter: Limiter;
  /**
   * Where file bytes live (S3, lib/s3.ts), or null when AWS_ROLE_ARN, FILES_BUCKET or
   * FILES_REGION is not set: uploads are then off and file functions answer files_not_set_up.
   */
  files: FileStore | null;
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
  const redisUrl = process.env.UPSTASH_REDIS_REST_URL;
  const redisToken = process.env.UPSTASH_REDIS_REST_TOKEN;
  if (!redisUrl || !redisToken) console.warn("Rate limits are off: Upstash Redis is not set up.");
  return {
    database: pgDatabase(pool),
    authPool: pool,
    publish: publishChanges,
    publishHint,
    waitUntil: (work) => waitUntil(work),
    // Without Redis (a local run) nothing is limited. Dev and production count apart, by host.
    limiter:
      redisUrl && redisToken
        ? upstashLimiter(
            new Redis({ url: redisUrl, token: redisToken }),
            realtimeNamespace(),
            (work) => waitUntil(work),
          )
        : openLimiter(),
    files: productionFileStore(),
  };
}
