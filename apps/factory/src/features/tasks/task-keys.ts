// The task keys, as in Linear: S opens the status menu, P the priority menu, A the assignee
// menu, L the labels menu, and I assigns the task to you (or clears it when it is yours). They
// act on the task row that has focus (the Tasks page and the Inbox, moved with j and k), else on
// the open task panel; while rows are selected, S, P, A and L open the selection bar's menus
// instead (selection/selection.tsx), and I acts on the focused row only. In the task panel, C
// makes a new task instead of a new thread.
//
// Each place that shows a task's menus (a row, the panel header) registers itself here under its
// target key; the keys find the target from the DOM: the focused element's closest
// [data-task-target], else the panel's. Rows have no labels menu: L on a row opens the labels of
// the open task panel when it shows that row's task. Mod+K runs the same actions on the open task.
// After a pick on a row, focus follows the task's row to its new place (another group), or goes
// to the row that took its place when the task left the view (keepRowFocus; only the latest pick
// is watched, and a press outside a menu ends the watch). While that row is drawn again focus
// is on the page for a moment; a task key typed then still reaches the row. Letters and digits
// typed after a task key wait for its menu's filter box (holdKeysForMenu), so S then 1 typed fast
// both count; keys typed after a held pick go to the task keys again once the menu has closed
// (sendKeysAfterMenu), so S 2 S 1 typed fast makes both picks. Undo in a toast puts focus back where it was (restoreFocusAfterUndo), also after F6
// into the toasts.
import { useStableCallback } from "@birdwatch/factory-ui/src/vendor/t3code/hooks/useStableCallback";
import { useEffect } from "react";
import { useHotkeys } from "react-hotkeys-hook";

import { isOverlayOpen } from "~/shell/shortcuts";

import { selectionMenus } from "./selection/selection";

export type TaskMenu = "status" | "priority" | "assignee" | "labels";

export interface TaskKeyHandlers {
  openMenu: (menu: TaskMenu) => void;
  assignToMe: () => void;
}

/** The target key of a task's row or of the task panel: "row:main:12", "panel:main:12". */
export function taskTargetKey(surface: "row" | "panel", board: string, id: string): string {
  return `${surface}:${board}:${id}`;
}

/** The letters the task panel takes, so typing them with nothing focused does not start a reply. */
export const TASK_PANEL_KEYS = "spail";

const targets = new Map<string, TaskKeyHandlers>();

/** Registers a row's or the panel's menus under `key`; the returned function unregisters them. */
export function registerTaskKeyTarget(key: string, handlers: TaskKeyHandlers): () => void {
  const entry = { ...handlers };
  targets.set(key, entry);
  return () => {
    if (targets.get(key) === entry) targets.delete(key);
  };
}

/** Registers a row's or the panel's menus under `key` while mounted; null registers nothing. */
export function useTaskKeyTarget(key: string | null, handlers: TaskKeyHandlers): void {
  const openMenu = useStableCallback(handlers.openMenu);
  const assignToMe = useStableCallback(handlers.assignToMe);
  useEffect(() => {
    if (key === null) return;
    return registerTaskKeyTarget(key, { openMenu, assignToMe });
  }, [key, openMenu, assignToMe]);
}

/** The open task panel's target key, or null when no task panel is open. */
export function openPanelTarget(): string | null {
  return (
    document.querySelector("[data-task-target^='panel:']")?.getAttribute("data-task-target") ?? null
  );
}

/** Whether focus is inside the open task panel. */
export function focusInTaskPanel(): boolean {
  return document.activeElement?.closest("[data-task-target^='panel:']") != null;
}

/**
 * The key a task key acts on: the focused row's (or the panel's), else the row a pick is keeping
 * focus on while focus is on the page for a moment (`watched`: its row is drawn again after the
 * pick, keepRowFocus), else the open task panel's. The labels menu lives only in the panel, so L
 * on a row reaches the panel when it shows that row's task, and nothing otherwise.
 */
