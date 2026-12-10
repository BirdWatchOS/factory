// Where things are on a code server, and how long the helper waits for them. Every path can be
// set through the environment, so the tests run this same helper against stub tools (README.md).
// A real server sets none of these: the defaults are the real paths.
import { join } from "node:path";

const env = process.env;

const DEFAULT_LIMITS = {
  githubSignInMs: 15 * 60_000, // how long a sign-in waits for the person
  codexSignInMs: 15 * 60_000,
  claudeSignInMs: 10 * 60_000,
  linkWaitMs: 20_000, // a tool that printed no link by then has failed
  startAgainMs: 1_000, // before a tool that gave up without a link is started once more
  codeWaitMs: 30_000, // how long Claude gets to take a pasted code
  toolEndMs: 5_000, // how long a sign-in tool gets to end by itself once it is signed in
  statusMs: 10_000, // one status or sign-out command
  statusFreshMs: 30_000, // how long a status answer is trusted
  stateWaitMs: 4_000, // how long GET /state waits for status commands, and for a token for T3's list
  reposMs: 8_000, // the GitHub repo list
  t3ReadMs: 2_000, // one read of T3's project list
  t3CliMs: 60_000, // one run of T3's command-line tool
  cloneMs: 30 * 60_000,
  addRetries: 5, // "project add" again, when T3 does not list the folder yet
  addRetryMs: 3_000,
  killGraceMs: 3_000, // between SIGTERM and SIGKILL
};

// FACTORY_HELPER_LIMITS is a JSON object that replaces some of the numbers above. The tests use
// it to make a sign-in expire in under a second.
function limits() {
  const result = { ...DEFAULT_LIMITS };
  if (env.FACTORY_HELPER_LIMITS === undefined) return result;
  for (const [name, value] of Object.entries(JSON.parse(env.FACTORY_HELPER_LIMITS))) {
    if (!(name in DEFAULT_LIMITS) || !Number.isFinite(value) || value < 0) {
      throw new Error(`FACTORY_HELPER_LIMITS: ${name} is not a limit or not a number`);
    }
    result[name] = value;
  }
  return result;
}

function port() {
  const value = Number(env.FACTORY_HELPER_PORT ?? 3774);
  return Number.isInteger(value) && value >= 0 && value < 65536 ? value : 3774;
}

const home = env.FACTORY_HELPER_HOME ?? "/home/factory";

// What every tool gets, and nothing else: the helper's own environment does not leak into them.
const childEnv = {
  HOME: home,
  GIT_TERMINAL_PROMPT: "0",
  NO_COLOR: "1",
  TERM: "dumb",
  PATH: env.PATH ?? "/usr/local/bin:/usr/bin:/bin",
};

// T3's command-line tool also needs the unit's T3 settings: its home, and telemetry off.
const t3Env = { ...childEnv };
for (const [name, value] of Object.entries(env)) {
  if (name.startsWith("T3CODE_") || name === "DO_NOT_TRACK") t3Env[name] = value;
}

export const config = {
  host: "127.0.0.1",
  port: port(),
  home,
  projectsDir: join(home, "projects"),
  stateFile: join(home, ".factory", "state.json"),
  t3Home: env.T3CODE_HOME ?? join(home, ".t3"),
  t3Url: env.FACTORY_HELPER_T3_URL ?? "http://127.0.0.1:3773",
  t3Entry: env.FACTORY_HELPER_T3_ENTRY ?? "/opt/factory/code/apps/server/dist/bin.mjs",
  sourceFile: env.FACTORY_HELPER_SOURCE_FILE ?? "/var/lib/factory-code/source.json",
  readyFile: env.FACTORY_HELPER_READY_FILE ?? "/run/factory-code-ready",
  secretHashUrl:
    env.FACTORY_HELPER_SECRET_HASH_URL ??
    "http://metadata.google.internal/computeMetadata/v1/instance/attributes/factory-pair-secret-sha256",
  gh: env.FACTORY_HELPER_GH ?? "/usr/bin/gh",
  git: env.FACTORY_HELPER_GIT ?? "/usr/bin/git",
  // Not on the unit's PATH before this change, so always by full path.
  codex: env.FACTORY_HELPER_CODEX ?? join(home, ".local", "bin", "codex"),
  claude: env.FACTORY_HELPER_CLAUDE ?? join(home, ".local", "bin", "claude"),
  childEnv,
  t3Env,
  limits: limits(),
};
