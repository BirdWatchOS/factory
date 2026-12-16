/**
 * The supervisor: the always-running program on a machine (D137). systemd runs it as root
 * (factory-supervisor.service) from the folder the startup script writes:
 *
 *   /opt/factory/node/bin/node /opt/factory/supervisor/current/supervisor/main.ts
 *
 * It reads /etc/factory/bootstrap.json, then polls Redis (createSupervisor in loop.ts). It takes
 * requests only through Redis: the machine has no inbound port for it. SIGTERM stops the loop and
 * leaves the runner units running; the next supervisor adopts them.
 *
 * Node runs this TypeScript as is by stripping types: only node: built-ins and relative imports.
 * Its version is the name of the folder above supervisor/ (SUPERVISOR_VERSION).
 */
import { execFile, spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import {
  chmod,
  mkdir,
  readFile,
  readdir,
  realpath,
  rename,
  rm,
  stat,
  writeFile,
} from "node:fs/promises";
import { basename, join } from "node:path";
import { claudeCodeLogin } from "../claude-code/login.ts";
import { machineKeyset } from "../machine/envelope.ts";
import { createRedis } from "../runner/redis.ts";
import { BOOTSTRAP_PATH, ConfigError, parseBootstrap } from "./config.ts";
import { createSupervisor } from "./loop.ts";
import type { Clock, SpawnAs } from "./signin.ts";
import type { SupervisorFs } from "./state.ts";
import type { Exec } from "./units.ts";

const OUTPUT_MAX = 16 * 1024 * 1024;
const VERSION_LABEL = /^[A-Za-z0-9._-]{1,64}$/;

/** IDs and kinds only. journald adds the time. */
function log(line: string): void {
  process.stderr.write(`factory-supervisor: ${line}\n`);
}

const exec: Exec = (file, args, options = {}) =>
  new Promise((resolve) => {
    execFile(
      file,
      [...args],
      {
        encoding: "utf8",
        maxBuffer: OUTPUT_MAX,
        killSignal: "SIGKILL",
        ...(options.cwd ? { cwd: options.cwd } : {}),
        ...(options.env ? { env: options.env } : {}),
        ...(options.uid !== undefined ? { uid: options.uid } : {}),
        ...(options.gid !== undefined ? { gid: options.gid } : {}),
        ...(options.timeoutMs ? { timeout: options.timeoutMs } : {}),
      },
      (error, stdout, stderr) => {
        const code = error ? (typeof error.code === "number" ? error.code : -1) : 0;
        resolve({ code, stdout, stderr });
      },
    );
  });

const spawnAs: SpawnAs = (file, args, options) => {
  const child = spawn(file, [...args], { ...options, stdio: ["pipe", "pipe", "ignore"] });
  // Writing after the program ended must not end the supervisor.
  child.stdin.on("error", () => undefined);
  child.stdout.setEncoding("utf8");
  return {
    onStdout: (listener) => void child.stdout.on("data", (text: string) => listener(text)),
    onExit: (listener) => void child.on("exit", (code) => listener(code)),
    onError: (listener) => void child.on("error", (error) => listener(error)),
    write: (text) => void child.stdin.write(text),
    kill: () => void child.kill("SIGKILL"),
  };
};

const fs: SupervisorFs = {
  readFile: (path) => readFile(path, "utf8"),
  async writeFile(path, data, mode) {
    const temporary = `${path}.tmp-${process.pid}`;
    await writeFile(temporary, data, { mode });
    await chmod(temporary, mode);
    await rename(temporary, path);
  },
  async mkdir(path, mode) {
    await mkdir(path, { recursive: true, mode });
  },
  rename: (from, to) => rename(from, to),
  rm: (path) => rm(path, { recursive: true, force: true }),
  async readdir(path) {
    try {
      return await readdir(path);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return [];
      throw error;
    }
  },
  async mtimeMs(path) {
    try {
      return (await stat(path)).mtimeMs;
    } catch {
      return null;
    }
  },
};

const clock: Clock = {
  now: () => Date.now(),
  setTimeout: (fn, ms) => setTimeout(fn, ms),
  clearTimeout: (handle) => clearTimeout(handle as ReturnType<typeof setTimeout>),
};

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

async function agentIds(): Promise<{ uid: number; gid: number } | null> {
  const [uid, gid] = await Promise.all([exec("id", ["-u", "agent"]), exec("id", ["-g", "agent"])]);
  const parse = (text: string) => (/^\d+$/.test(text.trim()) ? Number(text.trim()) : null);
  const ids = { uid: parse(uid.stdout), gid: parse(gid.stdout) };
  if (uid.code !== 0 || gid.code !== 0 || !ids.uid || !ids.gid) return null;
  return { uid: ids.uid, gid: ids.gid };
}

/** The name of the folder that holds supervisor/: /opt/factory/supervisor/<version>/. */
async function ownVersion(): Promise<string> {
  try {
    const name = basename(await realpath(join(import.meta.dirname, "..")));
    return VERSION_LABEL.test(name) ? name : "unknown";
  } catch {
    return "unknown";
  }
}

async function main(): Promise<number> {
  let config;
  try {
    config = parseBootstrap(await readFile(BOOTSTRAP_PATH, "utf8"));
  } catch (error) {
    log(error instanceof ConfigError ? error.message : `${BOOTSTRAP_PATH} could not be read.`);
    // systemd starts it again; waiting keeps the journal from filling up.
    await sleep(30_000);
    return 1;
  }
  const agent = await agentIds();
  if (!agent) {
    log("The Linux user agent does not exist, or is root.");
    await sleep(30_000);
    return 1;
  }

  const supervisor = createSupervisor({
    config,
    keys: machineKeyset(config.machineSecret),
    redis: createRedis({ url: config.redisUrl, token: config.redisToken }),
    exec,
    fs,
    spawn: spawnAs,
    clock,
    sleep,
    randomUUID,
    log,
    agent,
    arch: process.arch,
    pid: process.pid,
    supervisorVersion: await ownVersion(),
    login: claudeCodeLogin,
  });
  const quit = (signal: string) => {
    log(`${signal}: stopping the loop; runner units keep running`);
    supervisor.stop();
  };
  process.once("SIGTERM", () => quit("SIGTERM"));
  process.once("SIGINT", () => quit("SIGINT"));
  log(`machine ${config.machineId}: supervisor starting`);
  await supervisor.run();
  return 0;
}

process.exit(await main());
