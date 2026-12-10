// Stub for T3 Code's command-line tool (code/apps/server/dist/bin.mjs): the three commands the
// helper runs. Like the real one, it prints its errors on stdout. Its projects and tokens are
// in $T3CODE_HOME/stub.json, which the test's stand-in for T3's HTTP server reads too.
import { basename, join, relative, sep } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";

import { readJson, writeJson } from "./files.mjs";
import { record } from "./lib.mjs";
import { PAIRING_TOKEN, T3_ERROR_TEXT, T3_SESSION_PREFIX } from "./secrets.mjs";

const args = process.argv.slice(2);
const line = args.join(" ");
const file = join(process.env.T3CODE_HOME, "stub.json");
const state = readJson(file);
const save = () => writeJson(file, state);
record("t3");

// The real tool: a log line with the time, then a stack trace, both on stdout; exit code 1.
function fail(text) {
  process.stdout.write(
    `[12:00:00.000] ERROR (#17): ${text} ${T3_ERROR_TEXT}\n    at run (bin.mjs:1:1)\n`,
  );
  process.exit(1);
}

// What T3 works out from the folder's git remote.
function identity(path) {
  const parts = relative(join(process.env.HOME, "projects"), path).split(sep);
  if (parts.length !== 2 || parts[0].startsWith(".")) return null;
  const [owner, name] = parts;
  return {
    canonicalKey: `github.com/${owner}/${name}`.toLowerCase(),
    displayName: `${owner}/${name}`,
    provider: "github",
    owner,
    name,
  };
}

if (
  args.length === 8 &&
  args.slice(0, 7).join(" ") === "auth pairing create --json --ttl 10m --label"
) {
  if (state.pairingFails) fail("could not open the database");
  const pairing = {
    id: "pairing-1",
    credential: PAIRING_TOKEN,
    label: args[7],
    scopes: ["orchestration:read"],
    expiresAt: "2030-01-01T00:10:00.000Z",
  };
  process.stdout.write(`${JSON.stringify(pairing, null, 2)}\n\n`);
} else if (
  line ===
  "auth session issue --token-only --ttl 12h --scope orchestration:read --label Factory helper"
) {
  if (state.tokenFails) fail("could not issue a session");
  if (state.tokenTakesMs) await sleep(state.tokenTakesMs);
  const token = `${T3_SESSION_PREFIX}${state.tokens.length + 1}-${"x".repeat(280)}`;
  state.tokens.push(token);
  save();
  // Two line ends, as the real tool prints: its text ends in one, and its Console.log adds one.
  process.stdout.write(`${token}\n\n`);
} else if (args.length === 3 && args[0] === "project" && args[1] === "add") {
  const path = args[2];
  if (state.addFails > 0) {
    state.addFails -= 1;
    save();
    fail("the server did not take the project");
  }
  const existing = state.projects.find(
    (project) => project.workspaceRoot === path && project.deletedAt === null,
  );
  if (existing && existing.archivedAt === null) {
    fail(`An active project already exists for '${path}'.`);
  }
  if (existing) {
    existing.archivedAt = null;
    save();
    process.stdout.write(`Unarchived project ${existing.id} (${existing.title}) at ${path}.\n`);
  } else {
    const id = `project-${state.projects.length + 1}`;
    const title = basename(path);
    // ignoresAdds: the tool says "Added", but T3's list never shows the project.
    if (!state.ignoresAdds) {
      state.projects.push({
        id,
        title,
        workspaceRoot: path,
        repositoryIdentity: identity(path),
        archivedAt: null,
        createdAt: "2026-12-10T07:29:21.425Z",
        updatedAt: "2026-12-10T07:29:21.425Z",
        deletedAt: null,
      });
      save();
    }
    process.stdout.write(`Added project ${id} (${title}) at ${path}.\n`);
  }
} else {
  process.stdout.write("stub t3: arguments the helper should never send\n");
  process.exit(64);
}
