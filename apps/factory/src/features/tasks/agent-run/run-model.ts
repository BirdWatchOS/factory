// The words and rules of Send to agent (D150, D155; docs/plans/board/04-tasks.md, "Send to
// agent"), pure so they can be tested without a browser: the run chip on task rows and in the
// task panel's header, the run card's state line, why Send is disabled, what the Send menu says
// about who steers the run and what it can read, the refusals' toasts, and the body Send posts.
// Runs use only the sender's own machines with their Claude subscription (O80 is Open; no sandbox
// and no API key is offered), and never on a machine where an API key chat runs (design 2.9).
import { taskStatusLabel } from "~/components/task-status";
import type {
  TaskRunAvailability,
  TaskRunMachine,
  TaskRunOptionsResponse,
} from "~/harness/api-types";
import { apiKeyChatRefusal } from "~/harness/key-separation";
import type { MachineView } from "~/harness/machine-api-types";
import type { api, FunctionReturnType } from "~/lib/api";
import { TASK_STATUS_IDS, type TaskStatus, type TaskView } from "~/lib/board";

/** A task's latest run, as every task view carries it. */
export type RunSummary = NonNullable<TaskView["run"]>;
/** A run as the run card and the Agent runs lists show it. */
export type TaskRunView = NonNullable<FunctionReturnType<typeof api.taskRuns.forTask>>;

/** The ID of the run Send shows before the server answers. */
export const PENDING_RUN = "pending";

/** The run is still going (queued, starting, working or waiting). */
export function isOpenRun(run: Pick<RunSummary, "endedAt" | "state">): boolean {
  return run.endedAt === null && run.state !== "ended";
}

/** The outcome's word on the chip: "failed" for failed and lost runs. */
function outcomeWord(outcome: RunSummary["outcome"]): string {
  switch (outcome) {
    case "stopped":
      return "stopped";
    case "limit":
      return "limit";
    case "expired":
      return "expired";
    default:
      return "failed";
  }
}

export type RunChipTone = "working" | "waiting" | "queued" | "ended";

/**
 * The run chip on a task row and in the header: "Claude · working" while it works, "Claude ·
 * waiting" while it waits for a reply, and after a run that did not complete, "Claude · failed"
 * (or stopped, limit, expired) until the sender or the assignee opens the task. A completed run
 * shows no chip: In Review says it. Null: no chip.
 */
export function runChip(
  run: RunSummary | null | undefined,
): { label: string; tone: RunChipTone } | null {
  if (!run) return null;
  if (isOpenRun(run)) {
    if (run.state === "waiting") return { label: "Claude · waiting", tone: "waiting" };
    if (run.state === "queued") return { label: "Claude · queued", tone: "queued" };
    if (run.state === "starting") return { label: "Claude · starting", tone: "working" };
    return { label: "Claude · working", tone: "working" };
  }
  if (run.outcome === "completed" || run.outcome === null || run.seenAt !== null) return null;
  return { label: `Claude · ${outcomeWord(run.outcome)}`, tone: "ended" };
}

/** The person's first name, for tight lines: "Maya" from "Maya Chen". */
function firstName(name: string): string {
  return name.trim().split(/\s+/u)[0] || name;
}

/**
 * The run card's state line: "Starting your machine", "Working", "Waiting for Maya",
 * "Finished", "Stopped by Toan", "Failed", "Limit reached", "Expired". `asked` is the person the
 * run waits for, when the task's history says.
 */
