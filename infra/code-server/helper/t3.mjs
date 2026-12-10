// T3 Code on this server: its command-line tool (pairing tokens, a session token, "project add")
// and its HTTP API on 127.0.0.1:3773 (the project list). T3 prints its errors on stdout, so
// nothing the tool prints, and no command line, is ever put into an error or the log.
import { readFile } from "node:fs/promises";
import { join } from "node:path";

import { run } from "./run.mjs";
import { environmentIdFrom, t3Pairing, t3Projects, t3Token } from "./tools.mjs";

const PAIRING_TTL = "10m";
const TOKEN_ARGS = [
  "auth",
  "session",
  "issue",
  "--token-only",
  "--ttl",
  "12h",
  "--scope",
  "orchestration:read",
  "--label",
  "Factory helper",
];

export function createT3(config) {
  const { limits } = config;
  let token = null; // for the project list; in memory only
  let reading = null; // one read at a time: callers that come during it share its answer
  let lastGood = [];

  // T3's own CLI (code/apps/server/src/cli). Every call takes one to three seconds.
  function cli(args) {
    return run(process.execPath, [config.t3Entry, ...args], {
      env: config.t3Env,
      cwd: config.home,
      timeoutMs: limits.t3CliMs,
      graceMs: limits.killGraceMs,
      stderr: "ignore",
    });
  }

  async function read() {
    // Twice at most: a new token is issued only after T3 refused the old one.
    for (let attempt = 0; attempt < 2; attempt += 1) {
      if (token === null) {
        const issued = await cli(TOKEN_ARGS);
        token = issued.code === 0 ? t3Token(issued.stdout) : null;
      }
      if (token === null) return { ok: false, error: "unavailable" };
      let response;
      try {
        response = await fetch(`${config.t3Url}/api/projects`, {
          headers: { authorization: `Bearer ${token}` },
          signal: AbortSignal.timeout(limits.t3ReadMs),
        });
      } catch {
        // No answer: T3 is not listening, or it holds the request until its startup is done.
        return { ok: false, error: "starting" };
      }
      if (response.status === 401) {
        token = null;
        continue;
      }
      // What T3 answers for the first seconds after it starts to listen.
      if (response.status === 503) return { ok: false, error: "starting" };
      const projects = response.ok ? t3Projects(await response.json().catch(() => null)) : null;
      if (projects === null) return { ok: false, error: "unavailable" };
      lastGood = projects;
      return { ok: true, projects };
    }
    return { ok: false, error: "unavailable" };
  }

  /** T3's project list: {ok: true, projects}, or {ok: false, error: "starting" | "unavailable"}. */
  function projects() {
    reading ??= read().finally(() => {
      reading = null;
    });
    return reading;
  }

  return {
    projects,

    /**
     * The same, but it answers within stateWaitMs. A read gives up on T3 by itself before that, so
     * only a new token can take longer. The read then goes on in the background for the next caller.
     */
    projectsSoon() {
      let timer;
      const late = new Promise((resolve) => {
        timer = setTimeout(() => resolve({ ok: false, error: "starting" }), limits.stateWaitMs);
      });
      return Promise.race([projects(), late]).finally(() => clearTimeout(timer));
    },

    /** The list from the last read that worked. */
    lastGood: () => lastGood,

    /**
     * "project add <path>", with no --title: T3 then uses the folder's name. The caller reads the
     * project list to see whether it worked, never this command's text.
     */
    async addProject(path) {
      await cli(["project", "add", path]);
    },

    /** A one-time pairing token: {token, expiresAt}. Throws a fixed text when T3 gave none. */
    async createPairing(label) {
      const created = await cli([
        "auth",
        "pairing",
        "create",
        "--json",
        "--ttl",
        PAIRING_TTL,
        "--label",
        label,
      ]);
      const pairing = created.code === 0 ? t3Pairing(created.stdout) : null;
      if (pairing === null) throw new Error("t3 auth pairing create failed");
      return pairing;
    },

    /** T3's id for this server. Its file first: that works while T3 is stopped too. */
    async environmentId() {
      try {
        const file = join(config.t3Home, "userdata", "environment-id");
        const id = environmentIdFrom(await readFile(file, "utf8"));
        if (id !== null) return id;
      } catch {
        // No file yet: ask the server.
      }
      try {
        const response = await fetch(`${config.t3Url}/.well-known/t3/environment`, {
          signal: AbortSignal.timeout(limits.t3ReadMs),
        });
        return response.ok ? environmentIdFrom((await response.json())?.environmentId) : null;
      } catch {
        return null;
      }
    },

    /** True when the T3 server answers. */
    async answers() {
      try {
        const response = await fetch(`${config.t3Url}/.well-known/t3/environment`, {
          signal: AbortSignal.timeout(2000),
        });
        return response.ok;
      } catch {
        return false;
      }
    },
  };
}
