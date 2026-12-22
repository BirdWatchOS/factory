// The Find tasks box and the URL's q. The box shows what you type at once and writes it to the
// URL a little later (debounced), with the browser's own history.replaceState (replaceSearch in
// lib/router.tsx), without a Next.js navigation. Next.js shows the new q a moment later, in a
// transition, so renders can show a q older than what is typed.
//
// What the box holds lives here, outside React, one per board (useFindText). The box changes its
// text only from what you type and from changes from outside, never while React renders, so a
// render that runs late or is thrown away, or a page that mounts again, shows the same text.
// While you type, every q the box wrote is its own: a render that shows one of them, however
// late or out of order, is the URL catching up, and the text stays. The box takes a new text
// only from a change from outside:
// - Back or Forward, which always brings the entry's q back. On dev, Next.js's render of the
//   restored entry reached the box before its popstate listener did, so the box also tells by the
//   history entry's key (the Navigation API's): an entry keeps its key across replaceState, and
//   Back or Forward lands on another one that no navigation in the app made;
// - a navigation in the app with a search of its own (a link, the switcher, the sidebar), or one
//   that keeps the search but brings a q the box never wrote;
// - a render with a q the box never wrote (a way in that sends no event).
// Leaving the page ends the typing session: the next visit starts from its URL. A key typed
// while the navigation away is still on its way starts a new one from the URL.
import { Debouncer } from "@tanstack/react-pacer";
import { useState, useSyncExternalStore } from "react";

import { onNavigation, parseSearch } from "~/lib/router";

import { validateTasksSearch } from "./task-list-model";

/** What the find box holds. */
export interface FindState {
  /** The text in the box, as typed (spaces kept). */
  text: string;
  /**
   * The q values this box wrote since the last change from outside, and the q it started from.
   * A render showing one of them is never a change from outside.
   */
  own: readonly (string | undefined)[];
}

/** The URL's q for a text: trimmed, and none when empty. */
export function findQuery(text: string): string | undefined {
  return text.trim() || undefined;
}

/** The box for a URL's q, with nothing written: what a change from outside brings. */
export function findStart(q: string | undefined): FindState {
  return { text: q ?? "", own: [q] };
}

/** You typed: the box shows the text; the URL is written later. */
export function findTyped(state: FindState, text: string): FindState {
  return state.text === text ? state : { ...state, text };
}

/** The box wrote q to the URL: from now on, a render showing it is the URL catching up. */
export function findWrote(state: FindState, q: string | undefined): FindState {
  return state.own.includes(q) ? state : { ...state, own: [...state.own, q] };
}

/**
 * A render shows the URL's q. One this box wrote, or the q of what is typed, keeps the text
 * (the URL catching up, late or out of order, or a render React started earlier). Any other q came
 * from outside, and the box takes it. Returns the same state when nothing changes.
 */
export function findSeen(state: FindState, q: string | undefined): FindState {
  if (state.own.includes(q) || q === findQuery(state.text)) return state;
  return findStart(q);
}

/**
 * Whether the URL lost the box's latest write: the text's q was written, yet the URL now holds
 * another (a navigation that was on its way when it was written landed with the older q).
 * The box then writes it again.
 */
export function findLost(state: FindState, urlQ: string | undefined): boolean {
  const q = findQuery(state.text);
  return q !== urlQ && state.own.includes(q);
}

/** The q of a query string ("?view=all&q=bug"), as the Tasks page reads it. */
export function queryOf(search: string): string | undefined {
  return validateTasksSearch(parseSearch(search)).q;
}

// ---------- the store, one find box per board ----------

interface Entry {
  /** The Tasks page's path, "/board/main/tasks". */
  path: string;
  state: FindState;
  /** The key of the history entry the box types into (none without the Navigation API). */
  key?: string | undefined;
  /** Until when a navigation in the app to this page is on its way: its new entry is the box's. */
  expectUntil?: number;
}

/** How long a navigation in the app may take to land and still have its new entry be the box's. */
const EXPECT_MS = 10_000;

/**
 * The key of the history entry the window shows, from the Navigation API; none without it. It
 * stays across replaceState and changes on Back or Forward and on a push.
 */
function historyKey(): string | undefined {
  if (typeof window === "undefined") return undefined;
  const navigation = (window as { navigation?: { currentEntry?: { key?: string } | null } })
    .navigation;
  return navigation?.currentEntry?.key ?? undefined;
}

const entries = new Map<string, Entry>();
const listeners = new Set<() => void>();

function emit(): void {
  for (const listener of listeners) listener();
}

function setState(board: string, state: FindState): void {
  const entry = entries.get(board);
  if (!entry || entry.state === state) return;
  entries.set(board, { ...entry, state });
  emit();
}

/** The board's find box, made from the URL's q when there is none yet. */
export function findEntry(board: string, path: string, q: string | undefined): FindState {
  let entry = entries.get(board);
  if (!entry) {
    entry = { path, state: findStart(q), key: historyKey() };
    entries.set(board, entry);
  }
  return entry.state;
}

/** The board's find box now, or null when it has none. */
export function findNow(board: string): FindState | null {
  return entries.get(board)?.state ?? null;
}

/** How long the box waits after the last key before it writes the text to the URL. */
export const FIND_WAIT_MS = 250;

/**
 * The write waiting for the last key of each board's box. It lives here, not in the page, so a
 * page that mounts again while it waits still writes.
 */
const writers = new Map<string, Debouncer<(text: string, write: FindWrite) => void>>();

/** Writes q to the URL (the page's replaceSearch). */
export type FindWrite = (q: string | undefined) => void;