export function runStateLabel(
  run: Pick<RunSummary, "state" | "outcome" | "endedAt" | "sender"> & {
    stoppedBy?: string | null;
  },
  viewer: string,
  nameOf: (actor: string) => string,
  asked: string | null = null,
): string {
  if (isOpenRun(run)) {
    switch (run.state) {
      case "queued":
        return "Queued";
      case "starting":
        return run.sender === viewer
          ? "Starting your machine"
          : `Starting ${firstName(nameOf(run.sender))}'s machine`;
      case "waiting":
        return asked
          ? `Waiting for ${asked === viewer ? "you" : firstName(nameOf(asked))}`
          : "Waiting for a reply";
      default:
        return "Working";
    }
  }
  switch (run.outcome) {
    case "completed":
      return "Finished";
    case "stopped":
      return run.stoppedBy ? `Stopped by ${firstName(nameOf(run.stoppedBy))}` : "Stopped";
    case "limit":
      return "Limit reached";
    case "expired":
      return "Expired";
    default:
      return "Failed";
  }
}

/** "45 s", "12 min", "1 h 5 min": how long a run has worked or worked. */
export function elapsedText(ms: number): string {
  const seconds = Math.max(0, Math.floor(ms / 1000));
  if (seconds < 60) return `${seconds} s`;
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes} min`;
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  return rest === 0 ? `${hours} h` : `${hours} h ${rest} min`;
}

/** "Subscription" for a run on the sender's Claude subscription, else the turns' reported cost. */
export function costText(run: Pick<TaskRunView, "authMethod" | "costUsd">): string {
  return run.authMethod === "subscription" ? "Subscription" : `$${run.costUsd.toFixed(2)}`;
}

/** Stop asks first only when the run has worked for more than a minute. */
export const STOP_CONFIRM_AFTER_MS = 60_000;

export function needsStopConfirm(
  run: Pick<RunSummary, "startedAt">,
  now: number = Date.now(),
): boolean {
  return run.startedAt !== null && now - run.startedAt > STOP_CONFIRM_AFTER_MS;
}

/** The toast after Stop when the run had moved the task: "Stopped. Move #12 back to Todo?". */
export function moveBackTitle(id: string, status: TaskStatus): string {
  return `Stopped. Move #${id} back to ${taskStatusLabel(status)}?`;
}

/** The status Stop's answer names, or null when it names none or one this build does not know. */
export function moveBackStatus(value: string | null | undefined): TaskStatus | null {
  return TASK_STATUS_IDS.find((status) => status === value) ?? null;
}

/** The line that sends a person to Settings → Machines. */
export const NO_MACHINE_TEXT = "Set up a machine in Settings → Machines to send tasks to an agent.";

/**
 * Why Send is disabled, and whether the line links to Settings → Machines; null: it may send.
 * `short` fits on one line beside a label, as in Mod+K, and is set for the reasons Mod+K shows;
 * `text` says it in full.
 */
export interface SendBlock {
  text: string;
  short?: string;
  settings: boolean;
}

/**
 * Why the Send to agent button is disabled for this person (design 2.3 and 14), from the
 * server's availability or the task's options: the server lacks machine settings, the person has
 * no machine, or none of their machines is signed in to their Claude subscription. A machine whose
 * supervisor is older is picked in the menu, which says to restart it.
 */
export function sendBlock(
  facts: Pick<TaskRunAvailability, "missing" | "machines">,
): SendBlock | null {
  if (facts.missing.length > 0) {
    return {
      text: `Agents are not set up on this server (${facts.missing.join(", ")}).`,
      short: "Not set up on this server",
      settings: false,
    };
  }
  if (facts.machines.length === 0) {
    return { text: NO_MACHINE_TEXT, short: "Set up a machine first", settings: true };
  }
  if (!facts.machines.some((machine) => machine.signedIn)) {
    const first = facts.machines[0]!;
    return {
      text: `Sign in to your Claude subscription on ${first.name} in Settings → Machines.`,
      short: `Sign in on ${first.name} first`,
      settings: true,
    };
  }
  return null;
}

/** Whether the Send to agent button shows at all: the switch is on and the task is open. */
export function sendShown(
  enabled: boolean,
  task: Pick<TaskView, "status">,
  canPost: boolean,
): boolean {
  return enabled && canPost && task.status !== "done" && task.status !== "canceled";
}

