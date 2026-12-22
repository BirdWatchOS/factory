// Merging two edits of one task description (D153): when a save is refused because someone saved
// meanwhile, the editor merges, by lines, the text its draft started from, their text and the
// draft. Changes that do not overlap (Maya ticked a box while Toan typed a paragraph) merge with
// no dialog; only changes to the same lines need the Compare view. Words added and removed show
// in Compare; History marks the blocks (and list items) a version added and the ones it removed.
import { diffArrays, diffWords } from "diff";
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

/** A run of a text's blocks: changed when the other text does not have them. */
export interface BlockRun {
  text: string;
  changed: boolean;
}

// A list item's first line: its indent and its marker ("-", "*", "+", "1." or "1)").
const LIST_ITEM = /^( {0,3})([-*+]|\d{1,9}[.)])(?:[ \t]|$)/;

/** The marker's kind: the bullet itself, or an ordered list's delimiter. */
function markerKind(marker: string): string {
  return /^\d/.test(marker) ? marker.slice(-1) : marker;
}

/**
 * A list block cut into its items, so History marks only the items that changed (each item
 * still draws as a list item, and an ordered one keeps its number). Any other block stays whole.
 * Joined, the pieces are the block.
 */
function listItems(block: string): string[] {
  const lines = block.split(/(?<=\n)/);
  const first = LIST_ITEM.exec(lines[0] ?? "");
  if (!first) return [block];
  const [, indent, marker = ""] = first;
  const items: string[] = [];
  for (const line of lines) {
    const item = LIST_ITEM.exec(line);
    const starts =
      item !== null && item[1] === indent && markerKind(item[2] ?? "") === markerKind(marker);
    if (starts || items.length === 0) items.push(line);
    else items[items.length - 1] += line;
  }
  return items;
}

/** The blocks History compares: list items one by one, and blank lines kept with a block. */
function historyBlocks(text: string, split: (text: string) => string[]): string[] {
  const blocks: string[] = [];
  let blank = "";
  for (const block of split(text).flatMap(listItems)) {
    // Blank lines alone (leading ones, say) go with the next block, so they never show as a
    // marked block of their own.
    if (block.trim() === "") blank += block;
    else {
      blocks.push(blank + block);
      blank = "";
    }
  }
  if (blank) {
    if (blocks.length > 0) blocks[blocks.length - 1] += blank;
    else blocks.push(blank);
  }
  return blocks;
}

/**
 * `text` cut into blocks by `split` (Markdown's top-level blocks, and a list's items), in runs of
 * the blocks `other` also has and the ones it does not (blocks compare without their blank lines
 * around them). Joined, the runs are `text`. History draws "This version" with the blocks it added
 * marked (other: the version before) and "Before" with the blocks this version removed or changed
 * marked.
 */
export function blockRuns(
  text: string,
  other: string,
  split: (text: string) => string[],
): BlockRun[] {
  const mine = historyBlocks(text, split);
  const parts = diffArrays(historyBlocks(other, split), mine, {
    comparator: (left, right) => left.trim() === right.trim(),
  });
  const runs: BlockRun[] = [];
  let at = 0;
  for (const part of parts) {
    if (part.removed) continue;
    const blocks = mine.slice(at, at + part.count);
    at += part.count;
    const changed = Boolean(part.added) && blocks.some((block) => block.trim() !== "");
    const last = runs.at(-1);
    if (last && last.changed === changed) last.text += blocks.join("");
    else runs.push({ text: blocks.join(""), changed });
  }
  return runs;
}
