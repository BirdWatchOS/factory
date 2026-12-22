// The upload queue: one per tab, at app level, so uploads keep running when their panel or dialog
// closes and show again when it opens. Each upload names its composer (a thread's message box,
// the message editor, the New thread or New task dialog), whose tray shows it as a chip. At most 3
// run at once; the rest wait as chips at 0%. The upload start is called only when an upload's
// turn comes, so a waiting chip holds no upload form. A network error waits for the connection
// (the browser's online event, or a back-off) and starts again from byte 0; a post that sends
// nothing for 45 s counts as a lost connection too. Tries that fail before a byte is sent while
// the browser says it is online (a CORS refusal, a server that keeps failing) end as failed after
// 4 in a row. The live-forms cap (429 "uploads in progress") waits and never fails the chip.
// Starts, finishes and discards use callNow (data/call.ts): they never wait in, or block, the
// line of board writes, and never run inside runWrite, which would pause live updates.
// After t3code@cba2f06 apps/web/src/lib/attachmentUploadQueue.ts (a queue outside the view).
import { type BoardError, isBoardError } from "@birdwatch/factory-backend/lib/errors";
import { announce as announceToReaders } from "@birdwatch/factory-ui/src/vendor/t3code/lib/announce";
import { create } from "zustand";

import { callNow } from "~/data/call";
import { api, type FunctionArgs, type FunctionReturnType } from "~/lib/api";
import { newKey } from "~/lib/board";

import type { FileView } from "./file-urls";
import {
  checkPicked,
  heicToJpeg,
  type LocalMedia,
  type Picked,
  readLocalMedia,
  renamePasted,
} from "./intake";
import { type LocalFile, rememberLocalFile } from "./local-previews";
import {
  addSample,
  backoffMs,
  FORM_MARGIN_MS,
  GIVE_UP_MS,
  ONLINE_TRIES,
  postToForm,
  type PostOptions,
  type Sample,
  UploadAbortedError,
  type UploadForm,
  UploadNetworkError,
  UploadRefusedError,
  STALL_MS,
  WAKE_STALL_MS,
} from "./upload";

/** Uploads that run at once in a tab. */
export const MAX_RUNNING = 3;
/** A file in a saved draft older than this was cleaned up on the server (unattached files). */
export const DRAFT_FILE_DAYS = 7;
const DAY_MS = 24 * 60 * 60 * 1000;
const EXPIRED = "This file expired. Attach it again.";
const FAILED = "Upload failed. Retry.";

export type UploadStatus = "waiting" | "uploading" | "offline" | "ready" | "failed";

/** One chip in a tray. */
export interface UploadItem {
  /** This tab's ID for the upload; a stable React key. */
  localId: string;
  composer: string;
  board: string;
  name: string;
  type: string;
  size: number;
  status: UploadStatus;
  /** Bytes S3 has. */
  loaded: number;
  /** When bytes began to go up on this try. */
  startedAt: number | null;
  samples: Sample[];
  /** Why it failed, in words. */
  error: string | null;
  /** Its file's ID, once the upload start answered. */
  fileId: string | null;
  /** The file as messages carry it, once ready. */
  view: FileView | null;
  /** A blob: URL of a picked image or video; null for a file from a draft or a message. */
  localUrl: string | null;
  /** Its size in pixels, when known. */
  width: number | null;
  height: number | null;
  /** A video's or audio file's length, when the browser read it. */
  durationMs: number | null;
  /** When it finished uploading. */
  readyAt: number | null;
  /** Already on the message being edited: removing it never discards it. */
  carried: boolean;
  /** Retry can start it again (false for a draft file that expired). */
  retryable: boolean;
}

/** A finished file to show as a ready chip: from a saved draft, a message, or a failed send. */
export interface ReadyFile {
  id: string;
  name: string;
  type: string;
  size: number;
  width?: number | null;
  height?: number | null;
  /** When it finished uploading (a draft's files), to tell an expired one. */
  readyAt?: number;
  view?: FileView;
}

export interface UploadState {
  /** composer -> its chips, in order. */
  lists: Record<string, UploadItem[]>;
  /** composer -> files refused before upload, one line each. */
  notices: Record<string, string[]>;
}