/**
 * The machine the menu starts on: the remembered one when it is still there, else the run's last
 * machine on this task, else the first that is ready, else the first.
 */
export function pickMachine(
  machines: readonly TaskRunMachine[],
  remembered: string | null,
  last: string | null = null,
): TaskRunMachine | null {
  const find = (id: string | null) =>
    id === null ? undefined : machines.find((machine) => machine.machineId === id);
  return (
    find(remembered) ??
    find(last) ??
    machines.find((machine) => machine.ready) ??
    machines[0] ??
    null
  );
}

/** Why a machine cannot be picked in the menu, or null. */
export function machineNote(machine: TaskRunMachine): string | null {
  if (!machine.signedIn) return "Sign in to run tasks";
  if (!machine.upToDate) return "Restart to run tasks";
  if (machine.apiKeySession) return "Stop its API key chat first";
  return null;
}

/**
 * The line under the menu when the picked machine cannot run the task: sign in, restart, or stop
 * the API key chat running there (design 2.9). `settings`: Settings → Machines fixes it.
 */
export function machineProblem(machine: TaskRunMachine): SendBlock | null {
  if (!machine.signedIn) {
    return {
      text: `Sign in to your Claude subscription on ${machine.name} in Settings → Machines.`,
      settings: true,
    };
  }
  if (!machine.upToDate)
    return { text: `Restart ${machine.name} to run tasks on it.`, settings: true };
  if (machine.apiKeySession) return { text: apiKeyChatRefusal(machine.name), settings: false };
  return null;
}

/**
 * The Send menu's line about the picked machine's power state (its word as host-menu.tsx says it
 * in the menu), when sending adds a wait: null for a running or starting machine.
 */
export function powerLine(name: string, power: MachineView["power"]): string | null {
  switch (power) {
    case "stopped":
    case "absent":
      return `${name} is stopped: it starts when you send, and the run waits while it boots.`;
    case "stopping":
      return `${name} is stopping: it starts again when you send, and the run waits while it boots.`;
    case "other":
      return `${name} is unavailable right now.`;
    default:
      return null;
  }
}

/** "Maya", "Maya and Toan", "Maya, Toan and Jonas", "Maya, Toan and 2 others". */
export function namesList(names: readonly string[]): string {
  if (names.length <= 1) return names[0] ?? "";
  if (names.length === 2) return `${names[0]} and ${names[1]}`;
  if (names.length === 3) return `${names[0]}, ${names[1]} and ${names[2]}`;
  return `${names[0]}, ${names[1]} and ${names.length - 2} others`;
}

/** Who steers the run: "It follows the task's text, written by Maya, Toan and 2 others. …". */
export function steersLine(authors: readonly string[], nameOf: (actor: string) => string): string {
  const names = authors.map((actor) => firstName(nameOf(actor)));
  const by = names.length > 0 ? `, written by ${namesList(names)}` : "";
  return `It follows the task's text${by}. Send only tasks you trust.`;
}

function linkWhat(link: TaskRunOptionsResponse["links"][number]): string {
  const title = link.title ? ` "${link.title.replace(/\s+/g, " ").trim().slice(0, 80)}"` : "";
  const what = link.kind === "thread" ? `thread #${link.id}${title}` : `#${link.id}${title}`;
  if (link.relation === "blocks") return `${what} (blocks this task)`;
  if (link.relation === "blocked") return `${what} (blocked by this task)`;
  return what;
}

function listed(items: readonly string[]): string {
  if (items.length <= 1) return items[0] ?? "";
  return `${items.slice(0, -1).join(", ")} and ${items.at(-1)}`;
}

/**
 * What the run can read: "It can read #12, thread #45 "Pricing page copy" and #9 (blocks this
 * task). It cannot read #51 (private or out of reach)."
 */
