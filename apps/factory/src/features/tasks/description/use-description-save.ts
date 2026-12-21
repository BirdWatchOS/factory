// Saving a task description as you type (D153; docs/plans/board/04-tasks.md):
//
// - 800 ms after the last change, and at least every 5 s while typing goes on; also on blur,
//   Escape, closing the panel and leaving the page (with fetch keepalive, for a body under
//   about 60 KB; a bigger one stays in the draft below and is offered on reopen).
// - One save at a time; what changes during a save goes next.
// - Every unsaved draft is kept on this device (localStorage) with the text and revision it
//   started from, until the server confirms it, so a crash or an offline spell loses nothing.
// - A save names the revision its draft started from. When someone saved meanwhile (409), the
//   draft is merged with their text (merge.ts) and saved again with no dialog; only changes to the
//   same lines pause saving and ask (the Compare dialog). Refusals that saving again cannot fix
//   (403, 404, 413) keep the draft and stop until the text changes.
//
// DescriptionSaver holds the rules without React, so tests drive it with fake timers.
import { BoardError } from "@birdwatch/factory-backend/lib/errors";

import { mergeDescriptions } from "./merge";

/** A save's wait after the last change. */
export const DEBOUNCE_MS = 800;
/** The longest wait while typing goes on. */
export const MAX_WAIT_MS = 5_000;
/** The wait before a save that failed on the network is tried again. */
export const RETRY_MS = 5_000;
/** Browsers cap a keepalive request's body at 64 KB; bigger bodies stay in the stored draft. */
export const KEEPALIVE_MAX_BYTES = 60_000;
/** The longest description (LIMITS.taskDescription in the backend). */
export const MAX_DESCRIPTION = 50_000;

export interface DescriptionView {
  id: string;
  text: string;
  revision: number;
  editedBy: string | null;
  editedAt: number | null;
}

export interface SaveArgs {
  board: string;
  id: string;
  text: string;
  revision: number;
  session: string;
  attachments?: string[];
  restoredFrom?: string;
}

export interface SaveAnswer {
  description: DescriptionView;
  version: string;
}

export type SaveStatus =
  | { kind: "idle" }
  | { kind: "unsaved" }
  | { kind: "saving" }
  | { kind: "saved"; at: number }
  | { kind: "offline" }
  | { kind: "conflict"; theirs: DescriptionView; mine: string; base: string }
  | { kind: "refused"; reason: "forbidden" | "deleted" | "too_large"; message: string };

/** What a stored draft holds. */
export interface StoredDraft {
  text: string;
  baseRevision: number;
  baseText: string;
  at: number;
}

export interface Timers {
  now: () => number;
  set: (run: () => void, ms: number) => unknown;
  clear: (handle: unknown) => void;
}

const browserTimers: Timers = {
  now: () => Date.now(),
  set: (run, ms) => setTimeout(run, ms),
  clear: (handle) => clearTimeout(handle as ReturnType<typeof setTimeout>),
};

export interface SaverOptions {
  board: string;
  id: string;
  /** This editor's session: the server keeps one conflict draft per session. */
  session: string;
  /** The server's description when the editor opened. */
  base: { text: string; revision: number };
  send: (args: SaveArgs) => Promise<SaveAnswer>;
  /** Sends a save as the page goes away (fetch keepalive); nothing waits for it. */
  sendOnLeave: (args: SaveArgs) => void;
  /** The task's files to send with the next save, or undefined when they do not change. */
  files?: () => string[] | undefined;
  /** The files sent with a confirmed save are now the task's. */
  onFilesSaved?: (sent: readonly string[]) => void;
  /** Puts this text in the editor (a merge, or their text). */
  replaceText: (text: string) => void;
  onStatus: (status: SaveStatus) => void;
  /** A confirmed save. */
  onSaved?: (answer: SaveAnswer) => void;
  /** Stored text as the editor writes it back, so a merge compares like with like. */
  normalize?: (text: string) => string;
  storage?: Pick<Storage, "getItem" | "setItem" | "removeItem"> | null;
  timers?: Timers;
}

/** Where a description's unsaved draft is kept on this device. */
export function draftKey(board: string, id: string): string {
  return `factory.desc.${board}.${id}`;
}

function defaultStorage(): Pick<Storage, "getItem" | "setItem" | "removeItem"> | null {
  try {
    return typeof localStorage === "undefined" ? null : localStorage;
  } catch {
    return null;
  }
}

/** The draft kept on this device for a description, or null. */
export function readStoredDraft(
  board: string,
  id: string,
  storage = defaultStorage(),
): StoredDraft | null {
  try {
    const raw = storage?.getItem(draftKey(board, id));
    if (!raw) return null;
    const value = JSON.parse(raw) as Partial<StoredDraft>;
    if (typeof value.text !== "string" || typeof value.baseRevision !== "number") return null;
    return {
      text: value.text,
      baseRevision: value.baseRevision,
      baseText: typeof value.baseText === "string" ? value.baseText : "",
      at: typeof value.at === "number" ? value.at : 0,
    };
  } catch {
    return null;
  }
}

