// Merging two edits of one task description (D153): when a save is refused because someone saved
// meanwhile, the editor merges, by lines, the text its draft started from, their text and the
// draft. Changes that do not overlap (Maya ticked a box while Toan typed a paragraph) merge with
// no dialog; only changes to the same lines need the Compare view. Words added and removed show
// in Compare and in History.
import { diffWords } from "diff";
import { diff3Merge } from "node-diff3";

export type MergeResult = { ok: true; text: string } | { ok: false };

function startsWith(list: readonly string[], head: readonly string[]): boolean {
  return head.length <= list.length && head.every((line, i) => list[i] === line);
}

function endsWith(list: readonly string[], tail: readonly string[]): boolean {
  const from = list.length - tail.length;
  return from >= 0 && tail.every((line, i) => list[from + i] === line);
}

function same(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((line, i) => line === b[i]);
}

/**
 * Settles a region both sides changed when one side only added lines before or after the original
 * ones and the other changed them: line merges call that a conflict because the changes touch.
 */
function settle(base: string[], mine: string[], theirs: string[]): string[] | null {
  if (same(mine, theirs)) return mine;
  if (same(mine, base)) return theirs;
  if (same(theirs, base)) return mine;
  for (const [grew, changed] of [
    [mine, theirs],
    [theirs, mine],
  ] as const) {
    if (startsWith(grew, base)) return [...changed, ...grew.slice(base.length)];
    if (endsWith(grew, base)) return [...grew.slice(0, grew.length - base.length), ...changed];
  }
  return null;
}

/** Merges `mine` and `theirs`, both edits of `base`; ok: false when they change the same lines. */
export function mergeDescriptions(base: string, theirs: string, mine: string): MergeResult {
  if (mine === theirs || theirs === base) return { ok: true, text: mine };
  if (mine === base) return { ok: true, text: theirs };
  const regions = diff3Merge(mine.split("\n"), base.split("\n"), theirs.split("\n"));
  const out: string[] = [];
  for (const region of regions) {
    if (region.ok) {
      out.push(...region.ok);
      continue;
    }
    const settled = settle(region.conflict.o, region.conflict.a, region.conflict.b);
    if (!settled) return { ok: false };
    out.push(...settled);
  }
  return { ok: true, text: out.join("\n") };
}

export interface WordChange {
  text: string;
  kind: "same" | "added" | "removed";
}

/** The words `after` adds to and removes from `before`, in order. */
export function wordChanges(before: string, after: string): WordChange[] {
  return diffWords(before, after).map((part) => ({
    text: part.value,
    kind: part.added ? "added" : part.removed ? "removed" : "same",
  }));
}
