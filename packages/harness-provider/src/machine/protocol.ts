/**
 * The messages between the web app's server and a machine's supervisor, and their strict
 * parsers. Each one travels in a signed envelope (envelope.ts) in the machine's Redis keys
 * (keys.ts). Within MACHINE_PROTOCOL 1, changes may only add optional fields: the parsers keep the
 * fields they know and drop the rest, so a supervisor older than the web app keeps working.
 *
 * This file imports nothing from npm: the supervisor runs it as is with Node's type stripping.
 */
import type { AuthMethod, TurnBoard } from "../generic/types.ts";
import { runOrderKey, stopOrderKey } from "./keys.ts";

export const MACHINE_PROTOCOL = 1;
/**
 * The supervisor drops orders issued longer ago than this. This limit must stay above the time the
 * workflow waits for a runner to start on a machine (MACHINE_START_LIMIT_MS in
 * apps/factory/src/workflows/machine-check.ts, 10 minutes). After that, the workflow ends the
 * chat turn. A shorter life leaves less time to replay a copied order.
 */
export const ORDER_MAX_AGE_MS = 900_000; // 15 min

/** Start the runner for one attempt of a chat turn. Signed with the machine's req key. */
export interface RunOrder {
  v: 1;
  kind: "run";
  machineId: string;
  /** The machine secret's version (machines.secret_version) the order was signed with. */
  kv: number;
  issuedAt: number;
  /** runOrderKey(turnId, attempt): `<turnId>:<attempt>:run`. */
  orderKey: string;
  sessionId: string;
  turnId: string;
  attempt: 1 | 2 | 3;
  conversationId: string;
  text: string;
  /** A model name the harness accepts, or null for the harness's default. */
  model: string | null;
  authMethod: AuthMethod;
  /** The RUNNER_VERSION to run. */
  runnerVersion: string;
  /** The model provider's API key, sealed with the machine's seal key and the orderKey (sealSecret). Only for the API key auth method. */
  sealedApiKey?: string;
  /** A task run's chat turn only (D150): the board its runner reaches (no secret). */
  board?: TurnBoard;
  /** The task run's token, sealed like the API key. Only with board, which never has the API key. */
  sealedBoardToken?: string;
}

/** Stop the session's runner when it still runs this chat turn. Signed with the machine's req key. */
export interface StopOrder {
  v: 1;
  kind: "stop";
  machineId: string;
  kv: number;
  issuedAt: number;
  /** stopOrderKey(turnId): `<turnId>:stop`. */
  orderKey: string;
  sessionId: string;
  turnId: string;
}

export type MachineOrder = RunOrder | StopOrder;

/** What the supervisor did with an order. Signed with the machine's rep key. */
export interface LaunchReport {
  v: 1;
  orderKey: string;
  state: "installing" | "started" | "skipped" | "failed" | "stopped";
  at: number;
  error?: { code: "startup" | "auth"; message: string };
}

/** The supervisor's heartbeat, written on every poll. Signed with the machine's rep key. */
export interface SupervisorBeat {
  v: 1;
  machineId: string;
  at: number;
  /** A new UUID each time the supervisor starts. */
  bootId: string;
  bootedAt: number;
  protocol: 1;
  supervisorVersion: string;
  runners: { sessionId: string; turnId: string; attempt: number; since: number }[];
  /** Since when no runner and no sign-in has run, or null while one does. */
  idleSince: number | null;
  signingIn: boolean;
  /** Whether the firewall guard that keeps runners from the metadata server is in place. */
  guard: boolean;
  /** A short fixed text, never a request body, a code or a token. */
  lastError?: string;
}

/** Start the harness's own sign-in on the machine to make a subscription login. Signed with req. */
export interface SignInRequest {
  v: 1;
  machineId: string;
  kv: number;
  issuedAt: number;
  loginId: string;
  harness: "claude-code";
  /** The runner version whose harness binary runs the sign-in. */
  runnerVersion: string;
}

/**
 * The code a person pasted for a sign-in, handed to the supervisor. Signed with the machine's req
 * key: without the signature, anyone with the main Redis token could finish the owner's sign-in
 * with a code from their own account. The signin-code key holds signInCodeValue(loginId, the
 * signed SignInCode).
 */
export interface SignInCode {
  v: 1;
  machineId: string;
  kv: number;
  issuedAt: number;
  loginId: string;
  /** `<code>#<state>`, as the model provider's sign-in page shows it. */
  code: string;
}

/** How a sign-in is going. Signed with the machine's rep key. */
export interface SignInState {
  v: 1;
  loginId: string;
  state: "starting" | "waiting_for_code" | "checking" | "done" | "failed" | "expired";
  /** The model provider's sign-in page, while the state is waiting_for_code. */
  url?: string;
  message?: string;
  at: number;
}

/** A harness's subscription login on the machine, from its own status command. Signed with rep. */
export interface LoginStatus {
  v: 1;
  harness: "claude-code";
  loggedIn: boolean;
  /** The harness's own word for how it is signed in, such as "claude.ai" or "none". */
  authMethod: string;
  subscriptionType: string | null;
  email: string | null;
  loginExpiresAt: string | null;
  checkedAt: number;
}

