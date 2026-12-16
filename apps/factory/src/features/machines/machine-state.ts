// What Settings → Machines shows for a machine, worked out from the machines API's answers. Pure,
// so it has unit tests (machine-state.test.ts).
import { TZDate } from "@date-fns/tz";
import { format, isSameYear } from "date-fns";

import type {
  MachinesResponse,
  MachineView,
  SignInStateResponse,
  StartMachineResponse,
} from "~/harness/machine-api-types";

/** The only machine provider and machine type in this version (P138). */
export const MACHINE_PROVIDER_NAME = "Google Cloud";
export const MACHINE_TYPE = "e2-standard-4";
/** What a new machine is, shown in the Add machine dialog. */
export const NEW_MACHINE_SHAPE =
  "Google Cloud · us-central1-a · e2-standard-4 · 4 vCPUs · 16 GB memory · 100 GB disk";
export const NEW_MACHINE_COST =
  "About $0.14 an hour while it runs, and about $10 a month for its disk while it exists.";
/** The supervisor's idle stop (D134). */
export const IDLE_STOP_NOTE = "Stops by itself 15 minutes after its last chat turn.";
export const STOP_BLOCKED = "Stop the running chats first.";
export const DELETE_WARNING =
  "This deletes the machine's disk: every workspace on it and its subscription login. Its chats stay readable but cannot continue.";

/** How often the list is read while a machine is changing state or signing in, and otherwise. */
export const MACHINES_FAST_MS = 3_000;
export const MACHINES_SLOW_MS = 30_000;
/** How often an open sign-in reads its state. */
export const SIGN_IN_POLL_MS = 2_000;
/** A subscription login that ends sooner than this gets a warning. */
export const LOGIN_WARNING_MS = 7 * 24 * 60 * 60 * 1000;

const UNREADABLE = "The machine's state could not be read.";
const START_FAILED = "The machine provider did not start it. Try again.";

export type MachineState =
  | { kind: "not_created" }
  | { kind: "starting" }
  | { kind: "running"; chatTurns: number }
  | { kind: "idle"; stopsAt: number | null }
  | { kind: "stopping" }
  | { kind: "stopped" }
  | { kind: "problem"; message: string };

/**
 * The state a machine card shows. A machine the machine provider has not made is settled: the
 * machine provider refused it, or its create failed later, and only Start (which asks again)
 * changes that. The create answer carries the refusal in `detail`. A running machine whose
 * supervisor has not sent a heartbeat yet is still starting. Chat turns that run win over the
 * supervisor's last error.
 */
export function machineState(view: MachineView): MachineState {
  switch (view.power) {
    case "other":
      return { kind: "problem", message: view.detail ?? UNREADABLE };
    case "absent":
      return view.detail ? { kind: "problem", message: view.detail } : { kind: "not_created" };
    case "stopped":
      return { kind: "stopped" };
    case "stopping":
      return { kind: "stopping" };
    case "starting":
      return view.stopping ? { kind: "stopping" } : { kind: "starting" };
    case "running": {
      if (view.stopping) return { kind: "stopping" };
      const { supervisor } = view;
      if (!supervisor) return { kind: "starting" };
      if (supervisor.runners > 0) return { kind: "running", chatTurns: supervisor.runners };
      if (supervisor.lastError) return { kind: "problem", message: supervisor.lastError };
      return { kind: "idle", stopsAt: supervisor.idleStopAt };
    }
  }
}

/** "Running · 2 chat turns", "Idle · stops at 3:41 PM". `clock` writes a time of day. */
export function machineStateText(state: MachineState, clock: (at: number) => string): string {
  switch (state.kind) {
    case "not_created":
      return "Not created";
    case "starting":
      return "Starting";
    case "running":
      return `Running · ${state.chatTurns} chat ${state.chatTurns === 1 ? "turn" : "turns"}`;
    case "idle":
      return state.stopsAt === null ? "Idle" : `Idle · stops at ${clock(state.stopsAt)}`;
    case "stopping":
      return "Stopping";
    case "stopped":
      return "Stopped";
    case "problem":
      return `Problem: ${state.message}`;
  }
}

/** The state is changing on its own, so the list is read often. */
export function machineChanging(view: MachineView): boolean {
  const { kind } = machineState(view);
  if (kind === "starting" || kind === "stopping") return true;
  return view.supervisor?.signingIn === true;
}

/** How long until the list is read again: 3 s while a machine changes state, else 30 s. */
export function machinesRefetchMs(data: MachinesResponse | undefined): number {
  return data?.machines.some(machineChanging) ? MACHINES_FAST_MS : MACHINES_SLOW_MS;
}

/** Start does something only for a stopped machine, or one the machine provider has not made. */
export function canStart(view: MachineView): boolean {
  return view.power === "stopped" || view.power === "absent";
}

/**
 * What a press of Start should report as an error, or null. A start or create the machine
 * provider refused leaves the bring-up waiting with the refusal in lastError, so that counts too,
 * not only "failed". A ready machine runs, whatever lastError says.
 */
export function startError(result: StartMachineResponse): string | null {
  if (result.result === "ready") return null;
  if (result.result === "failed") return result.lastError ?? START_FAILED;
  return result.lastError;
}

/** Stop is offered while the machine starts or runs and nobody is stopping it yet. */
export function canStop(view: MachineView): boolean {
  return (view.power === "running" || view.power === "starting") && !view.stopping;
}

