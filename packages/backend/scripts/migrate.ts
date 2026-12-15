// Applies migrations/*.sql to DATABASE_URL. Runs in each deploy's build, before the web app is
// built, and by hand: DATABASE_URL=... pnpm --filter @birdwatch/factory-backend run migrate
import pg from "pg";

import { migrate } from "../src/db/migrate";

const connectionString = process.env.DATABASE_URL;
if (!connectionString) {
  console.error("DATABASE_URL is not set.");
  process.exit(1);
}
const client = new pg.Client({ connectionString });
await client.connect();
try {
  const applied = await migrate({
    exec: async (text) => {
      await client.query(text);
    },
    rows: async (text) => (await client.query(text)).rows,
  });
  console.log(applied.length > 0 ? `Applied: ${applied.join(", ")}` : "Up to date.");
} finally {
  await client.end();
}
