// Types and small helpers for the board viewer.
import { randomBytes } from "@noble/hashes/utils.js";
import { base64urlnopad } from "@scure/base";
import { ConvexError } from "convex/values";
import type { FunctionReturnType } from "convex/server";
import { useSyncExternalStore } from "react";

import type { api } from "~/lib/api";
import { browserTimeZone, formatAgo, formatDay } from "~/lib/time";

export type Thread = NonNullable<FunctionReturnType<typeof api.board.thread>>;
export type MessageView = Thread["root"];
export type TaskView = NonNullable<MessageView["task"]>;
export type TaskState = TaskView["state"];
export type ThreadSummary = FunctionReturnType<typeof api.board.threads>["threads"][number];
export type ActivityRow = FunctionReturnType<typeof api.board.activity>["rows"][number];
export type Me = NonNullable<FunctionReturnType<typeof api.board.me>>;

export const TASK_STATES: TaskState[] = [
  "waiting",
  "ready",
  "claimed",
  "blocked",
  "completed",
  "failed",
  "canceled",
];

/** "user:toan+claude" -> { name: "claude", via: "toan" }. */
export function actorParts(actor: string): { name: string; via: string | null } {
  const [principal, profile] = actor.split("+", 2) as [string, string | undefined];
  const handle = principal.includes(":") ? principal.slice(principal.indexOf(":") + 1) : principal;
  return profile ? { name: profile, via: handle } : { name: handle, via: null };
}

export function actorName(actor: string): string {
  const { name, via } = actorParts(actor);
  return via ? `${name} via ${via}` : name;
}

/** A short age in the browser's time zone ("now", "3m", "2h", "5d", "Dec 1"). See lib/time. */
export function ago(at: number, now: number): string {
  return formatAgo(at, now, browserTimeZone());
}

/** "Today", "Yesterday" or the date, in the browser's time zone. See lib/time. */
export function dayLabel(at: number): string {
  return formatDay(at, browserTimeZone());
}

export function titleOf(text: string): string {
  const line =
    text
      .split("\n")
      .find((l) => l.trim().length > 0)
      ?.trim() ?? "";
  return line
    .replace(/^#+\s*/, "")
    .replace(/\*\*|`/g, "")
    .replace(/@\[([^\]]+)\]/g, (_m, a: string) => `@${actorParts(a).name}`);
}

export function errorText(error: unknown): string {
  if (error instanceof ConvexError) {
    const data = error.data as { message?: string } | string;
    return typeof data === "string" ? data : (data.message ?? "Something went wrong.");
  }
  return error instanceof Error
    ? error.message.replace(/^\[CONVEX [^\]]+\]\s*/, "").split("\n")[0]!
    : String(error);
}

export function errorCode(error: unknown): string | null {
  return error instanceof ConvexError ? ((error.data as { code?: string }).code ?? null) : null;
}

export function newKey(): string {
  return crypto.randomUUID();
}

/** A claim token: 32 random bytes as 43 base64url characters, made in this tab. */
export function newClaimToken(): string {
  return base64urlnopad.encode(randomBytes(32));
}

/** "kind=bug, area=db" -> { kind: "bug", area: "db" }. */
export function parseLabels(input: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const part of input.split(/[,\n]/)) {
    const trimmed = part.trim();
    if (!trimmed) continue;
    const at = trimmed.indexOf("=");
    if (at < 1) throw new Error(`Write labels as key=value, not "${trimmed}".`);
    out[trimmed.slice(0, at).trim()] = trimmed.slice(at + 1).trim();
  }
  return out;
}

/** "#3 #5, 7" -> ["3", "5", "7"]. */
export function parseNeeds(input: string): string[] {
  return input
    .split(/[\s,]+/)
    .map((s) => s.trim().replace(/^#/, ""))
    .filter(Boolean);
}

// The tab's claim tokens live in session storage: a reload keeps them, closing the tab drops them.
// Screens watch them through useHeldClaim, so a new claim shows its actions at once.
const claimKey = (board: string, id: string) => `factory.claim.${board}.${id}`;
const claimListeners = new Set<() => void>();
const notifyClaims = () => {
  for (const listener of claimListeners) listener();
};
const subscribeClaims = (listener: () => void) => {
  claimListeners.add(listener);
  return () => {
    claimListeners.delete(listener);
  };
};

export interface HeldClaim {
  token: string;
  epoch: number;
}

export const claims = {
  set(board: string, id: string, value: HeldClaim) {
    sessionStorage.setItem(claimKey(board, id), JSON.stringify(value));
    notifyClaims();
  },
  clear(board: string, id: string) {
    sessionStorage.removeItem(claimKey(board, id));
    notifyClaims();
  },
};

/** The claim this tab holds on a task, if any. */
export function useHeldClaim(board: string, id: string): HeldClaim | null {
  const raw = useSyncExternalStore(
    subscribeClaims,
    () => sessionStorage.getItem(claimKey(board, id)),
    () => null,
  );
  return raw ? (JSON.parse(raw) as HeldClaim) : null;
}

export function stateText(task: TaskView): string {
  if (task.state === "blocked" && task.hold) return `blocked · ${task.hold.kind ?? "held"}`;
  if (task.state === "waiting" && task.needs.length > 0)
    return `waiting · needs ${task.needs.map((n) => `#${n}`).join(" ")}`;
  return task.state;
}
