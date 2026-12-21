import { titleOf } from "~/lib/board";

export interface RootPlace {
  id: string | number;
  channel: string | null;
}

/** Summaries and stored titles take precedence over a legacy root's body. */
export function rootTitle(
  root: {
    title?: string;
    text: string;
    channel?: string | null;
    kind?: "thread" | "task" | "direct";
  },
  summaryTitle?: string,
): string {
  const title = summaryTitle ?? root.title ?? titleOf(root.text);
  return (
    title.trim() ||
    (root.channel === null || root.kind === "task" ? "Untitled task" : "Untitled thread")
  );
}

/**
 * A root's permanent home; Inbox and Activity can still open panels on their own page. A
 * `message` equal to the root opens the panel at the opening post and highlights it, as
 * threadSearch(n, n) and taskSearch(n, n) do.
 */
export function rootTarget(board: string, root: RootPlace, message?: string | number) {
  if (root.channel === null) {
    return {
      to: "/board/$board/tasks" as const,
      params: { board },
      search: {
        task: Number(root.id),
        ...(message !== undefined ? { message: Number(message) } : {}),
      },
    };
  }
  return {
    to: "/board/$board/c/$" as const,
    params: { board, _splat: root.channel },
    search: {
      thread: Number(root.id),
      ...(message !== undefined ? { message: Number(message) } : {}),
    },
  };
}

export function rootOpenLabel(root: RootPlace): string {
  return root.channel === null ? "Open in Tasks" : `Open in #${root.channel}`;
}
