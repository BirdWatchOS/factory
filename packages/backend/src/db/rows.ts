// The rows of the database's tables (migrations/*.sql), as the app reads them: camelCase keys,
// times as milliseconds, jsonb columns as plain values. A column that may be empty is null.

export interface Author {
  actor: string;
  principal: string;
  profile: string | null;
}

export type Role = "owner" | "member";
export type TaskState =
  | "waiting"
  | "ready"
  | "claimed"
  | "blocked"
  | "completed"
  | "failed"
  | "canceled";
export type Permission = "read" | "post" | "react" | "label" | "manage";
export interface GrantEntry {
  channel: string;
  can: Permission[];
}
/** Who can find a members-only channel: everyone in the board, or only its members. */
export type ChannelVisibility = "public" | "private";

/** A person who may sign in. principal = "user:<handle>". */
export interface Person {
  id: string;
  authUserId: string;
  email: string;
  name: string;
  handle: string;
  role: Role;
  createdAt: number;
  disabledAt: number | null;
  /**
   * A load-test person's board: the one board where they are listed (lib/people.ts listedOn).
   * null for everyone else.
   */
  loadBoardId: string | null;
  /** The profile photo: a file (files.id) with purpose avatar. null when none. */
  avatarFile: string | null;
}

/** An API token. A person token acts as that person; a service key as service:<name>. */
export interface Token {
  id: string;
  kind: "person" | "service";
  name: string;
  principal: string;
  hash: string;
  hint: string;
  can: GrantEntry[] | null;
  createdBy: string;
  createdAt: number;
  lastUsedAt: number | null;
  revokedAt: number | null;
}

/** A principal or profile that has acted. actor = principal or principal+profile. */
export interface Actor {
  id: string;
  actor: string;
  principal: string;
  profile: string | null;
  handle: string;
  kind: "person" | "agent" | "service";
  firstSeenAt: number;
  lastSeenAt: number;
}

export interface Board {
  id: string;
  name: string;
  key: string;
  nextMessage: number;
  nextSeq: number;
  createdAt: number;
  createdBy: string;
}

/**
 * A channel. With memberCount null it is an everyone channel; otherwise a members-only channel
 * whose members are channel_members rows. visibility null means public.
 */
export interface Channel {
  id: string;
  boardId: string;
  path: string;
  createdAt: number;
  createdBy: string;
  threadCount: number;
  lastActivityAt: number;
  visibility: ChannelVisibility | null;
  memberCount: number | null;
  topic: string | null;
  description: string | null;
  updatedAt: number | null;
}

export interface ChannelMember {
  id: string;
  boardId: string;
  channel: string;
  principal: string;
  addedBy: string;
  addedAt: number;
}

export interface Label {
  key: string;
  value: string;
}
export interface Reaction {
  emoji: string;
  actors: string[];
}

/** A root (re null) or a reply. Thread fields are kept on roots only. */
export interface Message {
  id: string;
  boardId: string;
  n: number;
  channel: string;
  re: number | null;
  replyTo: number | null;
  title: string | null;
  text: string;
  author: Author;
  labels: Label[];
  reactions: Reaction[];
  mentions: string[];
  createdAt: number;
  editedAt: number | null;
  deleted: boolean;
  deletedBy: string | null;
  revision: number;
  version: number;
  replyCount: number;
  lastReplyN: number | null;
  lastPostN: number;
  lastActivityAt: number;
  isTask: boolean;
  /** Roots only: up to 5 distinct reply authors, newest first. */
  replyActors: string[] | null;
  /** The idempotency key the message was created with, so a client can match its pending row. */
  clientKey: string | null;
}

export interface Link {
  id: string;
  boardId: string;
  a: number;
  b: number;
  by: string;
  at: number;
}

export interface TaskClaim {
  actor: string;
  principal: string;
  until: number;
  tokenSha256: string;
}
export interface TaskHold {
  kind: string | null;
  reason: string;
  by: string;
  at: number;
}

/** Task state for a root that is a task. n is the root's message number. */
export interface Task {
  id: string;
  boardId: string;
  n: number;
  channel: string;
  state: TaskState;
  owner: string;
  createdBy: string;
  assignee: string | null;
  assigneePrincipal: string | null;
  needs: number[];
  epoch: number;
  claim: TaskClaim | null;
  hold: TaskHold | null;
  result: string | null;
  reason: string | null;
  createdAt: number;
  updatedAt: number;
}

export interface TaskNeed {
  id: string;
  boardId: string;
  task: number;
  need: number;
}

/** One entry in the board's ordered log. by = null only for events the board causes itself. */
export interface BoardEvent {
  id: string;
  boardId: string;
  seq: number;
  type: string;
  at: number;
  by: Author | null;
  subject: number | null;
  channel: string | null;
  payload: Record<string, unknown>;
  cause: string | null;
}

export interface Mention {
  id: string;
  boardId: string;
  n: number;
  root: number;
  actor: string;
  principal: string;
  by: string;
  at: number;
  channel: string | null;
}

export interface ChannelRead {
  id: string;
  boardId: string;
  principal: string;
  channel: string;
  readThroughN: number;
  updatedAt: number;
}

export interface ThreadRead {
  id: string;
  boardId: string;
  principal: string;
  root: number;
  readThroughN: number;
  updatedAt: number;
}

export interface Invite {
  id: string;
  email: string;
  role: Role;
  tokenHash: string;
  invitedBy: string;
  invitedByName: string;
  createdAt: number;
  expiresAt: number;
  lastSentAt: number;
  acceptedAt: number | null;
  revokedAt: number | null;
}

