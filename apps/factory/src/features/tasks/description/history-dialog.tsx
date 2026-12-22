// Description history (D153): the task "···" menu's Description history, or a click on "Edited 5 min
// ago by Maya". Newest first; each row says who, when and what kind ("Restored from 3 Dec",
// "Unsaved draft"). The picked version shows read-only beside the version before it (tabs at phone
// width), both drawn as the description is, as in Linear's history: "This version" marks the
// blocks it added or changed in green, and "Before" marks the blocks it removed or changed in red.
// A list is compared item by item, so a ticked box marks only its own item. Restore saves its
// text and files as a new version; board owners may delete a version (for a pasted secret), except
// the first and the current one.
import { AppModal, AppModalClose } from "@birdwatch/factory-ui/src/components/app-modal";
import { markdownBlocks } from "@birdwatch/factory-ui/src/components/markdown";
import { toastManager } from "@birdwatch/factory-ui/src/components/toast";
import { cn } from "@birdwatch/factory-ui/src/lib/utils";
import { Button } from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/button";
import { Spinner } from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/spinner";
import { useInfiniteQuery, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";

import { authorDisplay } from "~/components/actor-name";
import { ConfirmDialog } from "~/components/confirm-dialog";
import { RelativeTime } from "~/components/time";
import { boardQuery } from "~/data/board-query";
import { call } from "~/data/call";
import { useActorNames } from "~/features/chat/queries";
import { api, type FunctionReturnType } from "~/lib/api";
import { errorText } from "~/lib/board";
import { formatFull, useTimeZone } from "~/lib/time";

import { TwoTexts } from "./conflict-dialog";
import { DescriptionView } from "./description-view";
import { blockRuns } from "./merge";

export type VersionView = FunctionReturnType<
  typeof api.taskDescription.versions
>["versions"][number];

/** The cache key of a description's history list. */
export function historyKey(board: string, id: string) {
  return ["description-history", board, id] as const;
}

/** A row's kind in words. */
export function versionLabel(
  version: Pick<VersionView, "kind" | "restoredFrom">,
  restoredAt: number | null,
  zone: string,
): string {
  switch (version.kind) {
    case "created":
      return "Created";
    case "edit":
      return "Edited";
    case "conflict_draft":
      return "Unsaved draft";
    case "restore":
      return restoredAt === null
        ? "Restored"
        : `Restored from ${new Date(restoredAt).toLocaleDateString(undefined, {
            day: "numeric",
            month: "short",
            timeZone: zone,
          })}`;
  }
}

type ViewProps = Omit<Parameters<typeof DescriptionView>[0], "text" | "className">;

/**
 * A version drawn as the description is, with the blocks the other version does not have marked:
 * added (this version's new or changed blocks) or removed (the earlier version's blocks this
 * version removed or changed). Without the other version, the text alone.
 */
function MarkedVersion({
  text,
  other,
  mark,
  view,
}: {
  text: string;
  other: string | null;
  mark: "added" | "removed";
  view: ViewProps;
}) {
  if (other === null || text.trim() === "") return <DescriptionView {...view} text={text} />;
  const runs = blockRuns(text, other, markdownBlocks);
  return (
    <div className="flex flex-col gap-2">
      {runs.map((run, index) => {
        // Blank lines alone draw nothing (DescriptionView would say "No description.").
        if (run.text.trim() === "") return null;
        const body = <DescriptionView {...view} text={run.text} />;
        if (!run.changed) {
          // oxlint-disable-next-line react/no-array-index-key -- a run's place is its identity
          return <div key={index}>{body}</div>;
        }
        const Mark = mark === "added" ? "ins" : "del";
        return (
          <Mark
            className={cn(
              "-mx-1.5 block rounded-md border-s-2 px-1.5 py-0.5 no-underline",
              // --row-bg repeats the tint for a code block's line numbers (chat.css).
              mark === "added"
                ? "border-success bg-success/10 [--row-bg:color-mix(in_oklab,var(--success)_10%,transparent)]"
                : "border-destructive bg-destructive/10 [--row-bg:color-mix(in_oklab,var(--destructive)_10%,transparent)]",
            )}
            // oxlint-disable-next-line react/no-array-index-key -- a run's place is its identity
            key={index}
          >
            <span className="sr-only">{mark === "added" ? "Added: " : "Removed: "}</span>
            {body}
          </Mark>
        );
      })}
    </div>
  );
}

export function HistoryDialog({
  open,
  onOpenChange,
  board,
  id,
  me,
  canDelete,
  dirty,
  onRestore,
  files,
  author,
  at,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  board: string;
  id: string;
  me: string | null;
  /** Board owners may delete versions. */
  canDelete: boolean;
  /** Whether the editor has unsaved changes, so Restore asks first. */
  dirty: () => boolean;
  /** Puts the version's text in the editor and saves it as a restore. */
  onRestore: (text: string, version: string) => Promise<void> | void;
  files: Parameters<typeof DescriptionView>[0]["files"];
  author: string;
  at: number;
}) {
  const names = useActorNames();
  const zone = useTimeZone();
  const queryClient = useQueryClient();
  const list = useInfiniteQuery({
    queryKey: historyKey(board, id),
    queryFn: ({ pageParam }) =>
      call("query", api.taskDescription.versions, {
        board,
        id,
        ...(pageParam ? { before: pageParam } : {}),
      }),
    initialPageParam: null as string | null,
    getNextPageParam: (page) => page.next,
    enabled: open,
    staleTime: 0,
  });
  const versions = list.data?.pages.flatMap((page) => page.versions) ?? [];
  const [picked, setPicked] = useState<string | null>(null);
  const selectedIndex = Math.max(
    0,
    versions.findIndex((version) => version.id === picked),
  );
  const selected = versions[selectedIndex] ?? null;
  // The version before: the next older one that is not an unsaved draft.
  const before =
    versions.slice(selectedIndex + 1).find((version) => version.kind !== "conflict_draft") ?? null;
  const selectedText = useQuery({
    ...boardQuery(
      api.taskDescription.version,
      selected ? { board, id, version: selected.id } : "skip",
    ),
  }).data?.text;
  const beforeText = useQuery({
    ...boardQuery(api.taskDescription.version, before ? { board, id, version: before.id } : "skip"),
  }).data?.text;
  const [confirmRestore, setConfirmRestore] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  // The newest version that is not an unsaved draft is the current text.
  const current = versions.find((version) => version.kind !== "conflict_draft") ?? null;
  // The server refuses the first version and the current one too.
  const deletable =
    canDelete && selected !== null && selected.id !== current?.id && selected.kind !== "created";
  const savedAt = new Map(versions.map((version) => [version.id, version.savedAt]));

  const restore = async () => {
    if (!selected || selectedText === undefined) return;
    try {
      await onRestore(selectedText, selected.id);
    } catch (error) {
      // Unsaved changes that could not be saved first: nothing was restored.
      toastManager.add({ type: "error", title: errorText(error) });
      return;
    }
    await queryClient.invalidateQueries({ queryKey: historyKey(board, id) });
    setPicked(null);
    onOpenChange(false);
  };

  const remove = async () => {
    if (!selected) return;
    try {
      await call("mutation", api.taskDescription.deleteVersion, {
        board,
        id,
        version: selected.id,
      });
      setPicked(null);
      await queryClient.invalidateQueries({ queryKey: historyKey(board, id) });
    } catch (error) {
      toastManager.add({ type: "error", title: errorText(error) });
    }
  };

  const who = (actor: string) => authorDisplay(actor, names).name;
  const single = list.isSuccess && versions.length <= 1;
  const view: ViewProps = { at, board, author, files, me };

  return (
    <AppModal label="Description history" onOpenChange={onOpenChange} open={open} size="panel">
      <header className="flex items-center justify-between gap-2 border-b border-border px-4 py-3">
        <h2 className="text-sm font-semibold">Description history</h2>
        <AppModalClose />
      </header>
      {list.isPending ? (
        <div className="flex flex-1 items-center justify-center p-6">
          <Spinner />
        </div>
      ) : list.isError ? (
        <p className="p-4 text-sm text-muted-foreground">{errorText(list.error)}</p>
      ) : single ? (
        <p className="p-4 text-sm text-muted-foreground">No earlier versions.</p>
      ) : (
        <div className="flex min-h-0 flex-1 flex-col sm:flex-row">
          <ol
            aria-label="Versions"
            className="max-h-48 shrink-0 overflow-y-auto border-b border-border p-2 sm:max-h-none sm:w-60 sm:border-e sm:border-b-0"
          >
            {versions.map((version) => (
              <li key={version.id}>
                <button
                  aria-current={version.id === selected?.id ? "true" : undefined}
                  className={cn(
                    "flex w-full flex-col items-start gap-0.5 rounded-md px-2 py-1.5 text-start text-sm hover:bg-accent",
                    version.id === selected?.id && "bg-accent",
                  )}
                  onClick={() => setPicked(version.id)}
                  type="button"
                >
                  <span className="font-medium">{who(version.author)}</span>
                  <span className="text-xs text-muted-foreground">
                    {versionLabel(
                      version,
                      version.restoredFrom ? (savedAt.get(version.restoredFrom) ?? null) : null,
                      zone,
                    )}{" "}
                    ·{" "}
                    <span title={formatFull(version.savedAt, zone)}>
                      <RelativeTime at={version.savedAt} tooltip={false} />
                    </span>
                  </span>
                </button>
              </li>
            ))}
            {list.hasNextPage ? (
              <li>
                <Button
                  className="w-full"
                  disabled={list.isFetchingNextPage}
                  onClick={() => void list.fetchNextPage()}
                  size="sm"
                  type="button"
                  variant="ghost"
                >
                  Older versions
                </Button>
              </li>
            ) : null}
          </ol>
          {/* The window has no grain: a code block's line numbers paint the page colour alone
              under the block (chat.css). */}
          <div className="flex min-h-0 min-w-0 flex-1 flex-col p-4 [--code-block-under:var(--background)]">
            {selected && selectedText !== undefined ? (
              <TwoTexts
                left={{
                  label: "This version",
                  body: (
                    <MarkedVersion
                      mark="added"
                      other={before ? (beforeText ?? null) : null}
                      text={selectedText}
                      view={view}
                    />
                  ),
                }}
                right={{
                  label: "Before",
                  body: before ? (
                    beforeText === undefined ? (
                      <Spinner />
                    ) : (
                      <MarkedVersion
                        mark="removed"
                        other={selectedText}
                        text={beforeText}
                        view={view}
                      />
                    )
                  ) : (
                    <p className="text-sm text-muted-foreground">The first version.</p>
                  ),
                }}
              />
            ) : (
              <Spinner />
            )}
          </div>
        </div>
      )}
      <footer className="flex flex-wrap justify-end gap-2 border-t border-border px-4 py-3">
        {deletable ? (
          <Button
            onClick={() => setConfirmDelete(true)}
            type="button"
            variant="destructive-outline"
          >
            Delete this version
          </Button>
        ) : null}
        <Button
          disabled={!selected || selectedText === undefined || selected.id === current?.id}
          onClick={() => {
            if (dirty()) setConfirmRestore(true);
            else void restore();
          }}
          type="button"
        >
          Restore
        </Button>
      </footer>
      <ConfirmDialog
        confirmLabel="Restore"
        description="Your unsaved changes are saved first, so they stay in history."
        destructive={false}
        onConfirm={restore}
        onOpenChange={setConfirmRestore}
        open={confirmRestore}
        title="Restore this version?"
      />
      <ConfirmDialog
        confirmLabel="Delete version"
        description="Its text is removed from history for everyone. This cannot be undone."
        onConfirm={remove}
        onOpenChange={setConfirmDelete}
        open={confirmDelete}
        title="Delete this version?"
      />
    </AppModal>
  );
}
