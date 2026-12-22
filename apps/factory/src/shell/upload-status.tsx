// The tab's uploads and waiting sends, seen from anywhere in the app:
// - UploadStatus: in the board's and Settings' top bar while any upload or waiting send exists,
//   "Uploading 2 files…" with a small ring of the bytes sent, or "1 message not sent". Its
//   popover lists each upload (name, where it goes, progress, Cancel or Retry, Open) and each
//   message waiting its turn.
// - UploadsHost, mounted once for every signed-in page (app/(signed-in)/signed-in.tsx):
//   - the senders of waiting sends (chat/composer/waiting-sender.tsx), so they post from any page;
//   - useUploadFailureToasts: when an upload, a waiting send's file or a waiting send's post
//     fails while its thread is not open, a toast says so with Open;
//   - useLeaveGuard: leaving the page with uploads or waiting sends asks the browser's "Leave
//     site?" question; when the page goes, its unfinished uploads are discarded with one keepalive
//     request (best effort: the live-forms count and the daily job are the backstops).
import { toastManager } from "@birdwatch/factory-ui/src/components/toast";
import { Button } from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/button";
import {
  Popover,
  PopoverPopup,
  PopoverTrigger,
} from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/popover";
import { useNowSecond } from "@birdwatch/factory-ui/src/vendor/t3code/hooks/useNowSecond";
import { useStableCallback } from "@birdwatch/factory-ui/src/vendor/t3code/hooks/useStableCallback";
import { cn } from "@birdwatch/factory-ui/src/lib/utils";
import { type QueryClient, useQueryClient } from "@tanstack/react-query";
import { CircleAlertIcon } from "lucide-react";
import { usePathname } from "next/navigation";
import { use, useEffect, useState } from "react";

import { callOnLeave } from "~/data/call";
import type { ThreadData } from "~/data/optimistic";
import { q } from "~/data/queries";
import { WaitingSendsHost } from "~/features/chat/composer/waiting-sender";
import { chipStatus } from "~/features/files/attachment-tray";
import {
  inFlight,
  type UploadItem,
  type UploadState,
  uploadingLabel,
  uploads,
} from "~/features/files/upload-store";
import {
  sendKeyOf,
  type WaitingSend,
  waitingSends,
  type WaitingSends,
} from "~/features/files/waiting-sends";
import { BEHIND_TEXT } from "~/features/files/waiting-row";
import { api } from "~/lib/api";
import { errorCode, errorText, titleOf } from "~/lib/board";
import { validateBoardSearch } from "~/lib/board-search";
import { taskSearch, threadSearch } from "~/lib/navigation";
import { useNavigate, useSearch } from "~/lib/router";

import { ShellContext } from "./shell-context";

/** Where an upload goes, and what Open opens. */
export type Opens =
  | { kind: "thread"; board: string; root: string; task: boolean }
  | { kind: "channel"; board: string; channel: string }
  | { kind: "new-task" };

export interface Place {
  /** "Fix the login bug", "New thread in #general", "New task". */
  label: string;
  opens: Opens | null;
}

/** The thread or task open in the right panel, with its board. */
export interface OpenThread {
  board: string;
  root: string;
}

/** The board a page belongs to, from its address: "/board/main/c/eng" is "main". */
export function boardOfPath(pathname: string): string | null {
  const match = /^\/board\/([^/]+)/.exec(pathname);
  return match ? decodeURIComponent(match[1]!) : null;
}

function isOpen(opens: Extract<Opens, { kind: "thread" }>, open: OpenThread | null): boolean {
  return open !== null && opens.board === open.board && opens.root === open.root;
}

/** A thread's or task's title, from the page the tab already loaded, if any. */
export type TitleOf = (board: string, root: string) => { title: string; task: boolean } | null;

