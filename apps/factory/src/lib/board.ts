// Types and small helpers for the board viewer.
import { randomBytes } from "@noble/hashes/utils.js";
import { base64urlnopad } from "@scure/base";
import { MarkdownManager } from "@tiptap/markdown";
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

// Markdown syntax that plain-text views (titles, previews, announcements) leave out. Regexes, not
// a parser: no Markdown parser is an app dependency, and a title needs only the words.
const FENCE_LINE = /^\s*(?:`{3,}|~{3,})/;
const RULE_LINE = /^\s{0,3}(?:([-*_=])[ \t]*){3,}$|^\s{0,3}(?:=+|-+)[ \t]*$/;
const TABLE_RULE = /^\s*\|?(?:\s*:?-+:?\s*\|)+\s*:?-*:?\s*\|?\s*$/;
const LINE_MARKERS =
  /^\s*(?:>\s?|#{1,6}(?:\s+|$)|[-*+]\s+(?:\[[ xX]\]\s+)?|\d{1,9}[.)]\s+(?:\[[ xX]\]\s+)?)/;
const INLINE_RULES: [RegExp, string][] = [
  // Images and links keep their text: ![alt](src), [text](url), [text][ref].
  [/!\[([^\]]*)\]\([^)]*\)/g, "$1"],
  [/(?<!@)\[([^\]]+)\]\([^)]*\)/g, "$1"],
  [/(?<!@)\[([^\]]+)\]\[[^\]]*\]/g, "$1"],
  // Autolinks keep the address; other HTML tags go.
  [/<((?:https?|mailto):[^>\s]+)>/gi, "$1"],
  [/<\/?[a-z][^>]*>/gi, ""],
  // Bold, italic and strikethrough markers. Underscores inside words (snake_case) stay.
  [/(\*\*|__)(?=\S)(.+?)(?<=\S)\1/g, "$2"],
  [/\*(?=\S)(.+?)(?<=\S)\*/g, "$1"],
  [/(?<![\p{L}\p{N}])_(?=\S)(.+?)(?<=\S)_(?![\p{L}\p{N}])/gu, "$1"],
  [/~~?(?=\S)(.+?)(?<=\S)~~?/g, "$1"],
];

/** One line of Markdown as plain words: no block markers or inline syntax. */
function plainLine(line: string): string {
  if (FENCE_LINE.test(line) || RULE_LINE.test(line) || TABLE_RULE.test(line)) return "";
  // A heading's closing hashes ("## Plan ##").
  let out = /^\s{0,3}#{1,6}(?:\s|$)/.test(line) ? line.replace(/\s+#+\s*$/, "") : line;
  for (let previous = ""; previous !== out;) {
    previous = out;
    out = out.replace(LINE_MARKERS, "");
  }
  // Inline code and escaped characters stay as written: set them aside while the rules run.
  const kept: string[] = [];
  const keep = (text: string) => {
    kept.push(text);
    return `\u0000${kept.length - 1}\u0000`;
  };
  out = out
    .replace(/(`+)([^`]+?)\1/g, (_m, _ticks: string, inner: string) => keep(inner))
    .replace(/\\([!-/:-@[-`{-~])/g, (_m, char: string) => keep(char));
  for (const [pattern, replacement] of INLINE_RULES) out = out.replace(pattern, replacement);
  out = out.replace(/\u0000(\d+)\u0000/g, (_m, index: string) => kept[Number(index)] ?? "");
  if (/^\s*\|.*\|\s*$/.test(out)) out = out.trim().slice(1, -1).split("|").join("  ");
  return out.replace(/\s+/g, " ").trim();
}

/** A stored mention ("@[user:toan+claude]") as the name people see ("@claude"). */
function mentionNames(text: string): string {
  return text.replace(/@\[([^\]\s]+)\]/g, (_m, a: string) => `@${actorParts(a).name}`);
}

/**
 * A message's first line of words, for tab titles, row labels and announcements: Markdown syntax
 * removed and mentions shown as @name.
 */
export function titleOf(text: string): string {
  for (const line of text.split("\n")) {
    const plain = plainLine(line);
    if (plain) return mentionNames(plain);
  }
  return "";
}

let briefLexer: MarkdownManager["instance"]["Lexer"] | undefined;

/** Extract a title only from a prose block, leaving tables, code and other blocks intact. */
export function splitBrief(text: string): { title: string | null; description: string } {
  const trimmed = text.trim();
  if (!trimmed) return { title: null, description: "" };
  // MarkdownManager and marked's lexer also run without a DOM during server rendering.
  const tokens = (briefLexer ??= new MarkdownManager().instance.Lexer).lex(trimmed);
  const index = tokens.findIndex((token) => token.type !== "space");
  const first = tokens[index];
  const rest = tokens
    .slice(index + 1)
    .map((token) => token.raw)
    .join("");
  if (first?.type === "heading") {
    return { title: first.text.trim(), description: rest.trim() };
  }
  if (first?.type === "paragraph") {
    const title = first.text.split("\n")[0] ?? "";
    const newline = first.raw.indexOf("\n");
    const remainingParagraph = newline < 0 ? "" : first.raw.slice(newline + 1);
    return { title: title.trim(), description: (remainingParagraph + rest).trim() };
  }
  return { title: null, description: trimmed };
}

/**
 * A whole message as one line of words, for clamped previews: Markdown syntax removed, lines
 * joined with spaces. Mentions stay stored (@[actor]) so the preview can show them as chips.
 */
export function previewOf(text: string): string {
  return text.split("\n").map(plainLine).filter(Boolean).join(" ");
}

const GENERIC_ERROR = "Something went wrong. Try again.";

/**
 * What to tell a person about an error. A ConvexError carries a message written for people;
 * anything else (a server bug, a timeout, a network failure) gets a plain sentence, and the
 * details go to errorReference and errorDetails.
 */
export function errorText(error: unknown, fallback: string = GENERIC_ERROR): string {
  if (error instanceof ConvexError) {
    const data = error.data as { message?: string } | string | null;
    if (typeof data === "string") return data;
    return data?.message ?? fallback;
  }
  return fallback;
}

/** The server's request ID in a Convex error ("[Request ID: 2f5c…]"), for support. */
export function errorReference(error: unknown): string | null {
  const message = error instanceof Error ? error.message : typeof error === "string" ? error : "";
  return /\[Request ID: ([^\]\s]+)\]/.exec(message)?.[1] ?? null;
}

/** The raw error message, for an error screen's details. */
export function errorDetails(error: unknown): string {
  if (error instanceof Error) return error.message || error.name;
  return String(error ?? "No details.");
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
