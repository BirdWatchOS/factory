// Markdown out of the composer. @tiptap/markdown backslash-escapes every _ * [ ] ~ ` and \ and turns
// & < > into HTML entities, so "snake_case & co" would be stored as "snake\_case &amp; co" and show up that
// way in titles, activity and agent reads. These helpers escape only what would change how the
// text parses, and tidy the empty paragraphs the serializer writes as "&nbsp;".
import type { MarkdownManager } from "@tiptap/markdown";

/** The longest message the server takes (LIMITS.text in the backend). */
export const MAX_TEXT = 10_000;

const ASCII_PUNCTUATION = /[!-/:-@[-`{-~]/;
const WORD = /[\p{L}\p{N}]/u;
const SPACE = /\s/;
const ENTITY = /^&(?:#\d{1,7}|#[xX][0-9a-fA-F]{1,6}|[A-Za-z][A-Za-z0-9]{1,31});/;

const isSpace = (ch: string) => ch !== "" && SPACE.test(ch);
const isWord = (ch: string) => ch !== "" && WORD.test(ch);

/**
 * Where a text node would start a block if it began a line ("# x", "- x", "1. x", "---"): the
 * index to put a backslash before, or -1. Up to three spaces of indent still count.
 */
function blockLeadIndex(text: string): number {
  const indent = /^ {0,3}/.exec(text)?.[0].length ?? 0;
  const rest = text.slice(indent);
  if (/^#{1,6}(?:\s|$)/.test(rest)) return indent;
  if (/^[-+](?:\s|$)/.test(rest)) return indent;
  if (/^(?:=+|-+)\s*$/.test(rest)) return indent;
  const ordered = /^\d{1,9}(?=[.)](?:\s|$))/.exec(rest);
  if (ordered) return indent + ordered[0].length;
  return -1;
}

function needsEscape(text: string, i: number, tildes: number): boolean {
  const ch = text[i]!;
  const prev = i > 0 ? text[i - 1]! : "";
  const next = i + 1 < text.length ? text[i + 1]! : "";
  switch (ch) {
    case "\\":
      // A backslash only escapes punctuation. At the end it could meet a delimiter of the next node.
      return next === "" || ASCII_PUNCTUATION.test(next);
    case "`":
      return true;
    case "*":
      // "2 * 3" stays; anything that could open or close emphasis is escaped.
      return !(isSpace(prev) && isSpace(next));
    case "_":
      // Inside a word (snake_case) or between spaces an underscore never makes emphasis.
      return !((isWord(prev) && isWord(next)) || (isSpace(prev) && isSpace(next)));
    case "~":
      // One tilde before a path, a number or a space ("~/repo", "~5") cannot strike text.
      return !(tildes === 1 && (next === "/" || /\d/.test(next) || isSpace(next)));
    case "[": {
      if (next === "^") return true;
      if (i === 0 && (/^\[[ xX]\](?:\s|$)/.test(text) || /^\[[^\]]*\]:/.test(text))) return true;
      // Links and full references: "[text](url)" and "[text][ref]".
      for (let j = text.indexOf("]", i + 1); j !== -1; j = text.indexOf("]", j + 1)) {
        const after = text[j + 1];
        if (after === "(" || after === "[") return true;
      }
      return false;
    }
    case "&":
      return ENTITY.test(text.slice(i));
    case "<":
      return /[A-Za-z/!?]/.test(next);
    case ">":
      return i === 0;
    default:
      return false;
  }
}

/** A bare link as GFM finds it; trailing punctuation is not part of it. */
const BARE_URL = /\b(?:https?:\/\/|mailto:|www\.)[^\s<>]+/gi;
const URL_TRAILER = /[.,:;!?*_~'")\]]+$/;

/** Character ranges of bare links: GFM reads them whole, and a backslash inside would break them. */
function urlRanges(text: string): Array<[number, number]> {
  const ranges: Array<[number, number]> = [];
  for (const match of text.matchAll(BARE_URL)) {
    const url = match[0].replace(URL_TRAILER, "");
    if (url.length > 0) ranges.push([match.index, match.index + url.length]);
  }
  return ranges;
}

/** Escapes one text node so it reads back as the same text, and no more than that. */
export function escapeMarkdownText(text: string): string {
  if (text === "") return text;
  const lead = blockLeadIndex(text);
  const tildes = text.split("~").length - 1;
  const urls = urlRanges(text);
  let out = "";
  for (let i = 0; i < text.length; i++) {
    const inUrl = urls.some(([from, to]) => i >= from && i < to);
    if (i === lead || (!inUrl && needsEscape(text, i, tildes))) out += "\\";
    out += text[i];
  }
  return out;
}

/** Undoes @tiptap/markdown's entity encoding (& first, then < and >), in reverse order. */
function decodeBasicEntities(text: string): string {
  return text.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&");
}

/**
 * Makes a manager escape text with escapeMarkdownText. MarkdownManager.encodeTextForMarkdown skips
 * code, then calls escapeMarkdownSyntax(encodeHtmlEntities(text)); we replace the second step.
 */
export function applyTidyEscaping(manager: MarkdownManager): void {
  const target = manager as unknown as { escapeMarkdownSyntax: (text: string) => string };
  target.escapeMarkdownSyntax = (encoded) => escapeMarkdownText(decodeBasicEntities(encoded));
}

/** "[https://x.dev](https://x.dev)", a pasted link whose text is its address. */
const SELF_LINK = /\[((?:https?:\/\/|mailto:)[^\]\s]+)\]\(\1\)/g;