/** Forgets a description's stored draft. */
export function clearStoredDraft(board: string, id: string, storage = defaultStorage()): void {
  try {
    storage?.removeItem(draftKey(board, id));
  } catch {
    // Storage can be off or full; nothing to keep then.
  }
}

/**
 * Whether a stored draft is worth offering when the description opens: it differs from the
 * server's text and was not overtaken by a later save of the same text.
 */
export function offerStoredDraft(draft: StoredDraft | null, server: DescriptionView): boolean {
  return draft !== null && draft.text !== server.text && draft.baseRevision <= server.revision;
}

function refusal(error: unknown): SaveStatus | null {
  if (!(error instanceof BoardError)) return null;
  const { code, status, message } = error.data;
  if (status === 403) return { kind: "refused", reason: "forbidden", message };
  if (status === 404) return { kind: "refused", reason: "deleted", message };
  if (status === 413 || code === "too_large") {
    return { kind: "refused", reason: "too_large", message };
  }
  return null;
}

export class DescriptionSaver {
  private readonly options: SaverOptions;
  private readonly timers: Timers;
  private readonly storage: Pick<Storage, "getItem" | "setItem" | "removeItem"> | null;
  /** The text and revision the draft started from: the server's, as last confirmed. */
  private base: { text: string; revision: number };
  /** The editor's text now. */
  private draft: string;
  private firstChangeAt: number | null = null;
  private timer: unknown = null;
  private inFlight: Promise<void> | null = null;
  private status: SaveStatus = { kind: "idle" };
  /** Saving waits for the person: a conflict to resolve, or a refusal. */
  private paused = false;
  private restoredFrom: string | null = null;
  private destroyed = false;

  constructor(options: SaverOptions) {
    this.options = options;
    this.timers = options.timers ?? browserTimers;
    this.storage = options.storage === undefined ? defaultStorage() : options.storage;
    this.base = { ...options.base };
    this.draft = options.base.text;
  }

  /** Whether the editor holds text the server has not confirmed. */
  get dirty(): boolean {
    return (
      this.draft !== this.base.text ||
      this.restoredFrom !== null ||
      this.options.files?.() !== undefined
    );
  }

  get revision(): number {
    return this.base.revision;
  }

  get current(): SaveStatus {
    return this.status;
  }

  private setStatus(status: SaveStatus) {
    this.status = status;
    this.options.onStatus(status);
  }

  private store() {
    if (!this.storage) return;
    try {
      if (this.draft === this.base.text) {
        this.storage.removeItem(draftKey(this.options.board, this.options.id));
        return;
      }
      const value: StoredDraft = {
        text: this.draft,
        baseRevision: this.base.revision,
        baseText: this.base.text,
        at: this.timers.now(),
      };
      this.storage.setItem(draftKey(this.options.board, this.options.id), JSON.stringify(value));
    } catch {
      // A full or blocked storage: the server copy is what remains.
    }
  }

  private schedule(ms: number) {
    if (this.timer !== null) this.timers.clear(this.timer);
    this.timer = this.timers.set(() => {
      this.timer = null;
      void this.flush();
    }, ms);
  }

  private normalize(text: string): string {
    return this.options.normalize ? this.options.normalize(text) : text;
  }

  /**
   * Takes a draft kept on this device ("Restore" on the offer): it saves against the revision it
   * started from, so a later save by someone else merges or asks.
   */
  adopt(draft: StoredDraft): void {
    this.base = { text: this.normalize(draft.baseText), revision: draft.baseRevision };
    this.draft = draft.text;
    this.options.replaceText(draft.text);
    this.paused = false;
    this.store();
    void this.flush();
  }

  /** The editor's text changed. */
  change(text: string): void {
    if (this.destroyed) return;
    this.draft = text;
    this.store();
    if (this.status.kind === "refused" && this.status.reason === "too_large") {
      if (text.length <= MAX_DESCRIPTION) this.paused = false;
    }
    if (this.paused) return;
    if (!this.dirty) {
      if (this.timer !== null) this.timers.clear(this.timer);
      this.timer = null;
      this.firstChangeAt = null;
      return;
    }
    const now = this.timers.now();
    this.firstChangeAt ??= now;
    if (this.status.kind !== "saving") this.setStatus({ kind: "unsaved" });
    this.schedule(Math.max(0, Math.min(DEBOUNCE_MS, this.firstChangeAt + MAX_WAIT_MS - now)));
  }

  /** Saves now (blur, Escape, closing the panel). Resolves when what was typed is saved. */
  async flush(): Promise<void> {
    if (this.destroyed || this.paused) return;
    if (this.timer !== null) {
      this.timers.clear(this.timer);
      this.timer = null;
    }
    if (this.inFlight) {
      await this.inFlight;
      if (this.dirty && !this.paused) await this.flush();
      return;
    }
    if (!this.dirty) return;
    this.firstChangeAt = null;
    this.inFlight = this.send().finally(() => {
      this.inFlight = null;
    });
    await this.inFlight;
    if (this.dirty && !this.paused && this.status.kind !== "offline") this.schedule(0);
  }

