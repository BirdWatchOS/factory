// What the board's app shell shares with the sidebar, the header controls, the right panel and
// the dialogs: the board, the page you are on, the open panel, and the shell's actions.
import { createContext, use } from "react";

import type { Me, Sidebar } from "~/data/queries";

/**
 * The kind of page in the board, from the route. "direct" is a direct message page (the list,
 * New message or a conversation). "other" is a page the shell does not name.
 */
export type Section = "activity" | "inbox" | "tasks" | "channel" | "direct" | "other";

/**
 * Which files the Files list shows (features/files/files-list.tsx): one channel's, one task's
 * (its brief's and its chat's), or every file the person can read on the board.
 */
export type FilesScope = { channel: string } | { task: number } | "all";

/**
 * What the right panel shows: a thread or a task (with a reply to flash, `task` when the address
 * names a task, so it is called a task before it loads, and `fromFiles` when the Files list opened
 * it, so its header offers Back), a channel's details, or the Files list.
 */
export type PanelContent =
  | { kind: "thread"; thread: number; message?: number; fromFiles?: boolean; task?: boolean }
  | { kind: "details"; channel: string }
  | { kind: "files"; scope: FilesScope };

/** Where a file's message is, for the Files list's Open in thread. */
export interface FileMessageTarget {
  /** The message's ID. */
  id: string;
  /** Its thread's or task's root. */
  root: string;
  /** null in the task scope. */
  channel: string | null;
}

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
  /** The open conversation's key on a direct message page, else null. */
  direct: string | null;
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
  /**
   * Shows the Files list for a scope in the right panel. Its filters and scroll start fresh,
   * unless `keepFilters` (the list's own scope switch keeps them).
   */
  openFiles: (scope: FilesScope, options?: { keepFilters?: boolean }) => void;
  /**
   * Opens a file's message from the Files list: its thread or task, scrolled to the message and
   * flashed. The thread's header then offers Back to the list, with its filters and scroll.
   */
  openFromFiles: (message: FileMessageTarget) => void;
  /** Closes a thread the Files list opened, and shows the list again as it was. */
  backToFiles: () => void;
}

export const ShellContext = createContext<Shell | null>(null);

/** The app shell's state and actions. Only inside the board layout. */
export function useShell(): Shell {
  const shell = use(ShellContext);
  if (!shell) throw new Error("useShell() needs the board layout (AppShell).");
  return shell;
}