export function taskKeyTarget(
  focused: string | null,
  panel: string | null,
  menu?: TaskMenu,
  watched: string | null = null,
): string | null {
  if (focused === null && watched !== null) return taskKeyTarget(watched, panel, menu);
  if (focused === null) return panel;
  if (menu === "labels" && focused.startsWith("row:")) {
    const task = focused.slice("row:".length);
    return panel !== null && panel.slice("panel:".length) === task ? panel : null;
  }
  return focused;
}

/**
 * The target the keys act on: the focused row (or panel), else the row a pick is keeping focus
 * on while focus is on the page, else the open task panel. A key that reaches the watched row
 * puts focus back on it first, so its menu gives focus back there.
 */
export function currentTaskTarget(menu?: TaskMenu): TaskKeyHandlers | null {
  const active = document.activeElement;
  const focused = active?.closest("[data-task-target]")?.getAttribute("data-task-target") ?? null;
  const lost = !active || active === document.body;
  const watched = lost ? watchedRow : null;
  const key = taskKeyTarget(focused, openPanelTarget(), menu, watched);
  if (key !== null && key === watched) rowLink(key)?.focus({ preventScroll: true });
  return key ? (targets.get(key) ?? null) : null;
}

/**
 * The task open in the right panel that you may change (its menus registered their keys), or
 * null: none is open, or you may only read it.
 */
export function openTask(): { board: string; id: string } | null {
  const key = openPanelTarget();
  if (!key || !targets.has(key)) return null;
  const rest = key.slice("panel:".length);
  const at = rest.lastIndexOf(":");
  return at < 0 ? null : { board: rest.slice(0, at), id: rest.slice(at + 1) };
}

/** Runs a task action on the open task panel, for Mod+K. False when no task panel is open. */
export function runOnOpenTask(action: (handlers: TaskKeyHandlers) => void): boolean {
  const key = openPanelTarget();
  const handlers = key ? targets.get(key) : undefined;
  if (!handlers) return false;
  action(handlers);
  return true;
}

/**
 * Something else has the keyboard: a menu, a list box, or a dialog other than the right panel
 * (which is a sheet in a narrow window).
 */
export function taskKeysBusy(): boolean {
  const active = document.activeElement;
  if (active?.closest('[role="menu"], [role="listbox"]')) return true;
  const dialog = active?.closest('[role="dialog"], [role="alertdialog"]');
  if (dialog && !dialog.closest("[data-right-panel]")) return true;
  return isOverlayOpen({ ignorePanels: true });
}

/** Binds S, P, A, L and I for every page, and C inside the task panel. */
export function useTaskHotkeys({
  newTask,
  newTaskKeyFree,
}: {
  /** Opens New task. */
  newTask: () => void;
  /** False where the page binds C itself (the Tasks page). */
  newTaskKeyFree: boolean;
}): void {
  const options = { ignoreEventWhen: taskKeysBusy };
  const menu = (which: TaskMenu) => (event: KeyboardEvent) => {
    // With rows selected, the keys open the bar's menus for the whole selection.
    const bulk = selectionMenus();
    if (bulk) {
      event.preventDefault();
      bulk(which);
      return;
    }
    const target = currentTaskTarget(which);
    if (!target) return;
    event.preventDefault();
    holdKeysForMenu();
    target.openMenu(which);
  };
  useHotkeys("s", menu("status"), options);
  useHotkeys("p", menu("priority"), options);
  useHotkeys("a", menu("assignee"), options);
  useHotkeys("l", menu("labels"), options);
  useHotkeys(
    "i",
    (event) => {
      const target = currentTaskTarget();
      if (!target) return;
      event.preventDefault();
      target.assignToMe();
    },
    options,
  );
  useHotkeys(
    "c",
    (event) => {
      if (!newTaskKeyFree || !focusInTaskPanel()) return;
      event.preventDefault();
      newTask();
    },
    options,
  );
}

/** A menu's popup, which holds its filter box. */
const MENU_POPUP = '[data-slot="combobox-popup"]';
/** How long keys typed after a task key wait for its menu's filter box. */
const HOLD_MS = 500;

/** The one hold holdKeysForMenu runs: a new task key ends the earlier one. */
let keyHold: AbortController | null = null;

