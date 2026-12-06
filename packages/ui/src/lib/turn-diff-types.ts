// The changed-file shape the vendored diff helpers read. Stands in for T3 Code's
// apps/web/src/types.ts, which re-exports app state from their client runtime and contracts.
// When packages/contracts exists, take this type from there instead.
// After t3code@cba2f06 packages/client-runtime/src/state/threadCheckpoints.ts

/** One file a turn changed, as listed in the turn's diff summary. */
export interface TurnDiffFileChange {
  /** Path relative to the workspace root, with "/" separators. */
  readonly path: string;
  /** Git change kind, for example "added", "modified", "deleted" or "renamed". */
  readonly kind: string;
  readonly additions: number;
  readonly deletions: number;
}