type StartArgs = FunctionArgs<typeof api.files.startUpload>;
type StartResult = FunctionReturnType<typeof api.files.startUpload>;

/** What the queue needs from the browser and the server; tests pass fakes. */
export interface UploadDeps {
  start: (args: StartArgs) => Promise<StartResult>;
  finish: (id: string) => Promise<{ file: FileView }>;
  discard: (ids: string[]) => Promise<unknown>;
  post: (form: UploadForm, file: Blob, options: PostOptions) => Promise<void>;
  /** HEIC to JPEG when the browser can. */
  prepare: (file: File) => Promise<File>;
  localUrl: (file: File) => string | null;
  revoke: (url: string) => void;
  readMedia: (file: File, url: string | null) => Promise<LocalMedia>;
  remember: (id: string, file: LocalFile) => void;
  announce: (message: string) => void;
  newKey: () => string;
  /** Whether the browser says it is online. */
  online: () => boolean;
}

/** An upload's moving parts, outside React state. */
interface Job {
  localId: string;
  file: File | null;
  key: string;
  form: UploadForm | null;
  uploaded: boolean;
  prepared: boolean;
  media: Promise<LocalMedia>;
  controller: AbortController | null;
  running: boolean;
  notBefore: number;
  attempt: number;
  /** The last progress since its turn came: the 10-minute give-up counts from here. */
  lastProgressAt: number;
  /** Whether bytes are being posted now, and when the last of them went. */
  posting: boolean;
  lastByteAt: number;
  /** Why a running post was stopped: it hung, or the connection came back while it hung. */
  stalled: "hung" | "online" | null;
  /** Tries in a row that failed before a byte was sent while the browser was online. */
  blankTries: number;
}

/** How a tray's uploads ended for a send that waits: all finished, or one failed. */
export type Settled = "ready" | "failed";

/** "Uploading 2 files…". */
export function uploadingLabel(count: number): string {
  return `Uploading ${count} ${count === 1 ? "file" : "files"}…`;
}

/** Whether an upload is still on its way (waiting, uploading or waiting for the connection). */
export function inFlight(item: Pick<UploadItem, "status">): boolean {
  return item.status === "waiting" || item.status === "uploading" || item.status === "offline";
}

/** A tray at a glance. */
export function traySummary(items: readonly UploadItem[]) {
  return {
    uploading: items.filter(inFlight).length,
    failed: items.filter((item) => item.status === "failed"),
    ready: items.filter((item) => item.status === "ready"),
  };
}

/**
 * When Send works: the message has text or a file, the text is not too long, and no file
 * failed (retry or remove it first). `waits`: files still upload. The dialogs and the message
 * editor then wait for them; a thread's message box sends a waiting send (waiting-sends.ts).
 */
export function sendRule(input: {
  hasText: boolean;
  tooLong: boolean;
  items: readonly Pick<UploadItem, "status">[];
}): { enabled: boolean; waits: boolean } {
  const failed = input.items.some((item) => item.status === "failed");
  const enabled = (input.hasText || input.items.length > 0) && !input.tooLong && !failed;
  return { enabled, waits: enabled && input.items.some(inFlight) };
}

/** A ready chip as a finished file, to put it back in a tray (a send that failed). */
export function readyFileOf(item: UploadItem): ReadyFile {
  return {
    id: item.fileId!,
    name: item.name,
    type: item.type,
    size: item.size,
    width: item.width,
    height: item.height,
    ...(item.readyAt !== null ? { readyAt: item.readyAt } : {}),
    ...(item.view ? { view: item.view } : {}),
  };
}

/** "report.pdf failed to upload. Retry or remove it." */
export function failedUploadText(failed: readonly Pick<UploadItem, "name">[]): string {
  const names = failed.map((item) => item.name);
  const list =
    names.length <= 1
      ? (names[0] ?? "A file")
      : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
  return `${list} failed to upload. Retry or remove ${names.length === 1 ? "it" : "them"}.`;
}

/** Whether a 429 from the upload start is the live-forms cap, which waits instead of failing. */
function waitsForForms(error: BoardError): boolean {
  return error.data.code === "rate_limited" && error.message.includes("uploads in progress");
}

