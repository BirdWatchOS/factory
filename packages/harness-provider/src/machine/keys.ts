/**
 * The Redis layout of a machine, shared by the web app's server and the machine's supervisor.
 * Every key of a machine shares the hash tag `{<machineId>}`, so the scripts below can touch
 * several of them at once. The chat keys (generic/keys.ts) are unchanged; the runner uses them on
 * every host.
 *
 * - orders: hash, sessionId -> the signed order (run or stop) for that session. One per session:
 *   it says what should run, so a restart or a stopped machine loses nothing.
 * - order-keys: hash, sessionId -> that order's orderKey.
 * - reports: hash, sessionId -> the supervisor's signed launch report.
 * - report-keys: hash, sessionId -> the orderKey that report is about. The supervisor handles a
 *   session when its order-key differs from its report-key.
 * - beat: the supervisor's signed heartbeat, EX MACHINE_BEAT_TTL_SECONDS.
 * - stopping: the idle stop's fence: who is stopping the machine (a bootId, "web" or "backstop").
 *   While anyone holds it, the supervisor leaves run orders for the next boot's supervisor.
 * - quiet-since: when the backstop job first saw the machine without a fresh heartbeat (ms).
 * - logins: hash, harness -> the supervisor's signed subscription login status.
 * - signin, signin-state: the signed sign-in request and the supervisor's signed sign-in state.
 * - signin-code: signInCodeValue(loginId, signed SignInCode), the code a person pasted, signed by
 *   the web app's server. POLL_SCRIPT takes it and deletes it.
 *
 * runner:files:<version> holds the runner files of one version, for every machine.
 *
 * This file imports nothing at runtime: the supervisor runs it as is with Node's type stripping.
 */

export const machineKeys = {
  orders: (machineId: string) => `machine:{${machineId}}:orders`,
  orderKeys: (machineId: string) => `machine:{${machineId}}:order-keys`,
  reports: (machineId: string) => `machine:{${machineId}}:reports`,
  reportKeys: (machineId: string) => `machine:{${machineId}}:report-keys`,
  beat: (machineId: string) => `machine:{${machineId}}:beat`,
  stopping: (machineId: string) => `machine:{${machineId}}:stopping`,
  quietSince: (machineId: string) => `machine:{${machineId}}:quiet-since`,
  logins: (machineId: string) => `machine:{${machineId}}:logins`,
  signIn: (machineId: string) => `machine:{${machineId}}:signin`,
  signInState: (machineId: string) => `machine:{${machineId}}:signin-state`,
  signInCode: (machineId: string) => `machine:{${machineId}}:signin-code`,
};

/** JSON `{entry, sdkVersion, files}` of one runner version, which the supervisor installs. */
export const runnerFilesKey = (runnerVersion: string) => `runner:files:${runnerVersion}`;

/**
 * The value of the signin-code key: `<loginId> <signed SignInCode>`. POLL_SCRIPT matches the
 * loginId and hands the supervisor the signed part.
 */
export const signInCodeValue = (loginId: string, signedCode: string) => `${loginId} ${signedCode}`;

/** The orderKey of a run order: one per attempt of a chat turn. */
export const runOrderKey = (turnId: string, attempt: number) => `${turnId}:${attempt}:run`;

/** The orderKey of a stop order for a chat turn. */
export const stopOrderKey = (turnId: string) => `${turnId}:stop`;

/** Whether an orderKey is a stop order's. */
export const isStopOrderKey = (orderKey: string) => orderKey.endsWith(":stop");

export const MACHINE_BEAT_TTL_SECONDS = 30;
export const STOPPING_TTL_SECONDS = 900;
export const SIGN_IN_TTL_SECONDS = 900;
export const SIGN_IN_CODE_TTL_SECONDS = 120;
export const RUNNER_FILES_TTL_SECONDS = 2_592_000; // 30 days
export const QUIET_SINCE_TTL_SECONDS = 86_400;
/** How often the supervisor runs POLL_SCRIPT. */
export const MACHINE_POLL_MS = 2_000;
/** The supervisor stops the machine this long after its last runner ended (idle stop). */
export const MACHINE_IDLE_STOP_MS = 900_000; // 15 min

/**
 * EVAL ORDER_SCRIPT 3 <orders> <order-keys> <stopping> <sessionId> <signed order> <orderKey>:
 * HSET orders[sessionId] = the order and order-keys[sessionId] = orderKey, then returns who holds
 * the stopping fence, or '' when no one does. A holder means the machine is about to stop: the
 * order stays, and the next boot's supervisor finds it.
 */
export const ORDER_SCRIPT = `
redis.call('HSET', KEYS[1], ARGV[1], ARGV[2])
redis.call('HSET', KEYS[2], ARGV[1], ARGV[3])
local holder = redis.call('GET', KEYS[3])
if holder then return holder end
return ''
`;

/**
 * EVAL REPORT_SCRIPT 2 <reports> <report-keys> <sessionId> <signed report> <orderKey>:
 * HSET reports[sessionId] = the report and report-keys[sessionId] = orderKey. Returns 1.
 */
export const REPORT_SCRIPT = `
redis.call('HSET', KEYS[1], ARGV[1], ARGV[2])
redis.call('HSET', KEYS[2], ARGV[1], ARGV[3])
return 1
`;