/** Whether a key typed before the menu's filter box has focus waits for it: a letter or digit. */
export function holdsKey(event: Pick<KeyboardEvent, "key" | "metaKey" | "ctrlKey" | "altKey">) {
  if (event.metaKey || event.ctrlKey || event.altKey) return false;
  return event.key.length === 1 && event.key !== " ";
}

/**
 * A key typed while a menu opens: its character, and its place on the keyboard (`code`, which the
 * hotkeys read).
 */
export interface HeldKey {
  key: string;
  code: string;
}

/**
 * Types held keys into a menu's filter box, in order: `press` sends one as a key press and
 * answers whether the menu took it (a number key picked an item, which closes the menu), and
 * `type` adds one to the box. Returns the keys after a pick, which are not the closed menu's.
 */
export function replayHeldKeys(
  keys: readonly HeldKey[],
  press: (key: HeldKey) => boolean,
  type: (key: HeldKey) => void,
): HeldKey[] {
  for (const [index, key] of keys.entries()) {
    if (press(key)) return keys.slice(index + 1);
    type(key);
  }
  return [];
}

/** A key press on the filter box; true when the menu took it (its handler prevented the default). */
function pressKey(input: HTMLInputElement, key: string): boolean {
  return !input.dispatchEvent(
    new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }),
  );
}

/** Adds one character to a filter box the way typing does, so its onChange runs. */
function typeKey(input: HTMLInputElement, key: string): void {
  const setValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
  setValue?.call(input, input.value + key);
  input.dispatchEvent(new Event("input", { bubbles: true }));
}

/**
 * After a task key opens a menu: the menu's filter box takes focus a frame or two later, so
 * letters and digits typed in between (S then 1, fast) wait and go to the box once it has focus,
 * instead of landing on the row. Any other key (Escape, Tab, an arrow), a press, or half a second
 * without the box ends the hold; held keys are then dropped.
 */
export function holdKeysForMenu(): void {
  keyHold?.abort();
  const hold = new AbortController();
  keyHold = hold;
  const held: HeldKey[] = [];
  const end = () => {
    hold.abort();
    if (keyHold === hold) keyHold = null;
  };
  const options = { capture: true, signal: hold.signal };
  document.addEventListener(
    "keydown",
    (event) => {
      // The menu has the keys, or the person moved on (Escape, Tab, an arrow).
      if (document.activeElement?.closest(MENU_POPUP) || !holdsKey(event)) {
        end();
        return;
      }
      event.preventDefault();
      event.stopImmediatePropagation();
      held.push({ key: event.key, code: event.code });
    },
    options,
  );
  document.addEventListener("pointerdown", end, options);
  document.addEventListener(
    "focusin",
    (event) => {
      const input = event.target;
      if (!(input instanceof HTMLInputElement) || !input.closest(MENU_POPUP)) return;
      end();
      if (held.length === 0) return;
      // After the focus change, so the menu's own focus handling has run.
      queueMicrotask(() => {
        const rest = replayHeldKeys(
          held,
          (key) => pressKey(input, key.key),
          (key) => typeKey(input, key.key),
        );
        if (rest.length > 0) sendKeysAfterMenu(rest);
      });
    },
    options,
  );
  window.setTimeout(end, HOLD_MS);
}

/** How often sendKeysAfterMenu looks whether the menu has closed. */
const SEND_CHECK_MS = 16;

/**
 * After a held key picked in a menu (S 2 S 1 typed before the first menu's filter box had
 * focus): the keys after it wait until the menu has closed and nothing else has the keyboard
 * (taskKeysBusy), then go to the task keys as key presses on what has focus, in order. So the
 * second S opens the status menu again, and 1, held for that menu, picks in it. Keys typed
 * meanwhile wait at the end. Any other key, a press, or half a second with the menu still open
 * drops them.
 */
