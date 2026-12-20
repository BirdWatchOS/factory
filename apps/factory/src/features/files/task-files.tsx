// A task's "Shared in the chat": the files of its chat messages, newest first, under its brief in
// the task panel (TaskDetails). The brief's own files show above it, under the brief, so they are
// left out here (files.listFiles with chatOnly, and any brief file a chat message shared again);
// a file two chat messages carry shows once. So no file shows twice in the panel's details.
// Compact rows: an image opens the viewer with the task's chat images as its gallery, any other
// file the file page. Up to 5, then "Show all files on this task", which opens the Files list for
// the task: that list has the brief's files too, and a row per message, so it carries no number.
// A failed load says so, with Try again.
import { Button } from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/button";
import { useQuery } from "@tanstack/react-query";
import { use } from "react";

import { ErrorLine } from "~/components/error-state";
import { useActorNames } from "~/features/chat/queries";
import type { MessageView } from "~/lib/board";
import { ShellContext } from "~/shell/shell-context";

import { FileRowItem } from "./file-row";
import { openViewer } from "./media-viewer-store";
import {
  type FileRow,
  galleryIndexes,
  galleryOf,
  TASK_FILES_READ,
  TASK_FILES_SHOWN,
  taskChatFilesQuery,
  uniqueFiles,
} from "./queries";

/** What the section shows from the rows the server sent. */
export function taskChatFiles(
  rows: readonly FileRow[],
  root: Pick<MessageView, "attachments" | "deleted">,
  more: boolean,
): { files: FileRow[]; shown: FileRow[]; count: string } {
  const brief = root.deleted ? [] : (root.attachments ?? []).map((file) => file.id);
  const files = uniqueFiles(rows, brief);
  // The server sent one full page and has more: the count is at least this many.
  const count = more && rows.length >= TASK_FILES_READ ? `${files.length}+` : `${files.length}`;
  return { files, shown: files.slice(0, TASK_FILES_SHOWN), count };
}

export function TaskChatFiles({ board, root }: { board: string; root: MessageView }) {
  const shell = use(ShellContext);
  const names = useActorNames();
  const { data, isError, refetch } = useQuery(taskChatFilesQuery(board, root.id));
  const headingId = `task-${root.id}-chat-files`;
  if (!data) {
    if (!isError) return null;
    return (
      <section aria-labelledby={headingId} className="flex flex-col gap-1">
        <h3 className="text-muted-foreground text-xs font-medium" id={headingId}>
          Shared in the chat
        </h3>
        <ErrorLine onRetry={() => void refetch()} title="Couldn't load the chat's files." />
      </section>
    );
  }
  const { files, shown, count } = taskChatFiles(data.files, root, data.next !== null);
  if (files.length === 0) return null;
  const gallery = galleryOf(files);
  const indexes = galleryIndexes(shown);
  return (
    <section aria-labelledby={headingId} className="flex flex-col gap-1">
      <h3
        className="flex items-center gap-1.5 text-muted-foreground text-xs font-medium"
        id={headingId}
      >
        Shared in the chat
        <span className="tabular-nums">· {count}</span>
      </h3>
      <ul aria-label="Files shared in the chat" className="-mx-2 flex flex-col">
        {shown.map((row, at) => {
          const index = indexes[at] ?? -1;
          return (
            <FileRowItem
              image={index >= 0}
              key={row.file.id}
              names={names}
              onOpenImage={(opener) => openViewer(gallery, index, opener)}
              row={row}
            />
          );
        })}
      </ul>
      {files.length > shown.length && shell ? (
        <Button
          className="-ms-2 self-start"
          onClick={() => shell.openFiles({ task: Number(root.id) })}
          size="xs"
          variant="ghost"
        >
          Show all files on this task
        </Button>
      ) : null}
    </section>
  );
}