/**
 * EVAL FORGET_SCRIPT 4 <orders> <order-keys> <reports> <report-keys> <sessionId> <orderKey>:
 * when order-keys[sessionId] still equals orderKey, HDEL sessionId from all four hashes and
 * returns 1. Returns 0 when a newer order came in meanwhile, which stays.
 */
export const FORGET_SCRIPT = `
if redis.call('HGET', KEYS[2], ARGV[1]) ~= ARGV[2] then return 0 end
for i = 1, 4 do redis.call('HDEL', KEYS[i], ARGV[1]) end
return 1
`;

/**
 * EVAL STOP_SCRIPT 4 <order-keys> <report-keys> <stopping> <beat> <holder> <ttlSeconds> <force>:
 * takes the stopping fence before the machine is stopped. Unless force is '1', returns 0 when any
 * order is unhandled (an order-keys field differs from the same report-keys field), and SETs the
 * fence with NX: when someone else holds it, returns 0. With force '1', it overwrites the fence.
 * Then it DELs the heartbeat and returns 1.
 */
export const STOP_SCRIPT = `
if ARGV[3] ~= '1' then
  local orders = redis.call('HGETALL', KEYS[1])
  for i = 1, #orders, 2 do
    if redis.call('HGET', KEYS[2], orders[i]) ~= orders[i + 1] then return 0 end
  end
  if not redis.call('SET', KEYS[3], ARGV[1], 'NX', 'EX', ARGV[2]) then
    if redis.call('GET', KEYS[3]) ~= ARGV[1] then return 0 end
  end
else
  redis.call('SET', KEYS[3], ARGV[1], 'EX', ARGV[2])
end
redis.call('DEL', KEYS[4])
return 1
`;

/** EVAL RELEASE_FENCE_SCRIPT 1 <stopping> <holder>: DELs the fence when holder still holds it. Returns 1 or 0. */
export const RELEASE_FENCE_SCRIPT = `
if redis.call('GET', KEYS[1]) == ARGV[1] then return redis.call('DEL', KEYS[1]) end
return 0
`;

/**
 * EVAL POLL_SCRIPT 6 <order-keys> <report-keys> <signin> <signin-code> <beat> <stopping>
 * <signed beat> <loginId>: the supervisor's one call per poll. When the signed beat is not '', SETs
 * beat to it with EX MACHINE_BEAT_TTL_SECONDS. When loginId is not '' and signin-code starts with
 * `<loginId> `, DELs signin-code and takes the signed code after the space. Returns
 * [HGETALL order-keys, HGETALL report-keys, GET signin or '', the code or '', GET stopping or '']
 * (read it with pollResultFrom). New elements only ever go at the end.
 */
export const POLL_SCRIPT = `
if ARGV[1] ~= '' then redis.call('SET', KEYS[5], ARGV[1], 'EX', ${MACHINE_BEAT_TTL_SECONDS}) end
local code = ''
if ARGV[2] ~= '' then
  local value = redis.call('GET', KEYS[4])
  local prefix = ARGV[2] .. ' '
  if value and string.sub(value, 1, #prefix) == prefix then
    code = string.sub(value, #prefix + 1)
    redis.call('DEL', KEYS[4])
  end
end
local signin = redis.call('GET', KEYS[3])
if not signin then signin = '' end
local fence = redis.call('GET', KEYS[6])
if not fence then fence = '' end
return { redis.call('HGETALL', KEYS[1]), redis.call('HGETALL', KEYS[2]), signin, code, fence }
`;

export interface PollResult {
  /** sessionId -> orderKey. */
  orderKeys: Record<string, string>;
  /** sessionId -> the orderKey last reported on. */
  reportKeys: Record<string, string>;
  /** The signed sign-in request, or '' when there is none. */
  signIn: string;
  /** The signed code (SignInCode) for the loginId the poll asked about, or ''. Check it before use. */
  code: string;
  /** Who holds the stopping fence (a bootId, "web" or "backstop"), or null when no one does. */
  fence: string | null;
}

/** Reads POLL_SCRIPT's answer, or returns null when it has another shape. */
export function pollResultFrom(reply: unknown): PollResult | null {
  if (!Array.isArray(reply) || reply.length !== 5) return null;
  const [orders, reports, signIn, code, fence] = reply as unknown[];
  const orderKeys = hashFromFlat(orders);
  const reportKeys = hashFromFlat(reports);
  if (
    !orderKeys ||
    !reportKeys ||
    typeof signIn !== "string" ||
    typeof code !== "string" ||
    typeof fence !== "string"
  ) {
    return null;
  }
  return { orderKeys, reportKeys, signIn, code, fence: fence === "" ? null : fence };
}

/** HGETALL's flat [field, value, ...] list as an object, or null when it is not one. */
export function hashFromFlat(list: unknown): Record<string, string> | null {
  if (!Array.isArray(list) || list.length % 2 !== 0) return null;
  const hash: Record<string, string> = {};
  for (let i = 0; i < list.length; i += 2) {
    const field: unknown = list[i];
    const value: unknown = list[i + 1];
    if (typeof field !== "string" || typeof value !== "string") return null;
    hash[field] = value;
  }
  return hash;
}