export interface AuthLimit {
  id: string;
  key: string;
  count: number;
  windowStart: number;
  updatedAt: number;
}

export interface IdempotencyKey {
  id: string;
  boardId: string;
  actor: string;
  key: string;
  requestHash: string;
  response: unknown;
  createdAt: number;
}

/**
 * A machine (D131, D132, D136): a real computer that runs its owner's sessions. owner is the
 * person's principal (user:<handle>); only their sessions run on it. Its secret is derived, never
 * stored; its power state, heartbeat and subscription login are live facts outside Postgres.
 */
export interface Machine {
  id: string;
  /** A lowercase UUID made by the server. It names the machine's Redis keys. */
  machineId: string;
  owner: string;
  /** The owner's label, 1 to 60 characters. */
  name: string;
  machineProvider: "google-cloud";
  /** The machine provider's name for it: <MACHINE_NAME_PREFIX><machineId>. */
  instance: string;
  zone: string;
  /** Which derived machine secret is current. */
  secretVersion: number;
  /** When the first signed heartbeat was seen and the bootstrap metadata removed. */
  enrolledAt: number | null;
  createdBy: string;
  createdAt: number;
  /** Soft delete: old sessions keep their machine and say it is gone. */
  deletedAt: number | null;
}

/**
 * A chat session (D122). Its events live in Redis (D120). Its host, harness, model provider, model
 * and auth method are fixed when it starts. A sandbox session has a sandboxName and the API key
 * auth method; a machine session has a machineId instead.
 */
export interface HarnessSession {
  id: string;
  sessionId: string;
  owner: string;
  title: string;
  sandboxName: string | null;
  conversationId: string;
  createdAt: number;
  lastTurnAt: number;
  /**
   * Automatic continues in a row after chat turns that reach the chat turn time limit: 0 (off)
   * to 10.
   */
  continueLimit: number;
  host: "sandbox" | "machine";
  machineId: string | null;
  harness: "claude-code";
  modelProvider: "anthropic";
  /** An alias the harness accepts, such as "opus"; null means the harness's default. */
  model: string | null;
  authMethod: "api_key" | "subscription";
}

/**
 * One audit log row (lib/audit.ts): a security or admin action, who did it (actor), what it
 * acted on (target), and the request's IP address and browser when it came from one.
 */
export interface AuditEntry {
  id: string;
  at: number;
  actor: string;
  action: string;
  target: string | null;
  ip: string | null;
  userAgent: string | null;
  details: Record<string, unknown>;
}

export type FilePurpose = "attachment" | "avatar" | "emoji" | "export";
export type FileState = "pending" | "ready" | "deleted";
export type PreviewState = "none" | "pending" | "ready" | "failed";
export type ScanState = "off" | "pending" | "clean" | "threat" | "failed";

/**
 * An upload stored in S3 (lib/files.ts). key is the final key; the bytes wait under
 * incoming/<board id or "people">/<id> until the upload finish copies them there. Its id is
 * att_ and 16 base32 characters, never a UUID, so db.get does not read it.
 */
export interface FileRow {
  id: string;
  /** null for profile photos (and later, emoji and exports). */
  boardId: string | null;
  purpose: FilePurpose;
  key: string;
  name: string;
  declaredType: string;
  /** The checked type, set at the upload finish. */
  type: string | null;
  size: number;
  /** The final copy's ETag; while pending, the uploaded object's ETag a finish claimed. */
  etag: string | null;
  width: number | null;
  height: number | null;
  durationMs: number | null;
  animated: boolean;
  hasAlpha: boolean;
  /** Lines in the first 64 KB of a text file, at most 12. */
  textLines: number | null;
  /** ThumbHash, base64. */
  placeholder: string | null;
  previewKey: string | null;
  previewState: PreviewState;
  previewAttempts: number;
  previewTriedAt: number | null;
  state: FileState;
  scan: ScanState;
  /** The actor that started the upload. */
  uploadedBy: string;
  /** That actor's principal. */
  principal: string;
  /** The upload start's idempotency key and request hash. */
  clientKey: string | null;
  requestHash: string | null;
  /** When the latest upload form ends. */
  formExpiresAt: number | null;
  createdAt: number;
  readyAt: number | null;
  deletedAt: number | null;
  /** When the purge job removed its objects; null on a deleted row means "remove them again". */
  purgedAt: number | null;
}

/** A file carried by a message (no id column: the key is board_id, n, position). */
export interface MessageFileRow {
  boardId: string;
  n: number;
  fileId: string;
  position: number;
  channel: string;
  /** The thread's or task's root: re ?? n. */
  root: number;
  /** The message's author actor. */
  sharedBy: string;
  createdAt: number;
}

/** Every app table by its SQL name. Better Auth's auth_* tables are Better Auth's own. */
export interface Tables {
  people: Person;
  tokens: Token;
  actors: Actor;
  boards: Board;
  channels: Channel;
  channel_members: ChannelMember;
  messages: Message;
  links: Link;
  tasks: Task;
  task_needs: TaskNeed;
  events: BoardEvent;
  mentions: Mention;
  channel_reads: ChannelRead;
  thread_reads: ThreadRead;
  invites: Invite;
  auth_limits: AuthLimit;
  idempotency: IdempotencyKey;
  harness_sessions: HarnessSession;
  machines: Machine;
  audit_log: AuditEntry;
  files: FileRow;
  message_files: MessageFileRow;
}

export type TableName = keyof Tables;
/** A new row: the id is made by the database unless given. */
export type NewRow<T extends TableName> = Omit<Tables[T], "id"> & { id?: string };
export type RowPatch<T extends TableName> = Partial<Omit<Tables[T], "id">>;
