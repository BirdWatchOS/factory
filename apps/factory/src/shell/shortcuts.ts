// The board's keyboard shortcuts in one list, for the key handlers, the shortcuts dialog and the
// tooltips. "mod" is ⌘ on Apple computers and Ctrl elsewhere, as react-hotkeys-hook reads it.
// After t3code@cba2f06 apps/web/src/keybindings.ts (one list of commands with labels per platform).
import { useSyncExternalStore } from "react";
import { useHotkeys } from "react-hotkeys-hook";

export interface Shortcut {
  /** The key combination for react-hotkeys-hook. */
  readonly hotkey: string;
  /** The keys as shown: "mod", "alt", "shift", "up", "down", "esc", "enter" or a key. */
  readonly keys: readonly string[];
  readonly label: string;
  readonly detail?: string;
}

export const SHORTCUTS = {
  switcher: { hotkey: "mod+k", keys: ["mod", "k"], label: "Search, or jump to a channel" },
  sidebar: { hotkey: "mod+b", keys: ["mod", "b"], label: "Show or hide the sidebar" },
  panel: { hotkey: "mod+alt+b", keys: ["mod", "alt", "b"], label: "Show or hide the right panel" },
  escape: {
    hotkey: "esc",
    keys: ["esc"],
    label: "Close panel or dialog",
    detail: "When nothing is open, Esc marks the current channel read, as in Slack.",
  },
  previousChannel: { hotkey: "alt+up", keys: ["alt", "up"], label: "Previous channel" },
  nextChannel: { hotkey: "alt+down", keys: ["alt", "down"], label: "Next channel" },
  directMessages: {
    hotkey: "mod+shift+k",
    keys: ["mod", "shift", "k"],
    label: "All direct messages",
    detail: "Alt+Up and Alt+Down move through channels, then direct messages.",
  },
  shortcuts: { hotkey: "shift+?", keys: ["?"], label: "Keyboard shortcuts" },
} as const satisfies Record<string, Shortcut>;

/** Keys the message box handles. Listed in the shortcuts dialog only. */
export const MESSAGE_BOX_SHORTCUTS: readonly Pick<Shortcut, "keys" | "label">[] = [
  { keys: ["enter"], label: "Send" },
  { keys: ["shift", "enter"], label: "New line" },
  { keys: ["up"], label: "Edit your last message, from an empty box" },
  { keys: ["mod", "u"], label: "Attach files" },
];

export const NEW_THREAD_SHORTCUT = { hotkey: "c", keys: ["c"], label: "New thread" } as const;
export const CHANNEL_SHORTCUTS = [NEW_THREAD_SHORTCUT];

/** Opens the add menu of the open thread's or task's Linked section (features/links). */
export const LINK_SHORTCUT = {
  hotkey: "mod+shift+l",
  keys: ["mod", "shift", "l"],
  label: "Link a thread or task, or add a blocker, in the open panel",
} as const satisfies Shortcut;

/** Opens the open task's Send to agent menu (features/tasks/agent-run). Enter is the same on every layout. */
export const SEND_TO_AGENT_SHORTCUT = {
  hotkey: "mod+shift+enter",
  keys: ["mod", "shift", "enter"],
  label: "Send the open task to an agent",
} as const satisfies Shortcut;

/**
 * On the Tasks page, and on a focused task row or the open task panel (features/tasks/task-keys.ts).
 * With tasks selected, S, A, P and L act on every selected task (features/tasks/selection).
 */
