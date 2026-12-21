// Where the app's toasts sit. With the right panel open they sit at the top right, over the
// panel's body and below its header; with no panel they sit at the bottom right, so they never
// cover the top bar or a page's toolbar (the Tasks page's Filter and Display buttons), and the
// panel's reply box at the bottom stays clear while a panel is open.
import type { ToastPosition } from "@birdwatch/factory-ui/src/components/toast";
import { create } from "zustand";

interface ToastPlace {
  /** A right panel is open. */
  panelOpen: boolean;
  setPanelOpen: (open: boolean) => void;
}

export const useToastPlace = create<ToastPlace>()((set) => ({
  panelOpen: false,
  setPanelOpen: (panelOpen) => set({ panelOpen }),
}));

export function toastPosition(panelOpen: boolean): ToastPosition {
  return panelOpen ? "top-right" : "bottom-right";
}
