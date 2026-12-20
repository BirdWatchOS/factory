// The tab's uploads and waiting sends, seen from anywhere on the board:
// - UploadStatus: in the shared top bar while any upload or waiting send exists, "Uploading 2
//   files…" with a small ring of the bytes sent. Its popover lists each upload (name, where it
//   goes, progress, Cancel, Open) and each message waiting its turn.
// - useUploadFailureToasts: when an upload or a waiting send's file fails while its thread is
//   not open, a toast says "report.pdf failed to upload in <thread title>" with Open.
// - useLeaveGuard: leaving the page with uploads or waiting sends asks the browser's "Leave
//   site?" question; when the page goes, its unfinished uploads are discarded with one keepalive
//   request (best effort: the live-forms count and the daily job are the backstops).
import { toastManager } from "@birdwatch/factory-ui/src/components/toast";
import { Button } from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/button";
import {
  Popover,
  PopoverPopup,
  PopoverTrigger,
} from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/popover";
import { useNowSecond } from "@birdwatch/factory-ui/src/vendor/t3code/hooks/useNowSecond";
import { useStableCallback } from "@birdwatch/factory-ui/src/vendor/t3code/hooks/useStableCallback";
import { type QueryClient, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";

import { callOnLeave } from "~/data/call";
import type { ThreadData } from "~/data/optimistic";
import { q } from "~/data/queries";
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
import { titleOf } from "~/lib/board";
import { taskSearch, threadSearch } from "~/lib/navigation";
import { useNavigate } from "~/lib/router";

import { useShell } from "./shell-context";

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
      ? { label: send.title, opens: { kind: "thread", ...send.target } }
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

/**
 * The toast for an upload that just failed, or null: only for a thread's message box or a
 * waiting send, and only when that thread is not the open one.
 */
export function failureToast(
  item: Pick<UploadItem, "name" | "composer">,
  openRoot: string | null,
  place: Place,
): { title: string; opens: Opens } | null {
  const opens = place.opens;
  if (opens?.kind !== "thread" || opens.root === openRoot) return null;
  return { title: `${item.name} failed to upload in ${place.label}`, opens };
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

/** What the top bar says: uploads first, then messages waiting. Null when there is nothing. */
export function statusLabel(uploading: number, waiting: readonly WaitingSend[]): string | null {
  if (uploading > 0) return uploadingLabel(uploading);
  const open = waiting.filter((send) => send.status === "waiting").length;
  if (open === 0) return null;
  return `${open} ${open === 1 ? "message" : "messages"} waiting to send`;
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
    if (send.status !== "waiting") continue;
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

function useOpen() {
  const navigate = useNavigate();
  const shell = useShell();
  return (opens: Opens) => {
    if (opens.kind === "new-task") shell.openNewTask();
    else if (opens.kind === "channel")
      void navigate({
        to: "/board/$board/c/$",
        params: { board: opens.board, _splat: opens.channel },
      });
    else void navigate({ to: ".", search: (opens.task ? taskSearch : threadSearch)(opens.root) });
  };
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

/** The uploads to list: on their way, or failed inside a waiting send. */
function listedUploads(lists: UploadState["lists"]): UploadItem[] {
  return Object.values(lists)
    .flat()
    .filter(
      (item) => inFlight(item) || (item.status === "failed" && sendKeyOf(item.composer) !== null),
    );
}

/** The popover's rows. Mounted only while it is open, so its clock ticks only then. */
function UploadRows({ go }: { go: (opens: Opens) => void }) {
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
        return (
          <li className="flex items-center gap-2 rounded-md px-2 py-1.5" key={item.localId}>
            <div className="flex min-w-0 flex-1 flex-col">
              <span className="truncate text-sm" title={item.name}>
                {item.name}
              </span>
              <span className="truncate text-muted-foreground text-xs">
                {place.label} · {chipStatus(item, second)}
              </span>
            </div>
            {opens ? (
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
            onClick={() => go({ kind: "thread", ...send.target })}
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
  const open = useOpen();
  const [popoverOpen, setPopoverOpen] = useState(false);
  const [count = 0, percent = 0] = progress.split(":").map(Number);
  const label = statusLabel(count, Object.values(sendLists).flat());
  if (label === null) return null;
  const go = (opens: Opens) => {
    setPopoverOpen(false);
    open(opens);
  };
  return (
    <Popover onOpenChange={setPopoverOpen} open={popoverOpen}>
      <PopoverTrigger
        render={
          <Button aria-label={`${label} Show uploads`} size="sm" type="button" variant="ghost" />
        }
      >
        <ProgressRing fraction={percent / 100} />
        <span className="text-muted-foreground max-sm:sr-only">{label}</span>
      </PopoverTrigger>
      <PopoverPopup align="end" className="w-[min(24rem,calc(100vw-2rem))]" padding="none">
        {popoverOpen ? <UploadRows go={go} /> : null}
      </PopoverPopup>
    </Popover>
  );
}

/** Toasts an upload that fails while its thread is not open. */
export function useUploadFailureToasts(openRoot: string | null): void {
  const queryClient = useQueryClient();
  const open = useOpen();
  const onChange = useStableCallback((state: UploadState, previous: UploadState) => {
    if (state.lists === previous.lists) return;
    const titleFor = titleLookup(queryClient);
    for (const item of newlyFailed(state, previous)) {
      const toast = failureToast(item, openRoot, placeOf(item.composer, waitingSends, titleFor));
      if (!toast) continue;
      const id: string = toastManager.add({
        type: "error",
        title: toast.title,
        actionProps: {
          children: "Open",
          onClick: () => {
            toastManager.close(id);
            open(toast.opens);
          },
        },
      });
    }
  });
  useEffect(() => uploads.useUploadStore.subscribe(onChange), [onChange]);
}

/** Whether leaving now would lose uploads or messages. */
function hasWork(): boolean {
  if (waitingSends.all().some((send) => send.status === "waiting")) return true;
  return Object.values(uploads.getState().lists).some((list) => list.some(inFlight));
}

/** Asks before the page unloads with work in flight, and discards unfinished uploads as it goes. */
export function useLeaveGuard(): void {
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
