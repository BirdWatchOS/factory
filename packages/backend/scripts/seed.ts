// Creates the main board and the first owner (src/seed.ts) in the database at DATABASE_URL. Run
// once after the first deploy, with the deployment's BETTER_AUTH_SECRET and SITE_URL. The
// password comes from SEED_PASSWORD, never from the command line, so it stays out of the shell
// history and the process list, and it is never printed:
//   SEED_PASSWORD=… DATABASE_URL=… pnpm --filter @birdwatch/factory-backend run seed \
//     --email you@example.com --name "Your Name"
// Prints {"handle": …, "created": …}: created is false when the person already existed.
import { parseArgs } from "node:util";

import { runAction } from "../src/functions";
import { getRuntime } from "../src/runtime";
import { setup } from "../src/seed";

const { values } = parseArgs({
  // pnpm may pass a "--" before the script's own arguments.
  args: process.argv.slice(2).filter((arg) => arg !== "--"),
  options: { email: { type: "string" }, name: { type: "string" } },
});
const password = process.env.SEED_PASSWORD;
if (!values.email || !values.name || !password) {
  console.error(
    'Usage: SEED_PASSWORD=… DATABASE_URL=… tsx scripts/seed.ts --email <email> --name "<name>"',
  );
  process.exit(1);
}

const runtime = getRuntime();
let status = 0;
try {
  const result = await runAction(setup, { email: values.email, password, name: values.name });
  console.log(JSON.stringify(result));
} catch (error) {
  console.error("Setup failed:", error instanceof Error ? error.message : error);
  status = 1;
} finally {
  await runtime.database.close();
}
process.exit(status);
