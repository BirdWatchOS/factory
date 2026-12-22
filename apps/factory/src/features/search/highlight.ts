// Splits text into plain and matched parts for <mark>, by the words of a search query.

export interface TextPart {
  /** Where the part starts in the text; a stable key. */
  start: number;
  text: string;
  match: boolean;
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** Splits a term into words as the server does: at spaces, ASCII punctuation and controls. */
const SPLIT = /[\s\p{Cc}!-/:-@[-`{-~]+/u;
/** A term: an optional "-", then a "phrase" (to the next quote or the end) or a bare word. */
const TERM = /(-?)(?:"([^"]*)"?|([^\s"]+))/g;

/**
 * The words a search matches, in its language (lib/search.ts on the server): excluded terms
 * (-word, -"phrase") are left out, phrase words are kept, and quotes, stars, # and @ go. Words of
 * 2 or more characters, longest first, so "deploy" wins over "de".
 */
export function queryWords(query: string): string[] {
  const words: string[] = [];
  for (const [, minus, phrase, bare] of query.toLowerCase().matchAll(TERM)) {
    const term = phrase ?? bare ?? "";
    if (minus && term !== "") continue;
    words.push(...term.split(SPLIT).filter((word) => word.length >= 2));
  }
  return [...new Set(words)].toSorted((a, b) => b.length - a.length);
}

export function highlightParts(text: string, query: string): TextPart[] {
  const words = queryWords(query);
  if (words.length === 0 || text.length === 0) return [{ start: 0, text, match: false }];
  const pattern = new RegExp(words.map(escapeRegExp).join("|"), "gi");
  const parts: TextPart[] = [];
  let last = 0;
  for (const found of text.matchAll(pattern)) {
    const at = found.index;
    if (at > last) parts.push({ start: last, text: text.slice(last, at), match: false });
    parts.push({ start: at, text: found[0], match: true });
    last = at + found[0].length;
  }
  if (last < text.length) parts.push({ start: last, text: text.slice(last), match: false });
  return parts;
}