/** Where the uploads of a tray go, from its name. */
export function placeOf(
  composer: string,
  sends: Pick<WaitingSends, "find">,
  titleFor: TitleOf,
): Place {
  const key = sendKeyOf(composer);
  if (key !== null) {
    const send = sends.find(key);
    return send
      ? { label: send.title, opens: threadOpens(send) }
      : { label: "A message", opens: null };
  }
  const box = /^(.+)\/t\/(\d+)$/.exec(composer);
  if (box) {
    const [, board, root] = box as unknown as [string, string, string];
    const known = titleFor(board, root);
    return {
      label: known?.title ?? `Thread #${root}`,
      opens: { kind: "thread", board, root, task: known?.task ?? false },
    };
  }
  if (composer.startsWith("new-thread:")) {
    try {
      const [board, channel] = JSON.parse(composer.slice("new-thread:".length)) as [string, string];
      return { label: `New thread in #${channel}`, opens: { kind: "channel", board, channel } };
    } catch {
      return { label: "New thread", opens: null };
    }
  }
  if (composer.startsWith("new-task:")) return { label: "New task", opens: { kind: "new-task" } };
  if (composer.startsWith("edit:")) return { label: "A message you're editing", opens: null };
  return { label: "A message", opens: null };
}

/** What Open on a waiting send opens: its thread or task. */
function threadOpens(send: Pick<WaitingSend, "target">): Extract<Opens, { kind: "thread" }> {
  const { board, root, task } = send.target;
  return { kind: "thread", board, root, task };
}

/**
 * The toast for an upload that just failed, or null: only for a thread's message box or a
 * waiting send, and only when that thread (on its own board) is not the open one.
 */
export function failureToast(
  item: Pick<UploadItem, "name" | "composer">,
  open: OpenThread | null,
  place: Place,
): { title: string; opens: Opens } | null {
  const opens = place.opens;
  if (opens?.kind !== "thread" || isOpen(opens, open)) return null;
  return { title: `${item.name} failed to upload in ${place.label}`, opens };
}

/** Error codes that mean the thread is gone, or the person can no longer see it. */
const GONE = new Set(["message_not_found", "message_deleted", "board_not_found"]);

/** The toast for a waiting send's refused post. */
export type PostFailureToast = {
  title: string;
  description?: string;
} & ({ action: "open"; opens: Opens } | { action: "copy"; text: string } | { action: null });

/**
 * The toast for a waiting send whose post was refused, or null when its thread is open (its
 * failed row shows there). When the thread is gone or closed to the person, the failed row can
 * never be reached: the toast offers the text instead.
 */
export function postFailureToast(
  send: Pick<WaitingSend, "target" | "title" | "text">,
  error: unknown,
  open: OpenThread | null,
): PostFailureToast | null {
  const opens = threadOpens(send);
  if (isOpen(opens, open)) return null;
  const title = `Message not sent in ${send.title}`;
  const code = errorCode(error);
  const lost = code === "forbidden" || (code !== null && GONE.has(code));
  if (!lost) return { title, action: "open", opens };
  const description =
    code === "forbidden"
      ? "You can't post there any more."
      : "It was deleted, or you can't see it any more.";
  return send.text.trim() === ""
    ? { title, description, action: null }
    : { title, description, action: "copy", text: send.text };
}

/** Uploads that just failed: failed now, and not failed (or not there) before. */
export function newlyFailed(state: UploadState, previous: UploadState): UploadItem[] {
  const before = new Map<string, UploadItem["status"]>();
  for (const list of Object.values(previous.lists))
    for (const item of list) before.set(item.localId, item.status);
  const failed: UploadItem[] = [];
  for (const list of Object.values(state.lists)) {
    for (const item of list) {
      if (item.status === "failed" && before.get(item.localId) !== "failed") failed.push(item);
    }
  }
  return failed;
}

/** What the top bar says, and whether it is a failure (red, with no ring). */
export interface TopBarStatus {
  label: string;
  /** How many files or messages the label counts: all a narrow header shows beside the icon. */
  count: number;
  failed: boolean;
}

