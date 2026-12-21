// A #12 task link in a task description shows the task's status glyph (D153), in the editor and
// in the read-only view. The status comes from what this tab has loaded: the task's own thread
// and the task lists. When the text refers to a task, the board's recent tasks of every status
// load once (the labels menu reads the same query), so most links find theirs.
import { type QueryClient, useQuery, useQueryClient } from "@tanstack/react-query";
import type { Editor } from "@tiptap/core";
import { useEffect, useSyncExternalStore } from "react";

import { ThreadLink } from "~/components/message-text";
import { TaskStatusGlyph, type TaskStatus } from "~/components/task-status";
import { BOARD_QUERY } from "~/data/board-query";
import { q } from "~/data/queries";
import { taskQueries } from "~/features/tasks/queries";
import { api } from "~/lib/api";
import type { MessageView } from "~/lib/board";

import { refreshTaskReferences, taskReferencesIn } from "./extensions";

const TASK_REF = /(?<![\p{L}\p{N}_&#/@-])#\d{1,9}(?![\p{L}\p{N}_])/u;

/** Whether a text refers to a task or thread by number (#12). */
export function hasTaskReference(text: string): boolean {
  return TASK_REF.test(text);
}

/** A task's status from the loaded queries (its newest copy), or undefined. */
export function cachedTaskStatus(
  queryClient: QueryClient,
  board: string,
  id: string,
): TaskStatus | undefined {
  let best: MessageView | undefined = queryClient.getQueryData(q.thread(board, id).queryKey)?.root;
  const lists = queryClient
    .getQueryCache()
    .findAll({ queryKey: [BOARD_QUERY, api.board.tasks.name] });
  for (const query of lists) {
    const value = query.state.data as { tasks?: { root: MessageView }[] } | undefined;
    const args = query.queryKey[2] as { board?: string } | undefined;
    if (!value?.tasks || args?.board !== board) continue;
    const root = value.tasks.find((summary) => summary.root.id === id)?.root;
    if (root && (!best || root.version > best.version)) best = root;
  }
  return best?.task?.status;
}

/** Loads the board's recent tasks of every status once, when `wanted` (the text has a #12). */
export function useTaskStatuses(board: string, wanted: boolean): void {
  useQuery({ ...taskQueries.labels(board), enabled: wanted });
}

/**
 * A #12's glyph in the editor follows its task's status: when the loaded queries change (checked
 * at most every 250 ms), the statuses the text shows are read once and, when one changed, given to
 * the editor to draw. Never while an input method is composing text: the check waits for the
 * composition to end.
 */
export function useTaskReferenceRefresh(editor: Editor | null, board: string): void {
  const queryClient = useQueryClient();
  useEffect(() => {
    if (!editor) return;
    let last = "";
    let timer: ReturnType<typeof setTimeout> | null = null;
    // The editor's element while the check waits for a composition to end.
    let waiting: HTMLElement | null = null;
    const check = () => {
      timer = null;
      if (editor.isDestroyed) return;
      if (editor.view.composing) {
        if (!waiting) {
          waiting = editor.view.dom;
          waiting.addEventListener("compositionend", afterComposing, { once: true });
        }
        return;
      }
      const statuses = new Map(
        taskReferencesIn(editor.state.doc).map(
          (task) => [task, cachedTaskStatus(queryClient, board, task)] as const,
        ),
      );
      const now = [...statuses].map(([task, status]) => `${task}:${status ?? ""}`).join(",");
      if (now === last) return;
      last = now;
      refreshTaskReferences(editor, statuses);
    };
    // After compositionend the editor applies the composed text; the check runs after it.
    function afterComposing() {
      waiting = null;
      timer ??= setTimeout(check, 0);
    }
    const unsubscribe = queryClient.getQueryCache().subscribe(() => {
      timer ??= setTimeout(check, 250);
    });
    check();
    return () => {
      unsubscribe();
      waiting?.removeEventListener("compositionend", afterComposing);
      if (timer !== null) clearTimeout(timer);
    };
  }, [editor, queryClient, board]);
}

/** "#12" with the task's status glyph before it, kept in step with what this tab loads. */
export function TaskReferenceLink({ board, number }: { board: string; number: number }) {
  const queryClient = useQueryClient();
  const read = () => cachedTaskStatus(queryClient, board, String(number));
  const status = useSyncExternalStore(
    (onChange) => queryClient.getQueryCache().subscribe(onChange),
    read,
    () => undefined,
  );
  return (
    <ThreadLink
      glyph={
        status ? (
          <TaskStatusGlyph
            className="me-0.5 inline-block align-[-2px]"
            status={status}
            tooltip={false}
          />
        ) : null
      }
      number={number}
    />
  );
}
