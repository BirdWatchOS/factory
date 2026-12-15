// Plain text and titles from a message's Markdown. Shared by views (lib/board.ts), reads and
// search, so it imports nothing from them.
import type { Nodes } from "mdast";
import { fromMarkdown } from "mdast-util-from-markdown";

/** "user:toan+claude" -> "claude"; "user:toan" -> "toan"; "service:ci" -> "ci". */
function shortName(actor: string): string {
  const [principal, profile] = actor.split("+", 2) as [string, string | undefined];
  return (
    profile ?? (principal.includes(":") ? principal.slice(principal.indexOf(":") + 1) : principal)
  );
}

/** Longest text plainText parses: a message's limit. Longer input is cut first. */
const PLAIN_INPUT = 10_000;
/** A title comes from the start of a message, so only this much is parsed for one. */
const TITLE_INPUT = 2_000;

const BLOCKS = new Set(["root", "blockquote", "list", "listItem", "table", "tableRow"]);

/** The text of a Markdown tree: words only, blocks on their own lines. */
function treeText(node: Nodes, stripTaskMarkers: boolean): string {
  switch (node.type) {
    case "text":
      // Without the GFM extension, ~~strike~~ arrives as text.
      return node.value.replace(/~~(?=\S)([^~]*?\S)~~/g, "$1");
    case "inlineCode":
    case "code":
    case "html":
      return node.value;
    case "image":
    case "imageReference":
      return node.alt ?? "";
    case "break":
      return "\n";
    case "definition":
    case "thematicBreak":
      return "";
  }
  if (!("children" in node)) return "";
  const parts = (node.children as Nodes[]).map((child) => treeText(child, stripTaskMarkers));
  if (stripTaskMarkers && node.type === "listItem" && node.children[0]?.type === "paragraph") {
    parts[0] = parts[0]?.replace(/^\[[ xX]\]\s+/, "") ?? "";
  }
  return BLOCKS.has(node.type) ? parts.filter((p) => p.length > 0).join("\n") : parts.join("");
}

/**
 * A message as plain text: Markdown marks, links, list and quote markers and escaping
 * backslashes are gone, and mention tokens read as names: "@[user:toan]" -> "@toan".
 */
export function plainText(text: string, limit = PLAIN_INPUT, stripTaskMarkers = false): string {
  const plain = treeText(fromMarkdown(text.slice(0, limit)), stripTaskMarkers);
  return plain.replace(/@\[([^\]\s]{1,120})\]/g, (_m, actor: string) => `@${shortName(actor)}`);
}

/**
 * A message's title: its first non-empty line as plain text, at most 120 characters. Tabs and
 * other control characters become spaces, so a derived title always passes check.title.
 */
export function titleOf(text: string): string {
  const line =
    plainText(text, TITLE_INPUT)
      .split("\n")
      .find((l) => l.trim().length > 0)
      ?.replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]+/g, " ")
      .trim() ?? "";
  return line.length > 120 ? `${line.slice(0, 119)}…` : line;
}