function messages(count: number): string {
  return `${count} ${count === 1 ? "message" : "messages"}`;
}

/**
 * What the top bar says: uploads first, then messages waiting, then messages not sent (a file
 * failed: they wait for Retry). Null when there is nothing.
 */
export function topBarStatus(
  uploading: number,
  sends: readonly Pick<WaitingSend, "status">[],
): TopBarStatus | null {
  if (uploading > 0) return { label: uploadingLabel(uploading), count: uploading, failed: false };
  const waiting = sends.filter((send) => send.status === "waiting").length;
  if (waiting > 0)
    return { label: `${messages(waiting)} waiting to send`, count: waiting, failed: false };
  const failed = sends.filter((send) => send.status === "failed").length;
  if (failed > 0) return { label: `${messages(failed)} not sent`, count: failed, failed: true };
  return null;
}

/**
 * The files to discard as the page goes: every upload still on its way, and the finished files
 * of waiting sends that have not been posted (no message will carry them).
 */
export function leaveFileIds(
  queue: Pick<typeof uploads, "unfinishedFileIds" | "list">,
  sends: readonly WaitingSend[],
): string[] {
  const ids = new Set(queue.unfinishedFileIds());
  for (const send of sends) {
    if (send.status === "sending") continue;
    for (const item of queue.list(`send:${send.key}`)) if (item.fileId) ids.add(item.fileId);
  }
  return [...ids];
}

function titleLookup(queryClient: QueryClient): TitleOf {
  return (board, root) => {
    const data = queryClient.getQueryData<ThreadData>(q.thread(board, root).queryKey);
    if (!data) return null;
    const task = data.root.task !== undefined;
    return {
      title:
        data.root.title?.trim() ||
        titleOf(data.root.text) ||
        (task ? `Task #${root}` : "Untitled thread"),
      task,
    };
  };
}

/**
 * Opens what an upload belongs to: its thread on this page when it is on this board, or on its
 * own board's page. The New task dialog opens only inside the board shell.
 */
function useOpen() {
  const navigate = useNavigate();
  const shell = use(ShellContext);
  const board = boardOfPath(usePathname());
  const canOpen = (opens: Opens) => opens.kind !== "new-task" || shell !== null;
  const open = (opens: Opens) => {
    if (opens.kind === "new-task") shell?.openNewTask();
    else if (opens.kind === "channel")
      void navigate({
        to: "/board/$board/c/$",
        params: { board: opens.board, _splat: opens.channel },
      });
    else {
      const search = (opens.task ? taskSearch : threadSearch)(opens.root);
      if (opens.board === board) void navigate({ to: ".", search });
      else
        void navigate({ to: "/board/$board", params: { board: opens.board }, search: search({}) });
    }
  };
  return { open, canOpen };
}

/** The thread or task open in the right panel of a board page, from the address. */
function useOpenThread(): OpenThread | null {
  const board = boardOfPath(usePathname());
  const search = useSearch(validateBoardSearch);
  const root = search.task ?? search.thread;
  return board !== null && root !== undefined ? { board, root: String(root) } : null;
}

/** A ring of how much of the tab's uploads has gone up. */
function ProgressRing({ fraction }: { fraction: number }) {
  const radius = 6;
  const length = 2 * Math.PI * radius;
  return (
    <svg aria-hidden="true" className="size-4 -rotate-90" viewBox="0 0 16 16">
      <circle
        className="stroke-foreground/15"
        cx="8"
        cy="8"
        fill="none"
        r={radius}
        strokeWidth="2"
      />
      <circle
        className="stroke-primary transition-[stroke-dashoffset] duration-200 motion-reduce:transition-none"
        cx="8"
        cy="8"
        fill="none"
        r={radius}
        strokeDasharray={length}
        strokeDashoffset={length * (1 - Math.min(1, Math.max(0, fraction)))}
        strokeLinecap="round"
        strokeWidth="2"
      />
    </svg>
  );
}

