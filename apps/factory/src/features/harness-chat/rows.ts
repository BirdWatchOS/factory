// The /chat timeline as rows: the pure step from a session's events (read from
// GET /api/chat/sessions/<id>/events) to what the page draws, so it can be tested without a browser.
import type { AuthMethod, HarnessEvent, Item } from "@birdwatch/factory-harness-provider";

export type ToolItem = Extract<Item, { kind: "tool" }>;

/** How a chat turn ended when it did not complete. */
export type EndedOutcome = "interrupted" | "failed" | "lost";

/** An automatic continue: the nth in a row, of at most `of`. */
export interface AutoContinue {
  n: number;
  of: number;
}

export type ChatRow =
  /**
   * The person's message (turn.requested), or auto-continue's: auto is set when the workflow run
   * of a chat turn that reached the chat turn time limit started this chat turn itself.
   */
  | {
      kind: "person";
      key: string;
      turnId: string;
      text: string;
      at: string;
      auto: AutoContinue | null;
    }
  /** A message from the harness. */
  | { kind: "assistant"; key: string; turnId: string; text: string }
  /** One tool call. Its row keeps its place when the call completes. */
  | { kind: "tool"; key: string; turnId: string; item: ToolItem }
  /**
   * A chat turn that was stopped, failed or was lost. A completed chat turn draws nothing.
   * signInAgain: it failed signing in with the machine's subscription login, so the page points
   * to Settings → Machines.
   */
  | {
      kind: "ended";
      key: string;
      turnId: string;
      outcome: EndedOutcome;
      message: string | null;
      signInAgain: boolean;
    }
  /** A short line from the app or the runner, such as a restart. */
  | { kind: "notice"; key: string; level: "info" | "warning"; message: string };

/** What the page says when a later chat turn could not find the earlier conversation on disk. */
export const NEW_CONVERSATION_NOTICE =
  "Claude Code started a new conversation, so it does not remember the earlier messages in this chat.";

/**
 * Notices that say the chat turn is still starting: the runner stopped and starts again, or, on
 * a machine, the machine is starting or the runner is being installed on it.
 */
const STARTING_NOTICES: ReadonlySet<string> = new Set([
  "runner_restarted",
  "machine_starting",
  "runner_installing",
]);

/** Notices about bringing a machine up, drawn as info lines. */
const MACHINE_NOTICES: ReadonlySet<string> = new Set(["machine_starting", "runner_installing"]);

/** What the session is, as far as drawing its rows needs. */
export interface ChatRowsOptions {
  /** The session's auth method. Absent means "api_key". */
  authMethod?: AuthMethod;
}

/** Events in seq order to rows. Events repeated by seq are drawn once. */
export function buildChatRows(
  events: readonly HarnessEvent[],
  options: ChatRowsOptions = {},
): ChatRow[] {
  const subscription = options.authMethod === "subscription";
  const rows: ChatRow[] = [];
  const indexOf = new Map<string, number>();
  const put = (row: ChatRow) => {
    const index = indexOf.get(row.key);
    if (index === undefined) {
      indexOf.set(row.key, rows.length);
      rows.push(row);
    } else {
      rows[index] = row;
    }
  };
  /**
   * Marks the chat turn's tool calls that are still running as interrupted. A runner that stopped
   * cannot finish them, and the runner started after it does not know them.
   */
  const interruptTools = (turnId: string) => {
    for (const [index, row] of rows.entries()) {
      if (row.kind === "tool" && row.turnId === turnId && row.item.status === "running") {
        rows[index] = { ...row, item: { ...row.item, status: "interrupted" } };
      }
    }
  };
  let firstTurn: string | null = null;
  for (const event of events) {
    switch (event.type) {
      case "turn.requested":
        firstTurn ??= event.turnId;
        put({
          kind: "person",
          key: `turn:${event.turnId}`,
          turnId: event.turnId,
          text: event.text,
          at: event.at,
          auto: event.auto ?? null,
        });
        break;
      case "runner.started":
        if (event.attempt > 1) interruptTools(event.turnId);
        // The first chat turn always opens a new conversation; a later one means the old one is
        // gone.
        if (event.opened === "new" && firstTurn !== null && event.turnId !== firstTurn) {
          put({
            kind: "notice",
            key: `new-conversation:${event.turnId}`,
            level: "info",
            message: NEW_CONVERSATION_NOTICE,
          });
        }
        break;
      case "item.started":
      case "item.completed":
        if (event.item.kind === "message") {
          if (event.item.text.trim() !== "") {
            put({
              kind: "assistant",
              key: `item:${event.item.id}`,
              turnId: event.turnId,
              text: event.item.text,
            });
          }
        } else {
          put({
            kind: "tool",
            key: `item:${event.item.id}`,
            turnId: event.turnId,
            item: event.item,
          });
        }
        break;
      case "turn.ended":
        // A completed chat turn's own tool calls always end with item.completed before
        // turn.ended, so one still running here was cut off, whatever the outcome.
        interruptTools(event.turnId);
        if (event.outcome !== "completed") {
          put({
            kind: "ended",
            key: `ended:${event.turnId}`,
            turnId: event.turnId,
            outcome: event.outcome,
            message: event.error?.message ?? null,
            signInAgain: subscription && event.outcome === "failed" && event.error?.code === "auth",
          });
        }
        break;
      case "notice":
        if (event.code === "runner_restarted" && event.turnId !== undefined) {
          interruptTools(event.turnId);
        }
        put({
          kind: "notice",
          key: `notice:${event.seq}`,
          level: MACHINE_NOTICES.has(event.code) ? "info" : event.level,
          message: event.message,
        });
        break;
    }
  }
  return rows;
}