function sendKeysAfterMenu(keys: readonly HeldKey[]): void {
  keyHold?.abort();
  const hold = new AbortController();
  keyHold = hold;
  const queue = [...keys];
  const end = () => {
    hold.abort();
    if (keyHold === hold) keyHold = null;
  };
  const options = { capture: true, signal: hold.signal };
  document.addEventListener(
    "keydown",
    (event) => {
      if (!holdsKey(event)) {
        end();
        return;
      }
      event.preventDefault();
      event.stopImmediatePropagation();
      queue.push({ key: event.key, code: event.code });
    },
    options,
  );
  document.addEventListener("pointerdown", end, options);
  let waited = 0;
  const check = () => {
    if (hold.signal.aborted) return;
    if (taskKeysBusy()) {
      waited += SEND_CHECK_MS;
      if (waited < HOLD_MS) window.setTimeout(check, SEND_CHECK_MS);
      else end();
      return;
    }
    end();
    for (const key of queue) sendKey(key);
  };
  window.setTimeout(check, 0);
}

/** One key press and release on what has focus, as the task keys and list keys hear it. */
function sendKey({ key, code }: HeldKey): void {
  const target = document.activeElement ?? document.body;
  for (const type of ["keydown", "keyup"]) {
    target.dispatchEvent(new KeyboardEvent(type, { key, code, bubbles: true, cancelable: true }));
  }
}

/** The row links of the task lists and the Inbox, in page order. */
const ROW_LINKS = "a[data-task-row], a[data-inbox-row]";

/**
 * Whether `element` shows: Next.js keeps pages left earlier in the page, hidden (React's
 * <Activity>, display: none), and their rows and lists must never take focus.
 */
function shows(element: Element): boolean {
  return typeof element.checkVisibility !== "function" || element.checkVisibility();
}

function rowLinks(): HTMLElement[] {
  return [...document.querySelectorAll<HTMLElement>(ROW_LINKS)].filter(shows);
}

/**
 * The row registered under `target` ("row:main:12") that shows, if any. The Tasks list and the
 * Inbox register a task's row under the same key, and the page left earlier stays, hidden.
 */
function shownRow(target: string): Element | null {
  const rows = document.querySelectorAll(`[data-task-target="${CSS.escape(target)}"]`);
  return [...rows].find(shows) ?? null;
}

/** The link of the row registered under `target` ("row:main:12"), if it shows on the page. */
export function rowLink(target: string): HTMLElement | null {
  return shownRow(target)?.querySelector<HTMLElement>(ROW_LINKS) ?? null;
}

/**
 * Where focus goes once a row's menu closed: the row's own link when the row is still shown,
 * else the link now at the row's old place (the next row, or the last one), else nowhere.
 */
export function rowFocusAfterPick(
  links: readonly HTMLElement[],
  own: HTMLElement | null,
  index: number,
): HTMLElement | null {
  if (own) return own;
  if (index < 0 || links.length === 0) return null;
  return links[Math.min(index, links.length - 1)] ?? null;
}

/** What one check of keepRowFocus sees. */
export interface RowFocusSeen {
  /**
   * Focus is still inside the menu that is closing, or on what the change came from and may take
   * away in a moment (the bar for changing many tasks, ROW_FOCUS_HOLD).
   */
  closing: boolean;
  /** Nothing has focus (the page body): the focused row left the page. */
  lost: boolean;
  /** Focus is on the task's own row. */
  onOwnRow: boolean;
  /** The focused element is the row keepRowFocus put focus on in the task's place. */
  onStandIn: boolean;
  /** The task's row link now, wherever its row is (another group after a move), or null. */
  own: HTMLElement | null;
  /** The row links on the page now, in order. */
  links: readonly HTMLElement[];
  /** Where the task's row was among the row links before the change. */
  index: number;
  /** What takes focus when no row is left to stand in (the empty list's message), or null. */
  fallback?: HTMLElement | null;
}

/** What keepRowFocus does after one check. */
export interface RowFocusStep {
  /** The link to focus now, or null to leave focus alone. */
  focus: HTMLElement | null;
  /** True when focus went to a row standing in for the task's, which has not come back yet. */
  standIn: boolean;
  /** Stop watching: the person moved focus elsewhere. */
  done: boolean;
}