/** The controls a keyboard reaches in the header. */
const HEADER_CONTROLS =
  "a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex='-1'])";

/** Where focus goes from a control that is going: the next control after it, else the one before. */
export function nearestControl<T>(before: readonly T[], after: readonly T[]): T | null {
  return after[0] ?? before.at(-1) ?? null;
}

/**
 * The uploads button's ref. When the button goes (the last upload finished) while it or its list
 * has focus, focus moves to the header control beside it (New thread, the page's title) instead
 * of falling to the page's body. React calls the cleanup just before it takes the button out of
 * the page, while focus is still there to see; the move waits until the button is really gone.
 */
function keepFocusInHeader(button: HTMLButtonElement | null) {
  if (!button) return;
  return () => {
    const focused = document.activeElement;
    const had =
      focused !== null &&
      (button.contains(focused) || focused.closest("[data-uploads-popup]") !== null);
    const slot = button.closest("[data-page-status]");
    const header = slot?.closest("header");
    if (!had || !slot || !header) return;
    queueMicrotask(() => {
      const now = document.activeElement;
      if (button.isConnected || (now !== null && now !== document.body)) return;
      const controls = Array.from(header.querySelectorAll<HTMLElement>(HEADER_CONTROLS)).filter(
        (control) => !slot.contains(control) && control.checkVisibility(),
      );
      const before = controls.filter(
        (control) => slot.compareDocumentPosition(control) & Node.DOCUMENT_POSITION_PRECEDING,
      );
      const after = controls.filter(
        (control) => slot.compareDocumentPosition(control) & Node.DOCUMENT_POSITION_FOLLOWING,
      );
      nearestControl(before, after)?.focus({ preventScroll: true });
    });
  };
}

/** The uploads to list: on their way, or failed inside a waiting send. */
function listedUploads(lists: UploadState["lists"]): UploadItem[] {
  return Object.values(lists)
    .flat()
    .filter(
      (item) => inFlight(item) || (item.status === "failed" && sendKeyOf(item.composer) !== null),
    );
}

/** The popover's rows. Mounted only while it is open, so its clock ticks only then. */
function UploadRows({
  go,
  canOpen,
}: {
  go: (opens: Opens) => void;
  canOpen: (opens: Opens) => boolean;
}) {
  const lists = uploads.useUploadStore((state) => state.lists);
  const sendLists = waitingSends.useWaitingStore((state) => state.lists);
  const queryClient = useQueryClient();
  const second = useNowSecond();
  const titleFor = titleLookup(queryClient);
  const items = listedUploads(lists);
  const behind = Object.values(sendLists)
    .flat()
    .filter((send) => waitingSends.phase(send.key) === "behind");
  return (
    <ul aria-label="Uploads" className="max-h-96 overflow-y-auto p-1">
      {items.map((item) => {
        const place = placeOf(item.composer, waitingSends, titleFor);
        const opens = place.opens;
        const failed = item.status === "failed";
        return (
          <li className="flex items-center gap-2 rounded-md px-2 py-1.5" key={item.localId}>
            <div className="flex min-w-0 flex-1 flex-col">
              <span className="truncate text-sm" title={item.name}>
                {item.name}
              </span>
              <span
                className={cn(
                  "text-xs",
                  // A failure wraps, so its reason ("Upload failed. Retry.") reads in full.
                  failed
                    ? "wrap-break-word text-destructive-foreground"
                    : "truncate text-muted-foreground",
                )}
              >
                {place.label} · {failed ? "Message not sent · " : ""}
                {chipStatus(item, second)}
              </span>
            </div>
            {failed && item.retryable ? (
              <Button
                aria-label={`Retry upload of ${item.name}`}
                onClick={() => uploads.retry(item.localId)}
                size="xs"
                type="button"
                variant="ghost"
              >
                Retry
              </Button>
            ) : null}
            {opens && canOpen(opens) ? (
              <Button
                aria-label={`Open ${place.label}`}
                onClick={() => go(opens)}
                size="xs"
                type="button"
                variant="ghost"
              >
                Open
              </Button>
            ) : null}
            {inFlight(item) ? (
              <Button
                aria-label={`Cancel upload of ${item.name}`}
                onClick={() => uploads.remove(item.localId)}
                size="xs"
                type="button"
                variant="ghost"
              >
                Cancel
              </Button>
            ) : null}
          </li>
        );
      })}
      {behind.map((send) => (
        <li className="flex items-center gap-2 rounded-md px-2 py-1.5" key={send.key}>
          <div className="flex min-w-0 flex-1 flex-col">
            <span className="truncate text-sm">
              {titleOf(send.text) || send.files.map((file) => file.name).join(", ") || "Message"}
            </span>
            <span className="truncate text-muted-foreground text-xs">
              {send.title} · {BEHIND_TEXT}
            </span>
          </div>
          <Button
            aria-label={`Open ${send.title}`}
            onClick={() => go(threadOpens(send))}
            size="xs"
            type="button"
            variant="ghost"
          >
            Open
          </Button>
        </li>
      ))}
    </ul>
  );
}