/** A dropped connection, a page that never answered, or a server that failed for a moment. */
function isNetwork(error: unknown): boolean {
  if (error instanceof UploadNetworkError || error instanceof TypeError) return true;
  return (
    isBoardError(error) &&
    error.data.code !== "files_not_set_up" &&
    (error.data.code === "internal" || error.data.status >= 500)
  );
}

/**
 * Says how a batch of uploads is going to screen readers, at most every 2 s: "3 of 10 files
 * uploaded", then "All 10 files uploaded"; a failure at once: "report.pdf failed to upload".
 */
export function createUploadAnnouncer(say: (message: string) => void, intervalMs = 2000) {
  let total = 0;
  let done = 0;
  let lastAt = -Infinity;
  let timer: ReturnType<typeof setTimeout> | null = null;
  const stop = () => {
    if (timer !== null) clearTimeout(timer);
    timer = null;
  };
  const progress = () => {
    timer = null;
    lastAt = Date.now();
    say(`${done} of ${total} files uploaded`);
  };
  const settle = () => {
    if (total > 0 && done >= total) {
      stop();
      say(total === 1 ? "File uploaded" : `All ${total} files uploaded`);
      total = 0;
      done = 0;
      return true;
    }
    return false;
  };
  return {
    added(count: number) {
      total += count;
    },
    finished() {
      done += 1;
      if (settle() || timer !== null) return;
      const wait = lastAt + intervalMs - Date.now();
      if (wait <= 0) progress();
      else timer = setTimeout(progress, wait);
    },
    failed(name: string) {
      total = Math.max(0, total - 1);
      say(`${name} failed to upload`);
      settle();
    },
    removed() {
      total = Math.max(0, total - 1);
      if (total === 0) {
        stop();
        done = 0;
      } else settle();
    },
  };
}

const NO_ITEMS: UploadItem[] = [];
const NO_NOTICE: string[] = [];

