// The task panel's description (D153). It opens as the read-only view, so opening a task loads no
// editor code and never moves focus. For people who may post in the task, the editor
// (description-editor.tsx) loads on the first click, Tab or "/" in the description, or after the
// panel has been idle for 2 s, and swaps in at the same place: the caret lands where the person
// clicked, and keys typed while it loads are typed into it. Offline, before the editor's code has
// loaded, the read-only view stays and takes no keys: a click or Tab says the editor opens once the
// browser is back online, and the code loads then. Under it, one status line:
// "Saving…", "Saved", "Edited 5 min ago by Maya" (which opens the history), "Offline — saved on
// this device", "Maya is editing…", the Compare bar, or why a save was refused. The description
// is fetched each time the panel opens (it is small), so a reopened task never shows text from
// before someone's autosave; live hints refetch it while the panel is open.
import { toastManager } from "@birdwatch/factory-ui/src/components/toast";
import { cn } from "@birdwatch/factory-ui/src/lib/utils";
import { InlineButton } from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/button";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  lazy,
  Suspense,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";

import { authorDisplay } from "~/components/actor-name";
import { CopyButton } from "~/components/copy-button";
import { RelativeTime } from "~/components/time";
import { boardQuery, boardQueryKey } from "~/data/board-query";
import { call } from "~/data/call";
import { useBrowserOnline } from "~/data/connection";
import { onLiveHint } from "~/data/live-hints";
import { q } from "~/data/queries";
import { useActorNames } from "~/features/chat/queries";
import type { FileView } from "~/features/files/file-urls";
import { api } from "~/lib/api";
import { errorText, type MessageView, type TaskView } from "~/lib/board";
import { loadWhenOnline } from "~/lib/chunk-reload";

import { CODE_BLOCK, type CodeCarry, readCodeCarry } from "./code-carry";
import { ConflictDialog } from "./conflict-dialog";
import type { DescriptionEditorHandle, DescriptionEntry } from "./description-editor";
import { DescriptionView } from "./description-view";
import { HistoryDialog } from "./history-dialog";
import { closeDescriptionHistory, openDescriptionHistory, useHistoryOpen } from "./history-store";
import {
  type DescriptionView as Description,
  pruneStoredDrafts,
  readStoredDraft,
  type RefusedReason,
  type SaveStatus,
} from "./use-description-save";

// Whether the editor's code has loaded on this page: from then on it opens offline too.
let editorCodeLoaded = false;
const editorCodeListeners = new Set<() => void>();
function loadEditorCode() {
  return import("./description-editor").then((module) => {
    editorCodeLoaded = true;
    for (const listener of editorCodeListeners) listener();
    return module;
  });
}
function subscribeEditorCode(onChange: () => void): () => void {
  editorCodeListeners.add(onChange);
  return () => editorCodeListeners.delete(onChange);
}
function useEditorCodeLoaded(): boolean {
  return useSyncExternalStore(
    subscribeEditorCode,
    () => editorCodeLoaded,
    () => false,
  );
}

// Offline, the editor's code waits for the network, and the read-only view stays until it loads.
const DescriptionEditor = lazy(() => loadWhenOnline(loadEditorCode));

/** The line shown when someone tries to edit offline before the editor's code has loaded. */
const EDITOR_OFFLINE_TEXT = "Offline: the editor opens when you're back online.";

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
export const REFUSED_TEXT: Record<RefusedReason, string> = {
  forbidden: "You can't edit this description any more. Your text is kept on this device.",
  deleted: "This task was deleted. Your text is kept on this device.",
  too_large: "The description is over 50,000 characters. Shorten it to save.",
  stale:
    "This tab is out of date, so it can't save. Reload the page; your text is kept on this device.",
};

/** Old drafts on this device are forgotten once a page (the first task opened). */
let pruned = false;

