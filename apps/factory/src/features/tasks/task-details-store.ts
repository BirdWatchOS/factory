// Browser preference only; rehydrate after mount so the server and first paint stay closed.
import { create } from "zustand";
import { persist } from "zustand/middleware";

interface TaskDetailsPreference {
  open: boolean;
  toggle: () => void;
}

export const useTaskDetailsStore = create<TaskDetailsPreference>()(
  persist(
    (set) => ({
      open: false,
      toggle: () => set((state) => ({ open: !state.open })),
    }),
    { name: "factory:task-details-open", skipHydration: true },
  ),
);
