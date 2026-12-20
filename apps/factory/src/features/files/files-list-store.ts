// What the Files list shows apart from its scope: the kind, who shared it, the name filter and
// the sort, and how far it was scrolled. A tiny zustand store outside the list, so Open in thread
// can replace the list with a thread and Back can bring it back as it was (the list's pages stay
// in TanStack Query's cache meanwhile). Opening the list from a button starts fresh.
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
}

export const useFilesListView = create<FilesListView>(() => ({
  filters: NO_FILTERS,
  scrollTop: 0,
}));

/** Starts the list fresh: no filters, at the top. */
export function resetFilesView(): void {
  useFilesListView.setState({ filters: NO_FILTERS, scrollTop: 0 });
}

/** Back to the top, keeping the filters (the scope changed). */
export function resetFilesScroll(): void {
  useFilesListView.setState({ scrollTop: 0 });
}

/** Changes some filters; the list starts again at the top. */
export function setFilesFilters(change: Partial<FilesFilters>): void {
  useFilesListView.setState((state) => ({
    filters: { ...state.filters, ...change },
    scrollTop: 0,
  }));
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