export const TASK_SHORTCUTS: readonly Pick<Shortcut, "keys" | "label">[] = [
  { keys: ["/"], label: "Find tasks" },
  { keys: ["c"], label: "New task" },
  { keys: ["s"], label: "Change status" },
  { keys: ["p"], label: "Set priority" },
  { keys: ["a"], label: "Assign to…" },
  { keys: ["i"], label: "Assign to me" },
  { keys: ["l"], label: "Add label, in the open task" },
  { keys: ["1–6"], label: "Pick a status, in the status menu" },
  { keys: ["0–4"], label: "Pick a priority, in the priority menu" },
  { keys: ["x"], label: "Select or unselect the focused task" },
  { keys: ["shift", "up"], label: "Select the task above too (or Shift+K)" },
  { keys: ["shift", "down"], label: "Select the task below too (or Shift+J)" },
  { keys: ["mod", "a"], label: "Select every loaded task" },
  { keys: ["esc"], label: "Clear the selection" },
  { keys: ["mod", "z"], label: "Undo the latest task change, while its notice shows" },
  { keys: LINK_SHORTCUT.keys, label: LINK_SHORTCUT.label },
  { keys: SEND_TO_AGENT_SHORTCUT.keys, label: SEND_TO_AGENT_SHORTCUT.label },
  { keys: ["up", "down"], label: "Move between linked items, in the Linked section" },
  { keys: ["backspace"], label: "Unlink the focused linked item" },
];

const MAC_KEYS: Record<string, string> = {
  mod: "⌘",
  alt: "⌥",
  shift: "⇧",
  up: "↑",
  down: "↓",
  esc: "Esc",
  enter: "Enter",
  backspace: "⌫",
};
const OTHER_KEYS: Record<string, string> = {
  mod: "Ctrl",
  alt: "Alt",
  shift: "Shift",
  up: "↑",
  down: "↓",
  esc: "Esc",
  enter: "Enter",
  backspace: "Backspace",
};

/** One key as printed on the keyboard of this platform. */
export function keyLabel(key: string, mac: boolean): string {
  return (mac ? MAC_KEYS : OTHER_KEYS)[key] ?? key.toUpperCase();
}

/** "⌘K" on a Mac and "Ctrl+K" elsewhere, for tooltips. */
export function shortcutText(keys: readonly string[], mac: boolean): string {
  return keys.map((key) => keyLabel(key, mac)).join(mac ? "" : "+");
}

// The same test react-hotkeys-hook uses for "mod", so labels and handlers agree.
function isMacPlatform(): boolean {
  const agent = navigator.userAgent;
  return /mac/i.test(agent) && !/iphone|ipad|ipod/i.test(agent);
}
const subscribeNever = () => () => {};

/** True on Apple computers. False on the server and during hydration, so both render the same. */
export function useIsMac(): boolean {
  return useSyncExternalStore(subscribeNever, isMacPlatform, () => false);
}

/**
 * Firefox on Windows and Linux uses Ctrl+Shift+K for its web console. Whether a page can take
 * that key there is unverified, so the shortcuts dialog sends people there to Mod+K instead.
 */
export function firefoxKeepsShiftK(agent: string): boolean {
  return /firefox\//i.test(agent) && !/mac|iphone|ipad|ipod|android/i.test(agent);
}

/** All direct messages as the shortcuts dialog lists it on this browser. */
export function directMessagesShortcut(
  firefoxOffMac: boolean,
): Pick<Shortcut, "keys" | "label" | "detail"> {
  if (!firefoxOffMac) return SHORTCUTS.directMessages;
  return {
    keys: SHORTCUTS.switcher.keys,
    label: SHORTCUTS.directMessages.label,
    detail:
      'Firefox keeps Ctrl+Shift+K for its web console: press Ctrl+K and pick "All direct messages". Alt+Up and Alt+Down move through channels, then direct messages.',
  };
}

/** True in Firefox on Windows and Linux. False on the server and during hydration. */
export function useFirefoxKeepsShiftK(): boolean {
  return useSyncExternalStore(
    subscribeNever,
    () => firefoxKeepsShiftK(navigator.userAgent),
    () => false,
  );
}

const OPEN_OVERLAYS = [
  '[role="dialog"]',
  '[role="alertdialog"]',
  '[role="menu"]',
  '[role="listbox"]',
]
  .map((selector) => `${selector}[data-open]`)
  .join(",");
// The phone sidebar and the right panel sheet are dialogs too, but the shell's own keys may
// still toggle them.
const SHELL_PANELS = '[data-mobile="true"], [data-right-panel]';

/**
 * True while a dialog, sheet, menu or list popup is open. The shell's keys then leave the
 * keyboard to it. With ignorePanels, the phone sidebar and the right panel sheet do not count.
 */