/**
 * One check after a pick on a row. The task's row follows the task: once it shows again (in its
 * new group, which may only load a moment later), focus goes to it. Until then, and for good
 * when the task left the view (a filter), the row that took its place has focus, as in Linear.
 * Focus the person moved (j, k, a click) is theirs: the watch stops.
 */
export function rowFocusStep(seen: RowFocusSeen): RowFocusStep {
  if (seen.closing) return { focus: null, standIn: seen.onStandIn, done: false };
  if (seen.onOwnRow) return { focus: null, standIn: false, done: false };
  if (!seen.lost && !seen.onStandIn) return { focus: null, standIn: false, done: true };
  if (seen.own) return { focus: seen.own, standIn: false, done: false };
  if (seen.onStandIn) return { focus: null, standIn: true, done: false };
  const next = rowFocusAfterPick(seen.links, null, seen.index) ?? seen.fallback ?? null;
  return { focus: next, standIn: next !== null, done: false };
}

/**
 * Whether the row keepRowFocus puts focus on shows a focus ring: always when it stands in for the
 * task's row; otherwise when the element that last held focus in the row's place showed one
 * (`ring`, kept by ringAfterCheck). So the ring carries over to the row Undo brings back, also when
 * the last input was a mouse press (the list was emptied with the mouse, then Mod+Z: browsers do
 * not count a key with Mod as typing, so they would draw no ring).
 */
export function focusShowsRing(step: Pick<RowFocusStep, "standIn">, ring: boolean): boolean {
  return step.standIn || ring;
}

/**
 * Whether focus in the row's place shows a ring after one check: what the focused element shows
 * (`shows`), unless focus is in the closing menu or on the bar (which is not the row's place) or
 * nowhere (the element that had it just left the page), which keep the earlier answer.
 */
export function ringAfterCheck(
  ring: boolean,
  seen: Pick<RowFocusSeen, "closing" | "lost">,
  shows: boolean,
): boolean {
  return seen.closing || seen.lost ? ring : shows;
}

/** Whether `element` shows a focus ring now (:focus-visible). */
function showsRing(element: Element | null): boolean {
  try {
    return element?.matches(":focus-visible") ?? false;
  } catch {
    return false;
  }
}

/**
 * Marks what takes focus when a change leaves no row in the list (rowFocusStep's fallback): the
 * Tasks list, and its empty state.
 */
const ROW_FOCUS_FALLBACK = "data-row-focus-fallback";

/**
 * Marks what keepRowFocus waits on while it has focus: the bar for changing many tasks. Its
 * button keeps focus after a change from its menu (and a tap on a touch screen never moves focus
 * into the menu), and the change can take the bar away a moment later, leaving focus on the page.
 */
const ROW_FOCUS_HOLD = "data-row-focus-hold";

/** The fallback on the page that shows, or null. */
function rowFocusFallback(): HTMLElement | null {
  return [...document.querySelectorAll<HTMLElement>(`[${ROW_FOCUS_FALLBACK}]`)].find(shows) ?? null;
}

/**
 * Focuses `element` with a visible ring, also after a mouse press: it stands in for a row the
 * change took away, or takes focus back from an element that showed a ring (focusShowsRing), and
 * the keyboard goes on from there. (focusVisible is not in TypeScript's DOM types yet; browsers
 * without it show the ring as they decide.)
 */
function focusStandIn(element: HTMLElement): void {
  element.focus({ preventScroll: true, focusVisible: true } as FocusOptions);
}

/**
 * Focuses the fallback. It takes focus only while it has it: a click on the list's blank space
 * leaves focus where it was, as before.
 */
function focusFallback(element: HTMLElement): void {
  if (!element.hasAttribute("tabindex")) {
    element.tabIndex = -1;
    element.addEventListener("blur", () => element.removeAttribute("tabindex"), { once: true });
  }
  focusStandIn(element);
}

const SETTLE_MS = 40;
/**
 * How long a pick keeps watching for its row: the menu's exit, the lists' update, and a group
 * that loads its rows from the server only once the task joins it (about 4 seconds).
 */
const SETTLE_TRIES = 100;

/** The one watch keepRowFocus runs: a new pick, Undo or a press elsewhere ends the earlier one. */
let rowWatch: AbortController | null = null;
/** The target key of the row keepRowFocus watches ("row:main:12"), or null. */
let watchedRow: string | null = null;

