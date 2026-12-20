// The load-test board `load` on the dev database (src/loadBoard.ts,
// docs/plans/board/12-completeness.md#the-quality-bar). Never production:
//   pnpm --filter @birdwatch/factory-backend run load-board seed [--replace]
//     [--private-channels <n>] [--scale <0..1>] [--viewer <email>]... [--no-viewer]
//   ... load-board remove        the board, its people, their tokens and auth users
//   ... load-board reseed        remove, then seed (same options as seed)
//   ... load-board viewer [--email <email>]   gives a viewer their state on `load` again
//   ... load-board facts         what the checks need: thread, task and needle numbers
//
// The database address comes only from DATABASE_URL in .envs/.env.dev, never from the shell. The
// script refuses to run when .envs/.env.production has no DATABASE_URL to compare it with, or when
// the two name the same database. Neither value is printed. The viewers default to DEV_ADMIN_EMAIL and DEV_QA_EMAIL from .envs/.env.production.
// The tokens' secrets go only to .envs/load-test.json (mode 0600, git-ignored), never to the
// terminal. Run one load script at a time on the shared dev database.
import { chmodSync, existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { parseArgs, parseEnv } from "node:util";
import pg from "pg";

import { dbOn } from "../src/db/sql";
import {
  type LoadFacts,
  type LoadToken,
  loadFacts,
  type Phase,
  removeLoadBoard,
  resetViewer,
  seedLoadBoard,
} from "../src/loadBoard";

const ROOT = fileURLToPath(new URL("../../../", import.meta.url));
const ENVS = `${ROOT}.envs/`;
const TOKENS_FILE = `${ENVS}load-test.json`;

const USAGE = `Usage: load-board <seed|remove|reseed|viewer|facts> [options]
  seed and reseed: [--replace] [--private-channels <n>] [--scale <0..1>] [--viewer <email>]... [--no-viewer]
  viewer: [--email <email>]`;

const { positionals, values } = parseArgs({
  // pnpm may pass a "--" before the script's own arguments.
  args: process.argv.slice(2).filter((arg) => arg !== "--"),
  allowPositionals: true,
  options: {
    replace: { type: "boolean" },
    "private-channels": { type: "string" },
    scale: { type: "string" },
    viewer: { type: "string", multiple: true },
    "no-viewer": { type: "boolean" },
    email: { type: "string" },
  },
});
const command = positionals[0];
if (!command || !["seed", "remove", "reseed", "viewer", "facts"].includes(command)) {
  console.error(USAGE);
  process.exit(1);
}

function readEnv(file: string): Record<string, string | undefined> {
  const path = `${ENVS}${file}`;
  return existsSync(path) ? parseEnv(readFileSync(path, "utf8")) : {};
}

/** Host (without Neon's -pooler suffix) and database name: equal ones are the same database. */
function databaseOf(url: string): string {
  const parsed = new URL(url);
  return `${parsed.hostname.replace("-pooler.", ".")}${parsed.pathname}`;
}

const dev = readEnv(".env.dev").DATABASE_URL;
if (!dev) {
  console.error("DATABASE_URL is missing from .envs/.env.dev.");
  process.exit(1);
}
// Fails closed: without the production address there is nothing to compare, so no run.
const production = readEnv(".env.production");
const productionUrl = production.DATABASE_URL?.trim();
if (!productionUrl) {
  console.error(
    "DATABASE_URL is missing from .envs/.env.production, so the script cannot check that the dev address is not production. It refuses to run.",
  );
  process.exit(1);
}
if (productionUrl === dev || databaseOf(productionUrl) === databaseOf(dev)) {
  console.error(
    "The dev DATABASE_URL names the production database. The load board never goes there.",
  );
  process.exit(1);
}

// The phases share temporary tables, so they need one session: Neon's pooled address hands out
// a different connection per transaction, so connect to the direct one.
const direct = new URL(dev);
direct.hostname = direct.hostname.replace("-pooler.", ".");
// bigint columns are milliseconds and counts: plain numbers, as in src/db/database.ts.
pg.types.setTypeParser(pg.types.builtins.INT8, (value) => Number(value));
const client = new pg.Client({ connectionString: direct.toString() });

const phase: Phase = async (name, work) => {
  const started = performance.now();
  await client.query("begin");
  try {
    const result = await work(dbOn(client));
    await client.query("commit");
    console.log(`${name}: ${Math.round(performance.now() - started)} ms`);
    return result;
  } catch (error) {
    await client.query("rollback").catch(() => undefined);
    throw error;
  }
};

function writeTokens(facts: LoadFacts, tokens: LoadToken[]): void {
  writeFileSync(TOKENS_FILE, `${JSON.stringify({ facts, tokens }, null, 2)}\n`, { mode: 0o600 });
  chmodSync(TOKENS_FILE, 0o600);
}

function viewers(): string[] {
  if (values["no-viewer"]) return [];
  if (values.viewer?.length) return values.viewer;
  return [production.DEV_ADMIN_EMAIL, production.DEV_QA_EMAIL].filter((email): email is string =>
    Boolean(email),
  );
}

function number(name: "scale" | "private-channels"): number | undefined {
  const raw = values[name];
  if (raw === undefined) return undefined;
  const value = Number(raw);
  if (!Number.isFinite(value)) throw new Error(`--${name} is a number.`);
  return value;
}

let status = 0;
await client.connect();
try {
  if (command === "seed" || command === "reseed") {
    const started = performance.now();
    const scale = number("scale");
    const privateChannels = number("private-channels");
    const { facts, tokens } = await seedLoadBoard(phase, {
      ...(scale === undefined ? {} : { scale }),
      ...(privateChannels === undefined ? {} : { privateChannels }),
      viewers: viewers(),
      replace: command === "reseed" || values.replace === true,
    });
    writeTokens(facts, tokens);
    console.log(JSON.stringify(facts, null, 2));
    console.log(
      `Seeded in ${Math.round((performance.now() - started) / 1000)} s. ${tokens.length} tokens are in .envs/load-test.json: never print them.`,
    );
  } else if (command === "remove") {
    const { removed } = await removeLoadBoard(phase);
    rmSync(TOKENS_FILE, { force: true });
    console.log(removed ? "Removed the board load and its people." : "There is no board load.");
  } else if (command === "viewer") {
    const email = values.email ?? production.DEV_ADMIN_EMAIL;
    if (!email) throw new Error("Pass --email, or set DEV_ADMIN_EMAIL in .envs/.env.production.");
    const { handle } = await resetViewer(phase, email);
    console.log(`Gave @${handle} the viewer state on load again.`);
  } else {
    const facts = await phase("facts", (db) => loadFacts(db));
    console.log(facts ? JSON.stringify(facts, null, 2) : "There is no board load.");
  }
} catch (error) {
  console.error(`load-board ${command} failed:`, error instanceof Error ? error.message : error);
  status = 1;
} finally {
  await client.end();
}
process.exit(status);
