// The task panel's description (D153). It opens as the read-only view, so opening a task loads no
// editor code and never moves focus. For people who may post in the task, the editor
// (description-editor.tsx) loads on the first click, Tab or "/" in the description, or after the
// panel has been idle for 2 s, and swaps in at the same place. Under it, one status line:
// "Saving…", "Saved", "Edited 5 min ago by Maya", "Offline — saved on this device", "Maya is
// editing…", the Compare bar, or why a save was refused. Live hints keep the text fresh: another
// person's save refetches only this description.
import { toastManager } from "@birdwatch/factory-ui/src/components/toast";
import { InlineButton } from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/button";
import { useQueryClient } from "@tanstack/react-query";
import { lazy, Suspense, useEffect, useRef, useState } from "react";

import { authorDisplay } from "~/components/actor-name";
import { CopyButton } from "~/components/copy-button";
import { RelativeTime } from "~/components/time";
import { boardQuery } from "~/data/board-query";
import { call } from "~/data/call";
import { onLiveHint } from "~/data/live-hints";
import { q } from "~/data/queries";
import { useActorNames } from "~/features/chat/queries";
import type { FileView } from "~/features/files/file-urls";
import { api } from "~/lib/api";
import { errorText, type MessageView, type TaskView } from "~/lib/board";

import { ConflictDialog } from "./conflict-dialog";
import type { DescriptionEditorHandle } from "./description-editor";
import { DescriptionView } from "./description-view";
import { HistoryDialog } from "./history-dialog";
import { closeDescriptionHistory, openDescriptionHistory, useHistoryOpen } from "./history-store";
import {
  type DescriptionView as Description,
  readStoredDraft,
  type SaveStatus,
} from "./use-description-save";

const DescriptionEditor = lazy(() => import("./description-editor"));

/** The editor loads after the panel has been idle this long, for people who may edit. */
export const IDLE_LOAD_MS = 2_000;
/** "Maya is editing…" shows this long after the last hint. */
export const EDITING_SHOWN_MS = 20_000;

/** The status line's words, or null when it says nothing. */
export function statusLine(
  status: SaveStatus,
  edited: { by: string; at: number } | null,
): "saving" | "saved" | "offline" | "edited" | null {
  switch (status.kind) {
    case "saving":
    case "unsaved":
      return "saving";
    case "saved":
      return "saved";
    case "offline":
      return "offline";
    default:
      return edited ? "edited" : null;
  }
}

/** Section 14's lines for a refused save. */
export const REFUSED_TEXT = {
  forbidden: "You can't edit this description any more. Your text is kept on this device.",
  deleted: "This task was deleted. Your text is kept on this device.",
  too_large: "The description is over 50,000 characters. Shorten it to save.",
} as const;

