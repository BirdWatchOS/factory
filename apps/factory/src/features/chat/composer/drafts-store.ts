// Per-channel and per-thread drafts, kept in localStorage under one key each
// ("factory.draft.main/c/general"). A tab writes only the drafts it changes and hears other tabs'
// writes through the "storage" event, so two tabs never overwrite each other's drafts. A cleared
// draft is stored as a deletion with its time, so an older copy (another tab's memory, a late
// event) cannot bring it back: for each draft, the newest updatedAt wins.
// Drafts load once in the browser, after hydration, so the first browser render matches the
// server HTML and drafts appear right after.
import { useEffect, useSyncExternalStore } from "react";
import { create } from "zustand";

/**
 * Where a composer posts: a channel (new threads) or a thread (replies to its root, whose
 * message number may come as a string or a number).
 */
export type ComposerTarget =
  | { board: string; channel: string }
  | { board: string; root: string | number };

/** What Enter makes: a message, or (in a channel) a task others can claim. */
export type ComposerMode = "message" | "task";

export interface Draft {
  /** The editor's text as stored Markdown (mentions as @[actor]). */
  markdown: string;
  mode: ComposerMode;
  /** The key a failed send used, so sending the same text again cannot post it twice. */
  idempotencyKey: string | null;
  toolbarOpen: boolean;
  updatedAt: number;
}

/** A cleared draft: when it was cleared. */
export interface DraftDeletion {
  deleted: true;
  updatedAt: number;
}

/** What is stored for one draft key. */
export type DraftEntry = Draft | DraftDeletion;

/** "main/c/general" for a channel, "main/t/42" for a thread. */
export function draftKeyFor(target: ComposerTarget): string {
  return "root" in target
    ? `${target.board}/t/${target.root}`
    : `${target.board}/c/${target.channel}`;
}

/** localStorage key prefix: "factory.draft." + the draft key. */
export const DRAFT_STORAGE_PREFIX = "factory.draft.";
/** Where every draft lived in one map before per-key storage. Read once, then removed. */
const LEGACY_STORAGE_KEY = "factory.drafts.v1";
const MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000;

export const EMPTY_DRAFT: Draft = {
  markdown: "",
  mode: "message",
  idempotencyKey: null,
  toolbarOpen: false,
  updatedAt: 0,
};

interface DraftsState {
  drafts: Record<string, Draft>;
  /**
   * Bumped when text is written from outside the editor (a send the server refused, Edit on a
   * failed send), so an open composer loads it. Not persisted.
   */
  restored: Record<string, number>;
  /** Bumped when another tab changed a draft, so an open composer can show it. Not persisted. */
  synced: Record<string, number>;
}

export const useDraftsStore = create<DraftsState>()(() => ({
  drafts: {},
  restored: {},
  synced: {},
}));

// ---------- stored entries ----------

export function isDeletion(entry: DraftEntry): entry is DraftDeletion {
  return "deleted" in entry && entry.deleted === true;
}

/** One stored entry (JSON text or a parsed value), or null when malformed or older than 30 days. */
export function parseDraftEntry(raw: unknown, now: number): DraftEntry | null {
  let value = raw;
  if (typeof raw === "string") {
    try {
      value = JSON.parse(raw);
    } catch {
      return null;
    }
  }
  if (value === null || typeof value !== "object") return null;
  const d = value as Record<string, unknown>;
  const updatedAt = d.updatedAt;
  if (typeof updatedAt !== "number" || !Number.isFinite(updatedAt)) return null;
  if (now - updatedAt > MAX_AGE_MS) return null;
  if (d.deleted === true) return { deleted: true, updatedAt };
  if (typeof d.markdown !== "string") return null;
  return {
    markdown: d.markdown,
    mode: d.mode === "task" ? "task" : "message",
    idempotencyKey: typeof d.idempotencyKey === "string" ? d.idempotencyKey : null,
    toolbarOpen: d.toolbarOpen === true,
    updatedAt,
  };
}

/** Whether `incoming` replaces what a tab knows about that draft: only when it is newer. */
export function isNewer(incoming: DraftEntry, known: DraftEntry | undefined): boolean {
  return known === undefined || incoming.updatedAt > known.updatedAt;
}

