// The threads and tasks each person opened last on each board in this browser, newest first: the
// link picker suggests them as Recent before the person types (D154). The list is kept per
// signed-in person, so someone else signing in on the same browser never sees it. Only the
// numbers are kept; the server reads their titles and statuses, and leaves out what the person
// can no longer read (board.linkSuggestions).
import { useEffect } from "react";
import { create } from "zustand";
import { persist } from "zustand/middleware";

import { useMe } from "~/data/queries";

/** How many opened roots each board keeps; the picker shows the first 5 it can still read. */
export const RECENT_KEPT = 10;

/** Where one person's list for one board is kept: lists are never shared between people. */
export function recentKey(principal: string, board: string): string {
  return `${principal}:${board}`;
}

/** The list after opening `id`: it moves to the front, once, and the list keeps RECENT_KEPT. */
export function withOpened(list: readonly string[], id: string): string[] {
  return [id, ...list.filter((each) => each !== id)].slice(0, RECENT_KEPT);
}

interface RecentRoots {
  /** Each list by recentKey (the person and the board). */
  byBoard: Record<string, string[]>;
  opened: (key: string, id: string) => void;
}

export const useRecentRoots = create<RecentRoots>()(
  persist(
    (set) => ({
      byBoard: {},
      opened: (key, id) =>
        set((state) => {
          const list = state.byBoard[key] ?? [];
          if (list[0] === id) return state;
          return { byBoard: { ...state.byBoard, [key]: withOpened(list, id) } };
        }),
    }),
    { name: "factory:recent-roots", skipHydration: true },
  ),
);

const NONE: readonly string[] = [];

/**
 * The roots the signed-in person opened last on this board, newest first. The saved list loads
 * after mount.
 */
export function useRecentRootIds(board: string): readonly string[] {
  const key = recentKey(useMe().principal, board);
  useEffect(() => {
    if (!useRecentRoots.persist.hasHydrated()) void useRecentRoots.persist.rehydrate();
  }, []);
  return useRecentRoots((state) => state.byBoard[key] ?? NONE);
}

/** Remembers that the signed-in person opened this thread or task; null remembers nothing. */
export function useRememberOpened(board: string, id: string | null): void {
  const key = recentKey(useMe().principal, board);
  useEffect(() => {
    if (id === null) return;
    const store = useRecentRoots;
    const remember = () => store.getState().opened(key, id);
    if (store.persist.hasHydrated()) remember();
    else void Promise.resolve(store.persist.rehydrate()).then(remember);
  }, [key, id]);
}
