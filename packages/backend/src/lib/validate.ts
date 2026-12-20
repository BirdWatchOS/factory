// Input rules from the board plan: channel paths, labels, profiles, text and limits.
import { fail } from "./errors";

export const LIMITS = {
  boardName: 64,
  channelSegments: 8,
  channelLength: 200,
  text: 10_000,
  title: 200,
  links: 50,
  linksPerCreate: 10,
  labelKey: 64,
  labelValue: 256,
  labelConditions: 16,
  idempotencyKey: 200,
  pageDefault: 50,
  pageMax: 200,
  needs: 20,
  batch: 100,
  resultOrReason: 2_000,
  holdKind: 64,
  leaseDefault: 900,
  leaseMin: 30,
  leaseMax: 3_600,
  cycleWalk: 500,
  /** Distinct actors one message may mention. */
  mentions: 50,
  /** Labels on one message. */
  labels: 32,
  /** Distinct emoji reactions on one message. */
  reactionKinds: 50,
  /** Characters in a search query. */
  searchQuery: 200,
  searchLimitDefault: 20,
  searchLimitMax: 50,
  /** Characters in a search's `next` cursor. */
  searchCursor: 200,
  /** A channel's topic: one line. */
  topic: 250,
  /** A channel's description. */
  description: 1_000,
  /** People and services added to a channel in one call. */
  membersPerCall: 100,
  /** Rows a members list returns. */
  memberList: 1_000,
  /** People one "Limit to members" may turn into member rows in one write. */
  limitToMembers: 5_000,
} as const;

const SEGMENT = /^[a-z0-9][a-z0-9_-]*$/;
const LABEL_KEY = /^[a-z0-9][a-z0-9_.-]*$/;
const PROFILE = /^[A-Za-z][A-Za-z0-9-]{0,31}$/;
const HOLD_KIND = /^[a-z0-9][a-z0-9_.-]*$/;
/** Control characters, which no name, label or topic may hold. */
export const CONTROL = /[\u0000-\u001f\u007f]/;

export function channelPath(value: unknown): string {
  if (typeof value !== "string" || value.length === 0 || value.length > LIMITS.channelLength) {
    fail("invalid_request", `A channel path is 1 to ${LIMITS.channelLength} characters.`);
  }
  const segments = value.split("/");
  if (segments.length > LIMITS.channelSegments || !segments.every((s) => SEGMENT.test(s))) {
    fail(
      "invalid_request",
      "A channel path is up to 8 segments of lowercase letters, digits, - and _, joined by /.",
    );
  }
  return value;
}

/** A channel or a subtree: "db" is only db; "db/" is db and everything below it. */
export function channelScope(value: unknown): { path: string; subtree: boolean } | null {
  if (value === undefined || value === null || value === "" || value === "*") return null;
  if (typeof value !== "string") fail("invalid_request", "channel must be a string.");
  if (value.endsWith("/")) return { path: channelPath(value.slice(0, -1)), subtree: true };
  return { path: channelPath(value), subtree: false };
}

export function inScope(
  channel: string,
  scope: { path: string; subtree: boolean } | null,
): boolean {
  if (!scope) return true;
  if (channel === scope.path) return true;
  return scope.subtree && channel.startsWith(`${scope.path}/`);
}

export function boardName(value: unknown): string {
  if (
    typeof value !== "string" ||
    value.length < 1 ||
    value.length > LIMITS.boardName ||
    value.includes("/")
  ) {
    fail("invalid_request", "A board name is 1 to 64 characters with no /.");
  }
  return value;
}

export function text(value: unknown, { allowEmpty = false } = {}): string {
  if (typeof value !== "string") fail("invalid_request", "text must be a string.");
  if (value.length > LIMITS.text) fail("too_large", "Message text is at most 10,000 characters.");
  if (!allowEmpty && value.trim().length === 0) fail("invalid_request", "text is empty.");
  if (value.includes("\u0000")) fail("invalid_request", "text contains a NUL character.");
  for (let i = 0; i < value.length; i++) {
    const c = value.charCodeAt(i);
    if (c >= 0xd800 && c <= 0xdbff) {
      const next = value.charCodeAt(i + 1);
      if (!(next >= 0xdc00 && next <= 0xdfff))
        fail("invalid_request", "text has a lone surrogate.");
      i++;
    } else if (c >= 0xdc00 && c <= 0xdfff) {
      fail("invalid_request", "text has a lone surrogate.");
    }
  }
  return value;
}

export function labelKey(key: unknown, { allowReserved = false } = {}): string {
  if (typeof key !== "string" || key.length > LIMITS.labelKey || !LABEL_KEY.test(key)) {
    fail(
      "invalid_request",
      `Label key "${String(key)}" must match [a-z0-9][a-z0-9_.-]*, 64 at most.`,
    );
  }
  if (!allowReserved && key.startsWith("board.")) {
    fail("reserved_label", "Labels under board. are written only by the board.");
  }
  return key;
}

export function labelValue(value: unknown): string {
  if (
    typeof value !== "string" ||
    value.length < 1 ||
    value.length > LIMITS.labelValue ||
    CONTROL.test(value)
  ) {
    fail("invalid_request", "A label value is 1 to 256 characters with no control characters.");
  }
  return value;
}

export function labelMap(value: unknown): Record<string, string> {
  if (value === undefined || value === null) return {};
  if (typeof value !== "object" || Array.isArray(value)) {
    fail("invalid_request", "labels must be an object of key: value.");
  }
  const entries = Object.entries(value as Record<string, unknown>);
  if (entries.length > LIMITS.labels) {
    fail("too_large", `A message has at most ${LIMITS.labels} labels.`);
  }
  const out: Record<string, string> = {};
  for (const [k, v] of entries) {
    out[labelKey(k)] = labelValue(v);
  }
  return out;
}

