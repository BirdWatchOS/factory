// The web app server's side of a machine's Redis keys (docs/design/17-harness-machines.md, Redis
// protocol): run and stop orders, launch reports, the supervisor's heartbeat, the stop fence, the
// sign-in and the subscription login status. The server signs what it writes with the machine's req
// key and drops anything the supervisor wrote whose rep signature fails. Key names and the Lua
// scripts come from the harness provider, which the supervisor shares. One key is the server's
// own and the supervisor never reads it: the machine provider's operation that bring-up follows
// (pendingOpKey).
import {
  CLAUDE_AGENT_SDK_VERSION,
  RUNNER_ENTRY,
  RUNNER_FILES,
  RUNNER_VERSION,
  type TurnBoard,
} from "@birdwatch/factory-harness-provider";
import {
  type LaunchReport,
  type LoginStatus,
  MACHINE_BEAT_TTL_SECONDS,
  ORDER_SCRIPT,
  QUIET_SINCE_TTL_SECONDS,
  RELEASE_FENCE_SCRIPT,
  RUNNER_FILES_TTL_SECONDS,
  type RunOrder,
  SIGN_IN_CODE_TTL_SECONDS,
  SIGN_IN_TTL_SECONDS,
  STOPPING_TTL_SECONDS,
  STOP_SCRIPT,
  type SignInCode,
  type SignInRequest,
  type SignInState,
  type StopOrder,
  type SupervisorBeat,
  machineKeys,
  openEnvelope,
  parseLaunchReport,
  parseLoginStatus,
  parseMachineOrder,
  parseSignInCode,
  parseSignInRequest,
  parseSignInState,
  parseSupervisorBeat,
  runOrderKey,
  runnerFilesKey,
  sealSecret,
  signEnvelope,
  signInCodeValue,
  stopOrderKey,
} from "@birdwatch/factory-harness-provider/machine";

import { redisClient } from "../redis";
import type { MachineRecord } from "./provider";
import { keysFor } from "./secrets";

/** What these helpers need of a machine: its ID and its secret version. */
export type MachineKeyRef = Pick<MachineRecord, "machineId" | "secretVersion">;

/**
 * How old a signed heartbeat may be and still count as fresh. Its key lives
 * MACHINE_BEAT_TTL_SECONDS; the signed time also keeps an old beat written again from counting.
 */
export const BEAT_FRESH_MS = 2 * MACHINE_BEAT_TTL_SECONDS * 1_000;

/** The run order's fields the caller gives; the rest are filled in here. */
export type RunOrderFields = Pick<
  RunOrder,
  "sessionId" | "turnId" | "attempt" | "conversationId" | "text" | "model" | "authMethod"
>;

/** Deletes a key when it still holds the given value. Returns 1 or 0. */
const DELETE_IF_SCRIPT = `
if redis.call('GET', KEYS[1]) == ARGV[1] then return redis.call('DEL', KEYS[1]) end
return 0
`;

/**
 * Replaces a key's value ARGV[1] with ARGV[2] for ARGV[3] seconds, or deletes it when ARGV[2] is
 * ''. Does nothing and returns 0 when the key holds something else.
 */
const REPLACE_IF_SCRIPT = `
if redis.call('GET', KEYS[1]) ~= ARGV[1] then return 0 end
if ARGV[2] == '' then redis.call('DEL', KEYS[1]) else redis.call('SET', KEYS[1], ARGV[2], 'EX', ARGV[3]) end
return 1
`;

/**
 * The machine provider's operation that bring-up follows. Signed with the machine's req key like
 * an order, so nothing but the server can plant the error text that Settings shows.
 */
const pendingOpKey = (machineId: string) => `machine:{${machineId}}:op`;
/** How long the server remembers an operation and how it ended. */
export const PENDING_OP_TTL_SECONDS = 3_600;

/**
 * A call to create, start or update a machine that the machine provider accepted: its operation,
 * which bring-up reads again until it is done, and the machine provider's error once it failed.
 */
export interface PendingOp {
  action: "create" | "start" | "set_boot";
  operation: string;
  /** When the call was accepted (ms). */
  at: number;
  /** "<code>: <message>", once the operation failed. */
  error?: string;
}

/** A PendingOp as read, with the stored text a replacement must match. */
export interface StoredOp {
  op: PendingOp;
  raw: string;
}

const PENDING_ACTIONS: readonly string[] = ["create", "start", "set_boot"];

/** A PendingOp's signed payload, checked, or null. */
function parsePendingOp(value: unknown, machineId: string): PendingOp | null {
  if (typeof value !== "object" || value === null) return null;
  const { kind, machineId: id, action, operation, at, error } = value as Record<string, unknown>;
  if (kind !== "op" || id !== machineId || typeof action !== "string") return null;
  if (!PENDING_ACTIONS.includes(action) || typeof operation !== "string") return null;
  if (typeof at !== "number" || (error !== undefined && typeof error !== "string")) return null;
  return {
    action: action as PendingOp["action"],
    operation,
    at,
    ...(error === undefined ? {} : { error }),
  };
}