/** A key typed before the editor loaded, to type into it: one character, no shortcut. */
function typedKey(event: { key: string; metaKey: boolean; ctrlKey: boolean; altKey: boolean }) {
  return event.key.length === 1 && !event.metaKey && !event.ctrlKey && !event.altKey
    ? event.key
    : null;
}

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
  // The description, fetched each time the panel opens and after a hint: the thread's copy can
  // be older than the last autosave, and only this read knows who edited the text last.
  const descriptionQuery = boardQuery(
    api.taskDescription.get,
    root.deleted ? "skip" : { board, id },
  );
  const { data: fetched, isError } = useQuery({
    ...descriptionQuery,
    staleTime: 0,
    refetchOnMount: "always",
    retry: false,
  });
  const fromThread: Description = {
    id,
    text: root.text,
    revision: task.descriptionRevision ?? 0,
    editedBy: null,
    editedAt: null,
  };
  // The newer of the thread's copy and the fetched one.
  const server = fetched && fetched.revision >= fromThread.revision ? fetched : fromThread;
  const [wanted, setWanted] = useState<"idle" | DescriptionEntry | null>(null);
  const [status, setStatus] = useState<SaveStatus>({ kind: "idle" });
  const [editing, setEditing] = useState<{ by: string; until: number } | null>(null);
  const [compare, setCompare] = useState<string | null>(null);
  // The editor has drawn its text: the read-only view gives way in the same frame.
  const [drawn, setDrawn] = useState(false);
  // The read-only view's code blocks as the editor swaps in: their scroll and focus, which the
  // editor takes over in that frame (code-carry.ts).
  const readRef = useRef<HTMLDivElement>(null);
  const carry = useRef<CodeCarry | null>(null);
  const editor = useRef<DescriptionEditorHandle>(null);
  const leaveTo = useRef<HTMLSpanElement>(null);
  const entryButton = useRef<HTMLButtonElement>(null);
  // Keys typed while the editor's code loads; they are typed into it once it is there.
  const pending = useRef<DescriptionEntry | null>(null);
  // Offline before the editor's code is here: nothing would show what is typed, so the
  // description takes no keys and says why once someone tries to edit.
  const online = useBrowserOnline();
  const codeLoaded = useEditorCodeLoaded();
  const codeWaits = !codeLoaded && !online;
  const [triedOffline, setTriedOffline] = useState(false);
  const historyOpen = useHistoryOpen(board, id);
  const files: readonly FileView[] = root.deleted ? [] : (root.attachments ?? []);
  const fileIds = files.map((file) => file.id);
  const previewIds = files.filter((file) => file.preview === "ready").map((file) => file.id);

  useEffect(() => {
    if (pruned) return;
    pruned = true;
    pruneStoredDrafts(Date.now());
  }, []);

  // Idle for 2 s with the panel open: load the editor without moving focus. It waits for the
  // fetched description, whose revision a save starts from.
  const ready = fetched !== undefined || isError;
  useEffect(() => {
    if (!editable || wanted) return;
    const timer = setTimeout(() => setWanted((current) => current ?? "idle"), IDLE_LOAD_MS);
    return () => clearTimeout(timer);
  }, [editable, wanted]);

  // The fetched text is newer than the thread's copy: the thread keeps it for other views.
  const fetchedText = fetched?.text;
  useEffect(() => {
    if (fetchedText === undefined) return;
    queryClient.setQueryData(q.thread(board, id).queryKey, (old) =>
      old && old.root.text !== fetchedText
        ? { ...old, root: { ...old.root, text: fetchedText } }
        : old,
    );
  }, [board, id, fetchedText, queryClient]);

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
          .refetchQueries({ queryKey: boardQueryKey(api.taskDescription.get, { board, id }) })
          .catch(() => {});
      }),
    [board, id, me, queryClient],
  );
  useEffect(() => {
    if (!editing) return;
    const timer = setTimeout(() => setEditing(null), Math.max(0, editing.until - Date.now()));
    return () => clearTimeout(timer);
  }, [editing]);

  // A confirmed save: this description and the thread's copy of the root keep the text. A save
  // that changed the task's files fetches the task again, so its Files list shows them: this tab
  // skips the live update its own save sends.
  const onSaved = (description: Description, files = false) => {
    if (files) void queryClient.invalidateQueries({ queryKey: q.thread(board, id).queryKey });
    queryClient.setQueryData(boardQueryKey(api.taskDescription.get, { board, id }), description);
    queryClient.setQueryData(q.thread(board, id).queryKey, (old) =>
      old
        ? {
            ...old,
            root: {
              ...old.root,
              text: description.text,
              ...(old.root.task
                ? { task: { ...old.root.task, descriptionRevision: description.revision } }
                : {}),
            },
          }
        : old,
    );
  };

  /** The person came in: load the editor with the caret where they clicked. */
  const enter = (entry: DescriptionEntry) => {
    pending.current = entry;
    setWanted(entry);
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
      onSaved(answer.description, true);
    } catch (error) {
      toastManager.add({ type: "error", title: errorText(error) });
    }
  };

  const who = (actor: string | null) => (actor ? authorDisplay(actor, names).name : "Someone");
  const keepFailed = (error: unknown) =>
    toastManager.add({
      type: "error",
      title: "Your draft could not be kept in history, so nothing changed",
      description: errorText(error),
    });
  const edited =
    server.editedBy && server.editedAt ? { by: server.editedBy, at: server.editedAt } : null;
  const line = statusLine(status, edited);
  const view = (
    <DescriptionView
      at={root.createdAt}
      board={board}
      author={root.author.actor}
      // The editor's size: on a touch phone its text is 16px, so the phone does not zoom in.
      className={editable ? "max-sm:pointer-coarse:text-base" : undefined}
      files={files}
      me={me}
      text={server.text}
    />
  );
  const loaded = editable && wanted !== null && ready;
  // The editor has drawn, and the read-only view is about to go: read what its code blocks show.
  const onDrawn = (now: boolean) => {
    const from = readRef.current;
    if (now && from) {
      carry.current = readCodeCarry(from.querySelectorAll(CODE_BLOCK), document.activeElement);
    }
    setDrawn(now);
  };
  // The read-only view has gone: the editor's code blocks show what its blocks showed, and a
  // block that had keyboard focus has it in the editor, unless the person's own way in (a
  // click, Tab or a key) puts the caret elsewhere.
  useLayoutEffect(() => {
    const kept = carry.current;
    carry.current = null;
    if (!drawn || !kept) return;
    editor.current?.keepCode(kept, wanted === "idle");
  }, [drawn, wanted]);
  // Clicking anywhere in it loads the editor with the caret there.
  const readView = (
    <div
      className="cursor-text"
      ref={readRef}
      onClick={(event) => {
        // A link or an image inside keeps its own click.
        if ((event.target as HTMLElement).closest("a, button")) return;
        if (codeWaits) {
          setTriedOffline(true);
          return;
        }
        enter({ at: { x: event.clientX, y: event.clientY }, typed: "" });
        // Focus waits here, so keys typed while the editor loads are not lost.
        entryButton.current?.focus({ preventScroll: true });
      }}
    >
      {server.text.trim() === "" ? (
        // The editor's empty line is as tall (leading-6), so nothing moves when it swaps in.
        <p className="text-sm leading-6 text-muted-foreground max-sm:pointer-coarse:text-base">
          Add description…
        </p>
      ) : (
        view
      )}
    </div>
  );

  return (
    <div className="flex flex-col gap-1" data-task-description="">
      {editable ? (
        <div
          className="relative rounded-sm has-[[data-edit-description]:focus-visible]:ring-2 has-[[data-edit-description]:focus-visible]:ring-ring"
          onKeyDown={(event) => {
            // Until the editor is there, keys typed in the description wait for it. A link's
            // or a button's own keys stay theirs.
            const target = event.target as HTMLElement;
            if (!target.closest("[data-edit-description]")) return;
            if (editor.current?.ready() || codeWaits) return;
            const key = typedKey(event);
            if (key === null && event.key !== "Enter") return;
            event.preventDefault();
            const entry = pending.current ?? { at: null, typed: "" };
            enter({ ...entry, typed: entry.typed + (key ?? "") });
          }}
        >
          {/* The way in for the keyboard: Tab here loads the editor. The text itself stays plain
              content that screen readers read as it is. It keeps focus while the editor loads. */}
          <button
            className="sr-only"
            data-edit-description=""
            ref={entryButton}
            onFocus={() => {
              if (editor.current?.ready()) editor.current.focus();
              else if (codeWaits) setTriedOffline(true);
              else enter(pending.current ?? { at: null, typed: "" });
            }}
            tabIndex={loaded ? -1 : 0}
            type="button"
          >
            Edit description
          </button>
          {/* The read-only view stays in one place in the tree until the editor has drawn, and
              then leaves in the same frame: drawn again (as Suspense's or the editor's stand-in),
              its code block lost its colours and showed at a placeholder height for a frame. */}
          {loaded ? (
            <Suspense fallback={null}>
              <DescriptionEditor
                board={board}
                entry={wanted === "idle" ? null : wanted}
                files={fileIds}
                id={id}
                previews={previewIds}
                onDrawn={onDrawn}
                onLeave={() => leaveTo.current?.focus({ preventScroll: true })}
                onSaved={onSaved}
                onStatus={(next) => {
                  setStatus(next);
                  if (next.kind === "conflict") setCompare(null);
                }}
                ref={editor}
                server={server}
              />
              {/* Escape in the editor moves focus here, so a second Escape closes the panel. */}
              <span aria-hidden="true" ref={leaveTo} tabIndex={-1} />
            </Suspense>
          ) : null}
          {loaded && drawn ? null : readView}
        </div>
      ) : (
        view
      )}

      {editable && codeWaits && triedOffline ? (
        <p className="text-xs text-muted-foreground" role="status">
          {EDITOR_OFFLINE_TEXT}
        </p>
      ) : null}

      <DescriptionStatus
        board={board}
        id={id}
        compare={() => setCompare(editor.current?.draft() ?? "")}
        edited={edited}
        editing={editing ? who(editing.by) : null}
        line={line}
        onHistory={() => openDescriptionHistory(board, id)}
        status={status}
        who={who}
      />

      {status.kind === "conflict" ? (
        <ConflictDialog
          mine={compare ?? status.mine}
          onEditTheirs={() => {
            setCompare(null);
            void editor.current?.editTheirs().catch(keepFailed);
          }}
          onKeepMine={() => {
            setCompare(null);
            editor.current?.keepMine();
          }}
          onOpenChange={(open) => {
            if (!open) setCompare(null);
          }}
          onUseTheirs={() => {
            setCompare(null);
            void editor.current?.useTheirs().catch(keepFailed);
          }}
          open={compare !== null}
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
  // Only going offline is announced; "Saving…" and "Saved" change on every pause in typing.
  return (
    <p className={cn("flex items-center gap-2", muted)}>
      <span aria-live="polite" className="sr-only">
        {line === "offline" && !editing ? "Offline. Your changes are saved on this device." : ""}
      </span>
      <span className="min-w-0 flex-1">
        {editing ? (
          `${editing} is editing…`
        ) : line === "saving" ? (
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
      </span>
      <InlineButton onClick={onHistory} tone="muted">
        History
      </InlineButton>
    </p>
  );
}