/** The highest seq held, or 0 for none. Events are kept in seq order. */
export function lastSeq(events: readonly HarnessEvent[]): number {
  return events.at(-1)?.seq ?? 0;
}

/**
 * Adds newly read events, kept unique by seq and in seq order. Returns `current` itself when
 * nothing is new, so the page does not draw again.
 */
export function mergeEvents(
  current: readonly HarnessEvent[],
  incoming: readonly HarnessEvent[],
): readonly HarnessEvent[] {
  if (incoming.length === 0) return current;
  const last = lastSeq(current);
  // The usual case: every new event comes after the ones held, in order.
  if (incoming.every((event, index) => event.seq > (incoming[index - 1]?.seq ?? last))) {
    return [...current, ...incoming];
  }
  const bySeq = new Map(current.map((event) => [event.seq, event]));
  let added = false;
  for (const event of incoming) {
    if (!bySeq.has(event.seq)) {
      bySeq.set(event.seq, event);
      added = true;
    }
  }
  if (!added) return current;
  return [...bySeq.values()].sort((a, b) => a.seq - b.seq);
}

/** The running chat turn as the page shows it: starting until a runner has started on it. */
export interface ActiveTurn {
  turnId: string;
  phase: "starting" | "working";
  /** When the person sent it (ISO), when its turn.requested has arrived. */
  since: string | null;
}

/**
 * The chat turn the server says is running, unless its turn.ended has already arrived. A restart
 * notice, or a machine that is starting or installing the runner, puts it back to starting until
 * the next runner starts.
 */
export function activeTurn(
  events: readonly HarnessEvent[],
  running: string | null,
): ActiveTurn | null {
  if (running === null) return null;
  let phase: ActiveTurn["phase"] = "starting";
  let since: string | null = null;
  for (const event of events) {
    if (!("turnId" in event) || event.turnId !== running) continue;
    if (event.type === "turn.ended") return null;
    if (event.type === "turn.requested") since = event.at;
    else if (event.type === "runner.started") phase = "working";
    else if (event.type === "notice" && STARTING_NOTICES.has(event.code)) phase = "starting";
  }
  return { turnId: running, phase, since };
}

/** A message sent from this tab that the events may not show yet. */
export interface PendingMessage {
  text: string;
  /** Known once the server has answered the send. */
  turnId: string | null;
  /** The last seq the page held when it was sent; its turn.requested comes after. */
  afterSeq: number;
}

/** Whether the events show the pending message, so it no longer needs drawing. */
export function pendingArrived(pending: PendingMessage, events: readonly HarnessEvent[]): boolean {
  for (let index = events.length - 1; index >= 0; index -= 1) {
    const event = events[index];
    if (!event || event.seq <= pending.afterSeq) return false;
    if (event.type !== "turn.requested") continue;
    if (pending.turnId === null ? event.text === pending.text : event.turnId === pending.turnId) {
      return true;
    }
  }
  return false;
}

/** The input fields that say most about a tool call, in the order they are looked for. */
const SUMMARY_FIELDS = [
  "command",
  "file_path",
  "notebook_path",
  "path",
  "pattern",
  "url",
  "query",
  "description",
  "prompt",
] as const;

const SUMMARY_MAX = 200;

function parseObject(text: string): Record<string, unknown> | null {
  try {
    const value: unknown = JSON.parse(text);
    return value !== null && typeof value === "object" && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

/** A tool call's input on one line: the command, the path or the pattern, else the raw text. */
export function toolSummary(item: ToolItem): string {
  const input = parseObject(item.input.text);
  let text = item.input.text;
  if (input) {
    const field = SUMMARY_FIELDS.map((name) => input[name]).find(
      (value): value is string => typeof value === "string" && value.trim() !== "",
    );
    const first = Object.values(input).find(
      (value): value is string => typeof value === "string" && value.trim() !== "",
    );
    text = field ?? first ?? "";
  }
  const line = text.replace(/\s+/g, " ").trim();
  return line.length > SUMMARY_MAX ? `${line.slice(0, SUMMARY_MAX - 1)}…` : line;
}

/** A tool call's input for the expanded row: indented JSON when it parses, else as sent. */
export function toolInputText(item: ToolItem): string {
  const input = parseObject(item.input.text);
  return input ? JSON.stringify(input, null, 2) : item.input.text;
}