/** Drafts this tab saw cleared: key -> when. Kept so an older copy cannot come back. */
const deletions = new Map<string, number>();
/** The storage this tab reads and writes, set when drafts load (browser only). */
let storage: Storage | null = null;

function knownEntry(key: string): DraftEntry | undefined {
  const draft = useDraftsStore.getState().drafts[key];
  if (draft) return draft;
  const at = deletions.get(key);
  return at === undefined ? undefined : { deleted: true, updatedAt: at };
}

/** Takes the entries that are newer than what this tab knows. `synced`: from another tab. */
function takeEntries(entries: Array<[string, DraftEntry]>, synced: boolean): void {
  const fresh = entries.filter(([key, entry]) => isNewer(entry, knownEntry(key)));
  if (fresh.length === 0) return;
  useDraftsStore.setState((state) => {
    const drafts = { ...state.drafts };
    const bumped = { ...state.synced };
    for (const [key, entry] of fresh) {
      if (isDeletion(entry)) {
        delete drafts[key];
        deletions.set(key, entry.updatedAt);
      } else {
        drafts[key] = entry;
        deletions.delete(key);
      }
      if (synced) bumped[key] = (bumped[key] ?? 0) + 1;
    }
    return synced ? { drafts, synced: bumped } : { drafts };
  });
}

function writeEntry(key: string, entry: DraftEntry): void {
  try {
    storage?.setItem(DRAFT_STORAGE_PREFIX + key, JSON.stringify(entry));
  } catch {
    // Full or blocked storage: the draft still lives in this tab.
  }
}