export function TaskDescription({
  board,
  root,
  task,
  canEdit,
  canManage,
  me,
}: {
  board: string;
  root: MessageView;
  task: TaskView;
  /** May post in the task, so may edit its description. */
  canEdit: boolean;
  /** Owns the board: may delete history versions. */
  canManage: boolean;
  me: string;
}) {
  const queryClient = useQueryClient();
  const names = useActorNames();
  const id = root.id;
  const editable = canEdit && !root.deleted;
  const fromThread: Description = {
    id,
    text: root.text,
    revision: task.descriptionRevision ?? 0,
    editedBy: root.editedAt ? root.author.actor : null,
    editedAt: root.editedAt ?? null,
  };
  const [fetched, setFetched] = useState<Description | null>(null);
  // The newer of the thread's copy and a copy fetched after a hint.
  const server = fetched && fetched.revision > fromThread.revision ? fetched : fromThread;
  const [wanted, setWanted] = useState<"idle" | "focus" | null>(null);
  const [status, setStatus] = useState<SaveStatus>({ kind: "idle" });
  const [editing, setEditing] = useState<{ by: string; until: number } | null>(null);
  const [compare, setCompare] = useState(false);
  const editor = useRef<DescriptionEditorHandle>(null);
  const leaveTo = useRef<HTMLSpanElement>(null);
  const historyOpen = useHistoryOpen(board, id);
  const files: readonly FileView[] = root.deleted ? [] : (root.attachments ?? []);
  const fileIds = files.map((file) => file.id);

  // Idle for 2 s with the panel open: load the editor without moving focus.
  useEffect(() => {
    if (!editable || wanted) return;
    const timer = setTimeout(() => setWanted((current) => current ?? "idle"), IDLE_LOAD_MS);
    return () => clearTimeout(timer);
  }, [editable, wanted]);

  // Hints for this task: someone saved it (refetch only this description) or is typing in it.
  const revision = server.revision;
  const latest = useRef(revision);
  useEffect(() => {
    latest.current = revision;
  }, [revision]);
  useEffect(
    () =>
      onLiveHint((hint, hintBoard) => {
        if (hintBoard !== board || !("task" in hint) || hint.task !== id) return;
        if (hint.kind === "editing") {
          if (hint.by !== me) setEditing({ by: hint.by, until: Date.now() + EDITING_SHOWN_MS });
          return;
        }
        if (hint.kind !== "description" || hint.revision <= latest.current) return;
        setEditing(null);
        void queryClient
          .fetchQuery({ ...boardQuery(api.taskDescription.get, { board, id }), staleTime: 0 })
          .then((description) => setFetched(description))
          .catch(() => {});
      }),
    [board, id, me, queryClient],
  );
  useEffect(() => {
    if (!editing) return;
    const timer = setTimeout(() => setEditing(null), Math.max(0, editing.until - Date.now()));
    return () => clearTimeout(timer);
  }, [editing]);

  // A confirmed save: the thread's copy of the root keeps the text for the next time it opens.
  const onSaved = (description: Description) => {
    setFetched(description);
    queryClient.setQueryData(q.thread(board, id).queryKey, (old) =>
      old
        ? {
            ...old,
            root: {
              ...old.root,
              text: description.text,
              editedAt: description.editedAt,
              ...(old.root.task
                ? { task: { ...old.root.task, descriptionRevision: description.revision } }
                : {}),
            },
          }
        : old,
    );
  };

  const restoreWithoutEditor = async (text: string, version: string) => {
    try {
      const answer = await call("action", api.taskDescription.save, {
        board,
        id,
        text,
        revision: server.revision,
        restoredFrom: version,
      });
      onSaved(answer.description);
    } catch (error) {
      toastManager.add({ type: "error", title: errorText(error) });
    }
  };

  const who = (actor: string | null) => (actor ? authorDisplay(actor, names).name : "Someone");
  const edited =
    server.editedBy && server.editedAt ? { by: server.editedBy, at: server.editedAt } : null;
  const line = statusLine(status, edited);
  const view = (
    <DescriptionView
      at={root.createdAt}
      author={root.author.actor}
      files={files}
      me={me}
      text={server.text}
    />
  );

  return (
    <div className="flex flex-col gap-1" data-task-description="">
      {editable && wanted ? (
        <Suspense fallback={view}>
          <DescriptionEditor
            board={board}
            files={fileIds}
            focus={wanted === "focus"}
            id={id}
            onLeave={() => leaveTo.current?.focus({ preventScroll: true })}
            onSaved={onSaved}
            onStatus={(next) => {
              setStatus(next);
              if (next.kind === "conflict") setCompare(false);
            }}
            ref={editor}
            server={server}
          />
          {/* Escape in the editor moves focus here, so a second Escape closes the panel. */}
          <span aria-hidden="true" ref={leaveTo} tabIndex={-1} />
        </Suspense>
      ) : editable ? (
        <div
          aria-label="Description, press Enter to edit"
          className="cursor-text rounded-sm outline-none focus-visible:ring-2 focus-visible:ring-ring"
          onClick={(event) => {
            // A link or an image inside keeps its own click.
            if ((event.target as HTMLElement).closest("a, button")) return;
            setWanted("focus");
          }}
          onFocus={(event) => {
            if (event.target === event.currentTarget) setWanted("focus");
          }}
          onKeyDown={(event) => {
            if (event.key === "/" || event.key === "Enter") {
              event.preventDefault();
              setWanted("focus");
            }
          }}
          role="textbox"
          tabIndex={0}
        >
          {server.text.trim() === "" ? (
            <p className="text-sm text-muted-foreground">Add description…</p>
          ) : (
            view
          )}
        </div>
      ) : (
        view
      )}

      <DescriptionStatus
        board={board}
        id={id}
        compare={() => setCompare(true)}
        edited={edited}
        editing={editing ? who(editing.by) : null}
        line={line}
        onHistory={() => openDescriptionHistory(board, id)}
        status={status}
        who={who}
      />

      {status.kind === "conflict" ? (
        <ConflictDialog
          mine={status.mine}
          onEditTheirs={() => {
            setCompare(false);
            editor.current?.editTheirs();
          }}
          onKeepMine={() => {
            setCompare(false);
            editor.current?.keepMine();
          }}
          onOpenChange={setCompare}
          onUseTheirs={() => {
            setCompare(false);
            editor.current?.useTheirs();
          }}
          open={compare}
          theirs={status.theirs.text}
          who={who(status.theirs.editedBy)}
        />
      ) : null}

      {historyOpen ? (
        <HistoryDialog
          at={root.createdAt}
          author={root.author.actor}
          board={board}
          canDelete={canManage}
          dirty={() => editor.current?.dirty() ?? false}
          files={files}
          id={id}
          me={me}
          onOpenChange={(open) => {
            if (!open) closeDescriptionHistory();
          }}
          onRestore={async (text, version) => {
            if (!editable) return;
            if (editor.current) await editor.current.restore(text, version);
            else await restoreWithoutEditor(text, version);
          }}
          open
        />
      ) : null}
    </div>
  );
}

