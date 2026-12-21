// The threads and tasks this browser opened last on each board, newest first: the link picker
// suggests them as Recent before the person types (D154). Only the numbers are kept; the server
// reads their titles and statuses, and leaves out what the person can no longer read
// (board.linkSuggestions).
import { useEffect } from "react";
import { create } from "zustand";
import { persist } from "zustand/middleware";

/** How many opened roots each board keeps; the picker shows the first 5 it can still read. */
export const RECENT_KEPT = 10;

/** The list after opening `id`: it moves to the front, once, and the list keeps RECENT_KEPT. */
export function withOpened(list: readonly string[], id: string): string[] {
  return [id, ...list.filter((each) => each !== id)].slice(0, RECENT_KEPT);
}

interface RecentRoots {
  byBoard: Record<string, string[]>;
  opened: (board: string, id: string) => void;
}

export const useRecentRoots = create<RecentRoots>()(
  persist(
    (set) => ({
      byBoard: {},
      opened: (board, id) =>
        set((state) => {
          const list = state.byBoard[board] ?? [];
          if (list[0] === id) return state;
          return { byBoard: { ...state.byBoard, [board]: withOpened(list, id) } };
        }),
    }),
    { name: "factory:recent-roots", skipHydration: true },
  ),
);

const NONE: readonly string[] = [];

/** The roots opened last on this board, newest first. The saved list loads after mount. */
export function useRecentRootIds(board: string): readonly string[] {
  useEffect(() => {
    if (!useRecentRoots.persist.hasHydrated()) void useRecentRoots.persist.rehydrate();
  }, []);
  return useRecentRoots((state) => state.byBoard[board] ?? NONE);
}

/** Remembers that this thread or task was opened; null remembers nothing. */
export function useRememberOpened(board: string, id: string | null): void {
  useEffect(() => {
    if (id === null) return;
    const store = useRecentRoots;
    const remember = () => store.getState().opened(board, id);
    if (store.persist.hasHydrated()) remember();
    else void Promise.resolve(store.persist.rehydrate()).then(remember);
  }, [board, id]);
}