export function isOverlayOpen({ ignorePanels = false }: { ignorePanels?: boolean } = {}): boolean {
  for (const element of document.querySelectorAll(OPEN_OVERLAYS)) {
    if (ignorePanels && element.matches(SHELL_PANELS)) continue;
    return true;
  }
  return false;
}

/** A box that sends messages (features/chat/composer/editor.tsx, messageBox). */
const MESSAGE_BOX = "[data-message-box]";
/** Fields that use Alt+Up and Alt+Down themselves: the caret on a Mac, or opening a list. */
const FIELDS =
  'input, textarea, select, [contenteditable]:not([contenteditable="false"]), [role="combobox"], [role="textbox"]';

/**
 * True when Alt+Up and Alt+Down may move between channels from this key's target: from the page
 * and from a message box, as in Slack (a direct message puts focus in its box). Every other field
 * keeps the keys: on a Mac Option+Up and Option+Down move the caret, and Alt+Down opens a select
 * or a combobox.
 */
export function channelKeysAllowed(target: EventTarget | null): boolean {
  const element = target as Element | null;
  if (!element || typeof element.closest !== "function") return true;
  if (element.closest(MESSAGE_BOX)) return true;
  return element.closest(FIELDS) === null;
}

export interface ShellKeyHandlers {
  switcherOpen: boolean;
  toggleSwitcher: () => void;
  toggleSidebar: () => void;
  togglePanel: () => void;
  escape: () => void;
  moveChannel: (step: 1 | -1) => void;
  openShortcuts: () => void;
  openDirectMessages: () => void;
}

/**
 * Binds the shell's keys. They are skipped while typing in a field, except Mod+K and Mod+Shift+K,
 * which work everywhere, and Alt+Up/Down, which also work in a message box (channelKeysAllowed).
 * Callbacks are read fresh on every key press.
 */
export function useShellHotkeys(handlers: ShellKeyHandlers): void {
  useHotkeys(
    SHORTCUTS.switcher.hotkey,
    (event) => {
      if (!handlers.switcherOpen && isOverlayOpen({ ignorePanels: true })) return;
      event.preventDefault();
      handlers.toggleSwitcher();
    },
    { enableOnFormTags: true, enableOnContentEditable: true },
  );
  useHotkeys(SHORTCUTS.sidebar.hotkey, (event) => {
    if (isOverlayOpen({ ignorePanels: true })) return;
    event.preventDefault();
    handlers.toggleSidebar();
  });
  useHotkeys(SHORTCUTS.panel.hotkey, (event) => {
    if (isOverlayOpen({ ignorePanels: true })) return;
    event.preventDefault();
    handlers.togglePanel();
  });
  useHotkeys(SHORTCUTS.escape.hotkey, (event) => {
    // An open popup or sheet closes itself on Esc.
    if (event.defaultPrevented || isOverlayOpen()) return;
    handlers.escape();
  });
  // Alt+Up and Alt+Down work in the message box too, as in Slack: a page that puts focus there
  // (a direct message) would otherwise stop the walk. Other fields keep the keys.
  useHotkeys(
    SHORTCUTS.previousChannel.hotkey,
    (event) => {
      if (!channelKeysAllowed(event.target) || isOverlayOpen({ ignorePanels: true })) return;
      event.preventDefault();
      handlers.moveChannel(-1);
    },
    { enableOnFormTags: true, enableOnContentEditable: true },
  );
  useHotkeys(
    SHORTCUTS.nextChannel.hotkey,
    (event) => {
      if (!channelKeysAllowed(event.target) || isOverlayOpen({ ignorePanels: true })) return;
      event.preventDefault();
      handlers.moveChannel(1);
    },
    { enableOnFormTags: true, enableOnContentEditable: true },
  );
  useHotkeys(
    SHORTCUTS.directMessages.hotkey,
    (event) => {
      if (isOverlayOpen({ ignorePanels: true })) return;
      event.preventDefault();
      handlers.openDirectMessages();
    },
    { enableOnFormTags: true, enableOnContentEditable: true },
  );
  useHotkeys(
    SHORTCUTS.shortcuts.hotkey,
    (event) => {
      if (isOverlayOpen({ ignorePanels: true })) return;
      event.preventDefault();
      handlers.openShortcuts();
    },
    { useKey: true },
  );
}
