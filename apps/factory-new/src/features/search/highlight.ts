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

/** Words of 2 or more characters, longest first, so "deploy" wins over "de". */
export function queryWords(query: string): string[] {
  const words = query
    .toLowerCase()
    .split(/\s+/)
    .map((word) => word.replace(/^[#@]/, ""))
    .filter((word) => word.length >= 2);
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