/** A queue with its own store. The app uses the one below; tests make their own. */
export function createUploadQueue(deps: UploadDeps) {
  const useUploadStore = create<UploadState>()(() => ({ lists: {}, notices: {} }));
  const jobs = new Map<string, Job>();
  const announcer = createUploadAnnouncer(deps.announce);
  let wakeTimer: ReturnType<typeof setTimeout> | null = null;
  let wakeAt = Infinity;

  const find = (localId: string): UploadItem | undefined => {
    for (const list of Object.values(useUploadStore.getState().lists)) {
      const item = list.find((each) => each.localId === localId);
      if (item) return item;
    }
    return undefined;
  };
  const patch = (localId: string, change: Partial<UploadItem>) => {
    useUploadStore.setState((state) => {
      for (const [composer, list] of Object.entries(state.lists)) {
        const index = list.findIndex((each) => each.localId === localId);
        if (index === -1) continue;
        const next = [...list];
        next[index] = { ...list[index]!, ...change };
        return { lists: { ...state.lists, [composer]: next } };
      }
      return state;
    });
  };
  const drop = (localIds: ReadonlySet<string>) => {
    useUploadStore.setState((state) => {
      const lists: Record<string, UploadItem[]> = {};
      for (const [composer, list] of Object.entries(state.lists)) {
        const kept = list.filter((each) => !localIds.has(each.localId));
        if (kept.length > 0) lists[composer] = kept;
      }
      return { lists };
    });
    for (const id of localIds) jobs.delete(id);
  };
  const gone = (job: Job) => jobs.get(job.localId) !== job;
  const discardQuietly = (ids: string[]) => {
    if (ids.length > 0) deps.discard(ids).catch(() => {});
  };

  /** Runs the next waiting uploads, up to 3 at once, and wakes up for the next one due. */
  const pump = () => {
    const now = Date.now();
    let running = 0;
    for (const job of jobs.values()) if (job.running) running += 1;
    let next = Infinity;
    for (const job of jobs.values()) {
      if (running >= MAX_RUNNING) break;
      if (job.running) continue;
      const item = find(job.localId);
      if (!item || (item.status !== "waiting" && item.status !== "offline")) continue;
      if (job.notBefore > now) {
        next = Math.min(next, job.notBefore);
        continue;
      }
      running += 1;
      void run(job);
    }
    if (next !== Infinity && next < wakeAt) {
      if (wakeTimer !== null) clearTimeout(wakeTimer);
      wakeAt = next;
      wakeTimer = setTimeout(
        () => {
          wakeTimer = null;
          wakeAt = Infinity;
          pump();
        },
        Math.max(0, next - now),
      );
    }
  };

  const fail = (job: Job, message: string) => {
    const item = find(job.localId);
    patch(job.localId, { status: "failed", error: message, loaded: 0, startedAt: null });
    if (item) announcer.failed(item.name);
  };

  const ready = (job: Job, view: FileView, media: LocalMedia) => {
    const item = find(job.localId);
    if (!item) return;
    const width = item.width ?? media.width ?? null;
    const height = item.height ?? media.height ?? null;
    patch(job.localId, {
      status: "ready",
      view,
      fileId: view.id,
      name: view.name,
      type: view.type,
      size: view.size,
      loaded: view.size,
      error: null,
      width,
      height,
      readyAt: Date.now(),
    });
    deps.remember(view.id, {
      name: view.name,
      ...(item.localUrl ? { url: item.localUrl } : {}),
      ...(width !== null && height !== null ? { width, height } : {}),
      view,
    });
    job.file = null;
    announcer.finished();
  };

  /** `sent`: this try got bytes to S3. */
  const handleError = (job: Job, error: unknown, sent: boolean) => {
    if (error instanceof UploadAbortedError) return;
    if (isNetwork(error)) {
      if (Date.now() - job.lastProgressAt > GIVE_UP_MS) {
        fail(job, "The connection was lost for 10 minutes. Retry.");
        return;
      }
      // Online, yet nothing got through: likely a refusal (CORS, a failing server), not a
      // lost connection. A few such tries in a row end it.
      if (sent) job.blankTries = 0;
      else if (deps.online()) {
        job.blankTries += 1;
        if (job.blankTries >= ONLINE_TRIES) {
          fail(job, FAILED);
          return;
        }
      }
      job.attempt += 1;
      job.notBefore = job.stalled === "online" ? Date.now() : Date.now() + backoffMs(job.attempt);
      patch(job.localId, { status: "offline", loaded: 0, startedAt: null });
      return;
    }
    if (isBoardError(error)) {
      if (waitsForForms(error)) {
        job.notBefore = Date.now() + Math.max(5, error.data.retryAfter ?? 5) * 1000;
        patch(job.localId, { status: "waiting", loaded: 0, startedAt: null });
        return;
      }
      if (error.data.code === "upload_expired") {
        // The file was cleaned up: a retry starts a new one.
        job.key = deps.newKey();
        job.form = null;
        job.uploaded = false;
        patch(job.localId, { fileId: null });
      } else if (error.data.code === "upload_incomplete") {
        job.uploaded = false;
        job.form = null;
      }
      fail(job, error.message);
      return;
    }
    if (error instanceof UploadRefusedError) job.form = null;
    fail(job, FAILED);
  };

  const run = async (job: Job) => {
    // Only time spent trying counts toward the 10-minute give-up, not time spent in the line
    // (behind other uploads, or the live-forms cap).
    if (find(job.localId)?.status === "waiting") job.lastProgressAt = Date.now();
    job.running = true;
    job.stalled = null;
    job.controller = new AbortController();
    const { signal } = job.controller;
    let sent = false;
    patch(job.localId, { status: "uploading", error: null });
    try {
      if (!job.prepared && job.file) {
        const prepared = await deps.prepare(job.file);
        if (gone(job)) return;
        job.prepared = true;
        if (prepared !== job.file) {
          job.file = prepared;
          patch(job.localId, { name: prepared.name, type: prepared.type, size: prepared.size });
        }
      }
      const item = find(job.localId);
      if (!item || !job.file) return;
      const media = await job.media;
      if (gone(job)) return;
      const formEnding = job.form !== null && job.form.expiresAt - Date.now() < FORM_MARGIN_MS;
      if (!job.uploaded && (job.form === null || formEnding)) {
        const kind = item.type.split("/", 1)[0];
        const answer = await deps.start({
          board: item.board,
          name: item.name,
          type: item.type,
          size: item.size,
          idempotencyKey: job.key,
          ...((kind === "video" || kind === "audio") && Object.keys(media).length > 0
            ? { media }
            : {}),
        });
        if (gone(job)) {
          discardQuietly([answer.id]);
          return;
        }
        job.lastProgressAt = Date.now();
        patch(job.localId, { fileId: answer.id });
        if (answer.state === "ready") {
          ready(job, answer.file, media);
          return;
        }
        job.form = { url: answer.url, fields: answer.fields, expiresAt: answer.expiresAt };
      }
      const fileId = find(job.localId)?.fileId;
      if (!fileId) return;
      if (!job.uploaded && job.form) {
        const startedAt = Date.now();
        patch(job.localId, { loaded: 0, startedAt, samples: [{ at: startedAt, loaded: 0 }] });
        job.posting = true;
        job.lastByteAt = startedAt;
        // A post can hang without an error: one that sends nothing for a while is stopped and
        // handled as a lost connection.
        const watchdog = setInterval(() => {
          if (Date.now() - job.lastByteAt < STALL_MS) return;
          job.stalled = "hung";
          job.controller?.abort();
        }, STALL_MS / 9);
        try {
          await deps.post(job.form, job.file, {
            signal,
            onProgress: (loaded) => {
              const at = Date.now();
              job.lastProgressAt = at;
              job.lastByteAt = at;
              if (loaded > 0) sent = true;
              const current = find(job.localId);
              if (!current) return;
              patch(job.localId, {
                loaded: Math.min(loaded, current.size),
                samples: addSample(current.samples, { at, loaded }),
              });
            },
          });
        } finally {
          clearInterval(watchdog);
          job.posting = false;
        }
        if (gone(job)) return;
        job.uploaded = true;
        job.lastProgressAt = Date.now();
      }
      const { file } = await deps.finish(fileId);
      if (gone(job)) {
        discardQuietly([file.id]);
        return;
      }
      ready(job, file, media);
    } catch (error) {
      if (!gone(job)) handleError(job, job.stalled ? new UploadNetworkError() : error, sent);
    } finally {
      job.running = false;
      job.controller = null;
      pump();
    }
  };

  const add = (composer: string, board: string, file: File) => {
    const localId = deps.newKey();
    const kind = file.type.split("/", 1)[0];
    const localUrl = kind === "image" || kind === "video" ? deps.localUrl(file) : null;
    const job: Job = {
      localId,
      file,
      key: deps.newKey(),
      form: null,
      uploaded: false,
      prepared: false,
      media: deps.readMedia(file, localUrl).catch(() => ({})),
      controller: null,
      running: false,
      notBefore: 0,
      attempt: 0,
      lastProgressAt: Date.now(),
      posting: false,
      lastByteAt: 0,
      stalled: null,
      blankTries: 0,
    };
    jobs.set(localId, job);
    const item: UploadItem = {
      localId,
      composer,
      board,
      name: file.name,
      type: file.type,
      size: file.size,
      status: "waiting",
      loaded: 0,
      startedAt: null,
      samples: [],
      error: null,
      fileId: null,
      view: null,
      localUrl,
      width: null,
      height: null,
      durationMs: null,
      readyAt: null,
      carried: false,
      retryable: true,
    };
    useUploadStore.setState((state) => ({
      lists: { ...state.lists, [composer]: [...(state.lists[composer] ?? []), item] },
    }));
    void job.media.then((media) => {
      if (gone(job)) return;
      const change: Partial<UploadItem> = {};
      if (media.width !== undefined && media.height !== undefined) {
        change.width = media.width;
        change.height = media.height;
      }
      if (media.durationMs !== undefined) change.durationMs = media.durationMs;
      if (Object.keys(change).length > 0) patch(localId, change);
    });
  };

  const setNotice = (composer: string, lines: string[]) => {
    useUploadStore.setState((state) => {
      const notices = { ...state.notices };
      if (lines.length > 0) notices[composer] = lines;
      else delete notices[composer];
      return { notices };
    });
  };

  const removeItems = (items: readonly UploadItem[]) => {
    const discard: string[] = [];
    for (const item of items) {
      const job = jobs.get(item.localId);
      job?.controller?.abort();
      if (item.fileId && !item.carried) discard.push(item.fileId);
      if (item.status !== "ready" && item.localUrl) deps.revoke(item.localUrl);
      if (inFlight(item)) announcer.removed();
    }
    drop(new Set(items.map((item) => item.localId)));
    discardQuietly(discard);
    pump();
  };

  return {
    useUploadStore,
    getState: useUploadStore.getState,

    /** The chips of a composer. */
    list(composer: string): UploadItem[] {
      return useUploadStore.getState().lists[composer] ?? NO_ITEMS;
    },

    /**
     * Takes picked, pasted or dropped files into a composer's tray: refuses what the server would
     * refuse, at once and with one notice, and queues the rest. `pasted` renames the browser's
     * generic "image.png".
     */
    attach(
      composer: string,
      board: string,
      picked: Picked,
      { pasted = false, now = new Date() }: { pasted?: boolean; now?: Date } = {},
    ): void {
      const already = useUploadStore.getState().lists[composer]?.length ?? 0;
      const { accepted, refused } = checkPicked(picked, already);
      setNotice(composer, refused);
      for (const file of accepted) add(composer, board, pasted ? renamePasted(file, now) : file);
      if (accepted.length > 0) announcer.added(accepted.length);
      pump();
    },

    /** Puts finished files in a tray as ready chips. */
    restore(
      composer: string,
      board: string,
      files: readonly ReadyFile[],
      { carried = false, now = Date.now() }: { carried?: boolean; now?: number } = {},
    ): void {
      const existing = new Set(
        (useUploadStore.getState().lists[composer] ?? []).map((item) => item.fileId),
      );
      const items: UploadItem[] = [];
      for (const file of files) {
        if (existing.has(file.id)) continue;
        const expired = file.readyAt !== undefined && now - file.readyAt > DRAFT_FILE_DAYS * DAY_MS;
        const localId = deps.newKey();
        items.push({
          localId,
          composer,
          board,
          name: file.name,
          type: file.type,
          size: file.size,
          status: expired ? "failed" : "ready",
          loaded: file.size,
          startedAt: null,
          samples: [],
          error: expired ? EXPIRED : null,
          fileId: file.id,
          view: file.view ?? null,
          localUrl: null,
          width: file.width ?? null,
          height: file.height ?? null,
          durationMs: file.view?.durationMs ?? null,
          readyAt: file.readyAt ?? null,
          carried,
          retryable: false,
        });
      }
      if (items.length === 0) return;
      useUploadStore.setState((state) => ({
        lists: { ...state.lists, [composer]: [...(state.lists[composer] ?? []), ...items] },
      }));
    },

    /** Cancels an upload, or removes a chip: its file is discarded unless a message carries it. */
    remove(localId: string): void {
      const item = find(localId);
      if (item) removeItems([item]);
    },

    /** Removes every chip of a composer, discarding their files. */
    clear(composer: string): void {
      removeItems(useUploadStore.getState().lists[composer] ?? []);
      setNotice(composer, []);
    },

    /** Starts a failed upload again. */
    retry(localId: string): void {
      const job = jobs.get(localId);
      const item = find(localId);
      if (!job || !item || item.status !== "failed" || !job.file) return;
      job.attempt = 0;
      job.blankTries = 0;
      job.notBefore = 0;
      job.lastProgressAt = Date.now();
      announcer.added(1);
      patch(localId, { status: "waiting", error: null, loaded: 0 });
      pump();
    },

    /**
     * Hands a composer's finished files to a send, in order, and empties its tray without
     * discarding them. Call it only when nothing is in flight or failed.
     */
    take(composer: string): UploadItem[] {
      const list = useUploadStore.getState().lists[composer] ?? [];
      const taken = list.filter((item) => item.status === "ready" && item.fileId !== null);
      drop(new Set(taken.map((item) => item.localId)));
      setNotice(composer, []);
      return taken;
    },

    /**
     * Moves every chip of one tray to the end of another, uploads and all: a waiting send takes
     * its message box's chips, and Cancel or Edit puts them back. Nothing restarts or is
     * discarded.
     */
    move(from: string, to: string): void {
      if (from === to) return;
      useUploadStore.setState((state) => {
        const moving = state.lists[from];
        if (!moving || moving.length === 0) return state;
        const lists = { ...state.lists };
        delete lists[from];
        lists[to] = [...(lists[to] ?? []), ...moving.map((item) => ({ ...item, composer: to }))];
        const notices = { ...state.notices };
        delete notices[from];
        return { lists, notices };
      });
    },

    /** The IDs of files this tab started uploading that are not ready yet, for leaving the page. */
    unfinishedFileIds(): string[] {
      const ids: string[] = [];
      for (const list of Object.values(useUploadStore.getState().lists)) {
        for (const item of list) if (item.fileId && inFlight(item)) ids.push(item.fileId);
      }
      return ids;
    },

    /**
     * The connection came back: uploads waiting for it try again now, and a post that has sent
     * nothing for a few seconds (it may hang on the old connection) starts again.
     */
    wake(): void {
      const now = Date.now();
      for (const job of jobs.values()) {
        if (find(job.localId)?.status === "offline") job.notBefore = 0;
        else if (job.posting && now - job.lastByteAt >= WAKE_STALL_MS) {
          job.stalled = "online";
          job.controller?.abort();
        }
      }
      pump();
    },

    /**
     * Calls `done` once, when nothing in a composer's tray is on its way any more ("ready") or a
     * file failed ("failed"), then stops listening. For a send that waits for its files.
     * Returns a function that stops listening early.
     */
    whenSettled(composer: string, done: (result: Settled) => void): () => void {
      let over = false;
      let stop = () => {};
      let timer: ReturnType<typeof setTimeout> | undefined;
      const end = () => {
        over = true;
        stop();
        clearTimeout(timer);
      };
      const check = () => {
        if (over) return;
        const items = useUploadStore.getState().lists[composer] ?? NO_ITEMS;
        const failed = items.some((item) => item.status === "failed");
        if (!failed && items.some(inFlight)) return;
        // Stop first: `done` may change the tray (a send takes its files), which must not
        // call it again.
        end();
        done(failed ? "failed" : "ready");
      };
      stop = useUploadStore.subscribe(check);
      timer = setTimeout(check, 0);
      return end;
    },

    /** Discards finished files no tray holds (a refused edit whose editor could not reopen). */
    discardFiles(ids: readonly string[]): void {
      discardQuietly([...ids]);
    },

    dismissNotice(composer: string): void {
      setNotice(composer, []);
    },
  };
}

