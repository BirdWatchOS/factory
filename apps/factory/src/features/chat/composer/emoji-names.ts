// Emoji names for `:` completion and ":name:" shortcuts, loaded the first time someone types `:`
// so the names stay out of the first page load. Names follow the server's emoji rules
// (packages/backend/convex/lib/emoji.ts): CLDR short names like thumbs_up, plus a few aliases.
import { matchSorter, rankings } from "match-sorter";
import { useEffect, useSyncExternalStore } from "react";

export interface EmojiItem {
  /** The stored short name, "thumbs_up". */
  id: string;
  glyph: string;
  /** "thumbs up", so word starts match. */
  label: string;
  /** Other names people type for it, like "+1". */
  aliases: string[];
}

export interface EmojiIndex {
  items: EmojiItem[];
  /** The emoji for a typed name ("thumbs_up", "+1", "thumbs_up_tone3"), or null. */
  glyphFor: (name: string) => string | null;
}

interface EmojiEntry {
  name: string;
  slug: string;
}

/** Listed first, so a short query finds the usual one before the rest of its family. */
const COMMON = [
  "thumbs_up",
  "red_heart",
  "face_with_tears_of_joy",
  "eyes",
  "party_popper",
  "check_mark_button",
  "fire",
  "rocket",
  "folded_hands",
  "thinking_face",
  "raising_hands",
  "clapping_hands",
  "grinning_face_with_smiling_eyes",
  "waving_hand",
  "thumbs_down",
  "cross_mark",
  "warning",
  "hundred_points",
];

let index: EmojiIndex | null = null;
let loading: Promise<EmojiIndex> | null = null;
const listeners = new Set<() => void>();

async function build(): Promise<EmojiIndex> {
  const [data, emoji] = await Promise.all([
    import("unicode-emoji-json/data-by-emoji.json"),
    import("@birdwatch/factory-backend/convex/lib/emoji"),
  ]);
  const entries = Object.entries(data.default as Record<string, EmojiEntry>);
  const aliasesOf = new Map<string, string[]>();
  for (const [alias, name] of Object.entries(emoji.ALIASES)) {
    aliasesOf.set(name, [...(aliasesOf.get(name) ?? []), alias]);
  }
  const seen = new Set<string>();
  const items: EmojiItem[] = [];
  for (const [glyph, entry] of entries) {
    if (seen.has(entry.slug)) continue;
    seen.add(entry.slug);
    items.push({
      id: entry.slug,
      glyph,
      label: entry.name,
      aliases: aliasesOf.get(entry.slug) ?? [],
    });
  }
  const rank = (item: EmojiItem) => {
    const at = COMMON.indexOf(item.id);
    return at === -1 ? COMMON.length : at;
  };
  items.sort((a, b) => rank(a) - rank(b));
  return {
    items,
    glyphFor: (name) => {
      const stored = emoji.emojiName(`:${name}:`);
      return stored ? emoji.emojiGlyph(stored) : null;
    },
  };
}

/** Starts loading the names (once) and resolves with them. */
export function loadEmojiIndex(): Promise<EmojiIndex> {
  loading ??= build().then((built) => {
    index = built;
    for (const listener of listeners) listener();
    return built;
  });
  return loading;
}

/** The names if they have loaded, else null (and loading starts). */
export function emojiIndexNow(): EmojiIndex | null {
  if (!index) void loadEmojiIndex();
  return index;
}

const subscribe = (onChange: () => void) => {
  listeners.add(onChange);
  return () => {
    listeners.delete(onChange);
  };
};
const getIndex = () => index;
const getNoIndex = () => null;

/** The names once loaded; loading starts on first use. */
export function useEmojiIndex(): EmojiIndex | null {
  useEffect(() => {
    void loadEmojiIndex();
  }, []);
  return useSyncExternalStore(subscribe, getIndex, getNoIndex);
}

/** The best matches for a typed name, the usual emoji first among equals. */
export function searchEmoji(emojiIndex: EmojiIndex, query: string, limit = 8): EmojiItem[] {
  return matchSorter(emojiIndex.items, query, {
    keys: ["id", "label", "aliases"],
    threshold: rankings.CONTAINS,
    baseSort: (a, b) => a.index - b.index,
  }).slice(0, limit);
}
