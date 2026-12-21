// Which Tasks page groups are collapsed, remembered per board in local storage. A group nobody
// has toggled keeps its default (in All, Done and Canceled start collapsed). The browser loads
// the saved choices after mount.
import { create } from "zustand";
import { persist } from "zustand/middleware";

interface TaskGroupsState {
  /** "<board>:<status|priority>:<key>" -> collapsed. */
  collapsed: Record<string, boolean>;
  set: (key: string, collapsed: boolean) => void;
}

export function groupStoreKey(board: string, kind: string, key: string): string {
  return `${board}:${kind}:${key}`;
}

export const useTaskGroupsStore = create<TaskGroupsState>()(
  persist(
    (set) => ({
      collapsed: {},
      set: (key, collapsed) =>
        set((state) => ({ collapsed: { ...state.collapsed, [key]: collapsed } })),
    }),
    { name: "factory:task-groups-collapsed", skipHydration: true },
  ),
);
