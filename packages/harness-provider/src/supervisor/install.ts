/**
 * Installs runner versions on the machine. The chat turn's workflow run puts each version's files
 * in Redis (runner:files:<version>); the version comes in a signed order, and the files are
 * checked against it before anything is written. Each version gets its own root-owned folder,
 * /opt/factory/runners/<version>, which agent can read but not change. VERSION is written last and
 * the folder is renamed into place, so a half-done install is never used.
 */
import { filesVersion } from "../generic/files-version.ts";
import { runnerFilesKey } from "../machine/keys.ts";
import type { RedisClient } from "../runner/redis.ts";
import type { SupervisorFs } from "./state.ts";
import type { Exec } from "./units.ts";

export const RUNNERS_DIR = "/opt/factory/runners";
export const NPM_BIN = "/opt/factory/node/bin/npm";
export const NPM_CACHE = "/var/cache/factory-npm";
const SDK_PACKAGE = "@anthropic-ai/claude-agent-sdk";
const ENTRY = "runner/main.ts";
const VERSION = /^[0-9a-f]{16}$/;
/** A relative .ts path whose parts do not start with a dot. */
const SAFE_PATH = /^[A-Za-z0-9_-][A-Za-z0-9._-]*(\/[A-Za-z0-9_-][A-Za-z0-9._-]*)*\.ts$/;
const FILES_MAX_BYTES = 5_000_000;
const TRIES = 3;
const RETRY_DELAYS_MS = [2_000, 5_000];
const NPM_TIMEOUT_MS = 10 * 60_000;
/** Kept besides the versions a runner unit or a sign-in uses. */
const KEEP_NEWEST = 2;

export function runnerDir(version: string): string {
  return `${RUNNERS_DIR}/${version}`;
}

/** Its message is fixed text: never file contents or command output. */
export class InstallError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "InstallError";
  }
}

export interface InstallDeps {
  redis: RedisClient;
  fs: SupervisorFs;
  exec: Exec;
  /** Names the temporary folder. Default: this process's ID. */
  pid?: number;
  /** Waits between tries. Default: a timer. */
  sleep?(ms: number): Promise<void>;
}

export interface RunnerBundle {
  entry: string;
  sdkVersion: string;
  files: Record<string, string>;
}

/** The JSON in runner:files:<version>, or null when it has another shape. */
export function parseRunnerBundle(raw: unknown): RunnerBundle | null {
  let value: unknown = raw;
  if (typeof raw === "string") {
    try {
      value = JSON.parse(raw);
    } catch {
      return null;
    }
  }
  if (typeof value !== "object" || value === null || Array.isArray(value)) return null;
  const { entry, sdkVersion, files } = value as Record<string, unknown>;
  if (entry !== ENTRY || typeof sdkVersion !== "string" || !/^\d+\.\d+\.\d+$/.test(sdkVersion)) {
    return null;
  }
  if (typeof files !== "object" || files === null || Array.isArray(files)) return null;
  const checked: Record<string, string> = {};
  let bytes = 0;
  for (const [path, content] of Object.entries(files)) {
    if (!SAFE_PATH.test(path) || typeof content !== "string") return null;
    bytes += content.length;
    checked[path] = content;
  }
  if (!(ENTRY in checked) || bytes > FILES_MAX_BYTES) return null;
  return { entry, sdkVersion, files: checked };
}

export async function isInstalled(fs: SupervisorFs, version: string): Promise<boolean> {
  try {
    return (await fs.readFile(`${runnerDir(version)}/VERSION`)).trim() === version;
  } catch {
    return false;
  }
}

/**
 * Makes sure the version is installed, with up to 3 tries. Resolves "present" when it already
 * was. Throws InstallError when it cannot be installed.
 */
export async function ensureRunnerVersion(
  deps: InstallDeps & { version: string },
): Promise<"present" | "installed"> {
  const { fs, version } = deps;
  if (!VERSION.test(version)) throw new InstallError("The runner version is not valid.");
  if (await isInstalled(fs, version)) return "present";
  const temporary = `${runnerDir(version)}.tmp-${deps.pid ?? process.pid}`;
  for (let attempt = 1; ; attempt += 1) {
    try {
      await installOnce(deps, temporary);
      return "installed";
    } catch (error) {
      await fs.rm(temporary).catch(() => undefined);
      const delay = RETRY_DELAYS_MS[attempt - 1];
      if (attempt >= TRIES || delay === undefined) {
        throw error instanceof InstallError
          ? error
          : new InstallError("The runner files could not be written.");
      }
      await (deps.sleep ?? timer)(delay);
    }
  }
}