/** Lowercase UUIDs only: they name unit files, folders and Redis keys. */
export const LOWER_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
export const RUNNER_VERSION_PATTERN = /^[0-9a-f]{16}$/;
export const MODEL_PATTERN = /^[A-Za-z0-9._\-[\]]{1,64}$/;
/** Only the claude.ai sign-in page is ever passed on to a person. */
export const SIGN_IN_URL_PATTERN = /^https:\/\/claude\.ai\/oauth\/authorize\?\S+$/;
/** A pasted sign-in code: `<code>#<state>`, with no spaces. */
export const SIGN_IN_CODE_PATTERN = /^[^\s#]{1,512}#[^\s#]{1,512}$/;
export const ORDER_TEXT_MAX = 20_000;
export const SHORT_TEXT_MAX = 300;
const SEALED_MAX = 2_048;
const BASE64URL = /^[A-Za-z0-9_-]+$/;
const VERSION_LABEL = /^[A-Za-z0-9._-]{1,64}$/;

const REPORT_STATES = new Set(["installing", "started", "skipped", "failed", "stopped"]);
const SIGN_IN_STATES = new Set([
  "starting",
  "waiting_for_code",
  "checking",
  "done",
  "failed",
  "expired",
]);

export function parseMachineOrder(value: unknown): MachineOrder | null {
  if (!isRecord(value) || value.v !== 1) return null;
  const { machineId, kv, issuedAt, orderKey, sessionId, turnId } = value;
  if (
    !isUuid(machineId) ||
    !isCount(kv) ||
    !isTime(issuedAt) ||
    !isUuid(sessionId) ||
    !isUuid(turnId) ||
    typeof orderKey !== "string"
  ) {
    return null;
  }
  const base = { v: 1 as const, machineId, kv, issuedAt, orderKey, sessionId, turnId };
  if (value.kind === "stop") {
    return orderKey === stopOrderKey(turnId) ? { ...base, kind: "stop" } : null;
  }
  if (value.kind !== "run") return null;
  const { attempt, conversationId, text, model, authMethod, runnerVersion, sealedApiKey } = value;
  const { board, sealedBoardToken } = value;
  if (attempt !== 1 && attempt !== 2 && attempt !== 3) return null;
  if (orderKey !== runOrderKey(turnId, attempt)) return null;
  if (!isUuid(conversationId)) return null;
  if (typeof text !== "string" || text.length > ORDER_TEXT_MAX || text.trim().length === 0) {
    return null;
  }
  if (model !== null && !(typeof model === "string" && MODEL_PATTERN.test(model))) return null;
  if (authMethod !== "api_key" && authMethod !== "subscription") return null;
  if (typeof runnerVersion !== "string" || !RUNNER_VERSION_PATTERN.test(runnerVersion)) return null;
  if (sealedApiKey !== undefined) {
    // A subscription order never carries a key.
    if (authMethod !== "api_key" || !isBase64Url(sealedApiKey, SEALED_MAX)) return null;
  }
  const turnBoard = board === undefined ? undefined : parseOrderBoard(board);
  if (turnBoard === null) return null;
  if ((turnBoard === undefined) !== (sealedBoardToken === undefined)) return null;
  if (turnBoard !== undefined) {
    // A task run's order uses the subscription and never carries the API key.
    if (authMethod !== "subscription" || sealedApiKey !== undefined) return null;
    if (!isBase64Url(sealedBoardToken, SEALED_MAX)) return null;
  }
  return {
    ...base,
    kind: "run",
    attempt,
    conversationId,
    text,
    model,
    authMethod,
    runnerVersion,
    ...(sealedApiKey !== undefined ? { sealedApiKey } : {}),
    ...(turnBoard !== undefined
      ? { board: turnBoard, sealedBoardToken: sealedBoardToken as string }
      : {}),
  };
}

/** Most characters of a task run's rules in an order. */
const BOARD_RULES_MAX = 4000;

/** A run order's board field, or null when it is not one. */
function parseOrderBoard(value: unknown): TurnBoard | null {
  if (!isRecord(value)) return null;
  const { url, profile, rules, runId } = value;
  if (typeof url !== "string" || url.length > 500 || !/^https?:\/\/[^\s]+$/.test(url)) return null;
  if (profile !== "task-run" || !isUuid(runId)) return null;
  if (typeof rules !== "string" || rules.length > BOARD_RULES_MAX) return null;
  return { url, profile, rules, runId };
}

export function parseLaunchReport(value: unknown): LaunchReport | null {
  if (!isRecord(value) || value.v !== 1) return null;
  const { orderKey, state, at, error } = value;
  if (!isOrderKey(orderKey) || typeof state !== "string" || !REPORT_STATES.has(state)) return null;
  if (!isTime(at)) return null;
  const report: LaunchReport = { v: 1, orderKey, state: state as LaunchReport["state"], at };
  if (error === undefined) return report;
  if (!isRecord(error) || (error.code !== "startup" && error.code !== "auth")) return null;
  if (!isShortText(error.message)) return null;
  return { ...report, error: { code: error.code, message: error.message } };
}

export function parseSupervisorBeat(value: unknown): SupervisorBeat | null {
  if (!isRecord(value) || value.v !== 1 || value.protocol !== 1) return null;
  const { machineId, at, bootId, bootedAt, supervisorVersion, runners, idleSince } = value;
  const { signingIn, guard, lastError } = value;
  if (!isUuid(machineId) || !isTime(at) || !isUuid(bootId) || !isTime(bootedAt)) return null;
  if (typeof supervisorVersion !== "string" || !VERSION_LABEL.test(supervisorVersion)) return null;
  if (idleSince !== null && !isTime(idleSince)) return null;
  if (typeof signingIn !== "boolean" || typeof guard !== "boolean") return null;
  if (lastError !== undefined && !isShortText(lastError)) return null;
  if (!Array.isArray(runners)) return null;
  const list: SupervisorBeat["runners"] = [];
  for (const runner of runners as unknown[]) {
    if (!isRecord(runner)) return null;
    const { sessionId, turnId, attempt, since } = runner;
    if (!isUuid(sessionId) || !isUuid(turnId) || !isCount(attempt) || !isTime(since)) return null;
    list.push({ sessionId, turnId, attempt, since });
  }
  return {
    v: 1,
    machineId,
    at,
    bootId,
    bootedAt,
    protocol: 1,
    supervisorVersion,
    runners: list,
    idleSince,
    signingIn,
    guard,
    ...(lastError !== undefined ? { lastError } : {}),
  };
}

export function parseSignInRequest(value: unknown): SignInRequest | null {
  if (!isRecord(value) || value.v !== 1 || value.harness !== "claude-code") return null;
  const { machineId, kv, issuedAt, loginId, runnerVersion } = value;
  if (!isUuid(machineId) || !isCount(kv) || !isTime(issuedAt) || !isUuid(loginId)) return null;
  if (typeof runnerVersion !== "string" || !RUNNER_VERSION_PATTERN.test(runnerVersion)) return null;
  return { v: 1, machineId, kv, issuedAt, loginId, harness: "claude-code", runnerVersion };
}

export function parseSignInCode(value: unknown): SignInCode | null {
  if (!isRecord(value) || value.v !== 1) return null;
  const { machineId, kv, issuedAt, loginId, code } = value;
  if (!isUuid(machineId) || !isCount(kv) || !isTime(issuedAt) || !isUuid(loginId)) return null;
  if (typeof code !== "string" || !SIGN_IN_CODE_PATTERN.test(code)) return null;
  return { v: 1, machineId, kv, issuedAt, loginId, code };
}

export function parseSignInState(value: unknown): SignInState | null {
  if (!isRecord(value) || value.v !== 1) return null;
  const { loginId, state, url, message, at } = value;
  if (!isUuid(loginId) || typeof state !== "string" || !SIGN_IN_STATES.has(state)) return null;
  if (!isTime(at)) return null;
  if (url !== undefined && !(typeof url === "string" && SIGN_IN_URL_PATTERN.test(url))) {
    return null;
  }
  if (message !== undefined && !isShortText(message)) return null;
  return {
    v: 1,
    loginId,
    state: state as SignInState["state"],
    ...(url !== undefined ? { url } : {}),
    ...(message !== undefined ? { message } : {}),
    at,
  };
}

export function parseLoginStatus(value: unknown): LoginStatus | null {
  if (!isRecord(value) || value.v !== 1 || value.harness !== "claude-code") return null;
  const { loggedIn, authMethod, subscriptionType, email, loginExpiresAt, checkedAt } = value;
  if (typeof loggedIn !== "boolean" || !isShortText(authMethod) || !isTime(checkedAt)) return null;
  if (!isShortTextOrNull(subscriptionType) || !isShortTextOrNull(email)) return null;
  if (!isShortTextOrNull(loginExpiresAt)) return null;
  return {
    v: 1,
    harness: "claude-code",
    loggedIn,
    authMethod,
    subscriptionType,
    email,
    loginExpiresAt,
    checkedAt,
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isUuid(value: unknown): value is string {
  return typeof value === "string" && LOWER_UUID.test(value);
}

/** A whole number of 1 or more. */
function isCount(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 1;
}

/** A time in ms since 1970: a whole number of 0 or more. */
function isTime(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}

function isShortText(value: unknown): value is string {
  return typeof value === "string" && value.length <= SHORT_TEXT_MAX;
}

function isShortTextOrNull(value: unknown): value is string | null {
  return value === null || isShortText(value);
}

function isBase64Url(value: unknown, max: number): value is string {
  return typeof value === "string" && value.length <= max && BASE64URL.test(value);
}

/** A run or stop orderKey whose turnId is a lowercase UUID. */
function isOrderKey(value: unknown): value is string {
  if (typeof value !== "string") return false;
  const [turnId, ...rest] = value.split(":");
  if (!isUuid(turnId)) return false;
  if (rest.length === 1) return value === stopOrderKey(turnId);
  if (rest.length !== 2) return false;
  const attempt = Number(rest[0]);
  return (
    (attempt === 1 || attempt === 2 || attempt === 3) && value === runOrderKey(turnId, attempt)
  );
}
