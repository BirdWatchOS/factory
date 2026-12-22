// Types and small helpers for the board viewer.
import { isBoardError } from "@birdwatch/factory-backend/lib/errors";
import { MarkdownManager } from "@tiptap/markdown";

import type { api, FunctionReturnType } from "~/lib/api";

export type Thread = NonNullable<FunctionReturnType<typeof api.board.thread>>;
export type MessageView = Thread["root"];
export type TaskView = NonNullable<MessageView["task"]>;
export type TaskStatus = TaskView["status"];
export type TaskPriority = TaskView["priority"];
export type ActivityRow = FunctionReturnType<typeof api.board.activity>["rows"][number];

export const TASK_STATUS_IDS: TaskStatus[] = [
  "backlog",
  "todo",
  "in_progress",
  "in_review",
  "done",
  "canceled",
];

/**
 * What a root is: a task, a thread in a channel, or a direct message. The server says so in
 * `kind`; a view from before it did is a task when it has a task or no channel.
 */
export function rootKind(
  view: Pick<MessageView, "kind" | "task" | "channel">,
): "task" | "thread" | "direct" {
  if (view.kind) return view.kind;
  return view.task || view.channel === null ? "task" : "thread";
}

/** The profile of a task run's actor, user:<sender>+task-run (Send to agent, D150). */
export const TASK_RUN_PROFILE = "task-run";

/** A task run's actor is shown as Claude, via its sender: "Claude via Maya". */
export const TASK_RUN_NAME = "Claude";

/**
 * "user:toan+claude" -> { name: "claude", via: "toan" }; a task run's actor
 * "user:toan+task-run" -> { name: "Claude", via: "toan" }.
 */
export function actorParts(actor: string): { name: string; via: string | null } {
  const [principal, profile] = actor.split("+", 2) as [string, string | undefined];
  const handle = principal.includes(":") ? principal.slice(principal.indexOf(":") + 1) : principal;
  if (profile === TASK_RUN_PROFILE) return { name: TASK_RUN_NAME, via: handle };
  return profile ? { name: profile, via: handle } : { name: handle, via: null };
}

export function actorName(actor: string): string {
  const { name, via } = actorParts(actor);
  return via ? `${name} via ${via}` : name;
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
  // The Markdown lexer works without a DOM, so this helper can also run in unit tests.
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

/** The code the server answers with when a function failed on a bug, not a board rule. */
const INTERNAL = "internal";

/**
 * What to tell a person about an error. A BoardError carries a message written for people;
 * anything else (a server bug, a timeout, a network failure) gets a plain sentence, and the
 * details go to errorReference and errorDetails.
 */
export function errorText(error: unknown, fallback: string = GENERIC_ERROR): string {
  if (isBoardError(error) && error.data.code !== INTERNAL) return error.data.message;
  return fallback;
}

/** A request ID in an error's message ("[Request ID: 2f5c…]"), for support. */
export function errorReference(error: unknown): string | null {
  const message = error instanceof Error ? error.message : typeof error === "string" ? error : "";
  return /\[Request ID: ([^\]\s]+)\]/.exec(message)?.[1] ?? null;
}

/** The raw error message, for an error screen's details. */
export function errorDetails(error: unknown): string {
  if (error instanceof Error) return error.message || error.name;
  return String(error ?? "No details.");
}

/** A BoardError's code ("not_found", "task_changed"), or null for any other error. */
export function errorCode(error: unknown): string | null {
  return isBoardError(error) && error.data.code !== INTERNAL ? error.data.code : null;
}

export function newKey(): string {
  return crypto.randomUUID();
}

/** A label key as the server takes it (packages/backend/src/lib/validate.ts labelKey). */
const LABEL_KEY = /^[a-z0-9][a-z0-9_.-]{0,63}$/;
/** The longest label value the server takes (labelValue). */
const LABEL_VALUE_MAX = 256;

/**
 * One label, written key: value, as the board shows it, or key=value: the first = or : splits it
 * (a key never holds either). The key is lowercased, as the server keeps keys. Throws, with the
 * words to show, for text the server would refuse: no key, a key with other characters, a key
 * under board., no value or a value over 256 characters. A web address on its own
 * ("https://example.com") is refused, not read as the label https: //example.com;
 * "link: https://example.com" is fine. Every place that takes typed labels reads them here.
 */
export function parseLabel(text: string): { key: string; value: string } {
  const trimmed = text.trim();
  const at = trimmed.search(/[=:]/);
  if (at < 1) throw new Error(`Write labels as key: value, not "${trimmed}".`);
  const value = trimmed.slice(at + 1).trim();
  if (trimmed[at] === ":" && value.startsWith("//")) {
    throw new Error(`Write labels as key: value, such as "link: ${trimmed}".`);
  }
  const key = trimmed.slice(0, at).trim().toLowerCase();
  if (key.startsWith("board."))
    throw new Error("Labels that start with board. belong to the board.");
  if (!LABEL_KEY.test(key)) {
    throw new Error(
      `A label's name is up to 64 letters a to z, digits, dots, dashes and underscores, not "${key}".`,
    );
  }
  if (!value) throw new Error(`Write a value after "${key}:", such as "${key}: yes".`);
  if (value.length > LABEL_VALUE_MAX) {
    throw new Error(`A label's value is ${LABEL_VALUE_MAX} characters at most.`);
  }
  return { key, value };
}

/**
 * "kind=bug, area: db" -> { kind: "bug", area: "db" }: labels split by commas or new lines, each
 * read by parseLabel (which throws for one the server would refuse).
 */
export function parseLabels(input: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const part of input.split(/[,\n]/)) {
    if (!part.trim()) continue;
    const { key, value } = parseLabel(part);
    out[key] = value;
  }
  return out;
}
