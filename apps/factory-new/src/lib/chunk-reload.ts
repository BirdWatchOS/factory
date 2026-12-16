// Recover open tabs after a deploy. A deploy replaces the hashed code files, so a tab still running
// the old build fails to load the next route's chunk. One reload picks up the new build; the
// guard is keyed by build, so a chunk that fails on every visit cannot cause a reload loop.
// After t3code@cba2f06 apps/web/src/lib/chunkReloadGuard.ts (own storage key, own build id).

const GUARD_KEY = "factory:chunk-reload";

// Names the build (next.config.ts), so it changes with every deploy.
const BUILD_ID = process.env.NEXT_PUBLIC_BUILD_ID ?? "local";

/** Reloads the page unless this build already reloaded once. Returns whether it reloads. */
export function reloadOnceForChunkLoadError(
  getStorage: () => Storage = () => window.sessionStorage,
  reload: () => void = () => window.location.reload(),
  build: string = BUILD_ID,
): boolean {
  let alreadyReloaded: boolean;
  try {
    const storage = getStorage();
    alreadyReloaded = storage.getItem(GUARD_KEY) === build;
    if (!alreadyReloaded) storage.setItem(GUARD_KEY, build);
  } catch {
    // Without storage the guard cannot stop a loop, so do not reload.
    return false;
  }
  if (alreadyReloaded) return false;
  reload();
  return true;
}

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
 * Reloads once when loading code fails outside a page's own error screen, such as a dialog's
 * code loaded on first open. Call once in the browser; later calls do nothing.
 */
export function handleChunkLoadErrors(): void {
  if (registered || typeof window === "undefined") return;
  registered = true;
  window.addEventListener("unhandledrejection", (event) => {
    if (isChunkLoadError(event.reason) && reloadOnceForChunkLoadError()) event.preventDefault();
  });
}
