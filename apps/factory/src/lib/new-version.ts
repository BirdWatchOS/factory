// What a tab does once it knows a new version of the web app is out (Proposed, P164): the server
// refused a call from this tab's build (409 stale_client, lib/build.ts), or a code file of this
// build failed to load (lib/chunk-reload.ts). From then on the tab is "out of date":
// - A bar under the top bar says "A new version of Factory is ready. Reload"
//   (components/new-version-bar.tsx), and the route error screen says the same.
// - Writes are refused in the tab at once (data/call.ts), as the server would refuse them, so a
//   send's text goes back to its message box's saved draft. The message box's upload calls still
//   go out, and the server still takes them (OLD_BUILD_ALLOWED in lib/build.ts).
// - The tab reloads itself only when that loses nothing: the tab is hidden, and nothing is in
//   flight or unsaved (a write or a chat send on its way, an upload, a waiting or refused send,
//   typed text outside a message box, an open dialog). The signed-in pages say what counts
//   (shell/new-version-host.tsx); a chat send holds the reload while it is on its way (hold
//   below). The first check runs just after the refused call has failed, so the call's own error
//   handling (a send's text going back to its box) runs first. Until the reload it checks again
//   every few seconds and whenever the tab is hidden. Message boxes save their drafts just
//   before.
// - It reloads on its own at most once for each pair of its build and the server's build (the
//   guard below), so a tab still out of date after the reload cannot loop; the bar's Reload then
//   is the person's own choice. Keying on the pair, not on the tab's build alone, keeps a wrong
//   answer while a release switches over (or a rollback) from using up the reload the tab needs
//   for the next release.
// After t3code@cba2f06 apps/web/src/lib/chunkReloadGuard.ts (own storage key, own build id).
import { useSyncExternalStore } from "react";

import { BUILD_ID } from "./build";

const GUARD_KEY = "factory:chunk-reload";

/** How often an out-of-date tab checks again whether it may reload. */
export const RECHECK_MS = 5_000;

/**
 * What the guard stores: the tab's build and the server's, when the server said it (a 409
 * stale_client carries it, lib/build.ts). A code file that failed to load names no server build.
 */
export function guardValue(server: string | null, build: string = BUILD_ID): string {
  return `${build} -> ${server ?? "unknown"}`;
}

/**
 * Whether this build already reloaded the tab on its own for this server build. True when
 * storage is blocked: without it the guard cannot stop a loop, so the tab must not reload on its
 * own.
 */
export function reloadedBefore(
  server: string | null,
  getStorage: () => Storage = () => window.sessionStorage,
  build: string = BUILD_ID,
): boolean {
  try {
    return getStorage().getItem(GUARD_KEY) === guardValue(server, build);
  } catch {
    return true;
  }
}

/**
 * Reloads the page unless this build already reloaded once for this server build. Returns
 * whether it reloads.
 */
export function reloadOnce(
  server: string | null,
  getStorage: () => Storage = () => window.sessionStorage,
  reload: () => void = () => window.location.reload(),
  build: string = BUILD_ID,
): boolean {
  try {
    const storage = getStorage();
    const value = guardValue(server, build);
    if (storage.getItem(GUARD_KEY) === value) return false;
    storage.setItem(GUARD_KEY, value);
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
  /** Never reload on its own: this build reloaded once already for this server build. */
  | "never";

export interface ReloadFacts {
  /** The person cannot see the tab (document.visibilityState is "hidden"). */
  hidden: boolean;
  /** A reload would lose something: a write, an upload, a send, typed text or an open dialog. */
  busy: boolean;
  /** This build already reloaded the tab on its own for this server build, or storage is blocked. */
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
  /** Whether the tab reloaded once for this server build (reloadedBefore). */
  reloadedBefore: (server: string | null) => boolean;
  /** Reloads once for each server build (reloadOnce). */
  reloadOnce: (server: string | null) => boolean;
  /** Reloads now, whatever the guard says: the person asked. */
  reloadNow: () => void;
  /** Calls `check` every RECHECK_MS and when the tab's visibility changes. Returns a stop. */
  watch: (check: () => void) => () => void;
  /** Runs `run` on a later task, after the current call's promise callbacks. */
  later: (run: () => void) => void;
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
  /** The server's build, from the latest refused call that said it. */
  let server: string | null = null;
  let guards: ReloadGuards = NO_GUARDS;
  /** Work on its way that a reload would lose and that no guard can see, such as a chat send. */
  let holds = 0;
  let stopWatching: (() => void) | null = null;
  const listeners = new Set<() => void>();

  const busy = (): boolean => {
    if (holds > 0) return true;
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
      reloadedBefore: env.reloadedBefore(server),
    });
    if (choice === "never") return stop();
    if (choice === "wait") return;
    guards.beforeReload();
    if (!env.reloadOnce(server)) stop();
  };

  return {
    /**
     * Marks the tab out of date, and reloads if that loses nothing. The check runs on a later
     * task, so the refused call's own error handling runs first. `serverBuild` is the build the
     * server said it runs, when it said one. Safe to call often.
     */
    note(serverBuild?: string | null): void {
      if (serverBuild) {
        // A new server build is a new pair for the guard: watch again if checking had stopped.
        if (serverBuild !== server && ready && !stopWatching) stopWatching = env.watch(check);
        server = serverBuild;
      }
      if (!ready) {
        ready = true;
        for (const listener of listeners) listener();
        stopWatching = env.watch(check);
      }
      env.later(check);
    },
    /**
     * Holds the reload while work a reload would lose is on its way, such as a chat send whose
     * text is only in memory. Call the returned function once the work is done and its result
     * is on the page.
     */
    hold(): () => void {
      holds += 1;
      let released = false;
      return () => {
        if (released) return;
        released = true;
        holds -= 1;
      };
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
  reloadedBefore: (server) => reloadedBefore(server),
  reloadOnce: (server) => reloadOnce(server),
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
  later: (run) => {
    setTimeout(run, 0);
  },
};

/** The tab's out-of-date state. */
export const newVersion = createNewVersion(browserEnv);

/** Whether the tab knows a new version is out, live. Always false on the server. */
export function useNewVersionReady(): boolean {
  return useSyncExternalStore(newVersion.subscribe, newVersion.isReady, () => false);
}
