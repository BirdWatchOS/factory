// Code files that fail to load after a deploy. A deploy replaces the hashed code files, so a tab
// still running the old build fails to load the next route's chunk. The tab is then out of date:
// it reloads when that loses nothing, at most once per build, and shows the new version bar until
// then (lib/new-version.ts).

import { newVersion } from "./new-version";

// Browsers cache a failed dynamic import per document, so only a reload can retry it.
const CHUNK_LOAD_ERROR_PREFIXES = [
  "Failed to load chunk", // Next.js (Turbopack)
  "Loading chunk", // Next.js (webpack)
  "Failed to fetch dynamically imported module", // Chromium
  "error loading dynamically imported module", // Firefox
  "Importing a module script failed", // Safari
];

/** Whether an error is a failed load of a code file (a chunk). */
export function isChunkLoadError(error: unknown): boolean {
  const message = error instanceof Error ? error.message : undefined;
  return (
    message !== undefined && CHUNK_LOAD_ERROR_PREFIXES.some((prefix) => message.startsWith(prefix))
  );
}

let registered = false;

/**
 * Marks the tab out of date when loading code fails outside a page's own error screen, such as a
 * dialog's code loaded on first open. Call once in the browser; later calls do nothing.
 */
export function handleChunkLoadErrors(): void {
  if (registered || typeof window === "undefined") return;
  registered = true;
  window.addEventListener("unhandledrejection", (event) => {
    if (!isChunkLoadError(event.reason)) return;
    newVersion.note();
    event.preventDefault();
  });
}

/**
 * Loads a code file the page can do without for a while (a lazy component). Offline, a failed
 * load waits and is tried again once the browser is back online: the promise stays pending, so
 * the lazy component keeps showing its Suspense fallback instead of an error. Online, a failure
 * rejects as before, for the page's error screen.
 */
export function loadWhenOnline<T>(load: () => Promise<T>): Promise<T> {
  return load().catch((error: unknown) => {
    if (typeof window === "undefined" || navigator.onLine) throw error;
    return new Promise<T>((resolve, reject) => {
      window.addEventListener("online", () => loadWhenOnline(load).then(resolve, reject), {
        once: true,
      });
    });
  });
}