/** Ends keepRowFocus's watch, if one is running. */
export function stopRowFocus(): void {
  rowWatch?.abort();
  rowWatch = null;
  watchedRow = null;
}

/**
 * After a pick from a row's menu (or I on a row, or Undo of a row's change): while the menu
 * closes and the lists move the row, keeps focus on the task's row, wherever its row goes, so
 * j, k, S, P, A and I go on from there (rowFocusStep). Focus the person moved stays where it is.
 * Only the latest pick is watched: an earlier watch knows an old place of the row. A press
 * outside a menu (a click on the page, a drag to select text) ends the watch, so focus is never
 * pulled back to a row after the person moved it away on purpose. `standInNow` is what holds focus
 * in the row's place now (the empty list, when Undo brings the row back into it).
 */
export function keepRowFocus(target: string, standInNow: HTMLElement | null = null): void {
  stopRowFocus();
  const watch = new AbortController();
  rowWatch = watch;
  watchedRow = target;
  const stop = () => {
    watch.abort();
    if (rowWatch !== watch) return;
    rowWatch = null;
    watchedRow = null;
  };
  document.addEventListener(
    "pointerdown",
    (event) => {
      const inMenu =
        event.target instanceof Element &&
        event.target.closest('[data-slot="combobox-popup"]') !== null;
      if (!inMenu) stop();
    },
    { capture: true, signal: watch.signal },
  );
  const start = rowLink(target);
  const index = start ? rowLinks().indexOf(start) : -1;
  let standIn: HTMLElement | null = standInNow;
  const closingAt = (element: Element | null) =>
    element?.closest(`[data-slot="combobox-popup"], [${ROW_FOCUS_HOLD}]`) != null;
  const lostAt = (element: Element | null) => !element || element === document.body;
  const first = document.activeElement;
  let ring = ringAfterCheck(
    false,
    { closing: closingAt(first), lost: lostAt(first) },
    showsRing(first),
  );
  let tries = 0;
  const settle = () => {
    if (watch.signal.aborted) return;
    tries += 1;
    const active = document.activeElement;
    const row = shownRow(target);
    const seen = {
      closing: closingAt(active),
      lost: lostAt(active),
      onOwnRow: active !== null && (row?.contains(active) ?? false),
      onStandIn: standIn !== null && active === standIn,
      own: rowLink(target),
      links: rowLinks(),
      index,
      fallback: rowFocusFallback(),
    };
    const step = rowFocusStep(seen);
    if (step.done) {
      stop();
      return;
    }
    ring = ringAfterCheck(ring, seen, showsRing(active));
    if (step.focus && step.focus !== active) {
      if (step.focus.hasAttribute(ROW_FOCUS_FALLBACK)) focusFallback(step.focus);
      else if (focusShowsRing(step, ring)) focusStandIn(step.focus);
      else step.focus.focus({ preventScroll: true });
      step.focus.scrollIntoView({ block: "nearest" });
    }
    standIn = step.standIn ? (step.focus ?? standIn) : null;
    if (tries < SETTLE_TRIES) window.setTimeout(settle, SETTLE_MS);
    else stop();
  };
  window.setTimeout(settle, 0);
}

/**
 * After a button of the empty list changed the view or the filters (Show active tasks, Clear
 * filters, Show all): the button went with the empty list, so focus goes to the new list's first
 * row once it shows, else to the list itself (an empty list again, or rows that never came), so
 * j, k and S go on from there and a screen reader reads the new list. `rows` says whether the new
 * list has rows to wait for. `ring`: the press came from the keyboard, so focus shows its ring.
 * Focus the person moved since stays where it is. Answers how to stop waiting.
 */