/** The top bar's status of the tab's uploads and waiting sends, with its popover. */
export function UploadStatus() {
  const progress = uploads.useUploadStore((state) => {
    let count = 0;
    let size = 0;
    let loaded = 0;
    for (const list of Object.values(state.lists)) {
      for (const item of list) {
        if (!inFlight(item)) continue;
        count += 1;
        size += item.size;
        loaded += item.loaded;
      }
    }
    // One string, so the bar redraws only when a percent changes.
    return `${count}:${size > 0 ? Math.floor((loaded / size) * 100) : 0}`;
  });
  const sendLists = waitingSends.useWaitingStore((state) => state.lists);
  const { open, canOpen } = useOpen();
  const [popoverOpen, setPopoverOpen] = useState(false);
  const [count = 0, percent = 0] = progress.split(":").map(Number);
  const status = topBarStatus(count, Object.values(sendLists).flat());
  if (status === null) return null;
  const go = (opens: Opens) => {
    setPopoverOpen(false);
    open(opens);
  };
  return (
    <Popover onOpenChange={setPopoverOpen} open={popoverOpen}>
      <PopoverTrigger
        render={
          <Button
            aria-label={`${status.label} Show uploads`}
            ref={keepFocusInHeader}
            size="sm"
            type="button"
            variant="ghost"
          />
        }
      >
        {status.failed ? (
          <CircleAlertIcon aria-hidden="true" className="size-4 text-destructive-foreground" />
        ) : (
          <ProgressRing fraction={percent / 100} />
        )}
        {/* Where the words are hidden, the count still shows beside the icon, except in a phone's
            header, where the page's title needs the room more (a channel name read "# qa-e…").
            The button's name says it all for screen readers. */}
        <span
          aria-hidden="true"
          className={cn(
            "hidden text-xs tabular-nums max-sm:inline @max-3xl/page-header:inline @max-sm/page-header:hidden",
            status.failed ? "text-destructive-foreground" : "text-muted-foreground",
          )}
          data-upload-count=""
        >
          {status.count}
        </span>
        <span
          className={cn(
            // In a narrow header (a phone, or beside the right panel) the ring and the count show,
            // so the page's title keeps its room; the button's name still says it all.
            "max-sm:sr-only @max-3xl/page-header:sr-only",
            status.failed ? "text-destructive-foreground" : "text-muted-foreground",
          )}
        >
          {status.label}
        </span>
      </PopoverTrigger>
      <PopoverPopup
        align="end"
        aria-label="Uploads"
        className="w-[min(24rem,calc(100vw-2rem))]"
        data-uploads-popup=""
        padding="none"
      >
        {popoverOpen ? <UploadRows canOpen={canOpen} go={go} /> : null}
      </PopoverPopup>
    </Popover>
  );
}

