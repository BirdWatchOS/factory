// Reading requests to the machines API (src/routes/api/machines/$.ts) and shaping its answers, kept
// pure for unit tests. Nothing is imported at runtime, so Settings → Machines can use the limits
// and hints too.
import type { SignInState } from "@birdwatch/factory-harness-provider/machine";

import type { CreateMachineBody, MachineView, SignInStateResponse } from "./machine-api-types";
import type { MachineLiveView } from "./machines/live-view";

/** The longest machine name, in characters (the backend's MACHINE_NAME_MAX). */
export const MACHINE_NAME_MAX = 60;
/** The longest part on each side of the # in a sign-in code. */
export const SIGN_IN_CODE_PART_MAX = 512;
/** What a person is told when a pasted sign-in code does not have the right shape. */
export const SIGN_IN_CODE_HINT = "Copy all of the code, including the # in the middle.";
/** What a person is told when a machine name is not valid. */
export const MACHINE_NAME_HINT = `A machine name is 1 to ${MACHINE_NAME_MAX} characters on one line.`;
/** The longest owner principal (user:<handle>) a request may name. */
const OWNER_MAX = 200;

const ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
/** Claude Code's sign-in code: <code>#<state>, no whitespace, SIGN_IN_CODE_PART_MAX at most a side. */
const SIGN_IN_CODE = /^[^\s#]{1,512}#[^\s#]{1,512}$/;
/** Line breaks and other control characters. */
const CONTROL = /[\u0000-\u001f\u007f\u2028\u2029]/;

/** The actions on one machine, each a POST /api/machines/<machineId>/<action>. */
export type MachineAction = "start" | "stop" | "delete" | "rename";

export type MachineRoute =
  | { kind: "list" }
  | { kind: "create" }
  | { kind: MachineAction; machineId: string }
  | { kind: "signInStart"; machineId: string }
  | { kind: "signInState"; machineId: string; loginId: string }
  | { kind: "signInCode"; machineId: string; loginId: string }
  | { kind: "signInCancel"; machineId: string; loginId: string };

const ACTIONS: readonly string[] = ["start", "stop", "delete", "rename"] satisfies MachineAction[];

/**
 * The endpoint a request is for, or null when there is none. Machine IDs and login IDs are
 * lowercase UUIDs.
 *
 * - GET /api/machines: list; POST /api/machines: create.
 * - POST /api/machines/<machineId>/start, stop, delete or rename.
 * - POST /api/machines/<machineId>/sign-in: signInStart.
 * - GET /api/machines/<machineId>/sign-in/<loginId>: signInState.
 * - POST /api/machines/<machineId>/sign-in/<loginId>/code or cancel: signInCode, signInCancel.
 */
export function matchMachineRoute(method: string, pathname: string): MachineRoute | null {
  const parts = pathname.replace(/\/+$/, "").split("/");
  if (parts[0] !== "" || parts[1] !== "api" || parts[2] !== "machines") return null;
  const [machineId, action, loginId, step, ...extra] = parts.slice(3);
  if (machineId === undefined) {
    if (method === "GET") return { kind: "list" };
    return method === "POST" ? { kind: "create" } : null;
  }
  if (!ID.test(machineId) || extra.length > 0) return null;
  if (action === "sign-in") {
    if (loginId === undefined) return method === "POST" ? { kind: "signInStart", machineId } : null;
    if (!ID.test(loginId)) return null;
    if (step === undefined) {
      return method === "GET" ? { kind: "signInState", machineId, loginId } : null;
    }
    if (method !== "POST") return null;
    if (step === "code") return { kind: "signInCode", machineId, loginId };
    if (step === "cancel") return { kind: "signInCancel", machineId, loginId };
    return null;
  }
  if (method !== "POST" || action === undefined || loginId !== undefined) return null;
  return ACTIONS.includes(action) ? { kind: action as MachineAction, machineId } : null;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * The sign-in code of a { code } body, trimmed: <code>#<state> as Claude Code's sign-in shows it.
 * Anything else gets SIGN_IN_CODE_HINT. The code is a credential: never log or echo it.
 */
export function parseSignInCode(
  body: unknown,
): { ok: true; code: string } | { ok: false; message: string } {
  const code = isRecord(body) && typeof body.code === "string" ? body.code.trim() : "";
  return SIGN_IN_CODE.test(code) ? { ok: true, code } : { ok: false, message: SIGN_IN_CODE_HINT };
}

/** The name of a { name } body, trimmed: 1 to MACHINE_NAME_MAX characters on one line, or null. */
export function parseMachineName(body: unknown): string | null {
  if (!isRecord(body) || typeof body.name !== "string") return null;
  const name = body.name.trim();
  if (CONTROL.test(name)) return null;
  const length = Array.from(name).length;
  return length >= 1 && length <= MACHINE_NAME_MAX ? name : null;
}

/**
 * A { name, owner? } body for a new machine, or null. A missing or empty owner means the caller;
 * the backend checks that the owner is an active person.
 */
export function parseNewMachine(body: unknown): CreateMachineBody | null {
  const name = parseMachineName(body);
  if (name === null || !isRecord(body)) return null;
  const { owner } = body;
  if (owner === undefined || owner === null) return { name };
  if (typeof owner !== "string") return null;
  const trimmed = owner.trim();
  if (trimmed === "") return { name };
  return trimmed.length <= OWNER_MAX && !CONTROL.test(trimmed) ? { name, owner: trimmed } : null;
}

/** What a machine's Postgres record gives a MachineView (machines.list and machines.get). */
export type MachineRecordFields = Pick<
  MachineView,
  "machineId" | "name" | "owner" | "ownerName" | "instance" | "zone" | "deletedAt"
>;

/**
 * A machine as Settings shows it. The subscription login goes only to the machine's owner
 * (viewer is the caller's principal), whatever the live view holds.
 */
export function toMachineView(
  record: MachineRecordFields,
  live: MachineLiveView,
  viewer: string,
): MachineView {
  const { supervisor, login } = live;
  return {
    machineId: record.machineId,
    name: record.name,
    owner: record.owner,
    ownerName: record.ownerName,
    instance: record.instance,
    zone: record.zone,
    deletedAt: record.deletedAt,
    power: live.power,
    ...(live.detail ? { detail: live.detail } : {}),
    lastStartAt: live.lastStartAt,
    supervisor: supervisor && {
      version: supervisor.version,
      upToDate: supervisor.upToDate,
      runners: supervisor.runners,
      idleStopAt: supervisor.idleStopAt,
      signingIn: supervisor.signingIn,
      ...(supervisor.lastError ? { lastError: supervisor.lastError } : {}),
    },
    stopping: live.stopping,
    updateWaiting: live.updateWaiting,
    login:
      login && record.owner === viewer
        ? {
            loggedIn: login.loggedIn,
            subscriptionType: login.subscriptionType,
            email: login.email,
            loginExpiresAt: login.loginExpiresAt,
            checkedAt: login.checkedAt,
          }
        : null,
  };
}

/** The live view of a machine whose state could not be read, saying why. */
export function offlineView(detail: string): MachineLiveView {
  return {
    power: "other",
    detail,
    lastStartAt: null,
    supervisor: null,
    stopping: false,
    updateWaiting: false,
    login: null,
  };
}

/** The supervisor's verified sign-in state as the browser gets it; starting until one comes. */
export function toSignInStateResponse(state: SignInState | null): SignInStateResponse {
  if (!state) return { state: "starting" };
  return {
    state: state.state,
    ...(state.url ? { url: state.url } : {}),
    ...(state.message ? { message: state.message } : {}),
  };
}
