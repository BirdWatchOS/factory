// What a tab does once it knows a new version of the web app is out (Proposed, P164): the server
// refused a call from this tab's build (409 stale_client, lib/build.ts), or a code file of this
// build failed to load (lib/chunk-reload.ts). From then on the tab is "out of date":
// - A bar under the top bar says "A new version of Factory is ready. Reload"
//   (components/new-version-bar.tsx), and the route error screen says the same.
// - Writes are refused in the tab at once (data/call.ts), as the server would refuse them, so a
//   send's text goes back to its message box's saved draft. Upload calls still go out.
// - The tab reloads itself only when that loses nothing: the tab is hidden, and nothing is in
//   flight or unsaved (an upload, a waiting or refused send, typed text outside a message box, an
//   open dialog). The signed-in pages say what counts (shell/new-version-host.tsx). Until then it
//   checks again every few seconds and whenever the tab is hidden. Message boxes save their
//   drafts just before.
// - It reloads on its own at most once per build (the guard below), so a build that is still out
//   of date after the reload cannot loop; the bar's Reload then is the person's own choice.
// After t3code@cba2f06 apps/web/src/lib/chunkReloadGuard.ts (own storage key, own build id).
import { useSyncExternalStore } from "react";

import { BUILD_ID } from "./build";

const GUARD_KEY = "factory:chunk-reload";

/** How often an out-of-date tab checks again whether it may reload. */
export const RECHECK_MS = 5_000;

/**
 * Whether this build already reloaded the tab on its own. True when storage is blocked: without
 * it the guard cannot stop a loop, so the tab must not reload on its own.
 */
export function reloadedBefore(
  getStorage: () => Storage = () => window.sessionStorage,
  build: string = BUILD_ID,
): boolean {
  try {
    return getStorage().getItem(GUARD_KEY) === build;
  } catch {
    return true;
  }
}

/** Reloads the page unless this build already reloaded once. Returns whether it reloads. */
export function reloadOnce(
  getStorage: () => Storage = () => window.sessionStorage,
  reload: () => void = () => window.location.reload(),
  build: string = BUILD_ID,
): boolean {
  try {
    const storage = getStorage();
    if (storage.getItem(GUARD_KEY) === build) return false;
    storage.setItem(GUARD_KEY, build);
  } catch {
    return false;
  }
  reload();
  return true;
}

/** What an out-of-date tab does now. */
export type ReloadChoice =
  /** Reload the page. */
  | "reload"
  /** Keep the bar and check again later. */
  | "wait"
  /** Never reload on its own: this build reloaded once already. The bar stays. */
  | "never";

export interface ReloadFacts {
  /** The person cannot see the tab (document.visibilityState is "hidden"). */
  hidden: boolean;
  /** A reload would lose something: an upload, a send, typed text or an open dialog. */
  busy: boolean;
  /** This build already reloaded the tab on its own, or storage is blocked. */
  reloadedBefore: boolean;
}

/** The reload decision, kept pure for tests. */
export function reloadChoice(facts: ReloadFacts): ReloadChoice {
  if (facts.reloadedBefore) return "never";
  if (facts.busy || !facts.hidden) return "wait";
  return "reload";
}

/** What the signed-in pages tell the tab before it reloads on its own. */
export interface ReloadGuards {
  /** Whether a reload now would lose something. */
  busy: () => boolean;
  /** Saves what can be saved (the message boxes' drafts) just before the reload. */
  beforeReload: () => void;
}

/** The browser around the decision; tests pass their own. */
export interface NewVersionEnv {
  hidden: () => boolean;
  reloadedBefore: () => boolean;
  /** Reloads once per build (reloadOnce). */
  reloadOnce: () => boolean;
  /** Reloads now, whatever the guard says: the person asked. */
  reloadNow: () => void;
  /** Calls `check` every RECHECK_MS and when the tab's visibility changes. Returns a stop. */
  watch: (check: () => void) => () => void;
}

/** Text fields whose value is typed text. */
const TEXT_INPUTS = new Set(["", "text", "search", "email", "url", "tel", "password", "number"]);

/**
 * Whether the page holds an open dialog, menu or popover, or typed text: a text field or text area
 * that is not empty, or an editor `isSaved` does not vouch for (a message box saves its draft).
 */
export function hasUnsavedInput(root: Document, isSaved: (editor: Element) => boolean): boolean {
  if (root.querySelector('[role="dialog"], [role="alertdialog"], [role="menu"]')) return true;
  for (const field of root.querySelectorAll("input, textarea")) {
    if (field instanceof HTMLInputElement && !TEXT_INPUTS.has(field.type)) continue;
    if ((field as HTMLInputElement | HTMLTextAreaElement).value.trim() !== "") return true;
  }
  for (const editor of root.querySelectorAll('[contenteditable="true"]')) {
    if (!isSaved(editor)) return true;
  }
  return false;
}

/** Outside the signed-in pages (sign-in, invitations): only what the page itself holds. */
const NO_GUARDS: ReloadGuards = {
  busy: () => typeof document !== "undefined" && hasUnsavedInput(document, () => false),
  beforeReload: () => {},
};

/** An out-of-date state with its own environment. The app uses the one below. */
export function createNewVersion(env: NewVersionEnv) {
  let ready = false;
  let guards: ReloadGuards = NO_GUARDS;
  let stopWatching: (() => void) | null = null;
  const listeners = new Set<() => void>();

  const busy = (): boolean => {
    try {
      return guards.busy();
    } catch {
      // A check that fails cannot say the reload is safe.
      return true;
    }
  };

  const stop = () => {
    stopWatching?.();
    stopWatching = null;
  };

  const check = () => {
    if (!ready) return;
    const choice = reloadChoice({
      hidden: env.hidden(),
      busy: busy(),
      reloadedBefore: env.reloadedBefore(),
    });
    if (choice === "never") return stop();
    if (choice === "wait") return;
    guards.beforeReload();
    if (!env.reloadOnce()) stop();
  };

  return {
    /** Marks the tab out of date and reloads now if that loses nothing. Safe to call often. */
    note(): void {
      if (!ready) {
        ready = true;
        for (const listener of listeners) listener();
        stopWatching = env.watch(check);
      }
      check();
    },
    /** Whether the tab knows it is out of date. */
    isReady: (): boolean => ready,
    subscribe(listener: () => void): () => void {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    /** Sets what the signed-in pages count as unsaved. Returns a function that clears it. */
    setGuards(next: ReloadGuards): () => void {
      guards = next;
      return () => {
        if (guards === next) guards = NO_GUARDS;
      };
    },
    /** The bar's Reload: saves the drafts and reloads. The browser asks first if uploads run. */
    reloadNow(): void {
      guards.beforeReload();
      env.reloadNow();
    },
  };
}

export type NewVersion = ReturnType<typeof createNewVersion>;

const browserEnv: NewVersionEnv = {
  hidden: () => typeof document !== "undefined" && document.visibilityState === "hidden",
  reloadedBefore: () => reloadedBefore(),
  reloadOnce: () => reloadOnce(),
  reloadNow: () => window.location.reload(),
  watch: (check) => {
    if (typeof window === "undefined") return () => {};
    const timer = window.setInterval(check, RECHECK_MS);
    document.addEventListener("visibilitychange", check);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", check);
    };
  },
};

/** The tab's out-of-date state. */
export const newVersion = createNewVersion(browserEnv);

/** Whether the tab knows a new version is out, live. Always false on the server. */
export function useNewVersionReady(): boolean {
  return useSyncExternalStore(newVersion.subscribe, newVersion.isReady, () => false);
}