function signPendingOp(machine: MachineKeyRef, op: PendingOp): string {
  return signEnvelope(keysFor(machine).req, { kind: "op", machineId: machine.machineId, ...op });
}

/** Remembers op as the machine's pending operation, whatever was stored before. */
export async function savePendingOp(machine: MachineKeyRef, op: PendingOp): Promise<void> {
  await redisClient().set(pendingOpKey(machine.machineId), signPendingOp(machine, op), {
    ex: PENDING_OP_TTL_SECONDS,
  });
}

/**
 * Replaces the machine's pending operation with op, or forgets it (null), while the stored one is
 * still `expected`. False when another call changed it meanwhile.
 */
export async function replacePendingOp(
  machine: MachineKeyRef,
  expected: StoredOp,
  op: PendingOp | null,
): Promise<boolean> {
  const result = await redisClient().eval(
    REPLACE_IF_SCRIPT,
    [pendingOpKey(machine.machineId)],
    [expected.raw, op ? signPendingOp(machine, op) : "", String(PENDING_OP_TTL_SECONDS)],
  );
  return Number(result) === 1;
}

/**
 * Puts this build's runner files in Redis for every machine's supervisor, once per runner version:
 * EXISTS first, so the files are not sent again on every chat turn, then SET NX.
 */
export async function ensureRunnerFiles(): Promise<void> {
  const key = runnerFilesKey(RUNNER_VERSION);
  if (Number(await redisClient().exists(key)) > 0) return;
  const bundle = { entry: RUNNER_ENTRY, sdkVersion: CLAUDE_AGENT_SDK_VERSION, files: RUNNER_FILES };
  await redisClient().set(key, JSON.stringify(bundle), { nx: true, ex: RUNNER_FILES_TTL_SECONDS });
}

/**
 * Writes the session's signed run order: this attempt of the chat turn, with this build's runner
 * version. For the API key auth method, apiKey is sealed with the machine's seal key and the
 * orderKey, so only that machine can open it, only for this order. A task run's token is sealed
 * the same way, and its order never has the API key. Returns who holds the stop
 * fence, or null: a holder means the machine is about to stop; the order stays, and the next
 * boot's supervisor finds it.
 */
export async function placeRunOrder(
  machine: MachineKeyRef,
  fields: RunOrderFields,
  apiKey: string | null,
  taskRun: { board: TurnBoard; token: string } | null = null,
): Promise<{ fence: string | null }> {
  const keys = keysFor(machine);
  const orderKey = runOrderKey(fields.turnId, fields.attempt);
  let sealedApiKey: string | undefined;
  if (fields.authMethod === "api_key") {
    // A task run's text steers the agent, so its order never carries the API key (D150).
    if (taskRun) throw new Error("A task run never runs on the API key.");
    if (!apiKey) throw new Error("The API key auth method needs the model provider's API key.");
    sealedApiKey = sealSecret(keys.seal, apiKey, orderKey);
  }
  const order: RunOrder = {
    v: 1,
    kind: "run",
    machineId: machine.machineId,
    kv: machine.secretVersion,
    issuedAt: Date.now(),
    orderKey,
    ...fields,
    runnerVersion: RUNNER_VERSION,
    ...(sealedApiKey === undefined ? {} : { sealedApiKey }),
    ...(taskRun
      ? {
          board: taskRun.board,
          sealedBoardToken: sealSecret(keys.seal, taskRun.token, orderKey),
        }
      : {}),
  };
  // The supervisor's own parser, so an order it would drop is never sent.
  if (!parseMachineOrder(order)) throw new Error("The run order is not valid.");
  return { fence: await writeOrder(machine.machineId, order, signEnvelope(keys.req, order)) };
}

/**
 * Writes the session's signed stop order for this chat turn. The supervisor kills the session's
 * runner only while it still runs this chat turn. Returns the fence holder, or null.
 */
export async function placeStopOrder(
  machine: MachineKeyRef,
  sessionId: string,
  turnId: string,
): Promise<{ fence: string | null }> {
  const keys = keysFor(machine);
  const order: StopOrder = {
    v: 1,
    kind: "stop",
    machineId: machine.machineId,
    kv: machine.secretVersion,
    issuedAt: Date.now(),
    orderKey: stopOrderKey(turnId),
    sessionId,
    turnId,
  };
  if (!parseMachineOrder(order)) throw new Error("The stop order is not valid.");
  return { fence: await writeOrder(machine.machineId, order, signEnvelope(keys.req, order)) };
}

