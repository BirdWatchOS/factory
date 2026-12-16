// The JSON shapes of the machines API (src/routes/api/machines/$.ts), shared by the server route,
// Settings → Machines and the /chat pickers (D136, D138). Types only, so the browser can use them.
import type { SignInState } from "@birdwatch/factory-harness-provider/machine";

import type { MachinePower } from "./machines/provider";

/** A machine as Settings shows it: its Postgres record and its live state right now. */
export interface MachineView {
  machineId: string;
  /** The owner's label for the machine, 1 to 60 characters. */
  name: string;
  /** The owning person's principal (user:<handle>). Only their sessions run on it. */
  owner: string;
  /** The owning person's display name, or null when no such person is found. */
  ownerName: string | null;
  /** The machine's name at the machine provider. */
  instance: string;
  zone: string;
  deletedAt: number | null;
  /** The machine's power state as the machine provider reports it. */
  power: MachinePower;
  /** The machine provider's own word for the state, or why the state could not be read. */
  detail?: string;
  /** When the machine last started (ms), or null. */
  lastStartAt: number | null;
  /** From the supervisor's fresh, signed heartbeat while the machine runs; otherwise null. */
  supervisor: {
    version: string;
    /** The supervisor runs this build's version. */
    upToDate: boolean;
    /** Runners (chat turns) running on the machine now. */
    runners: number;
    /** When the supervisor's idle stop will stop the machine, or null while something runs. */
    idleStopAt: number | null;
    /** A harness's own sign-in runs on the machine. */
    signingIn: boolean;
    /** The supervisor's last error: a short fixed text. */
    lastError?: string;
  } | null;
  /** Someone holds the stop fence: the machine is about to stop. */
  stopping: boolean;
  /** A newer supervisor waits for the next start. */
  updateWaiting: boolean;
  /**
   * Claude Code's subscription login on the machine, from the supervisor's signed status. Filled
   * only for the machine's owner; null otherwise, and while no status has come yet.
   */
  login: {
    loggedIn: boolean;
    /** Claude Code's word for the plan, such as "max". */
    subscriptionType: string | null;
    email: string | null;
    /** The latest expected end of the login, as Claude Code writes it. */
    loginExpiresAt: string | null;
    checkedAt: number;
  } | null;
}

/** GET /api/machines. */
export interface MachinesResponse {
  /** The server has every machine setting. When false, only the sandbox host is offered. */
  setUp: boolean;
  /** The caller has role owner, so may add machines. */
  canAdd: boolean;
  /** Live machines, oldest first: every one for a role owner, otherwise only the caller's own. */
  machines: MachineView[];
}

/** POST /api/machines { name, owner? }: adds a machine (role owners only). Answers its MachineView. */
export interface CreateMachineBody {
  name: string;
  /** The owning person's principal (user:<handle>). Defaults to the caller. */
  owner?: string;
}

/** POST /api/machines/<machineId>/rename { name }. */
export interface RenameMachineBody {
  name: string;
}

/** POST /api/machines/<machineId>/delete { name }: the machine's name, typed to confirm. */
export interface DeleteMachineBody {
  name: string;
}

/**
 * POST /api/machines/<machineId>/start: what the bring-up did. The machine keeps starting on its
 * own; read GET /api/machines for its state.
 */
export interface StartMachineResponse {
  result: "ready" | "waiting" | "failed";
  /** The machine provider's last error, safe to show, or null. */
  lastError: string | null;
}

/** POST /api/machines/<machineId>/sign-in: starts Claude Code's own sign-in on the machine. */
export interface SignInStartResponse {
  loginId: string;
}

/** GET /api/machines/<machineId>/sign-in/<loginId>: how the sign-in is going. */
export interface SignInStateResponse {
  /** starting_machine: the machine is not ready yet; the rest come from the supervisor. */
  state: "starting_machine" | SignInState["state"];
  /** Anthropic's sign-in page (https://claude.ai/oauth/authorize?…), while waiting_for_code. */
  url?: string;
  message?: string;
}

/** POST /api/machines/<machineId>/sign-in/<loginId>/code { code }: answers 202 OkResponse. */
export interface SignInCodeBody {
  code: string;
}

/** stop, delete, rename, the sign-in code (202) and cancel. */
export interface OkResponse {
  ok: true;
}

export type MachineApiErrorCode =
  | "unauthorized"
  | "not_found"
  | "forbidden"
  | "invalid"
  | "busy"
  | "not_set_up"
  | "internal";

/** Every error response. The message is written for people and safe to show. */
export interface MachineApiErrorBody {
  error: { code: MachineApiErrorCode; message: string };
}