export function readsLine(task: string, links: TaskRunOptionsResponse["links"]): string {
  const readable = links.filter((link) => link.readable).map(linkWhat);
  const hidden = links.filter((link) => !link.readable).map((link) => `#${link.id}`);
  const can = `It can read ${listed([`#${task}`, ...readable])}.`;
  return hidden.length > 0
    ? `${can} It cannot read ${listed(hidden)} (private or out of reach).`
    : can;
}

/** The footer line under the menu: whose subscription and machine, and open blockers. */
export function footerLine(
  machine: TaskRunMachine | null,
  task: Pick<TaskView, "blockedBy">,
): string {
  const parts: string[] = [];
  if (machine) parts.push(`Runs on your Claude subscription on ${machine.name}.`);
  const open = task.blockedBy.filter((b) => b.status !== "done" && b.status !== "canceled");
  if (open.length > 0) {
    parts.push(
      `Blocked by ${open.map((b) => `#${b.id} (${taskStatusLabel(b.status)})`).join(", ")}.`,
    );
  }
  return parts.join(" ");
}

/** The longest note for the agent, as the server takes it. */
export const NOTE_MAX = 2000;

/**
 * What Send posts to POST /api/chat/task-runs. Only the machine, the model and the note: the
 * server runs every task on the sender's own machine with their Claude subscription, so no host
 * kind and no auth method is ever sent from here.
 */
export function startBody(input: {
  board: string;
  task: string;
  machineId: string;
  model: string;
  note: string;
}): { board: string; task: string; machineId: string; model: string; note?: string } {
  const note = input.note.trim().slice(0, NOTE_MAX);
  return {
    board: input.board,
    task: input.task,
    machineId: input.machineId,
    model: input.model,
    ...(note ? { note } : {}),
  };
}

/**
 * The toast for a refused Send (design 14), from the server's error code and message. The
 * optimistic chip and status are undone before it shows. A finished task's status comes from the
 * server's message ("#12 is Done."): the tab's own copy of the task was still open when it sent.
 */
export function sendRefusalText(code: string, message: string, task: { id: string }): string {
  switch (code) {
    case "run_active":
      return "A run is already working on this task.";
    case "task_finished":
      return `${message.trim() || `#${task.id} is finished.`} Move it to Todo first.`;
    case "runs_disabled":
      return "Sending tasks to an agent is turned off.";
    case "no_machine":
      return NO_MACHINE_TEXT;
    case "network":
      return "Can't reach the server. Check your connection. Nothing was sent.";
    default:
      return message;
  }
}

/** The mention a reply to the agent starts with. */
export function agentMention(run: Pick<RunSummary, "actor">): string {
  return `@[${run.actor}]`;
}

/**
 * The line under the composer when a reply mentions the agent but will not reach it (design 2.6):
 * the run ended any way but completed, or it completed on someone else's machine. Null: the reply
 * reaches it, or it mentions nobody.
 */
export function replyNote(
  run: RunSummary | null | undefined,
  draft: string,
  viewer: string,
  nameOf: (actor: string) => string,
): string | null {
  if (!run || !draft.includes(agentMention(run)) || isOpenRun(run)) return null;
  if (run.outcome === "completed") {
    if (run.sender === viewer) return null;
    const name = firstName(nameOf(run.sender));
    return `Only ${name} can continue on their machine. Use Send to agent to run it on your own machine.`;
  }
  return "Claude isn't running. Use Send to agent to start again.";
}

/** The person the open run waits for: the newest task.run_asked of that run, or null. */
export function askedOf(
  events: ReadonlyArray<{ type: string; payload?: unknown }> | undefined,
  run: string,
): string | null {
  for (const event of events ?? []) {
    if (event.type !== "task.run_asked") continue;
    const payload = (event.payload ?? {}) as Record<string, unknown>;
    if (payload.run === run && typeof payload.asked === "string") return payload.asked;
  }
  return null;
}
