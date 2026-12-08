// What the board's app shell shares with the sidebar, the header controls, the right panel and
// the dialogs: the board, the page you are on, the open panel, and the shell's actions.
import { createContext, use } from "react";

import type { Me, Sidebar } from "~/data/queries";

/** The kind of page in the board, from the route. "other" is a page the shell does not name. */
export type Section = "activity" | "inbox" | "tasks" | "settings" | "channel" | "other";

/** What the right panel shows: a thread (with a reply to flash), or a channel's details. */
export type PanelContent =
  | { kind: "thread"; thread: number; message?: number }
  | { kind: "details"; channel: string };

export type PanelKind = PanelContent["kind"];

/** Props of the channel details panel (features/channels/channel-details-panel.tsx). */
export interface ChannelDetailsPanelProps {
  board: string;
  /** The channel's path, such as "eng/db". */
  path: string;
  onClose: () => void;
}

export interface Shell {
  board: string;
  me: Me;
  sidebar: Sidebar;
  section: Section;
  /** The open channel's path on a channel page, else null. */
  channel: string | null;
  /** The right panel's content, or null when it is closed. */
  panel: PanelContent | null;
  /** A thread was open on this board and can be shown again. */
  canReopenThread: boolean;
  /** Whether the board search dialog is open, for its header trigger. */
  switcherOpen: boolean;
  /** Opens the quick switcher, optionally with a query already typed. */
  openSwitcher: (query?: string) => void;
  toggleSwitcher: () => void;
  /**
   * Opens the new channel dialog, optionally under a parent channel and with a name typed, such
   * as "Create #eng/db" from a channel that does not exist.
   */
  openCreateChannel: (parent?: string, name?: string) => void;
  openNewTask: () => void;
  openShortcuts: () => void;
  /** Closes the open thread, or shows the last one again. */
  toggleThreadPanel: () => void;
  /** Shows or hides the channel's details (channel pages only). */
  toggleDetails: () => void;
  /** Mod+Alt+B: closes the panel, or shows the last thread, or the channel's details. */
  togglePanel: () => void;
  closePanel: () => void;
}

export const ShellContext = createContext<Shell | null>(null);

/** The app shell's state and actions. Only inside the board layout. */
export function useShell(): Shell {
  const shell = use(ShellContext);
  if (!shell) throw new Error("useShell() needs the board layout (AppShell).");
  return shell;
}
