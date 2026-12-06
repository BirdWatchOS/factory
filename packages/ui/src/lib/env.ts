// Runtime environment flags. Stands in for T3 Code's apps/web/src/env.ts, which detects
// their Electron desktop app through a preload bridge. Hatchery's web app runs in a plain
// browser tab, so there is no desktop shell and no window drag regions.
// After t3code@cba2f06 apps/web/src/env.ts

/** True inside a desktop shell. Always false in the web app. */
export const isElectron = false;