export type UploadQueue = ReturnType<typeof createUploadQueue>;

const browserDeps: UploadDeps = {
  start: (args) => callNow("action", api.files.startUpload, args),
  finish: (id) => callNow("action", api.files.finishUpload, { id }),
  discard: (ids) => callNow("mutation", api.files.discardUploads, { ids }),
  post: postToForm,
  prepare: (file) => heicToJpeg(file),
  localUrl: (file) =>
    typeof URL !== "undefined" && typeof URL.createObjectURL === "function"
      ? URL.createObjectURL(file)
      : null,
  revoke: (url) => URL.revokeObjectURL(url),
  readMedia: async (file, url) => {
    if (url) return await readLocalMedia(file, url);
    // An audio file gets no lasting local copy; a short-lived one tells its length.
    if (!file.type.startsWith("audio/") || typeof URL.createObjectURL !== "function") return {};
    const temporary = URL.createObjectURL(file);
    try {
      return await readLocalMedia(file, temporary);
    } finally {
      URL.revokeObjectURL(temporary);
    }
  },
  remember: rememberLocalFile,
  announce: (message) => announceToReaders(message, "uploads"),
  newKey,
  online: () => typeof navigator === "undefined" || navigator.onLine !== false,
};

/** The tab's upload queue. */
export const uploads = createUploadQueue(browserDeps);

if (typeof window !== "undefined") window.addEventListener("online", () => uploads.wake());

/** A composer's chips, live. */
export function useUploads(composer: string): UploadItem[] {
  return uploads.useUploadStore((state) => state.lists[composer] ?? NO_ITEMS);
}

/** A composer's files refused before upload, live. */
export function useUploadNotice(composer: string): string[] {
  return uploads.useUploadStore((state) => state.notices[composer] ?? NO_NOTICE);
}

/** Whether any upload in the tab is on its way. */
export function useAnyUploading(): boolean {
  return uploads.useUploadStore((state) =>
    Object.values(state.lists).some((list) => list.some(inFlight)),
  );
}
