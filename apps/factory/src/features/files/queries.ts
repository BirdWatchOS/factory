// The Files list's data: files.listFiles (packages/backend/src/files.ts), one row per file per
// live message that carries it, 50 to a page. The list pages through it with TanStack Query's
// infinite query, under the backend queries' key prefix, so live updates and this tab's writes
// fetch it again like every other board query. The channel details and a task's "Shared in the
// chat" read one page of it. The arguments and the rows' pure helpers live here too, so the tests
// check them without a browser.
import { infiniteQueryOptions } from "@tanstack/react-query";

import { BOARD_QUERY, boardQuery } from "~/data/board-query";
import { call } from "~/data/call";
import { api, type FunctionArgs, type FunctionReturnType } from "~/lib/api";
import type { FilesScope } from "~/shell/shell-context";

import { attachmentKind } from "./file-icons";
import type { FilesFilters } from "./files-list-store";
import type { ViewerItem } from "./media-viewer-store";

export type ListFilesArgs = FunctionArgs<typeof api.files.listFiles>;
export type FilesPage = FunctionReturnType<typeof api.files.listFiles>;
export type FileRow = FilesPage["files"][number];

/** How many rows one page of the Files list asks for (the server's default). */
export const FILES_PAGE = 50;
/** The channel details' Files section: the newest few. */
export const DETAILS_FILES = 5;
/** A task's "Shared in the chat": the rows it shows before "Show all". */
export const TASK_FILES_SHOWN = 5;
/** How many of a task's chat files it reads to count them (the server's most per page). */
export const TASK_FILES_READ = 100;

/** The arguments of files.listFiles for a scope and the filters, leaving out the defaults. */
export function listFilesArgs(
  board: string,
  scope: FilesScope,
  filters: Pick<FilesFilters, "kind" | "by" | "sort"> & { q: string },
): ListFilesArgs {
  const args: ListFilesArgs = { board };
  if (scope !== "all") {
    if ("channel" in scope) args.channel = scope.channel;
    else args.root = String(scope.task);
  }
  if (filters.kind !== null) args.kind = filters.kind;
  if (filters.by !== null) args.by = filters.by;
  const q = filters.q.trim();
  if (q) args.q = q.slice(0, 100);
  if (filters.sort !== "newest") args.sort = filters.sort;
  return args;
}

/** The next page's cursor, or undefined at the end (TanStack Query's getNextPageParam). */
export function nextCursor(page: Pick<FilesPage, "next">): string | undefined {
  return page.next ?? undefined;
}

/** The Files list's pages, 50 rows at a time. */
export function filesListQuery(args: ListFilesArgs) {
  return infiniteQueryOptions({
    // Its own name, so code that reads single pages of files.listFiles never meets these pages.
    queryKey: [BOARD_QUERY, `${api.files.listFiles.name}#pages`, args] as const,
    queryFn: ({ pageParam }) =>
      call(
        "query",
        api.files.listFiles,
        pageParam === null ? args : { ...args, before: pageParam },
      ),
    initialPageParam: null as string | null,
    getNextPageParam: nextCursor,
    staleTime: Number.POSITIVE_INFINITY,
  });
}

/** One page of a channel's newest files, for its details panel. */
export function channelFilesQuery(board: string, channel: string) {
  return boardQuery(api.files.listFiles, { board, channel, limit: DETAILS_FILES });
}

/** A task's chat files (not its brief's), newest first. */
export function taskChatFilesQuery(board: string, root: string) {
  return boardQuery(api.files.listFiles, {
    board,
    root,
    chatOnly: true,
    limit: TASK_FILES_READ,
  });
}

/** Every row of the loaded pages, in order. */
export function rowsOf(pages: readonly Pick<FilesPage, "files">[] | undefined): FileRow[] {
  return pages?.flatMap((page) => page.files) ?? [];
}

/**
 * Each file once, at its newest row, leaving out the files in `shown` (a task's brief shows its
 * files above). A file shared by two of a task's chat messages is still one file there.
 */
export function uniqueFiles(rows: readonly FileRow[], shown: Iterable<string> = []): FileRow[] {
  const seen = new Set(shown);
  const unique: FileRow[] = [];
  for (const row of rows) {
    if (seen.has(row.file.id)) continue;
    seen.add(row.file.id);
    unique.push(row);
  }
  return unique;
}

/** Whether a row's file shows as an image (it has or will get a preview). */
export function isImageRow(row: FileRow): boolean {
  return attachmentKind(row.file) === "image";
}

/** Each row's place in the gallery (galleryOf), or -1 for a row that is not an image. */
export function galleryIndexes(rows: readonly FileRow[]): number[] {
  let next = 0;
  return rows.map((row) => (isImageRow(row) ? next++ : -1));
}

/** The images among rows, as the viewer's gallery: who shared each, and when. */
export function galleryOf(rows: readonly FileRow[]): ViewerItem[] {
  return rows.filter(isImageRow).map((row) => ({
    file: row.file,
    author: row.message.author.actor,
    at: row.message.createdAt,
  }));
}