  private async send(): Promise<void> {
    const text = this.draft;
    const files = this.options.files?.();
    const args: SaveArgs = {
      board: this.options.board,
      id: this.options.id,
      text,
      revision: this.base.revision,
      session: this.options.session,
      ...(files !== undefined ? { attachments: files } : {}),
      ...(this.restoredFrom ? { restoredFrom: this.restoredFrom } : {}),
    };
    this.setStatus({ kind: "saving" });
    try {
      const answer = await this.options.send(args);
      if (this.destroyed) return;
      this.restoredFrom = null;
      this.base = { text, revision: answer.description.revision };
      if (files !== undefined) this.options.onFilesSaved?.(files);
      this.store();
      this.options.onSaved?.(answer);
      this.setStatus(this.dirty ? { kind: "unsaved" } : { kind: "saved", at: this.timers.now() });
    } catch (error) {
      if (this.destroyed) return;
      this.failed(error);
    }
  }

  private failed(error: unknown) {
    if (error instanceof BoardError && error.data.code === "revision_conflict") {
      const theirs = error.data.current as DescriptionView | undefined;
      if (!theirs || typeof theirs.text !== "string") {
        this.setStatus({ kind: "offline" });
        this.schedule(RETRY_MS);
        return;
      }
      this.conflict(theirs);
      return;
    }
    const refused = refusal(error);
    if (refused) {
      this.paused = true;
      this.setStatus(refused);
      return;
    }
    // The network, the server or a rate limit: keep the draft and try again.
    this.setStatus({ kind: "offline" });
    this.schedule(RETRY_MS);
  }

  /** Someone saved meanwhile: merge their text and the draft, or ask. */
  private conflict(server: DescriptionView) {
    const theirs = { ...server, text: this.normalize(server.text) };
    // What was typed after the refused save is part of the draft too.
    const mine = this.draft;
    const merged = mergeDescriptions(this.base.text, theirs.text, mine);
    if (merged.ok) {
      this.base = { text: theirs.text, revision: theirs.revision };
      if (merged.text !== mine) {
        this.draft = merged.text;
        this.options.replaceText(merged.text);
      }
      this.store();
      if (this.dirty) this.schedule(0);
      else this.setStatus({ kind: "saved", at: this.timers.now() });
      return;
    }
    this.paused = true;
    this.setStatus({ kind: "conflict", theirs, mine, base: this.base.text });
  }

  /** Compare → Keep mine: saves the draft over their text (theirs stays in history). */
  keepMine(): void {
    if (this.status.kind !== "conflict") return;
    const { theirs } = this.status;
    this.base = { text: theirs.text, revision: theirs.revision };
    this.paused = false;
    this.store();
    void this.flush();
  }

  /** Compare → Use theirs, or Edit theirs: loads their text (the draft stays in history). */
  useTheirs(): void {
    if (this.status.kind !== "conflict") return;
    const { theirs } = this.status;
    this.base = { text: theirs.text, revision: theirs.revision };
    this.draft = theirs.text;
    this.paused = false;
    this.store();
    this.options.replaceText(theirs.text);
    this.setStatus({ kind: "saved", at: this.timers.now() });
  }

  /**
   * Restores a history version: its text goes in the editor and is saved at once as a restore
   * version, with its files back on the task.
   */
  restore(text: string, version: string): Promise<void> {
    this.restoredFrom = version;
    this.draft = text;
    this.options.replaceText(text);
    this.store();
    this.paused = false;
    return this.flush();
  }

  /**
   * The server's description changed (a live hint or a refetch). With nothing unsaved, the
   * editor takes it: returns the text to load, or null to keep what it has.
   */
  serverChanged(server: DescriptionView): string | null {
    if (server.revision <= this.base.revision) return null;
    if (this.dirty || this.inFlight || this.paused) return null;
    const text = this.normalize(server.text);
    this.base = { text, revision: server.revision };
    this.draft = text;
    return text;
  }

  /** The page is going away: sends what is unsaved with keepalive when it is small enough. */
  leave(): void {
    if (!this.dirty || this.paused || this.destroyed) return;
    this.store();
    const files = this.options.files?.();
    const args: SaveArgs = {
      board: this.options.board,
      id: this.options.id,
      text: this.draft,
      revision: this.base.revision,
      session: this.options.session,
      ...(files !== undefined ? { attachments: files } : {}),
    };
    if (new TextEncoder().encode(JSON.stringify(args)).length > KEEPALIVE_MAX_BYTES) return;
    this.options.sendOnLeave(args);
  }

  /** Stops timers; what is unsaved stays in the stored draft. */
  destroy(): void {
    this.destroyed = true;
    if (this.timer !== null) this.timers.clear(this.timer);
    this.timer = null;
  }
}
