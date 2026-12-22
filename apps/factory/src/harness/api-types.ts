// JSON shapes for /api/chat, shared by the handler in src/server/chat-api.ts and the chat UI.
import type { AuthMethod, HarnessEvent } from "@birdwatch/factory-harness-provider";

import type { HostRef } from "./hosts";

/**
 * POST /api/chat/sessions: creates a session and starts its first chat turn. The host, model and
 * auth method stay the same for the session's whole life (D131).
 */
export interface CreateSessionRequest {
  /** The first message. */
  text: string;
  /** Where the session's runner runs: its own sandbox (the default) or the person's own machine. */
  host?: HostRef;
  /** One of Claude Code's model ids, such as "opus"; null or absent: the harness's default. */
  model?: string | null;
  /**
   * How the harness signs in to its model provider: "api_key" (the default) or "subscription".
   * A subscription needs a machine host.
   */
  authMethod?: AuthMethod;
}

/** The answer to POST /api/chat/sessions. */
export interface CreateSessionResponse {
  sessionId: string;
  turnId: string;
}

/** POST /api/chat/sessions/<sessionId>/messages { text }: starts a chat turn. */
export interface SendMessageResponse {
  turnId: string;
}

/** GET /api/chat/sessions/<sessionId>/events?after=<seq>: events after that seq, oldest first, at most 500. */
export interface EventsResponse {
  events: HarnessEvent[];
  /** The turnId of the chat turn that is running, or null. */
  running: string | null;
}

export type ApiErrorCode =
  | "unauthorized"
  | "not_found"
  | "busy"
  | "invalid"
  | "not_running"
  /** The session's machine was deleted, so the session can no longer run. */
  | "machine_deleted"
  /** A subscription session cannot run: the machine's subscription login is signed out. */
  | "signed_out"
  /** The request came from a browser tab of an older build: the tab reloads (lib/build.ts). */
  | "stale_client"
  /** Task runs (D150): Send to agent is turned off (TASK_RUNS_ENABLED). */
  | "runs_disabled"
  /** Task runs: the sender has no machine of their own. */
  | "no_machine"
  /** Task runs: the machine's supervisor is older than this build's. */
  | "supervisor_outdated"
  /** Task runs: the task already has an open run. */
  | "run_active"
  /** Task runs: the task is Done, Canceled or deleted. */
  | "task_finished"
  /** Task runs: the last run's chat turn on this machine is still stopping. */
  | "run_stopping"
  /** Task runs: an API key chat of the owner's runs on the machine (design 2.9). */
  | "api_key_chat"
  /** /chat: an API key chat cannot start on a machine while a task run is open there (2.9). */
  | "task_run_open"
  | "forbidden"
  | "internal";

/** Every error response. */
export interface ApiErrorBody {
  error: { code: ApiErrorCode; message: string };
  /**
   * Set when POST /api/chat/sessions created the chat but could not start its first chat turn.
   * Open that chat instead of creating another one.
   */
  sessionId?: string;
  /** Set with stale_client: the build the server runs (lib/build.ts). */
  build?: string;
}

/** One of the sender's machines in the Send menu (GET /api/chat/task-runs/options). */
export interface TaskRunMachine {
  machineId: string;
  name: string;
  /** Its supervisor runs this build's version: older ones show "Restart to run tasks". */
  upToDate: boolean;
  /** Its Claude subscription is signed in: else "Sign in to run tasks". */
  signedIn: boolean;
  /** It may be picked: up to date, signed in, and no API key chat runs on it. */
  ready: boolean;
  /**
   * One of the owner's /chat sessions running on it now uses the company's API key, which a
   * task's text could steer the run into reading (design 2.9). The Send menu says to stop that
   * chat first, and the server refuses to start or continue a run there.
   */
  apiKeySession: boolean;
}

/** GET /api/chat/task-runs/options?board=&task=: what the Send menu offers (design 2.3). */
export interface TaskRunOptionsResponse {
  /** Send to agent is on (TASK_RUNS_ENABLED=1). Off: the button is hidden. */
  enabled: boolean;
  /** Settings the server lacks for machines; any: Send is disabled with this list. */
  missing: string[];
  task: { id: string; title: string; status: string };
  mayPost: boolean;
  finished: boolean;
  /** The sender's own machines; none: Send is disabled (no_machine). Machines only (O80). */
  machines: TaskRunMachine[];
  /** The auth methods offered: the subscription only. */
  authMethods: ["subscription"];
  /** The open run's id, if any. */
  openRun: string | null;
  /** The sender's latest picks on this task, for Send again. */
  last: { machineId: string | null; model: string; authMethod: string } | null;
  /** Who wrote the task's text: the run follows it. */
  authors: string[];
  /** The linked roots, and whether the run may read each one. */
  links: Array<{
    id: string;
    kind: "thread" | "task";
    title?: string;
    relation: "blocks" | "blocked" | "related";
    readable: boolean;
  }>;
}

/**
 * GET /api/chat/task-runs/availability: whether the signed-in person may send tasks at all (the
 * kill switch, the server's machine settings and their own machines), for the Send to agent button
 * before its menu opens.
 */
export interface TaskRunAvailability {
  /** Send to agent is on (TASK_RUNS_ENABLED=1). Off: the button is hidden. */
  enabled: boolean;
  /** Settings the server lacks for machines; any: Send is disabled with this list. */
  missing: string[];
  /** The person's own machines, with their live facts. None: Send is disabled (no_machine). */
  machines: TaskRunMachine[];
}

/** POST /api/chat/task-runs: the run started. */
export interface StartTaskRunResponse {
  run: string;
  sessionId: string;
}

/** POST /api/chat/task-runs/<run>/stop. moveBack: offer "Move #n back to <status>?". */
export interface StopTaskRunResponse {
  ok: true;
  moveBack: string | null;
}
