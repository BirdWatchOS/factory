import type { Nodes } from "mdast";
import { fromMarkdown } from "mdast-util-from-markdown";
import { gfmFromMarkdown } from "mdast-util-gfm";
import { gfm } from "micromark-extension-gfm";

type TaskCounts = { done: number; total: number };

function isTaskList(node: Nodes): boolean {
  return (
    node.type === "list" &&
    node.children.length > 0 &&
    node.children.every((item) => typeof item.checked === "boolean")
  );
}

function blockText(nodes: readonly Nodes[], tasks: TaskCounts | null): string {
  let text = "";
  for (const node of nodes) {
    const next = nodeText(node, tasks);
    if (!next) continue;
    text =
      tasks && isTaskList(node) && text
        ? `${text.trimEnd().replace(/:$/, "")} · ${next}`
        : joinBlocks(text, next);
  }
  return text;
}

/** Blocks that read as separate sentences get a period, so "the draft is gone" + "Repro rate" don't run together. */
function joinBlocks(text: string, next: string): string {
  if (!text) return next;
  const head = text.trimEnd();
  return /[\p{L}\p{N})\]"'`]$/u.test(head) ? `${head}. ${next}` : `${head} ${next}`;
}

function nodeText(node: Nodes, summary: TaskCounts | null): string {
  switch (node.type) {
    case "text":
    case "inlineCode":
      return node.value;
    case "code":
      return node.value.split(/\r?\n/)[0] ?? "";
    case "image":
    case "imageReference":
      return node.alt ?? "";
    case "break":
      return " ";
    case "table": {
      const rows = Math.max(0, node.children.length - 1);
      const header = (node.children[0]?.children ?? [])
        .map((cell) => nodeText(cell, null).trim())
        .filter(Boolean)
        .join(", ");
      const count = `${rows} ${rows === 1 ? "row" : "rows"}`;
      return header ? `Table: ${header} · ${count}` : `Table · ${count}`;
    }
    case "list": {
      const tasks = node.children.filter((item) => typeof item.checked === "boolean");
      const done = tasks.filter((item) => item.checked).length;
      if (summary && isTaskList(node)) {
        summary.done += done;
        summary.total += tasks.length;
        return `${done} of ${tasks.length} done`;
      }
      const items = node.children.map((item) => nodeText(item, null));
      if (tasks.length > 0) {
        items.push(`${done} of ${tasks.length} done`);
      }
      return items.join(" · ");
    }
    case "listItem":
      return `${typeof node.checked === "boolean" ? (node.checked ? "☑ " : "☐ ") : ""}${blockText(node.children, summary)}`;
    case "root":
    case "blockquote":
      return blockText(node.children, summary);
    case "definition":
    case "footnoteDefinition":
    case "html":
    case "thematicBreak":
      return "";
    default:
      return "children" in node
        ? node.children.map((child) => nodeText(child, summary)).join("")
        : "";
  }
}

/** Plain, structured excerpts with stored mention tokens preserved for the chip renderer. */
export function previewSummary(markdown: string): { text: string; tasks: TaskCounts | null } {
  // A mention can otherwise become a reference link or lose Markdown escapes in its actor ID.
  let prefix = "\uE000";
  while (markdown.includes(prefix)) prefix += "\uE000";
  const mentions: string[] = [];
  const protectedText = markdown.replace(/@\[([^\]\s]+)\]/g, (mention) => {
    const index = mentions.push(mention) - 1;
    return `${prefix}${index}\uE001`;
  });
  const tree = fromMarkdown(protectedText, {
    extensions: [gfm()],
    mdastExtensions: [gfmFromMarkdown()],
  });
  const tasks = { done: 0, total: 0 };
  let result = nodeText(tree, tasks).replace(/\s+/g, " ").trim();
  for (const [index, mention] of mentions.entries()) {
    result = result.replaceAll(`${prefix}${index}\uE001`, () => mention);
  }
  return { text: result, tasks: tasks.total > 0 ? tasks : null };
}

export function previewText(markdown: string): string {
  return previewSummary(markdown).text;
}