async function writeOrder(
  machineId: string,
  order: RunOrder | StopOrder,
  envelope: string,
): Promise<string | null> {
  const holder = await redisClient().eval(
    ORDER_SCRIPT,
    [
      machineKeys.orders(machineId),
      machineKeys.orderKeys(machineId),
      machineKeys.stopping(machineId),
    ],
    [order.sessionId, envelope, order.orderKey],
  );
  return typeof holder === "string" && holder !== "" ? holder : null;
}

export interface MachineFacts {
  /** The supervisor's heartbeat, when its signature holds. Check freshness with isFreshBeat. */
  beat: SupervisorBeat | null;
  /** Who holds the stop fence (a bootId, "web" or "backstop"), or null. */
  fence: string | null;
  /** The machine provider's operation bring-up follows, when the server's signature holds. */
  pendingOp: StoredOp | null;
  /** The session's launch report, when one was asked for and its signature holds. */
  report: LaunchReport | null;
  /** The orderKey of the session's current order, or null. */
  orderKey: string | null;
}

/**
 * What the server reads about a machine in one round trip: the heartbeat and the fence, and for a
 * session its launch report and current orderKey. The installing report sits under the report-key
 * `<orderKey>:installing`; its signed payload holds the real orderKey, so compare that.
 */
export async function machineFacts(
  machine: MachineKeyRef,
  sessionId?: string,
): Promise<MachineFacts> {
  const id = machine.machineId;
  let pipeline = redisClient()
    .multi()
    .get<string>(machineKeys.beat(id))
    .get<string>(machineKeys.stopping(id))
    .get<string>(pendingOpKey(id));
  if (sessionId) {
    pipeline = pipeline
      .hget<string>(machineKeys.reports(id), sessionId)
      .hget<string>(machineKeys.orderKeys(id), sessionId);
  }
  const [beatRaw, fence, opRaw, reportRaw, orderKey] = (await pipeline.exec()) as (string | null)[];
  const { rep, req } = keysFor(machine);
  const beat = parseSupervisorBeat(openEnvelope(rep, beatRaw ?? null));
  const op = opRaw ? parsePendingOp(openEnvelope(req, opRaw), id) : null;
  return {
    beat: beat && beat.machineId === id ? beat : null,
    fence: fence || null,
    pendingOp: op && opRaw ? { op, raw: opRaw } : null,
    report: reportRaw ? parseLaunchReport(openEnvelope(rep, reportRaw)) : null,
    orderKey: orderKey || null,
  };
}

/** Whether a verified heartbeat is recent enough to say the supervisor is alive. */
export function isFreshBeat(beat: SupervisorBeat | null, now: number): beat is SupervisorBeat {
  return beat !== null && now - beat.at <= BEAT_FRESH_MS && beat.at - now <= BEAT_FRESH_MS;
}

/**
 * Takes the stop fence for holder before the machine is stopped (STOP_SCRIPT). Without force it
 * fails while any order is unhandled or someone else holds the fence; with force it takes it
 * anyway. True when the fence is held for holder; the heartbeat is deleted then.
 */
export async function takeFence(
  machine: MachineKeyRef,
  holder: string,
  force: boolean,
): Promise<boolean> {
  const id = machine.machineId;
  const result = await redisClient().eval(
    STOP_SCRIPT,
    [
      machineKeys.orderKeys(id),
      machineKeys.reportKeys(id),
      machineKeys.stopping(id),
      machineKeys.beat(id),
    ],
    [holder, String(STOPPING_TTL_SECONDS), force ? "1" : "0"],
  );
  return Number(result) === 1;
}

/** Frees the stop fence when holder still holds it. True when it did. */
export async function releaseFence(machine: MachineKeyRef, holder: string): Promise<boolean> {
  const result = await redisClient().eval(
    RELEASE_FENCE_SCRIPT,
    [machineKeys.stopping(machine.machineId)],
    [holder],
  );
  return Number(result) === 1;
}

/** Deletes the stop fence, whoever holds it: before the server starts a stopped machine. */
export async function clearFence(machine: MachineKeyRef): Promise<void> {
  await redisClient().del(machineKeys.stopping(machine.machineId));
}

/**
 * Asks the supervisor to start the harness's own sign-in (a subscription login) with this build's
 * runner version. A newer request replaces an older one; a code left from an earlier one is
 * deleted.
 */
export async function startSignIn(machine: MachineKeyRef, loginId: string): Promise<void> {
  const request: SignInRequest = {
    v: 1,
    machineId: machine.machineId,
    kv: machine.secretVersion,
    issuedAt: Date.now(),
    loginId,
    harness: "claude-code",
    runnerVersion: RUNNER_VERSION,
  };
  if (!parseSignInRequest(request)) throw new Error("The sign-in request is not valid.");
  const envelope = signEnvelope(keysFor(machine).req, request);
  await redisClient()
    .multi()
    .set(machineKeys.signIn(machine.machineId), envelope, { ex: SIGN_IN_TTL_SECONDS })
    .del(machineKeys.signInCode(machine.machineId))
    .exec();
}

