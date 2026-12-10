// The helper drives T3 Code from outside: its command-line tool and one HTTP route. This test
// reads T3's source in code/ as text and fails when a command, a flag, the route or a field the
// helper uses is gone, so a sync of code/ (pnpm code pull) cannot break the helper unnoticed.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

const CODE = join(import.meta.dirname, "..", "..", "..", "code");
const read = (path) => readFileSync(join(CODE, path), "utf8");

// The text of one "const <name> = ..." statement, up to the next one at the top level.
function statement(source, name) {
  const from = source.indexOf(`const ${name} = `);
  assert.notEqual(from, -1, `${name} is gone`);
  const rest = source.slice(from + 1);
  const next = rest.search(/\n(export )?(const|class|function|type) /);
  return next === -1 ? rest : rest.slice(0, next);
}

function has(text, wanted, what) {
  const found = typeof wanted === "string" ? text.includes(wanted) : wanted.test(text);
  assert.equal(found, true, `T3 Code no longer has ${what}`);
}

test("t3 project add <path>, with an optional --title", () => {
  const source = read("apps/server/src/cli/project.ts");
  has(source, 'Command.make("project")', "the project command");
  const add = statement(source, "projectAddCommand");
  has(add, 'Command.make("add"', "project add");
  has(add, 'Argument.String("path")', "project add's path argument");
  // The helper passes no --title: T3 then names the project after its folder.
  has(add, /title: Flag\.String\("title"\)\.pipe\([^\n]*Flag\.optional\)/, "an optional --title");
  // An archived project comes back when it is added again.
  has(source, "Unarchived project", "unarchiving on project add");
  has(statement(source, "projectCommand"), "projectAddCommand", "project add under project");
});

test("t3 auth pairing create --json --ttl --label", () => {
  const source = read("apps/server/src/cli/auth.ts");
  has(source, 'Command.make("auth")', "the auth command");
  has(statement(source, "authCommand"), "pairingCommand", "auth pairing");
  has(statement(source, "pairingCommand"), 'Command.make("pairing")', "auth pairing");
  has(statement(source, "pairingCommand"), "pairingCreateCommand", "auth pairing create");
  const create = statement(source, "pairingCreateCommand");
  has(create, 'Command.make("create"', "auth pairing create");
  has(create, "ttl: ttlFlag", "--ttl on auth pairing create");
  has(create, "label: labelFlag", "--label on auth pairing create");
  has(create, "json: jsonFlag", "--json on auth pairing create");
  has(statement(source, "ttlFlag"), 'Flag.String("ttl")', "the --ttl flag");
  has(statement(source, "labelFlag"), 'Flag.String("label")', "the --label flag");
  has(statement(source, "jsonFlag"), 'Flag.Boolean("json")', "the --json flag");
  // What --json prints: the helper reads "credential" and "expiresAt".
  const format = read("apps/server/src/cliAuthFormat.ts");
  has(format, "credential: credential.credential,", "credential in the pairing JSON");
  has(format, "expiresAt: toIsoString(credential.expiresAt),", "expiresAt in the pairing JSON");
});

test("t3 auth session issue --token-only --ttl --scope orchestration:read --label", () => {
  const source = read("apps/server/src/cli/auth.ts");
  has(statement(source, "authCommand"), "sessionCommand", "auth session");
  has(statement(source, "sessionCommand"), 'Command.make("session")', "auth session");
  has(statement(source, "sessionCommand"), "sessionIssueCommand", "auth session issue");
  const issue = statement(source, "sessionIssueCommand");
  has(issue, 'Command.make("issue"', "auth session issue");
  has(issue, "scopes: authScopesFlag(", "--scope on auth session issue");
  has(issue, "ttl: ttlFlag", "--ttl on auth session issue");
  has(issue, "label: labelFlag", "--label on auth session issue");
  has(issue, "tokenOnly: tokenOnlyFlag", "--token-only on auth session issue");
  has(statement(source, "tokenOnlyFlag"), 'Flag.Boolean("token-only")', "the --token-only flag");
  has(read("apps/server/src/cli/authScopes.ts"), 'Flag.Literals("scope"', "the --scope flag");
  has(
    read("packages/contracts/src/auth.ts"),
    'export const AuthOrchestrationReadScope = "orchestration:read"',
    "the scope orchestration:read",
  );
  // --token-only prints the token and a line end, nothing else.
  has(
    read("apps/server/src/cliAuthFormat.ts"),
    /if \(options\?\.tokenOnly\) \{\s*return `\$\{session\.token\}\$\{newline\}`;/,
    "the bare token for --token-only",
  );
});

test("GET /api/projects, for a token with the scope orchestration:read", () => {
  const routes = read("packages/contracts/src/environmentHttp.ts");
  has(routes, 'HttpApiEndpoint.get("snapshot", "/api/projects", {', "GET /api/projects");
  has(
    routes,
    /HttpApiEndpoint\.get\("snapshot", "\/api\/projects", \{[^}]*success: ProjectSnapshot,/,
    "the project list as the answer of GET /api/projects",
  );
  has(
    read("apps/server/src/project/http.ts"),
    /\.handle\(\s*"snapshot",[\s\S]{0,300}?requireEnvironmentScope\(AuthOrchestrationReadScope\)/,
    "the scope orchestration:read on GET /api/projects",
  );
});

test("the fields of a project that the helper reads", () => {
  const source = read("packages/contracts/src/project.ts");
  has(statement(source, "ProjectSnapshot"), "projects: Schema.Array(Project),", "projects");
  const project = statement(source, "Project");
  for (const field of ["title", "workspaceRoot", "repositoryIdentity", "archivedAt", "deletedAt"]) {
    has(project, new RegExp(`\\n  ${field}: `), `a project's ${field}`);
  }
  const identity = statement(read("packages/contracts/src/environment.ts"), "RepositoryIdentity");
  for (const field of ["provider", "owner", "name"]) {
    has(identity, new RegExp(`\\n  ${field}: `), `a repository's ${field}`);
  }
});

test("the environment id: T3's file and its public route", () => {
  has(
    read("packages/contracts/src/environmentHttp.ts"),
    'HttpApiEndpoint.get("descriptor", "/.well-known/t3/environment", {',
    "GET /.well-known/t3/environment",
  );
  const descriptor = statement(
    read("packages/contracts/src/environment.ts"),
    "ExecutionEnvironmentDescriptor",
  );
  has(descriptor, "\n  environmentId: ", "environmentId in the environment's description");
  const config = read("apps/server/src/config.ts");
  has(config, 'environmentIdPath: join(stateDir, "environment-id"),', "the environment-id file");
  has(config, '"userdata"', "the userdata folder");
});

test("T3 answers 503 while it starts", () => {
  // The helper reads a 503 from T3 as "starting", not as a broken answer.
  const guard = read("apps/server/src/httpResponseErrorGuard.ts");
  has(
    guard,
    "export function rejectRequestsUntilServing",
    "its answer for requests that come early",
  );
  has(
    guard,
    /rejectRequest = [\s\S]{0,1500}?\.writeHead\(503, \{/,
    "503 for requests that come early",
  );
});