/**
 * Toasts an upload, or a waiting send's post, that fails while its thread is not open (on any
 * signed-in page: Settings, the file page and the chat count as no thread open).
 */
function useUploadFailureToasts(): void {
  const queryClient = useQueryClient();
  const { open } = useOpen();
  const openThread = useOpenThread();
  const showOpen = (title: string, opens: Opens) => {
    const id: string = toastManager.add({
      type: "error",
      title,
      actionProps: {
        children: "Open",
        onClick: () => {
          toastManager.close(id);
          open(opens);
        },
      },
    });
  };
  const onUploads = useStableCallback((state: UploadState, previous: UploadState) => {
    if (state.lists === previous.lists) return;
    const titleFor = titleLookup(queryClient);
    for (const item of newlyFailed(state, previous)) {
      const toast = failureToast(item, openThread, placeOf(item.composer, waitingSends, titleFor));
      if (toast) showOpen(toast.title, toast.opens);
    }
  });
  const onPostFailed = useStableCallback((send: WaitingSend, error: unknown) => {
    const toast = postFailureToast(send, error, openThread);
    if (!toast) return;
    if (toast.action === "open") {
      // Its failed row, with Retry, Edit and Discard, is in the thread.
      showOpen(toast.title, toast.opens);
      return;
    }
    const base = {
      type: "error" as const,
      title: toast.title,
      ...(toast.description ? { description: toast.description } : {}),
    };
    if (toast.action === null) {
      toastManager.add(base);
      return;
    }
    const text = toast.text;
    const id: string = toastManager.add({
      ...base,
      timeout: 0,
      actionProps: {
        children: "Copy text",
        onClick: () => {
          toastManager.close(id);
          void copyText(text);
        },
      },
    });
  });
  useEffect(() => uploads.useUploadStore.subscribe(onUploads), [onUploads]);
  useEffect(() => waitingSends.onPostFailed(onPostFailed), [onPostFailed]);
}

/** Copies a message that could not be sent, and says whether it worked. */
async function copyText(text: string): Promise<void> {
  try {
    await navigator.clipboard.writeText(text);
    toastManager.add({ type: "success", title: "Copied" });
  } catch (error) {
    toastManager.add({ type: "error", title: "Couldn't copy", description: errorText(error) });
  }
}

/** Whether leaving now would lose uploads or messages. */
function hasWork(): boolean {
  if (waitingSends.all().some((send) => send.status !== "sending")) return true;
  return Object.values(uploads.getState().lists).some((list) => list.some(inFlight));
}

/** Asks before the page unloads with work in flight, and discards unfinished uploads as it goes. */
function useLeaveGuard(): void {
  useEffect(() => {
    const beforeUnload = (event: BeforeUnloadEvent) => {
      if (!hasWork()) return;
      event.preventDefault();
      // Older browsers show the question only when returnValue is set.
      event.returnValue = "";
    };
    const pageHide = (event: PageTransitionEvent) => {
      // A page kept in the back-forward cache may come back with its uploads.
      if (event.persisted) return;
      const ids = leaveFileIds(uploads, waitingSends.all());
      for (let at = 0; at < ids.length; at += 10) {
        callOnLeave("mutation", api.files.discardUploads, { ids: ids.slice(at, at + 10) });
      }
    };
    window.addEventListener("beforeunload", beforeUnload);
    window.addEventListener("pagehide", pageHide);
    return () => {
      window.removeEventListener("beforeunload", beforeUnload);
      window.removeEventListener("pagehide", pageHide);
    };
  }, []);
}

/**
 * The tab's uploads and waiting sends on every signed-in page: their senders, the failure
 * toasts and the question on leaving. Renders only the senders, which render nothing.
 */
export function UploadsHost() {
  useUploadFailureToasts();
  useLeaveGuard();
  return <WaitingSendsHost />;
}
