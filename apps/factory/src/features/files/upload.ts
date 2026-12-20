// The upload itself (the second of the three steps): the file posted straight to S3 with its
// upload form, by XMLHttpRequest so the page sees progress; and the maths of what a chip says
// about it: the percentage, the time left from a 5-second moving average, and how long to wait
// before trying again after the connection drops. The bytes never pass through the web app.
// After t3code@cba2f06 apps/web/src/lib/attachmentUploadState.ts (progress text).

/** An upload form from the upload start: S3's address and the signed fields to post with it. */
export interface UploadForm {
  url: string;
  fields: Record<string, string>;
  /** When the form stops working (ms). */
  expiresAt: number;
}

/** The connection dropped (or the request never reached S3): try again later. */
export class UploadNetworkError extends Error {
  constructor() {
    super("The connection was lost.");
    this.name = "UploadNetworkError";
  }
}

/** S3 answered but refused the upload (an expired form, a CORS refusal): start again. */
export class UploadRefusedError extends Error {
  readonly status: number;
  constructor(status: number) {
    super("Upload failed. Retry.");
    this.name = "UploadRefusedError";
    this.status = status;
  }
}

/** The person canceled it. */
export class UploadAbortedError extends Error {
  constructor() {
    super("Upload canceled.");
    this.name = "UploadAbortedError";
  }
}

export interface PostOptions {
  signal: AbortSignal;
  onProgress: (loaded: number) => void;
}

/**
 * Posts `file` to S3 with its upload form: the form's fields first, the file last, as S3
 * requires. Resolves when S3 has stored it; each try starts at byte 0.
 */
export function postToForm(form: UploadForm, file: Blob, options: PostOptions): Promise<void> {
  return new Promise((resolve, reject) => {
    if (options.signal.aborted) {
      reject(new UploadAbortedError());
      return;
    }
    const body = new FormData();
    for (const [name, value] of Object.entries(form.fields)) body.append(name, value);
    body.append("file", file);
    const request = new XMLHttpRequest();
    const abort = () => request.abort();
    options.signal.addEventListener("abort", abort, { once: true });
    const settle = () => options.signal.removeEventListener("abort", abort);
    request.upload.onprogress = (event) => options.onProgress(event.loaded);
    request.onload = () => {
      settle();
      if (request.status >= 200 && request.status < 300) resolve();
      else reject(new UploadRefusedError(request.status));
    };
    // A CORS refusal looks like a network error to the page. The queue tells them apart: tries
    // that fail before a byte is sent while the browser is online end as failed.
    request.onerror = () => {
      settle();
      reject(new UploadNetworkError());
    };
    request.ontimeout = request.onerror;
    request.onabort = () => {
      settle();
      reject(new UploadAbortedError());
    };
    request.open("POST", form.url);
    request.send(body);
  });
}

// ---------- progress ----------

/** Bytes sent at a moment. */
export interface Sample {
  at: number;
  loaded: number;
}

/** The moving average's window. */
export const SPEED_WINDOW_MS = 5000;
/** Time left shows only after an upload has run this long, when the speed means something. */
export const TIME_LEFT_AFTER_MS = 3000;

/** Adds a sample, keeping the last 5 seconds and the one just before them. */
export function addSample(samples: readonly Sample[], sample: Sample): Sample[] {
  const kept = samples.filter((each) => sample.at - each.at <= SPEED_WINDOW_MS);
  const older = samples.filter((each) => sample.at - each.at > SPEED_WINDOW_MS).at(-1);
  return [...(older ? [older] : []), ...kept, sample];
}

/** Bytes a second over the window, or null with too little to go on. */
export function bytesPerSecond(samples: readonly Sample[]): number | null {
  const first = samples[0];
  const last = samples.at(-1);
  if (!first || !last || last.at - first.at < 500) return null;
  return ((last.loaded - first.loaded) * 1000) / (last.at - first.at);
}

/** "about 2 min left", "about 40 s left". */
export function timeLeftText(seconds: number): string {
  if (seconds < 60) return `about ${Math.max(5, Math.ceil(seconds / 5) * 5)} s left`;
  if (seconds < 3600) return `about ${Math.round(seconds / 60)} min left`;
  return `about ${Math.round(seconds / 3600)} h left`;
}

/**
 * What a file chip says while it uploads: "45%", and after 3 s "45% · about 2 min left".
 */
export function progressText(input: {
  loaded: number;
  size: number;
  startedAt: number | null;
  samples: readonly Sample[];
  now: number;
}): string {
  const percent = input.size > 0 ? Math.min(100, Math.floor((input.loaded / input.size) * 100)) : 0;
  if (input.startedAt === null || input.now - input.startedAt < TIME_LEFT_AFTER_MS) {
    return `${percent}%`;
  }
  const speed = bytesPerSecond(input.samples);
  if (speed === null || speed <= 0) return `${percent}%`;
  return `${percent}% · ${timeLeftText((input.size - input.loaded) / speed)}`;
}

// ---------- waiting for the connection ----------

/** Seconds to wait before each try after a network error: 2, 4, … 64, then every 120. */
const BACKOFF_SECONDS = [2, 4, 8, 16, 32, 64, 120] as const;

/** How long to wait before try `attempt` (1 for the first retry). */
export function backoffMs(attempt: number): number {
  return BACKOFF_SECONDS[Math.min(Math.max(1, attempt), BACKOFF_SECONDS.length) - 1]! * 1000;
}

/** An upload with no progress for this long fails instead of waiting on. */
export const GIVE_UP_MS = 10 * 60 * 1000;
/**
 * A post that sends no bytes for this long counts as a lost connection: it is stopped and tried
 * again, since a connection can hang for many minutes without an error (a laptop waking up, a
 * change of Wi-Fi).
 */
export const STALL_MS = 45 * 1000;
/** When the browser comes back online, a post with no bytes sent for this long starts again. */
export const WAKE_STALL_MS = 5 * 1000;
/**
 * Tries in a row that fail before a byte is sent while the browser says it is online (a CORS
 * refusal, a server that keeps failing): after this many the upload fails instead of waiting.
 */
export const ONLINE_TRIES = 4;
/** A form this close to its end is replaced (the upload start again, same key) before a try. */
export const FORM_MARGIN_MS = 60 * 1000;