function browserStorage(): Storage | null {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

/** Every stored entry; drops expired and malformed ones, and moves the old one-map drafts over. */
function readStoredEntries(from: Storage, now: number): Array<[string, DraftEntry]> {
  const entries = new Map<string, DraftEntry>();
  const stale: string[] = [];
  for (let i = 0; i < from.length; i++) {
    const name = from.key(i);
    if (!name?.startsWith(DRAFT_STORAGE_PREFIX)) continue;
    const entry = parseDraftEntry(from.getItem(name), now);
    if (entry) entries.set(name.slice(DRAFT_STORAGE_PREFIX.length), entry);
    else stale.push(name);
  }
  for (const name of stale) from.removeItem(name);

  const legacy = from.getItem(LEGACY_STORAGE_KEY);
  if (legacy !== null) {
    let map: unknown = null;
    try {
      map = (JSON.parse(legacy) as { state?: { drafts?: unknown } } | null)?.state?.drafts;
    } catch {
      map = null;
    }
    if (map !== null && typeof map === "object") {
      for (const [key, value] of Object.entries(map as Record<string, unknown>)) {
        const entry = parseDraftEntry(value, now);
        if (!entry || !isNewer(entry, entries.get(key))) continue;
        entries.set(key, entry);
        try {
          from.setItem(DRAFT_STORAGE_PREFIX + key, JSON.stringify(entry));
        } catch {
          // Kept in memory for this tab.
        }
      }
    }
    from.removeItem(LEGACY_STORAGE_KEY);
  }
  return [...entries];
}

/** Another tab wrote a draft. */
function onStorage(event: StorageEvent): void {
  if (event.key === null || !event.key.startsWith(DRAFT_STORAGE_PREFIX)) return;
  if (storage !== null && event.storageArea !== null && event.storageArea !== storage) return;
  // A removed key is an expired draft; a cleared one is a deletion entry.
  if (event.newValue === null) return;
  const entry = parseDraftEntry(event.newValue, Date.now());
  if (entry) takeEntries([[event.key.slice(DRAFT_STORAGE_PREFIX.length), entry]], true);
}

// ---------- writes ----------

function isBlank(draft: Draft): boolean {
  return (
    draft.markdown.trim() === "" &&
    draft.mode === "message" &&
    draft.idempotencyKey === null &&
    !draft.toolbarOpen
  );
}

function patchDraft(key: string, patch: Partial<Omit<Draft, "updatedAt">>, restored = false) {
  // Load what is stored first, so a write never starts from an empty draft by mistake.
  ensureDraftsHydrated();
  const current = useDraftsStore.getState().drafts[key];
  // Strictly after what this tab knows, so this write wins even within one millisecond.
  const updatedAt = Math.max(Date.now(), (knownEntry(key)?.updatedAt ?? 0) + 1);
  const next: Draft = { ...(current ?? EMPTY_DRAFT), ...patch, updatedAt };
  const blank = isBlank(next);
  if (blank && !current && !restored) return;
  useDraftsStore.setState((state) => {
    const drafts = { ...state.drafts };
    if (blank) delete drafts[key];
    else drafts[key] = next;
    return restored
      ? { drafts, restored: { ...state.restored, [key]: (state.restored[key] ?? 0) + 1 } }
      : { drafts };
  });
  if (blank) {
    deletions.set(key, updatedAt);
    writeEntry(key, { deleted: true, updatedAt });
  } else {
    deletions.delete(key);
    writeEntry(key, next);
  }
}

/** Reads and writes drafts outside React (handlers, mutation callbacks). */
export const drafts = {
  get(key: string): Draft {
    return useDraftsStore.getState().drafts[key] ?? EMPTY_DRAFT;
  },
  /** The editor's latest text. A new text forgets the key of an earlier failed send. */
  saveText(key: string, markdown: string): void {
    const current = drafts.get(key);
    if (current.markdown === markdown) return;
    patchDraft(key, { markdown, idempotencyKey: null });
  },
  setMode(key: string, mode: ComposerMode): void {
    patchDraft(key, { mode });
  },
  setToolbarOpen(key: string, toolbarOpen: boolean): void {
    patchDraft(key, { toolbarOpen });
  },
  /** After a send: the box is empty again. The mode and the toolbar stay as they were. */
  clearText(key: string): void {
    patchDraft(key, { markdown: "", idempotencyKey: null });
  },
  /**
   * Puts text back into a draft and tells an open composer to load it. With `replace`, the
   * draft becomes exactly this text and key; otherwise the text is added after what is there.
   */
  restore(
    key: string,
    text: { markdown: string; mode?: ComposerMode; idempotencyKey: string | null },
    replace: boolean,
  ): void {
    const current = drafts.get(key);
    const markdown =
      replace || current.markdown.trim() === ""
        ? text.markdown
        : `${current.markdown.trimEnd()}\n\n${text.markdown}`;
    patchDraft(
      key,
      {
        markdown,
        idempotencyKey: replace || current.markdown.trim() === "" ? text.idempotencyKey : null,
        ...(text.mode ? { mode: text.mode } : {}),
      },
      true,
    );
  },
};

// ---------- loading ----------

let hydrationStarted = false;
let hydrated = false;
const hydrationListeners = new Set<() => void>();

/** Loads drafts from localStorage and starts hearing other tabs, once per page. Browser only. */
export function ensureDraftsHydrated(): void {
  if (hydrationStarted || typeof window === "undefined") return;
  hydrationStarted = true;
  storage = browserStorage();
  if (storage) {
    try {
      takeEntries(readStoredEntries(storage, Date.now()), false);
    } catch {
      // Unreadable storage: start empty.
    }
    window.addEventListener("storage", onStorage);
  }
  hydrated = true;
  for (const listener of hydrationListeners) listener();
}

const subscribeHydration = (onChange: () => void) => {
  hydrationListeners.add(onChange);
  return () => {
    hydrationListeners.delete(onChange);
  };
};
const hasHydrated = () => hydrated;
const notHydrated = () => false;

/** False on the server and during hydration; true once drafts are loaded. */
export function useDraftsHydrated(): boolean {
  useEffect(() => {
    ensureDraftsHydrated();
  }, []);
  return useSyncExternalStore(subscribeHydration, hasHydrated, notHydrated);
}

const NO_DRAFT_TEXT = "";

/** Whether a channel or thread has unsent text, for the sidebar's pencil. */
export function useHasDraft(draftKey: string): boolean {
  useEffect(() => {
    ensureDraftsHydrated();
  }, []);
  const markdown = useDraftsStore((state) => state.drafts[draftKey]?.markdown ?? NO_DRAFT_TEXT);
  return markdown.trim() !== "";
}
