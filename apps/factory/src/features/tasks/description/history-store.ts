// Which task's Description history is open: the task "···" menu opens it without importing the
// description code, which loads with the task panel's description (task-description.tsx).
import { create } from "zustand";

export const useDescriptionHistory = create<{ open: string | null }>(() => ({ open: null }));

function key(board: string, id: string): string {
  return `${board}/${id}`;
}

export function openDescriptionHistory(board: string, id: string): void {
  useDescriptionHistory.setState({ open: key(board, id) });
}

export function closeDescriptionHistory(): void {
  useDescriptionHistory.setState({ open: null });
}

/** Whether this task's history is open. */
export function useHistoryOpen(board: string, id: string): boolean {
  return useDescriptionHistory((state) => state.open === key(board, id));
}
