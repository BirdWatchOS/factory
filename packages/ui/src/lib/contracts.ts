// Types the vendored files import from T3 Code's contracts package (`@t3tools/contracts`).
// The sync script points those imports here (importMap in vendor/t3code/manifest.jsonc).
// Only types live here; when packages/contracts exists, re-export ours from it instead.

/**
 * The key T3 Code's render clocks use to keep one server-clock offset per backend. Hatchery
 * has one API, so any stable string works (for example the API origin).
 */
export type EnvironmentId = string;
