// Topic cards as pure data, shared by cards and announcements.
import { isPendingId, rowKey } from "~/data/optimistic";
import type { TopicThread, Linked } from "~/data/queries";
import { MarkdownManager } from "@tiptap/markdown";

import { groupAttachments } from "~/features/files/attachments";
import type { FileView } from "~/features/files/file-urls";
import { titleOf } from "~/lib/board";
import { formatAgo } from "~/lib/time";

import { messageNumber } from "./timeline-model";

export function mergeTimelinePages(pages: TopicThread[][]): TopicThread[] {
  const byKey = new Map<string, TopicThread>();
  for (const thread of pages.flat()) {
    const key = rowKey(thread.root);
    const previous = byKey.get(key);
    if (!previous || (isPendingId(previous.root.id) && !isPendingId(thread.root.id)))
      byKey.set(key, thread);
  }
  return [...byKey.values()]
    .filter((thread) => !thread.root.deleted || thread.replies > 0)
    .sort((a, b) => {
      const na = messageNumber(a.root),
        nb = messageNumber(b.root);
      if (na !== null && nb !== null) return na - nb;
      if (na !== null) return -1;
      if (nb !== null) return 1;
      return a.root.createdAt - b.root.createdAt;
    });
}

/**
 * The card's title: the thread's title, else its text's first line, else its first file's name
 * (as the server titles a root with only files), else its number.
 */
export function topicTitle(thread: TopicThread): string {
  const firstFile = thread.root.attachments?.[0]?.name.trim();
  return thread.title || titleOf(thread.root.text) || firstFile || `#${thread.root.id}`;
}

type Lexer = MarkdownManager["instance"]["Lexer"];
type Token = ReturnType<Lexer["lex"]>[number];
let previewLexer: Lexer | undefined;

export type TopicPreview = {
  markdown: string;
  table: { rows: number } | null;
  rich: boolean;
  cut: boolean;
};

/** Remove image tokens without flattening the surrounding inline Markdown. */
function withoutImages(token: Token): string {
  if (token.type === "image") return "";
  if (!("tokens" in token) || !token.tokens) return token.raw;
  let offset = 0;
  let result = "";
  for (const child of token.tokens) {
    const at = token.raw.indexOf(child.raw, offset);
    if (at < 0) continue;
    result += token.raw.slice(offset, at) + withoutImages(child);
    offset = at + child.raw.length;
  }
  return result + token.raw.slice(offset);
}

