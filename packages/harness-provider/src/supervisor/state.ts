/**
 * The supervisor's note of each runner it started, in /run/factory/runners/<sessionId>.json. /run
 * is cleared at boot, as are the units. A restarted supervisor adopts the units that still run
 * from these notes, and they tell which chat turn and attempt a unit runs.
 */

/** The file system calls the supervisor makes, so tests use a fake. Paths are absolute. */
export interface SupervisorFs {
  /** Throws when the file is missing. */
  readFile(path: string): Promise<string>;
  /** Writes the whole file with this mode, through a temporary file and a rename. */
  writeFile(path: string, data: string, mode: number): Promise<void>;
  /** Like mkdir -p. */
  mkdir(path: string, mode: number): Promise<void>;
  rename(from: string, to: string): Promise<void>;
  /** Like rm -rf. */
  rm(path: string): Promise<void>;
  /** The names in a folder, or [] when it is missing. */
  readdir(path: string): Promise<string[]>;
  /** The last change time in ms, or null when the path is missing. */
  mtimeMs(path: string): Promise<number | null>;
}

export const RUNNER_STATE_DIR = "/run/factory/runners";

export interface RunnerState {
  turnId: string;
  attempt: number;
  /** When the supervisor started this runner (ms). */
  since: number;
  orderKey: string;
  authMethod: "api_key" | "subscription";
  /** The runner version the unit runs, so the install keeps it. */
  runnerVersion: string;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export function statePath(sessionId: string): string {
  return `${RUNNER_STATE_DIR}/${sessionId}.json`;
}

export function parseRunnerState(text: string): RunnerState | null {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return null;
  }
  if (typeof value !== "object" || value === null) return null;
  const { turnId, attempt, since, orderKey, authMethod, runnerVersion } = value as Record<
    string,
    unknown
  >;
  if (typeof turnId !== "string" || !UUID.test(turnId)) return null;
  if (typeof attempt !== "number" || !Number.isSafeInteger(attempt) || attempt < 1) return null;
  if (typeof since !== "number" || !Number.isFinite(since)) return null;
  if (typeof orderKey !== "string" || typeof runnerVersion !== "string") return null;
  if (authMethod !== "api_key" && authMethod !== "subscription") return null;
  return { turnId, attempt, since, orderKey, authMethod, runnerVersion };
}

export async function readState(fs: SupervisorFs, sessionId: string): Promise<RunnerState | null> {
  try {
    return parseRunnerState(await fs.readFile(statePath(sessionId)));
  } catch {
    return null;
  }
}

export async function writeState(
  fs: SupervisorFs,
  sessionId: string,
  state: RunnerState,
): Promise<void> {
  await fs.mkdir(RUNNER_STATE_DIR, 0o755);
  await fs.writeFile(statePath(sessionId), JSON.stringify(state), 0o644);
}

export async function removeState(fs: SupervisorFs, sessionId: string): Promise<void> {
  await fs.rm(statePath(sessionId));
}

/** Every readable state file, by session ID. */
export async function readAllStates(fs: SupervisorFs): Promise<Map<string, RunnerState>> {
  const states = new Map<string, RunnerState>();
  for (const name of await fs.readdir(RUNNER_STATE_DIR)) {
    const sessionId = name.endsWith(".json") ? name.slice(0, -5) : "";
    if (!UUID.test(sessionId)) continue;
    const state = await readState(fs, sessionId);
    if (state) states.set(sessionId, state);
  }
  return states;
}