/** The loginId of the current sign-in request, or null when there is none (it was cancelled or ran out of time). */
export async function currentSignInId(machine: MachineKeyRef): Promise<string | null> {
  return (await currentSignIn(machine))?.request.loginId ?? null;
}

/** The current sign-in request, when the server's own signature holds, or null. */
async function currentSignIn(
  machine: MachineKeyRef,
): Promise<{ request: SignInRequest; raw: string } | null> {
  const raw = await redisClient().get<string>(machineKeys.signIn(machine.machineId));
  if (!raw) return null;
  const request = parseSignInRequest(openEnvelope(keysFor(machine).req, raw));
  return request && request.machineId === machine.machineId ? { request, raw } : null;
}

/** The supervisor's state of this sign-in, when its signature holds and it is this loginId's. */
export async function signInState(
  machine: MachineKeyRef,
  loginId: string,
): Promise<SignInState | null> {
  const raw = await redisClient().get<string>(machineKeys.signInState(machine.machineId));
  if (!raw) return null;
  const state = parseSignInState(openEnvelope(keysFor(machine).rep, raw));
  return state && state.loginId === loginId ? state : null;
}

/**
 * Hands the code a person pasted to the supervisor for 120 seconds, signed with the machine's req
 * key: the supervisor drops a code without the server's signature. Its next poll takes it and
 * deletes it. False, and nothing written, when loginId is not the current sign-in request. The
 * code is never logged or kept anywhere else.
 */
export async function putSignInCode(
  machine: MachineKeyRef,
  loginId: string,
  code: string,
): Promise<boolean> {
  const current = await currentSignIn(machine);
  if (current?.request.loginId !== loginId) return false;
  const message: SignInCode = {
    v: 1,
    machineId: machine.machineId,
    kv: machine.secretVersion,
    issuedAt: Date.now(),
    loginId,
    code,
  };
  // The supervisor's own parser, so a code it would drop is never sent. The error leaves out the
  // code, which is a credential.
  if (!parseSignInCode(message)) throw new Error("The sign-in code is not valid.");
  const envelope = signEnvelope(keysFor(machine).req, message);
  await redisClient().set(
    machineKeys.signInCode(machine.machineId),
    signInCodeValue(loginId, envelope),
    { ex: SIGN_IN_CODE_TTL_SECONDS },
  );
  return true;
}

/**
 * Cancels a sign-in: deletes the request (the supervisor then kills the harness's sign-in) and any
 * code, when the request is still this loginId's.
 */
export async function cancelSignIn(machine: MachineKeyRef, loginId: string): Promise<void> {
  const current = await currentSignIn(machine);
  if (current?.request.loginId !== loginId) return;
  const id = machine.machineId;
  const deleted = await redisClient().eval(
    DELETE_IF_SCRIPT,
    [machineKeys.signIn(id)],
    [current.raw],
  );
  if (Number(deleted) === 1) await redisClient().del(machineKeys.signInCode(id));
}

/** The machine's subscription login status for each harness, when the signature holds. */
export async function readLogins(
  machine: MachineKeyRef,
): Promise<{ "claude-code": LoginStatus | null }> {
  const raw = await redisClient().hget<string>(
    machineKeys.logins(machine.machineId),
    "claude-code",
  );
  const status = raw ? parseLoginStatus(openEnvelope(keysFor(machine).rep, raw)) : null;
  return { "claude-code": status };
}

/** Deletes every Redis key of a machine, after the machine itself was deleted. */
export async function deleteMachineKeys(machine: Pick<MachineRecord, "machineId">): Promise<void> {
  const id = machine.machineId;
  await redisClient().del(...Object.values(machineKeys).map((key) => key(id)), pendingOpKey(id));
}

/**
 * The backstop job's note of when it first saw the machine running without a fresh heartbeat: set
 * once (NX), then read. Returns that time (ms).
 */
export async function markQuietSince(
  machine: Pick<MachineRecord, "machineId">,
  now: number,
): Promise<number> {
  const key = machineKeys.quietSince(machine.machineId);
  const [, value] = (await redisClient()
    .multi()
    .set(key, String(now), { nx: true, ex: QUIET_SINCE_TTL_SECONDS })
    .get<string>(key)
    .exec()) as [unknown, string | null];
  const since = Number(value);
  return Number.isSafeInteger(since) && since > 0 ? since : now;
}

/** Forgets the backstop job's quiet note: the supervisor beats again, or the machine is off. */
export async function clearQuietSince(machine: Pick<MachineRecord, "machineId">): Promise<void> {
  await redisClient().del(machineKeys.quietSince(machine.machineId));
}
