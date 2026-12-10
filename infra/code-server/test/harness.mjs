// The test world: the real helper as a child process on a random local port, the stub tools in
// stubs/, and one small HTTP server that stands in for T3's server and Google's metadata server.
// Starting the helper here is a test, not a dev server: every test stops what it started.
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import {
  chmodSync,
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { readJson, writeJson } from "./stubs/files.mjs";

const HERE = import.meta.dirname;
const HELPER = join(HERE, "..", "pair-helper.mjs");

export const SECRET = "stub-helper-secret-93b1";
export const ENVIRONMENT_ID = "7d488042-6583-4960-8e9c-6bf76cd5135f";

// No trust in an old status answer: a test changes a stub and looks at once. The helper's other
// waits stay long, because starting a stub can take seconds on a busy machine. A test that wants
// a wait to run out makes that one short itself.
const TEST_LIMITS = {
  statusFreshMs: 0,
  stateWaitMs: 10_000,
  t3ReadMs: 5000,
  addRetryMs: 20,
  startAgainMs: 20,
  killGraceMs: 500,
};

const sleep = (ms) =>
  new Promise((resolve) => {
    setTimeout(resolve, ms);
  });

function alive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

/**
 * Starts a world for one test and stops it when the test ends. Options: limits (replace the
 * helper's waits), scenario (what the stub tools do), t3 (the stub T3's first state), and
 * start: false to start the helper later with world.startHelper().
 */
export async function startWorld(t, options = {}) {
  const base = mkdtempSync(join(tmpdir(), "factory-helper-"));
  const home = join(base, "home");
  const t3Home = join(home, ".t3");
  const stub = join(home, ".stub");
  const bin = join(base, "bin");
  mkdirSync(stub, { recursive: true });
  mkdirSync(join(t3Home, "userdata"), { recursive: true });
  mkdirSync(join(home, "projects"));
  // A copy, made runnable here: the tests do not depend on file modes in the checkout.
  cpSync(join(HERE, "stubs"), bin, { recursive: true });
  for (const name of readdirSync(bin)) chmodSync(join(bin, name), 0o755);
  writeFileSync(join(t3Home, "userdata", "environment-id"), `${ENVIRONMENT_ID}\n`);
  writeFileSync(join(base, "source.json"), JSON.stringify({ ref: "main", commit: "abc123" }));

  const world = {
    base,
    home,
    t3Home,
    projectsDir: join(home, "projects"),
    stateFile: join(home, ".factory", "state.json"),
    readyFile: join(base, "ready"),
    url: "",
    /**
     * "up", "down" (connections are cut), "starting" (503, as in T3's first seconds), "hold" (no
     * answer) or "broken" (500).
     */
    t3Mode: "up",
    /** The hex SHA-256 the metadata server gives; null: it has none. */
    secretHash: createHash("sha256").update(SECRET).digest("hex"),
    /** Every request T3's stand-in got, as "METHOD path". */
    t3Requests: [],
    helper: null,
    output: "",

    t3State: () => readJson(join(t3Home, "stub.json")),
    setT3(change) {
      writeJson(join(t3Home, "stub.json"), { ...world.t3State(), ...change });
    },
    /** A project as T3 lists it. T3 names no repo for a folder that is not there. */
    t3Project(path, more = {}) {
      const [owner, name] = path.split("/").slice(-2);
      return {
        id: `project-${path}`,
        title: name,
        workspaceRoot: path,
        repositoryIdentity: existsSync(path)
          ? { provider: "github", owner, name, displayName: `${owner}/${name}` }
          : null,
        archivedAt: null,
        createdAt: "2026-12-10T07:29:21.425Z",
        updatedAt: "2026-12-10T07:29:21.425Z",
        deletedAt: null,
        ...more,
      };
    },

    setScenario(change) {
      writeJson(join(stub, "scenario.json"), change);
    },
    /** Per tool: true or false, or for gh the accounts it holds (stubs/gh.mjs). */
    setSignedIn(change) {
      for (const [tool, value] of Object.entries(change)) {
        writeJson(join(stub, `signed-in-${tool}.json`), value);
      }
    },
    signedIn: (tool) => readJson(join(stub, `signed-in-${tool}.json`), false),
    /** Makes $HOME/.stub/<name>: "finish-gh" ends gh's sign-in as the person would. */
    touch(name) {
      writeFileSync(join(stub, name), "");
    },
    untouch(name) {
      rmSync(join(stub, name));
    },
    /** Whether a stub, or the test, made $HOME/.stub/<name>. */
    touched: (name) => existsSync(join(stub, name)),
    /** What the stub tools were run with: [{tool, args, env, pid}], oldest first. */
    calls(tool) {
      const file = join(stub, "calls.log");
      if (!existsSync(file)) return [];
      const all = readFileSync(file, "utf8")
        .split("\n")
        .filter((line) => line !== "")
        .map((line) => JSON.parse(line));
      return tool === undefined ? all : all.filter((call) => call.tool === tool);
    },
    /** Every stub tool that is still running. */
    alive: () => world.calls().filter((call) => alive(call.pid)),
    /**
     * The sign-ins and clones that are still running, and what they left behind. The helper's short
     * commands (a status, a token for T3's list) come and go at any time, so they do not count.
     */
    running: () =>
      world
        .alive()
        .filter(
          (call) => call.tool === "leftover" || /\blogin -|^clone /.test(call.args.join(" ")),
        ),
    gitConfig: () => readJson(join(stub, "gitconfig.json"), {}),
    setGitConfig: (config) => writeJson(join(stub, "gitconfig.json"), config),

    /** The helper's log so far, as lines. */
    logs: () => world.output.split("\n").filter((line) => line !== ""),

    async call(method, path, { body, secret = SECRET, headers = {} } = {}) {
      const response = await fetch(`${world.url}${path}`, {
        method,
        headers: {
          ...(secret === null ? {} : { authorization: `Bearer ${secret}` }),
          ...(body === undefined ? {} : { "content-type": "application/json" }),
          ...headers,
        },
        body: body === undefined || typeof body === "string" ? body : JSON.stringify(body),
        // A stub ends by itself after 60 s. An answer that only came because of that is no answer.
        signal: AbortSignal.timeout(30_000),
      });
      const text = await response.text();
      let json;
      try {
        json = JSON.parse(text);
      } catch {
        json = undefined;
      }
      return { status: response.status, json, text };
    },
    get: (path, more) => world.call("GET", path, more),
    post: (path, body = {}, more = {}) => world.call("POST", path, { body, ...more }),
    state: async () => (await world.get("/__factory/state")).json,

    /** Asks again and again until check() gives something, and returns it. */
    async until(check, what = "the wait", ms = 30_000) {
      const end = Date.now() + ms;
      for (;;) {
        const result = await check();
        if (result) return result;
        if (Date.now() > end) throw new Error(`${what} did not happen in ${ms} ms`);
        await sleep(20);
      }
    },

    async startHelper() {
      const child = spawn(process.execPath, [HELPER], {
        env: {
          PATH: process.env.PATH,
          T3CODE_HOME: t3Home,
          T3CODE_TELEMETRY_ENABLED: "false",
          DO_NOT_TRACK: "1",
          FACTORY_HELPER_PORT: "0",
          FACTORY_HELPER_HOME: home,
          FACTORY_HELPER_T3_URL: world.origin,
          FACTORY_HELPER_T3_ENTRY: join(bin, "t3.mjs"),
          FACTORY_HELPER_SOURCE_FILE: join(base, "source.json"),
          FACTORY_HELPER_READY_FILE: world.readyFile,
          FACTORY_HELPER_SECRET_HASH_URL: `${world.origin}/secret-hash`,
          FACTORY_HELPER_GH: join(bin, "gh.mjs"),
          FACTORY_HELPER_GIT: join(bin, "git.mjs"),
          FACTORY_HELPER_CODEX: join(bin, "codex.mjs"),
          FACTORY_HELPER_CLAUDE: join(bin, "claude.mjs"),
          FACTORY_HELPER_LIMITS: JSON.stringify({ ...TEST_LIMITS, ...options.limits }),
          // The tools get an environment made from nothing: this must not reach them.
          FACTORY_TEST_LEAK: "the-helpers-own-environment",
        },
        stdio: ["ignore", "pipe", "pipe"],
      });
      world.helper = child;
      child.stdout.setEncoding("utf8");
      child.stderr.setEncoding("utf8");
      // A helper started again logs after the last one: only its own lines name its port.
      const from = world.output.length;
      const listening = new Promise((resolve, reject) => {
        const onText = (text) => {
          world.output += text;
          const mine = world.output.slice(from);
          const port = /factory helper on http:\/\/127\.0\.0\.1:(\d+)/.exec(mine)?.[1];
          if (port !== undefined) resolve(port);
        };
        child.stdout.on("data", onText);
        child.stderr.on("data", onText);
        child.once("exit", () => reject(new Error(`the helper ended:\n${world.output}`)));
      });
      world.url = `http://127.0.0.1:${await listening}`;
      // The helper starts by asking every tool for its status, and T3 for a token. Those commands
      // read and write the files a test sets up, so a test goes on once they are done.
      await world.state();
    },

    /** Ends the helper and waits for it. SIGKILL is a crash: the helper gets no chance to tidy up. */
    async stopHelper(signal = "SIGTERM") {
      const child = world.helper;
      if (child === null || child.exitCode !== null || child.signalCode !== null) return;
      const gone = new Promise((resolve) => {
        child.once("exit", resolve);
      });
      child.kill(signal);
      await gone;
    },

    async close() {
      await world.stopHelper();
      for (const call of world.calls()) {
        if (alive(call.pid)) process.kill(call.pid, "SIGKILL");
      }
      server.closeAllConnections();
      await new Promise((resolve) => {
        server.close(resolve);
      });
      rmSync(base, { recursive: true, force: true });
    },
  };

  const server = createServer((req, res) => {
    const json = (status, body) => {
      res.writeHead(status, { "content-type": "application/json" });
      res.end(JSON.stringify(body));
    };
    if (req.url === "/secret-hash") {
      if (req.headers["metadata-flavor"] !== "Google" || world.secretHash === null) {
        res.writeHead(404).end();
        return;
      }
      res.writeHead(200).end(`${world.secretHash}\n`);
      return;
    }
    world.t3Requests.push(`${req.method} ${req.url}`);
    if (world.t3Mode === "down") {
      req.socket.destroy();
    } else if (world.t3Mode === "hold") {
      // No answer: the helper must give up on its own.
    } else if (world.t3Mode === "starting") {
      // code/apps/server/src/httpResponseErrorGuard.ts, rejectRequestsUntilServing.
      json(503, { status: "starting", migration: null });
    } else if (world.t3Mode === "broken") {
      json(500, { _tag: "EnvironmentInternalError" });
    } else if (req.url === "/.well-known/t3/environment") {
      json(200, { environmentId: ENVIRONMENT_ID, label: "stub" });
    } else if (req.url === "/api/projects" && req.method === "GET") {
      const state = world.t3State();
      const token = /^Bearer (.+)$/.exec(req.headers.authorization ?? "")?.[1];
      if (!state.tokens.includes(token)) {
        json(401, { _tag: "EnvironmentAuthInvalidError", code: "auth_invalid" });
        return;
      }
      json(200, { projects: state.projects, updatedAt: "2026-12-10T07:54:30.086Z" });
    } else {
      json(404, {});
    }
  });
  await new Promise((resolve) => {
    server.listen(0, "127.0.0.1", resolve);
  });
  world.origin = `http://127.0.0.1:${server.address().port}`;

  writeJson(join(t3Home, "stub.json"), { projects: [], tokens: [], addFails: 0, ...options.t3 });
  world.setScenario(options.scenario ?? {});
  t.after(() => world.close());
  if (options.start !== false) await world.startHelper();
  return world;
}