function DescriptionStatus({
  board,
  id,
  status,
  line,
  edited,
  editing,
  who,
  compare,
  onHistory,
}: {
  board: string;
  id: string;
  status: SaveStatus;
  line: ReturnType<typeof statusLine>;
  edited: { by: string; at: number } | null;
  editing: string | null;
  who: (actor: string | null) => string;
  compare: () => void;
  onHistory: () => void;
}) {
  const muted = "text-xs text-muted-foreground";
  if (status.kind === "conflict") {
    return (
      <p className="text-xs text-warning-foreground" role="status">
        {who(status.theirs.editedBy)} changed the same lines while you were editing.{" "}
        <InlineButton onClick={compare}>Compare</InlineButton>
      </p>
    );
  }
  if (status.kind === "refused") {
    return (
      <p
        className="flex flex-wrap items-center gap-1 text-xs text-destructive-foreground"
        role="alert"
      >
        {REFUSED_TEXT[status.reason]}
        {status.reason === "too_large" ? null : (
          <CopyButton
            label="Copy text"
            size="icon-xs"
            value={() => readStoredDraft(board, id)?.text ?? ""}
          />
        )}
      </p>
    );
  }
  if (editing) {
    return (
      <p aria-live="polite" className={muted}>
        {editing} is editing…
      </p>
    );
  }
  return (
    <p aria-live="polite" className={muted}>
      {line === "saving" ? (
        "Saving…"
      ) : line === "saved" ? (
        "Saved"
      ) : line === "offline" ? (
        "Offline — saved on this device"
      ) : line === "edited" && edited ? (
        <InlineButton onClick={onHistory} tone="muted">
          Edited <RelativeTime at={edited.at} tooltip={false} /> by {who(edited.by)}
        </InlineButton>
      ) : null}
    </p>
  );
}