/** Whether the window shows the page at `path` (always true without a window, in tests). */
function onPage(path: string | undefined): boolean {
  return typeof window === "undefined" || window.location.pathname === path;
}

/**
 * You typed `text` in the board's find box, on its Tasks page at `path`. `write` puts its q in
 * the URL FIND_WAIT_MS after the last key, unless the box took a change from outside meanwhile
 * (the typing is gone then) or the page was left. A box whose typing session ended (a navigation
 * away is on its way) starts again from the URL's q, so the key is kept.
 */
export function typeFind(board: string, path: string, text: string, write: FindWrite): void {
  const state =
    findNow(board) ??
    findEntry(
      board,
      path,
      typeof window === "undefined" ? undefined : queryOf(window.location.search),
    );
  setState(board, findTyped(state, text));
  // Typing happens on the entry the window shows.
  const typedOn = entries.get(board);
  if (typedOn && typedOn.key === undefined) entries.set(board, { ...typedOn, key: historyKey() });
  let writer = writers.get(board);
  if (!writer) {
    writer = new Debouncer(
      (typed: string, send: FindWrite) => {
        const entry = entries.get(board);
        if (entry?.state.text !== typed || !onPage(entry.path)) return;
        const q = findQuery(typed);
        wroteFind(board, q);
        send(q);
      },
      { wait: FIND_WAIT_MS },
    );
    writers.set(board, writer);
  }
  writer.maybeExecute(text, write);
}

/** The board's find box wrote q to the URL. */
export function wroteFind(board: string, q: string | undefined): void {
  const state = findNow(board);
  if (state) setState(board, findWrote(state, q));
}

/** A render of the board's page shows the URL's q (findSeen). */
export function seeFind(board: string, q: string | undefined): void {
  const entry = entries.get(board);
  if (!entry) return;
  const key = historyKey();
  if (key !== undefined && key !== entry.key) {
    const expected = entry.expectUntil !== undefined && Date.now() <= entry.expectUntil;
    if (entry.key !== undefined && !expected) {
      // Another history entry, and not one the app's own navigation made: Back or Forward. Its q
      // is a change from outside, even one the box once wrote.
      entries.set(board, { path: entry.path, state: findStart(q), key });
      emit();
      return;
    }
    entries.set(board, { ...entry, key, expectUntil: undefined });
  }
  setState(board, findSeen(entries.get(board)!.state, q));
}

/**
 * Back or Forward landed on `pathname` with `search`: the find box on that page takes the entry's
 * q; a box whose page was left ends its typing session.
 */
export function findPopState(pathname: string, search: string): void {
  for (const [board, entry] of entries) {
    if (entry.path === pathname) {
      entries.set(board, {
        path: entry.path,
        state: findStart(queryOf(search)),
        key: historyKey(),
      });
      emit();
    } else entries.delete(board);
  }
}

/**
 * A navigation in the app goes from `from` to `to` (paths with their search). `keepsSearch`: its
 * search was made from the current one (a filter, a row that opens the task panel). One that
 * keeps the search on the page brings its q only when the box never wrote it: it keeps the q the
 * box wrote, even one older than what is typed now, and the box writes its text again once it
 * lands (findLost). Any other one that opens a board's Tasks page brings its q (a link, the
 * switcher, the sidebar's Tasks). One that leaves the page ends its typing session.
 */
export function findNavigation(from: string, to: string, keepsSearch: boolean): void {
  const fromPath = pathOf(from);
  const toUrl = new URL(to, "http://n");
  for (const [board, entry] of entries) {
    if (toUrl.pathname === entry.path) {
      const q = queryOf(toUrl.search);
      const stays = keepsSearch && fromPath === entry.path;
      // Its new history entry, when it lands, is the box's own.
      entries.set(board, { ...entry, expectUntil: Date.now() + EXPECT_MS });
      setState(board, stays ? findSeen(entry.state, q) : findStart(q));
    } else if (fromPath === entry.path) {
      entries.delete(board);
    }
  }
}

function pathOf(href: string): string {
  return href.split(/[?#]/, 1)[0] ?? "";
}

let listening = false;

/**
 * Hears Back, Forward and the app's navigations, from the first find box on. Back and Forward are
 * heard in the capture phase, which runs before Next.js's own popstate listener on the window. That
 * listener restores the entry and renders it; heard after it, a render showing the entry's q, which
 * this box once wrote, would read as the URL catching up, and the box would write its text over
 * the entry (findLost).
 */
export function listenFindBox(): void {
  if (listening || typeof window === "undefined") return;
  listening = true;
  window.addEventListener(
    "popstate",
    () => findPopState(window.location.pathname, window.location.search),
    { capture: true },
  );
  onNavigation(findNavigation);
}

function subscribe(listener: () => void): () => void {
  listenFindBox();
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** Forgets every find box (tests). */
export function resetFindBoxes(): void {
  listening = false;
  for (const writer of writers.values()) writer.cancel();
  writers.clear();
  entries.clear();
  emit();
}

/**
 * The board's find box, shared by every render of its Tasks page (at `path`): the text survives
 * a late render with an older q and a page that mounts again. `q` is the URL's q this render shows;
 * it starts the box when there is none yet.
 */
export function useFindText(board: string, path: string, q: string | undefined): FindState {
  // The server, and the first render in the browser, start from the URL; the store is the
  // browser's only.
  const [first] = useState(() => findStart(q));
  return useSyncExternalStore(
    subscribe,
    () => findEntry(board, path, q),
    () => first,
  );
}