async function installOnce(
  deps: InstallDeps & { version: string },
  temporary: string,
): Promise<void> {
  const { redis, fs, exec, version } = deps;
  let raw: unknown;
  try {
    raw = await redis.command(["GET", runnerFilesKey(version)]);
  } catch {
    throw new InstallError("Redis did not answer with the runner files.");
  }
  if (raw === null || raw === undefined)
    throw new InstallError("The runner files are not in Redis.");
  const bundle = parseRunnerBundle(raw);
  if (!bundle) throw new InstallError("The runner files in Redis have another shape.");
  if (filesVersion(bundle.files, bundle.sdkVersion) !== version) {
    throw new InstallError("The runner files do not match their version.");
  }

  await fs.rm(temporary);
  await fs.mkdir(temporary, 0o755);
  for (const [path, content] of Object.entries(bundle.files)) {
    const slash = path.lastIndexOf("/");
    if (slash > 0) await fs.mkdir(`${temporary}/${path.slice(0, slash)}`, 0o755);
    await fs.writeFile(`${temporary}/${path}`, content, 0o644);
  }
  const manifest = {
    private: true,
    type: "module",
    dependencies: { [SDK_PACKAGE]: bundle.sdkVersion },
  };
  await fs.writeFile(`${temporary}/package.json`, `${JSON.stringify(manifest, null, 2)}\n`, 0o644);
  const npm = await exec(NPM_BIN, ["install", "--omit=dev", "--no-audit", "--no-fund"], {
    cwd: temporary,
    env: {
      PATH: "/opt/factory/node/bin:/usr/local/bin:/usr/bin:/bin",
      HOME: "/root",
      npm_config_cache: NPM_CACHE,
    },
    timeoutMs: NPM_TIMEOUT_MS,
  });
  if (npm.code !== 0) throw new InstallError(`npm install exited with ${npm.code}.`);
  await fs.writeFile(`${temporary}/VERSION`, `${version}\n`, 0o644);
  await fs.rm(runnerDir(version));
  await fs.rename(temporary, runnerDir(version));
}

function timer(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Deletes runner versions other than the KEEP_NEWEST newest (by when they were installed) and
 * those in keep, and any temporary folder. Call it only while no install runs.
 */
export async function pruneRunnerVersions(
  fs: SupervisorFs,
  keep: ReadonlySet<string>,
): Promise<string[]> {
  const installed: { version: string; at: number }[] = [];
  const removed: string[] = [];
  for (const name of await fs.readdir(RUNNERS_DIR)) {
    const at = VERSION.test(name) ? await fs.mtimeMs(`${runnerDir(name)}/VERSION`) : null;
    if (at !== null && (await isInstalled(fs, name))) {
      installed.push({ version: name, at });
    } else {
      await fs.rm(`${RUNNERS_DIR}/${name}`);
      removed.push(name);
    }
  }
  installed.sort((a, b) => b.at - a.at);
  for (const [index, { version }] of installed.entries()) {
    if (index < KEEP_NEWEST || keep.has(version)) continue;
    await fs.rm(runnerDir(version));
    removed.push(version);
  }
  return removed;
}

/** The most recently installed version, or null when none is. */
export async function newestRunnerVersion(fs: SupervisorFs): Promise<string | null> {
  let newest: { version: string; at: number } | null = null;
  for (const name of await fs.readdir(RUNNERS_DIR)) {
    if (!VERSION.test(name) || !(await isInstalled(fs, name))) continue;
    const at = (await fs.mtimeMs(`${runnerDir(name)}/VERSION`)) ?? 0;
    if (!newest || at > newest.at) newest = { version: name, at };
  }
  return newest?.version ?? null;
}

export interface Installer {
  /** Installs the version when it is missing. Installs run one at a time. */
  ensure(version: string): Promise<"present" | "installed">;
  newest(): Promise<string | null>;
  isInstalled(version: string): Promise<boolean>;
}

/** keep() names the versions in use (runner units, a sign-in), which pruning leaves alone. */
export function createInstaller(
  deps: InstallDeps & { keep(): ReadonlySet<string>; log(line: string): void },
): Installer {
  let chain: Promise<unknown> = Promise.resolve();
  return {
    ensure(version) {
      const run = async () => {
        const result = await ensureRunnerVersion({ ...deps, version });
        if (result === "installed") {
          deps.log(`installed runner ${version}`);
          const keep = new Set(deps.keep()).add(version);
          const removed = await pruneRunnerVersions(deps.fs, keep).catch(() => []);
          if (removed.length > 0) deps.log(`removed runner folders: ${removed.join(", ")}`);
        }
        return result;
      };
      const next = chain.then(run, run);
      chain = next.catch(() => undefined);
      return next;
    },
    newest: () => newestRunnerVersion(deps.fs),
    isInstalled: (version) => isInstalled(deps.fs, version),
  };
}