/** Chat turns run on the machine, so it cannot be stopped or deleted. */
export function runnersOn(view: MachineView): number {
  return view.supervisor?.runners ?? 0;
}

/** "Google Cloud · us-central1-a · e2-standard-4". */
export function machinePlaceText(view: Pick<MachineView, "zone">): string {
  return `${MACHINE_PROVIDER_NAME} · ${view.zone} · ${MACHINE_TYPE}`;
}

/** The command that signs in on the machine from a terminal, over the Google Cloud CLI. */
export function terminalSignInCommand(view: Pick<MachineView, "instance" | "zone">): string {
  return `gcloud compute ssh ${view.instance} --zone ${view.zone} -- sudo factory-sign-in`;
}

/** "December 21", with the year when it is not this year's. */
export function loginDateText(at: number, timeZone: string, now: number): string {
  const day = new TZDate(at, timeZone);
  return format(day, isSameYear(day, new TZDate(now, timeZone)) ? "MMMM d" : "MMMM d, yyyy");
}

export interface LoginSummary {
  signedIn: boolean;
  /** "Not signed in", or "Signed in · max plan · a@example.com · ends by December 21". */
  text: string;
  /** Set when the login has ended or ends within 7 days. */
  warning: string | null;
}

/**
 * The subscription login's status line. Claude Code reports the latest day the login may end
 * (loginExpiresAt), so the line says "ends by" that day.
 */
export function loginSummary(
  login: MachineView["login"],
  now: number,
  dateText: (at: number) => string,
): LoginSummary {
  if (!login?.loggedIn) return { signedIn: false, text: "Not signed in", warning: null };
  const parts = ["Signed in"];
  if (login.subscriptionType) parts.push(`${login.subscriptionType} plan`);
  if (login.email) parts.push(login.email);
  let warning: string | null = null;
  if (login.loginExpiresAt) {
    const at = Date.parse(login.loginExpiresAt);
    if (!Number.isFinite(at)) {
      parts.push(`ends by ${login.loginExpiresAt}`);
    } else if (at <= now) {
      parts.push(`ended ${dateText(at)}`);
      warning = "The login has ended. Sign in again.";
    } else {
      parts.push(`ends by ${dateText(at)}`);
      if (at - now <= LOGIN_WARNING_MS) {
        warning = "The login ends within 7 days. Sign in again before then.";
      }
    }
  }
  return { signedIn: true, text: parts.join(" · "), warning };
}

/** Only Anthropic's claude.ai sign-in page is ever shown as a link. */
const SIGN_IN_URL = /^https:\/\/claude\.ai\/oauth\/authorize\?\S+$/;

export function isSignInUrl(url: string | undefined): url is string {
  return url !== undefined && SIGN_IN_URL.test(url);
}

/** Where an open sign-in is, as the panel shows it. */
export type SignInStep =
  | { kind: "starting_machine" }
  | { kind: "getting_link" }
  | { kind: "code"; url: string }
  | { kind: "checking" }
  | { kind: "done" }
  | { kind: "failed"; message: string };

/**
 * The step for the sign-in's latest state. `codeSent`: the code was handed over, so the panel
 * says "Checking…" until the supervisor reports how it went.
 */
export function signInStep(state: SignInStateResponse | undefined, codeSent: boolean): SignInStep {
  switch (state?.state) {
    case undefined:
    case "starting_machine":
      return { kind: "starting_machine" };
    case "starting":
      return { kind: "getting_link" };
    case "waiting_for_code":
      if (codeSent) return { kind: "checking" };
      if (state.url === undefined) return { kind: "getting_link" };
      return isSignInUrl(state.url)
        ? { kind: "code", url: state.url }
        : {
            kind: "failed",
            message:
              "The sign-in page's address did not look right, so it is not shown. Try again.",
          };
    case "checking":
      return { kind: "checking" };
    case "done":
      return { kind: "done" };
    case "failed":
      return { kind: "failed", message: state.message ?? "The sign-in did not finish. Try again." };
    case "expired":
      return {
        kind: "failed",
        message: state.message ?? "The sign-in waited too long for the code. Try again.",
      };
  }
}

/** The sign-in has ended, so its state is not read again. */
export function signInEnded(state: SignInStateResponse | undefined): boolean {
  return state?.state === "done" || state?.state === "failed" || state?.state === "expired";
}

/** Someone who may own a new machine: an active person without a live machine. */
export interface OwnerChoice {
  principal: string;
  name: string;
}

/** Active people without a live machine, by name. */
export function ownerChoices(
  people: readonly { handle: string; name: string; disabledAt?: number }[],
  machines: readonly Pick<MachineView, "owner" | "deletedAt">[],
): OwnerChoice[] {
  const taken = new Set(machines.filter((m) => m.deletedAt === null).map((m) => m.owner));
  return people
    .filter((person) => person.disabledAt === undefined && !taken.has(`user:${person.handle}`))
    .map((person) => ({ principal: `user:${person.handle}`, name: person.name }))
    .toSorted((a, b) => a.name.localeCompare(b.name));
}

/** The owner the Add machine dialog starts with: yourself when you may own one, else the first. */
export function defaultOwner(choices: readonly OwnerChoice[], me: string): string | null {
  if (choices.some((choice) => choice.principal === me)) return me;
  return choices[0]?.principal ?? null;
}
