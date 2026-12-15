// Copies an unzipped Convex snapshot export into DATABASE_URL (src/db/importConvex.ts).
//   DATABASE_URL=... pnpm --filter @birdwatch/factory-backend exec tsx scripts/import-convex.ts <folder> [--replace]
// --replace empties every table first; without it the import refuses a database that has data.
// On failure it prints only the error's message and code: Postgres's detail can quote a row's
// values, and those include session tokens and password hashes.
import pg from "pg";

import { importConvexExport } from "../src/db/importConvex";

const [dir] = process.argv.slice(2).filter((a) => !a.startsWith("--"));
const replace = process.argv.includes("--replace");
const connectionString = process.env.DATABASE_URL;
if (!dir || !connectionString) {
  console.error("Usage: DATABASE_URL=... tsx scripts/import-convex.ts <export folder> [--replace]");
  process.exit(1);
}
const client = new pg.Client({ connectionString });
await client.connect();
try {
  const { counts } = await importConvexExport(client, dir, { replace });
  console.log(JSON.stringify(counts, null, 2));
} catch (error) {
  const { message, code } = error as { message?: string; code?: string };
  console.error(`Import failed${code ? ` (${code})` : ""}: ${message ?? "unknown error"}`);
  process.exitCode = 1;
} finally {
  await client.end();
}