function codeLine(line: string): string {
  const longest = Math.max(0, ...[...line.matchAll(/`+/g)].map((match) => match[0].length));
  const fence = "`".repeat(longest + 1);
  const padding = line.startsWith("`") || line.endsWith("`") ? " " : "";
  return `${fence}${padding}${line}${padding}${fence}`;
}

/**
 * A line that only opens or closes a code fence, as text: "```ts" typed after Shift+Enter stays in
 * its paragraph (or list item), and the composer stores it escaped ("\\`\\`\\`ts"). Its info
 * string may hold spaces ("```ts title"), not backticks. A trailing hard break (two spaces or a
 * backslash) may follow.
 */
const FENCE_LINE = /^ {0,3}(?:(?:\\?`){3,}|(?:\\?~){3,})(?: *[^`\s][^`]*)?(?: *|\\)$/;
const HARD_BREAK = /(?: {2,}|\\)$/;

/** The text of a typed line, without the Markdown escapes the composer added ("\\*" is "*"). */
function unescaped(line: string): string {
  return line.replace(HARD_BREAK, "").replace(/\\([!-/:-@[-`{-~])/g, "$1");
}

/** A paragraph's lines, with the code typed between fence lines shown the way a code block is. */
interface TypedCode {
  lines: string[];
  /** It showed code. */
  code: boolean;
  /** It left code lines out. */
  cut: boolean;
}

/**
 * A paragraph's lines with the code typed between fence lines as text shown as a real code block
 * is: its first line as code, then " …" when it has more. The fence lines go, and the words
 * around them stay, so code looks the same on every card. A hard break that ended the last kept
 * line goes with them.
 */
function withTypedCode(lines: readonly string[]): TypedCode {
  const kept: string[] = [];
  const chips = new Set<number>();
  let code: string[] | null = null;
  let cut = false;
  const close = (body: readonly string[]) => {
    const text = body.map(unescaped).filter((line) => line.trim());
    if (text.length > 1) cut = true;
    if (!text[0]) return;
    chips.add(kept.length);
    kept.push(codeLine(text[0].trim()) + (text.length > 1 ? " …" : ""));
  };
  for (const line of lines) {
    if (FENCE_LINE.test(line)) {
      if (code === null) code = [];
      else {
        close(code);
        code = null;
      }
    } else if (code !== null) code.push(line);
    else kept.push(line);
  }
  // A fence left open runs to the end of the paragraph, as a real one runs to the end of the post.
  if (code !== null) close(code);
  if (kept.length === lines.length && chips.size === 0)
    return { lines: [...lines], code: false, cut };
  const last = kept.length - 1;
  // Code starts and ends its own line, as a block does.
  const shown = kept.map((line, index) =>
    index === last ? line.replace(HARD_BREAK, "") : chips.has(index) ? `${line}  ` : line,
  );
  return { lines: shown, code: chips.size > 0, cut };
}

function normalizedTitle(text: string): string {
  return text
    .replace(/\p{Extended_Pictographic}|\p{Emoji_Modifier}|\u200d|\ufe0f|\p{P}/gu, "")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
}

function sameTitle(line: string, title: string): boolean {
  const want = normalizedTitle(title);
  return want !== "" && normalizedTitle(line) === want;
}

/** A bounded, structural preview. The package lexer owns all Markdown parsing. */
export function previewMarkdown(text: string, title: string): TopicPreview {
  const tokens = (previewLexer ??= new MarkdownManager().instance.Lexer).lex(text);
  const blocks: string[] = [];
  let table: TopicPreview["table"] = null;
  let rich = false;
  let cut = false;
  function blockOf(token: Token, skipTitle: boolean): string {
    let block = "";
    switch (token.type) {
      case "paragraph": {
        const raw = withoutImages(token).trim();
        const [head = "", ...rest] = raw.split("\n");
        const lines = skipTitle && sameTitle(titleOf(head), title) ? rest : [head, ...rest];
        const typed = withTypedCode(lines);
        if (typed.code) rich = true;
        if (typed.cut) cut = true;
        block = typed.lines.join("\n").trim();
        break;
      }
      case "heading": {
        const heading = token as Extract<Token, { type: "heading" }>;
        if (!skipTitle) {
          const inline = heading.tokens.map(withoutImages).join("").trim();
          if (inline) block = `**${inline}**`;
        }
        break;
      }
      case "list": {
        const list = token as Extract<Token, { type: "list" }>;
        const offset = skipTitle ? 1 : 0;
        if (list.items.length > offset + 3) cut = true;
        // The skipped title item may also carry sub-items, paragraphs, code or a table.
        const skipped = skipTitle ? list.items[0] : undefined;
        if (skipped?.text.trim().includes("\n")) cut = true;
        for (const part of skipped?.tokens ?? []) if (part.type === "table") blockOf(part, false);
        block = list.items
          .slice(offset, offset + 3)
          .map((item, index) => {
            if (item.tokens.some((part) => part.type === "list" && withoutImages(part).trim()))
              cut = true;
            let content = item.tokens
              .filter(
                (part) => part.type !== "list" && part.type !== "checkbox" && part.type !== "space",
              )
              .map((part) => {
                if (part.type !== "text") return blockOf(part, false);
                const typed = withTypedCode(withoutImages(part).trim().split("\n"));
                if (typed.code) rich = true;
                if (typed.cut) cut = true;
                return typed.lines.join("\n").trim();
              })
              .filter(Boolean)
              .join(item.loose ? "\n\n" : "\n");
            if (item.task) content = content.replace(/^\[[ xX]\][ \t]+/, "");
            if (!content) return "";
            const marker = list.ordered ? `${Number(list.start) + offset + index}.` : "-";
            const task = item.task ? `[${item.checked ? "x" : " "}] ` : "";
            return `${marker} ${task}${content.replaceAll("\n", `\n${" ".repeat(marker.length + 1)}`)}`;
          })
          .filter(Boolean)
          .join("\n");
        if (block) rich = true;
        break;
      }
      case "blockquote": {
        const quote = token as Extract<Token, { type: "blockquote" }>;
        const content = quote.tokens
          .map((part) => blockOf(part, false))
          .filter(Boolean)
          .join("\n\n");
        if (content)
          block = content
            .split("\n")
            .map((line) => `> ${line}`)
            .join("\n");
        if (block) rich = true;
        break;
      }
      case "code": {
        const code = token as Extract<Token, { type: "code" }>;
        const lines = code.text.split("\n").filter((line) => line.trim());
        if (skipTitle) lines.shift();
        if (lines.length > 1) cut = true;
        if (lines[0]) {
          block = codeLine(lines[0]) + (lines.length > 1 ? " …" : "");
          rich = true;
        }
        break;
      }
      case "table": {
        const dropped = token as Extract<Token, { type: "table" }>;
        table ??= { rows: dropped.rows.length };
        cut = true;
        break;
      }
    }
    return block;
  }
  let first = true;
  for (const token of tokens) {
    if (token.type === "space" || token.type === "def") continue;
    const block = blockOf(token, first && sameTitle(titleOf(token.raw), title));
    first = false;
    if (block) blocks.push(block);
    if (blocks.length >= 4) {
      cut ||= tokens
        .slice(tokens.indexOf(token) + 1)
        .some(
          (remaining) =>
            remaining.type !== "space" &&
            remaining.type !== "def" &&
            Boolean(withoutImages(remaining).trim()),
        );
      break;
    }
  }
  // Definitions may follow the visible blocks; retain them for reference links.
  const definitions = tokens.filter((token) => token.type === "def").map((token) => token.raw);
  return {
    markdown: blocks.length ? [...blocks, ...definitions].join("\n\n") : "",
    table,
    rich,
    cut,
  };
}

export type LinkChip =
  | ({ kind: "task" } & Linked["tasks"][number])
  | ({ kind: "thread" } & Linked["threads"][number]);

export function linkChips(linked: Linked, max = 2): { chips: LinkChip[]; more: number } {
  const chips: LinkChip[] = [
    ...linked.tasks.map((task) => ({ kind: "task" as const, ...task })),
    ...linked.threads.map((thread) => ({ kind: "thread" as const, ...thread })),
  ].slice(0, max);
  return {
    chips,
    more: Math.max(0, linked.taskCount + linked.threadCount + linked.privateCount - chips.length),
  };
}

/** Known hidden titles, plus counts the server did not include in its short link preview. */
export function hiddenLinks(linked: Linked, chips: readonly LinkChip[]) {
  const shown = new Set(chips.map((chip) => `${chip.kind}:${chip.id}`));
  const items: LinkChip[] = [
    ...linked.tasks.map((task) => ({ kind: "task" as const, ...task })),
    ...linked.threads.map((thread) => ({ kind: "thread" as const, ...thread })),
  ].filter((item) => !shown.has(`${item.kind}:${item.id}`));
  return {
    items,
    unlisted: Math.max(0, linked.taskCount + linked.threadCount - chips.length - items.length),
    privateCount: linked.privateCount,
  };
}

export function moreLinksLabel(more: number, hidden: ReturnType<typeof hiddenLinks>): string {
  const details = hidden.items.map((item) =>
    item.kind === "task" ? `Task #${item.id}: ${item.title}` : `Thread: ${item.title}`,
  );
  if (hidden.unlisted) details.push(`${hidden.unlisted} more`);
  if (hidden.privateCount) details.push(`${hidden.privateCount} private`);
  return `${more} more linked ${more === 1 ? "item" : "items"}${details.length ? `: ${details.join(", ")}` : ""}`;
}

export function lastReplyText(at: number, now: number, timeZone: string): string {
  const age = formatAgo(at, now, timeZone);
  if (age === "now") return "Last reply just now";
  return `Last reply ${age}${/^\d+[mhd]$/.test(age) ? " ago" : ""}`;
}

export function recentRepliers(thread: TopicThread): string[] {
  const actors = thread.replyActors;
  return actors ?? (thread.last ? [thread.last.author.actor] : []);
}

export function repliesText(n: number): string {
  return n === 0 ? "" : `${n} ${n === 1 ? "reply" : "replies"}`;
}

/** "2 new replies": the replies after your mark in a thread you marked unread (reads.ts). */
export function newRepliesText(n: number | undefined): string {
  return !n ? "" : `${n} new ${n === 1 ? "reply" : "replies"}`;
}

export function titleCounterVisible(length: number): boolean {
  return length >= 160;
}

export const EMPTY_LINKED: Linked = {
  tasks: [],
  threads: [],
  taskCount: 0,
  threadCount: 0,
  privateCount: 0,
};

/** The opening post's files as the card shows them: up to 3 image thumbnails and one badge. */
export interface TopicFiles {
  /** Up to 3 of the opening post's images, for 40 px thumbnails. */
  thumbnails: FileView[];
  /** Every image of the opening post, the viewer's gallery. */
  images: FileView[];
  /**
   * The badge for what the thumbnails do not show: "report.pdf", "4 files", "+2 images" (past the
   * third image), "+1 image, 1 file". None when the thumbnails show every file.
   */
  badge: { icon: "image" | "file"; text: string } | null;
  /**
   * The first image the thumbnails do not show, where the badge opens the viewer ("+2 images").
   * Null when the thumbnails show every image.
   */
  firstHidden: number | null;
}

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

/** How many thumbnails a card shows. */
const THUMBNAILS = 3;

export function topicFiles(files: readonly FileView[] | undefined): TopicFiles {
  const { images, rest } = groupAttachments(files ?? []);
  const others = rest.map((entry) => entry.file);
  const unshown = Math.max(0, images.length - THUMBNAILS);
  const more = unshown > 0 ? `+${plural(unshown, "image")}` : null;
  let badge: TopicFiles["badge"] = null;
  if (others.length === 0) {
    badge = more ? { icon: "image", text: more } : null;
  } else {
    const named = others.length === 1 ? others[0]!.name : plural(others.length, "file");
    badge = {
      icon: "file",
      text: more ? `${more}, ${plural(others.length, "file")}` : named,
    };
  }
  return {
    thumbnails: images.slice(0, THUMBNAILS),
    images,
    badge,
    firstHidden: unshown > 0 ? THUMBNAILS : null,
  };
}