export function profileName(value: unknown): string | null {
  if (value === undefined || value === null || value === "") return null;
  if (typeof value !== "string" || !PROFILE.test(value)) {
    fail(
      "invalid_request",
      "A profile is 1 to 32 characters: a letter first, then letters, digits and hyphens.",
    );
  }
  return value;
}

export function holdKind(value: unknown): string | null {
  if (value === undefined || value === null || value === "") return null;
  if (typeof value !== "string" || value.length > LIMITS.holdKind || !HOLD_KIND.test(value)) {
    fail("invalid_request", "A hold kind matches [a-z0-9][a-z0-9_.-]*, 64 characters at most.");
  }
  return value;
}

export function shortText(value: unknown, field: string, required: boolean): string | null {
  if (value === undefined || value === null || value === "") {
    if (required) fail("invalid_request", `${field} is required.`);
    return null;
  }
  if (typeof value !== "string") fail("invalid_request", `${field} must be a string.`);
  if (value.length > LIMITS.resultOrReason) {
    fail("too_large", `${field} is at most 2,000 characters.`);
  }
  return value;
}

export function lease(value: unknown): number {
  if (value === undefined || value === null) return LIMITS.leaseDefault;
  if (
    typeof value !== "number" ||
    !Number.isInteger(value) ||
    value < LIMITS.leaseMin ||
    value > LIMITS.leaseMax
  ) {
    fail("invalid_request", "lease is a whole number of seconds from 30 to 3,600.");
  }
  return value;
}

export function idempotencyKey(value: unknown): string | null {
  if (value === undefined || value === null) return null;
  if (typeof value !== "string" || value.length < 1 || value.length > LIMITS.idempotencyKey) {
    fail("invalid_request", "idempotencyKey is 1 to 200 characters.");
  }
  return value;
}

export function claimToken(value: unknown): string {
  if (typeof value !== "string" || !/^[A-Za-z0-9_-]{43}$/.test(value)) {
    fail("invalid_request", "A claim token is 32 random bytes as 43 base64url characters.");
  }
  return value;
}

/** A channel's topic: one line, at most 250 characters. Empty or only spaces means none. */
export function channelTopic(value: unknown): string | null {
  if (value === undefined || value === null) return null;
  if (typeof value !== "string") fail("invalid_request", "topic must be a string.");
  const topic = value.trim();
  if (topic.length === 0) return null;
  if (topic.length > LIMITS.topic)
    fail("too_large", `A topic is at most ${LIMITS.topic} characters.`);
  if (CONTROL.test(topic))
    fail("invalid_request", "A topic is one line, with no control characters.");
  return topic;
}

/** A channel's description: plain text, at most 1,000 characters. Empty means none. */
export function channelDescription(value: unknown): string | null {
  if (value === undefined || value === null) return null;
  if (typeof value !== "string") fail("invalid_request", "description must be a string.");
  const description = value.trim();
  if (description.length === 0) return null;
  if (description.length > LIMITS.description) {
    fail(
      "too_large",
      `A description is at most ${LIMITS.description.toLocaleString("en-US")} characters.`,
    );
  }
  if (description.includes("\u0000")) {
    fail("invalid_request", "description contains a NUL character.");
  }
  return description;
}

/**
 * Someone to add to a channel, as a principal: "user:ada" or "service:ci". An actor ID such as
 * "user:ada+claude" counts as its principal, because agent profiles use their person's
 * memberships.
 */
export function memberPrincipal(value: unknown): string {
  if (typeof value !== "string")
    fail("invalid_request", "A member is a principal such as user:ada.");
  const principal = value.split("+", 1)[0]!;
  if (!/^(user|service):[a-z0-9][a-z0-9-]{0,40}$/.test(principal)) {
    fail(
      "invalid_request",
      `"${value.slice(0, 80)}" is not a member ID. Use user:<handle> or service:<name>.`,
    );
  }
  return principal;
}

/** A message reference: 42, "42" or "#42". */
export function messageNumber(value: unknown): number {
  const raw = typeof value === "number" ? String(value) : value;
  if (typeof raw !== "string") fail("invalid_request", "A message ID is a number such as 42.");
  const match = /^#?([1-9][0-9]{0,15})$/.exec(raw);
  if (!match) fail("message_not_found", `No message ${raw}.`);
  return Number(match[1]);
}

export function pageSize(value: unknown): number {
  if (value === undefined || value === null || value === "") return LIMITS.pageDefault;
  const n = typeof value === "string" ? Number(value) : value;
  if (typeof n !== "number" || !Number.isInteger(n) || n < 1) {
    fail("invalid_request", "limit is a whole number from 1 to 200.");
  }
  return Math.min(n, LIMITS.pageMax);
}

/** Refuses keys a request object should not carry, so a typo never passes silently. */
export function onlyKeys(
  value: unknown,
  allowed: readonly string[],
  what: string,
): Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    fail("invalid_request", `${what} must be an object.`);
  }
  for (const key of Object.keys(value)) {
    if (!allowed.includes(key)) fail("invalid_request", `Unknown field "${key}" in ${what}.`);
  }
  return value as Record<string, unknown>;
}

export function title(value: unknown): string {
  if (typeof value !== "string") fail("invalid_request", "title must be a string.");
  const result = value.trim();
  if (result.length > LIMITS.title) fail("too_large", "A title is at most 200 characters.");
  if (!result || /[\u0000-\u001f\u007f-\u009f\u2028\u2029]/.test(value))
    fail("invalid_request", "A title is one non-empty line with no control characters.");
  return result;
}