/** Two or more spaces at the end of a line: a line break when another line follows. */
const BREAK_SPACES = / {2,}$/;

/**
 * The serializer's output, ready to store: no "&nbsp;" lines for extra empty paragraphs, at most
 * one blank line in a row, no blank lines at either end, no line-break spaces at the end of a
 * paragraph (two line breaks in a row end up there), and a link whose text is its address
 * written as the bare address (GFM still links it). Fenced code is left alone.
 */
export function tidyMarkdown(markdown: string): string {
  const lines = markdown.replace(/\r\n?/g, "\n").split("\n");
  const out: string[] = [];
  /** Lines of fenced code, which keep their spaces. */
  const code = new Set<number>();
  let fence: string | null = null;
  for (const line of lines) {
    const marker = /^ {0,3}(`{3,}|~{3,})/.exec(line)?.[1];
    if (fence) {
      code.add(out.length);
      out.push(line);
      if (marker && marker[0] === fence[0] && marker.length >= fence.length) fence = null;
      continue;
    }
    if (marker) {
      fence = marker;
      code.add(out.length);
      out.push(line);
      continue;
    }
    const blank = /^\s*(?:&nbsp;|\u00a0)?\s*$/.test(line);
    if (blank && (out.length === 0 || out[out.length - 1] === "")) continue;
    out.push(blank ? "" : line.replace(SELF_LINK, "$1"));
  }
  while (out.length > 0 && out[out.length - 1] === "") out.pop();
  for (let i = 0; i < out.length; i++) {
    const line = out[i]!;
    const endsParagraph = i + 1 === out.length || out[i + 1] === "";
    // An indented code block keeps its spaces too.
    if (endsParagraph && !code.has(i) && !/^(?: {4}|\t)/.test(line)) {
      out[i] = line.replace(BREAK_SPACES, "");
    }
  }
  return out.join("\n").trimEnd();
}

/**
 * A GFM table's delimiter row ("| --- | :-: |"), an image, or a checklist item ("- [x] done"):
 * things the composer cannot hold.
 */
const TABLE_ROW = /^\s*\|?\s*:?-+:?\s*(?:\|\s*:?-+:?\s*)+\|?\s*$/m;
const IMAGE = /!\[[^\]]*\]\([^)]*\)/;
const TASK_ITEM = /^\s*(?:[-*+]|\d{1,9}[.)]) \[[ xX]\](?:\s|$)/m;

/** What editing this text in the composer would lose, in words: "a table", "checkboxes". */
export function unsupportedMarkdown(text: string): string[] {
  const parts: string[] = [];
  if (TABLE_ROW.test(text)) parts.push("a table");
  if (IMAGE.test(text)) parts.push("a picture");
  if (TASK_ITEM.test(text)) parts.push("checkboxes");
  return parts;
}

/** Whether editing this text in the composer would drop part of it (tables, images, checklists). */
export function hasUnsupportedMarkdown(text: string): boolean {
  return unsupportedMarkdown(text).length > 0;
}

const MARKDOWN_HINT =
  /(?:^|\n) {0,3}(?:[-*+] |\d{1,9}[.)] |#{1,6} |> ?|```|~~~)|\*\*[^*\n]+\*\*|__[^_\n]+__|~~[^~\n]+~~|`[^`\n]+`|\[[^\]\n]+\]\([^)\s]+\)|@\[[^\]\s]{1,120}\]/;

/** Whether pasted plain text reads as Markdown worth turning into formatting and chips. */
export function looksLikeMarkdown(text: string): boolean {
  return MARKDOWN_HINT.test(text) && !hasUnsupportedMarkdown(text);
}
