// What the Files list shows apart from its scope: the kind, who shared it, the name filter and
// the sort, how far it was scrolled and which row's Open in thread was pressed. A tiny zustand
// store outside the list, so Open in thread can replace the list with a thread and Back can bring
// it back as it was, with focus on that row (the list's pages stay in TanStack Query's cache
// meanwhile). Opening the list from a button starts fresh.
import { create } from "zustand";

/** The kind chips; null is All. "media" is video and audio. */
export type FilesKind = "image" | "media" | "pdf" | "text" | "other";
export type FilesSort = "newest" | "oldest" | "name";

export interface FilesFilters {
  kind: FilesKind | null;
  /** An actor: only files they shared. */
  by: string | null;
  /** The name filter as typed. */
  q: string;
  sort: FilesSort;
}

export const NO_FILTERS: FilesFilters = { kind: null, by: null, q: "", sort: "newest" };

export interface FilesListView {
  filters: FilesFilters;
  /** The list's scroll position, in px. */
  scrollTop: number;
  /** The row whose Open in thread opened the thread (fileRowKey), to focus again on Back. */
  opened: string | null;
}

export const useFilesListView = create<FilesListView>(() => ({
  filters: NO_FILTERS,
  scrollTop: 0,
  opened: null,
}));

/** A row's key: a file shows once per message that carries it. */
export function fileRowKey(file: string, message: string): string {
  return `${file}:${message}`;
}

/** Starts the list fresh: no filters, at the top. */
export function resetFilesView(): void {
  useFilesListView.setState({ filters: NO_FILTERS, scrollTop: 0, opened: null });
}

/** Back to the top, keeping the filters (the scope changed). */
export function resetFilesScroll(): void {
  useFilesListView.setState({ scrollTop: 0, opened: null });
}

/** Changes some filters; the list starts again at the top. */
export function setFilesFilters(change: Partial<FilesFilters>): void {
  useFilesListView.setState((state) => ({
    filters: { ...state.filters, ...change },
    scrollTop: 0,
    opened: null,
  }));
}

/** Open in thread on a row: Back focuses that row again. */
export function rememberFilesOpener(key: string): void {
  useFilesListView.setState({ opened: key });
}

/** Remembers where the list is scrolled, for Back. Nothing re-renders. */
export function rememberFilesScroll(top: number): void {
  useFilesListView.setState({ scrollTop: top });
}

/** Whether any filter narrows the list (the sort does not). */
export function hasFilters(filters: FilesFilters): boolean {
  return filters.kind !== null || filters.by !== null || filters.q.trim() !== "";
}

/** Clears the filters, keeping the sort. */
export function clearFilesFilters(): void {
  setFilesFilters({ kind: null, by: null, q: "" });
}