export function focusListAfterChange(rows: boolean, ring: boolean): () => void {
  let tries = 0;
  let timer: number | undefined;
  const settle = () => {
    tries += 1;
    const active = document.activeElement;
    const list = rowFocusFallback();
    const free = !active || active === document.body || (list?.contains(active) ?? false);
    if (!free) return;
    const first = rows && list ? list.querySelector<HTMLElement>(ROW_LINKS) : null;
    const target = first ?? (!rows || tries >= SETTLE_TRIES ? list : null);
    if (!target) {
      timer = window.setTimeout(settle, SETTLE_MS);
      return;
    }
    if (target === list) focusFallback(target);
    else if (ring) focusStandIn(target);
    else target.focus({ preventScroll: true });
    target.scrollIntoView({ block: "nearest" });
  };
  settle();
  return () => window.clearTimeout(timer);
}

/** The toast viewports: the top toasts and the nearby ones. */
const TOAST_VIEWPORT = '[data-slot^="toast-viewport"]';

/** The last element outside the toasts that had focus, kept by trackFocusOutsideToasts. */
let focusOutsideToasts: Element | null = null;
let trackingFocus = false;

/**
 * Starts keeping the last element outside the toasts that had focus, once per tab. F6 or Tab
 * into a toast gives its Undo button focus from the toast itself, not from the control the person
 * used; this is where Undo puts focus back then. Starts with what has focus now.
 */
export function trackFocusOutsideToasts(): void {
  if (typeof document === "undefined") return;
  const active = document.activeElement;
  if (active && active !== document.body && !active.closest(TOAST_VIEWPORT)) {
    focusOutsideToasts = active;
  }
  if (trackingFocus) return;
  trackingFocus = true;
  document.addEventListener(
    "focusin",
    (event) => {
      const target = event.target;
      if (target instanceof Element && !target.closest(TOAST_VIEWPORT)) focusOutsideToasts = target;
    },
    true,
  );
}

/** The last element outside the toasts that had focus (trackFocusOutsideToasts), or null. */
export function lastFocusOutsideToasts(): Element | null {
  return focusOutsideToasts;
}

/**
 * Where focus goes back to after Undo in a toast: the first of `candidates` (what had focus
 * before the toast's button took it, then the last control outside the toasts) that is still on
 * the page, is not the page itself and is outside the toasts, else `fallback` (the task's
 * control).
 */
export function focusBeforeToast(
  candidates: readonly (Element | null)[],
  fallback: HTMLElement | null,
  body: Element | null,
): HTMLElement | null {
  for (const before of candidates) {
    // An element inside a toast (its close button, reached with Shift+Tab, or the toast itself,
    // reached with F6) goes when the toast closes: never go back there.
    const inToast = before?.closest(TOAST_VIEWPORT) != null;
    if (before && before !== body && before.isConnected && !inToast && "focus" in before) {
      return before as HTMLElement;
    }
  }
  return fallback;
}

/**
 * The control to focus for a task when nothing better is known: the open task panel's first
 * control when it shows this task, else the task's row link.
 */
export function taskFocusFallback(board: string, id: string): HTMLElement | null {
  const panel = document.querySelector(
    `[data-task-target="${CSS.escape(taskTargetKey("panel", board, id))}"]`,
  );
  return (
    panel?.querySelector<HTMLElement>("[data-task-controls] button:not([disabled])") ??
    rowLink(taskTargetKey("row", board, id))
  );
}

/**
 * Puts focus back after Undo in a toast, and keeps it with the task's row as Undo moves it. When
 * focus was on the empty list, the task's row takes it once Undo brings it back.
 */
export function restoreFocusAfterUndo(before: Element | null, board: string, id: string): void {
  stopRowFocus();
  const target = focusBeforeToast(
    [before, lastFocusOutsideToasts()],
    taskFocusFallback(board, id),
    document.body,
  );
  if (!target) return;
  if (target.hasAttribute(ROW_FOCUS_FALLBACK)) {
    // The list was empty (the change moved every row out of the view): it keeps focus until
    // Undo brings the task's row back, then the row takes it. The empty list goes as the rows
    // come back, so focus never falls to the page.
    focusFallback(target);
    keepRowFocus(taskTargetKey("row", board, id), target);
    return;
  }
  target.focus({ preventScroll: true });
  const row = target.closest("[data-task-target^='row:']")?.getAttribute("data-task-target");
  if (row) keepRowFocus(row);
}
