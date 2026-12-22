// Markdown for board messages: Streamdown with the hardened config from
// docs/webapp/libraries.md#streamdown-markdown (D58). Images from other origins and data: images
// are blocked. Images of the app's own files (/api/files/...) show as plain links: files belong
// in a message's attachments, so a file only in text never shows inline for anyone. The one
// exception is `inlineFiles` (a task description, D153): images of those files, which the task
// carries, render inline with `renderFileImage`. Links open without a confirm step; links to
// other sites open in a new tab.
// Mentions written as @[actor-id] render as chips, and #12 becomes a link to thread 12, except
// inside code and links. The app passes the renderers, so this file needs no router.
// Most chat messages are a plain line, so text with no Markdown or HTML syntax skips the parser
// (PlainMarkdown) and renders the same markup Streamdown would. Shiki loads only for text with a
// fenced code block (markdown-code.ts).
// Ours: written for Factory, not copied. The root class is the chat-markdown style (D73).
import {
  createContext,
  type ComponentProps,
  Fragment,
  type ReactNode,
  use,
  useEffect,
  useId,
  useState,
} from "react";
import { harden } from "rehype-harden";
import {
  defaultRehypePlugins,
  parseMarkdownIntoBlocks,
  Streamdown,
  TableCopyDropdown,
  type Components,
} from "streamdown";
import type { Pluggable, PluggableList } from "unified";

import { cn } from "../lib/utils";
import { CheckboxMark } from "../vendor/t3code/components/ui/checkbox";
import { lazyCodeHighlighter } from "./markdown-code";
import { useCodeScrollRegions } from "./scroll-region";

function required(name: string): Pluggable {
  const plugin = defaultRehypePlugins[name];
  if (!plugin)
    throw new Error(
      `Streamdown has no default rehype plugin "${name}": re-check the hardened config`,
    );
  return plugin;
}
const raw = required("raw");
const sanitize = required("sanitize");
const undoubleClobberPrefix = required("undoubleClobberPrefix");

// The few hast shapes the reference pass below reads. Declared here because packages/ui does not
// depend on @types/hast.
interface HastText {
  type: "text";
  value: string;
}
interface HastElement {
  type: "element";
  tagName: string;
  properties: Record<string, string>;
  children: HastNode[];
}
type HastNode = HastText | HastElement | { type: string; children?: HastNode[] };
interface HastParent {
  children: HastNode[];
}

const MENTION_TAG = "board-mention";
const THREAD_TAG = "board-thread";
const FILE_IMAGE_TAG = "board-file-image";

// Text inside these elements stays as written.
const VERBATIM = new Set(["a", "code", "pre", "kbd", "samp", "script", "style"]);

// @[user:toan+claude] is a mention. #12 is a thread, unless it is part of a word, a path or an
// entity (C#12, /docs#12, &#12) or is followed by more of a word (#12px).
const REFERENCE = /@\[([^\]\s]{1,120})\]|(?<![\p{L}\p{N}_&#/@-])#(\d{1,9})(?![\p{L}\p{N}_])/gu;

function element(tagName: string, properties: Record<string, string>, text: string): HastElement {
  return { type: "element", tagName, properties, children: [{ type: "text", value: text }] };
}

function splitReferences(value: string): HastNode[] | null {
  REFERENCE.lastIndex = 0;
  const out: HastNode[] = [];
  let last = 0;
  for (let match = REFERENCE.exec(value); match; match = REFERENCE.exec(value)) {
    if (match.index > last) out.push({ type: "text", value: value.slice(last, match.index) });
    const [all, actor, number] = match;
    out.push(
      actor
        ? element(MENTION_TAG, { dataActor: actor }, `@${actor}`)
        : element(THREAD_TAG, { dataNumber: number ?? "" }, `#${number}`),
    );
    last = match.index + all.length;
  }
  if (out.length === 0) return null;
  if (last < value.length) out.push({ type: "text", value: value.slice(last) });
  return out;
}

function isText(node: HastNode): node is HastText {
  return node.type === "text" && typeof (node as HastText).value === "string";
}

function isElement(node: HastNode): node is HastElement {
  return node.type === "element";
}

function replaceReferences(parent: HastParent): void {
  let changed = false;
  const next: HastNode[] = [];
  let afterBreak = false;
  for (const original of parent.children) {
    let child = original;
    // A hard break is a <br> and a "\n"; paragraphs keep their newlines (white-space: pre-line in
    // chat.css), so that "\n" would add a second, empty line.
    if (afterBreak && isText(child) && child.value.startsWith("\n")) {
      changed = true;
      afterBreak = false;
      if (child.value.length === 1) continue;
      child = { type: "text", value: child.value.slice(1) };
    }
    afterBreak = isElement(child) && child.tagName === "br";
    if (isText(child)) {
      const parts = splitReferences(child.value);
      if (parts) {
        next.push(...parts);
        changed = true;
        continue;
      }
    } else if (isElement(child)) {
      if (!VERBATIM.has(child.tagName)) replaceReferences(child);
    } else if (Array.isArray(child.children)) {
      replaceReferences(child as HastParent);
    }
    next.push(child);
  }
  if (changed) parent.children = next;
}

/** An element's text, without the lists nested in it (a checklist item's own text). */
function ownText(node: HastNode): string {
  if (isText(node)) return node.value;
  if (isElement(node) && (node.tagName === "ul" || node.tagName === "ol")) return "";
  const children = (node as { children?: HastNode[] }).children;
  return Array.isArray(children) ? children.map(ownText).join("") : "";
}

/** A checklist item's box and the nodes it sits in: the item's, or its first paragraph's. */
function checklistBox(item: HastElement): { box: HastElement; inside: HastNode[] } | null {
  const first = item.children.find((child) => isElement(child));
  const inside =
    first && isElement(first) && first.tagName === "p" ? first.children : item.children;
  const box = inside.find((child) => isElement(child) && child.tagName === "input");
  return box && isElement(box) ? { box, inside } : null;
}

/**
 * Drops the space Markdown puts between a checklist box and its text, so the gap is the box's
 * own margin alone (0.35em, chat.css), as in the description editor, where the text does not
 * move sideways when the editor takes over.
 */
function trimAfterBox(inside: HastNode[], box: HastElement): void {
  const at = inside.indexOf(box);
  const next = inside[at + 1];
  if (!next || !isText(next)) return;
  const value = next.value.replace(/^[ \t]+/, "");
  if (value === "") inside.splice(at + 1, 1);
  else next.value = value;
}

/**
 * Names each checklist box after its item's text, so a screen reader says which item it is, and
 * drops the space after the box (trimAfterBox).
 */
function nameChecklistBoxes(parent: HastParent): void {
  for (const child of parent.children) {
    if (!isElement(child)) continue;
    if (child.tagName === "li") {
      const found = checklistBox(child);
      if (found) {
        const name = ownText(child).replace(/\s+/g, " ").trim().slice(0, 200);
        if (name !== "") found.box.properties = { ...found.box.properties, ariaLabel: name };
        trimAfterBox(found.inside, found.box);
      }
    }
    nameChecklistBoxes(child);
  }
}

/** Whether an element has a class (hast keeps classes as a list, or a string from raw HTML). */
function hasClass(node: HastElement, name: string): boolean {
  const classes: unknown = node.properties.className;
  if (Array.isArray(classes)) return classes.includes(name);
  return typeof classes === "string" && classes.split(/\s+/).includes(name);
}

/** The list's class, without "contains-task-list" for a run of plain items. */
function listProperties(list: HastElement, tasks: boolean): Record<string, string> {
  if (tasks) return list.properties;
  const classes: unknown = list.properties.className;
  const kept = (
    Array.isArray(classes) ? classes : typeof classes === "string" ? classes.split(/\s+/) : []
  )
    .map(String)
    .filter((name) => name !== "contains-task-list");
  const { className: _className, ...rest } = list.properties;
  return (kept.length > 0 ? { ...rest, className: kept } : rest) as Record<string, string>;
}

/**
 * Splits a bulleted list where its items change between plain items and checklist items, so each
 * run is a list of its own, as the description editor holds them: a bullet list then a checklist
 * with only a blank line between them ("- a", "", "- [ ] b") is one list to Markdown, and two in
 * the editor, which the editor writes back with a new bullet ("* [ ] b").
 */
function splitMixedLists(parent: HastParent): void {
  let changed = false;
  const next: HastNode[] = [];
  for (const child of parent.children) {
    if (!isElement(child)) {
      next.push(child);
      continue;
    }
    splitMixedLists(child);
    const items = child.tagName === "ul" ? child.children.filter(isElement) : [];
    const kinds = new Set(items.map((item) => hasClass(item, "task-list-item")));
    if (kinds.size < 2) {
      next.push(child);
      continue;
    }
    changed = true;
    // Each run holds its items and the whitespace after each; whitespace before the first item
    // is dropped.
    const runs: { tasks: boolean; children: HastNode[] }[] = [];
    for (const node of child.children) {
      const last = runs.at(-1);
      if (isElement(node)) {
        const tasks = hasClass(node, "task-list-item");
        if (last?.tasks === tasks) last.children.push(node);
        else runs.push({ tasks, children: [{ type: "text", value: "\n" }, node] });
      } else last?.children.push(node);
    }
    runs.forEach((list, index) => {
      if (index > 0) next.push({ type: "text", value: "\n" });
      next.push({
        type: "element",
        tagName: "ul",
        properties: listProperties(child, list.tasks),
        children: list.children,
      });
    });
  }
  if (changed) parent.children = next;
}

/**
 * Runs after the sanitizer and harden, so the two elements it adds are ours alone: message text
 * cannot produce them. Also drops the newline after a hard break (see replaceReferences), names
 * checklist boxes (nameChecklistBoxes) and splits lists where items turn into checklist items
 * (splitMixedLists).
 */
function rehypeBoardReferences() {
  return (tree: unknown) => {
    replaceReferences(tree as HastParent);
    alignNumericTables(tree as HastParent);
    nameChecklistBoxes(tree as HastParent);
    splitMixedLists(tree as HastParent);
  };
}

/** The path of the app's own files (the session file route). */
const FILE_PATH = "/api/files/";

/** The link for an image of one of the app's own files, or null for any other image. */
export function fileImageHref(src: unknown, origin: string): string | null {
  if (typeof src !== "string") return null;
  try {
    const url = new URL(src, origin || "http://relative.invalid");
    const sameOrigin = origin ? url.origin === origin : src.startsWith("/");
    return sameOrigin && url.pathname.startsWith(FILE_PATH) ? `${url.pathname}${url.search}` : null;
  } catch {
    return null;
  }
}

/** The file ID in a file route path ("/api/files/att_x?preview=1"), or "". */
function fileIdOf(href: string): string {
  const rest = href.slice(FILE_PATH.length).split(/[?#]/)[0] ?? "";
  try {
    return decodeURIComponent(rest.split("/")[0] ?? "");
  } catch {
    return "";
  }
}

/**
 * Turns images of the app's own files into file image elements (FileImageElement): a link with
 * their alt text, or the image itself for a file in `inlineFiles`. Inside a link, only the text.
 */
function linkFileImages(parent: HastParent, origin: string, inLink: boolean): void {
  parent.children = parent.children.map((child) => {
    if (!isElement(child)) {
      if (!isText(child) && Array.isArray(child.children)) {
        linkFileImages(child as HastParent, origin, inLink);
      }
      return child;
    }
    if (child.tagName === "img") {
      const href = fileImageHref(child.properties.src, origin);
      if (href === null) return child;
      const label =
        typeof child.properties.alt === "string" && child.properties.alt
          ? child.properties.alt
          : href;
      return inLink
        ? { type: "text", value: label }
        : element(FILE_IMAGE_TAG, { dataHref: href, dataFile: fileIdOf(href) }, label);
    }
    linkFileImages(child, origin, inLink || child.tagName === "a");
    return child;
  });
}

/** Runs after the sanitizer and harden: images of the app's own files become links. */
function rehypeFileImages(origin: string) {
  return () => (tree: unknown) => {
    linkFileImages(tree as HastParent, origin, false);
  };
}

// One list per origin and per raw-HTML need, so Streamdown sees the same plugins on every render.
const rehypeByOrigin = new Map<string, PluggableList>();

/**
 * The hardened rehype plugins. rehype-raw parses the HTML in a message a second time (parse5); text
 * without a "<" has no HTML, so it skips that pass. Sanitize and harden always run.
 */
function rehypeFor(origin: string, withRaw: boolean): PluggableList {
  const key = `${withRaw ? "raw" : "plain"}\u0000${origin}`;
  const cached = rehypeByOrigin.get(key);
  if (cached) return cached;
  const list: PluggableList = [
    ...(withRaw ? [raw] : []),
    sanitize,
    undoubleClobberPrefix,
    [
      harden,
      {
        allowedImagePrefixes: [origin],
        allowDataImages: false,
        allowedLinkPrefixes: ["*"],
        allowedProtocols: ["https", "http", "mailto"],
        defaultOrigin: origin,
      },
    ],
    rehypeFileImages(origin),
    rehypeBoardReferences,
  ];
  rehypeByOrigin.set(key, list);
  return list;
}

// Passed only to text with a fenced code block, so other messages never ask for Shiki.
const CODE_PLUGINS = { code: lazyCodeHighlighter };
const CODE_FENCE = /```|~~~/;
// Text that can hold a code block: a fence, an indented line or a <pre>.
const CODE_BLOCK = /```|~~~|<pre|^(?: {4}|\t)/im;

interface Renderers {
  origin: string;
  renderMention: (actor: string) => ReactNode;
  renderThreadLink: (number: number) => ReactNode;
  inlineFiles?: ReadonlySet<string> | undefined;
  renderFileImage?: ((id: string, alt: string) => ReactNode) | undefined;
}

function defaultThreadLink(number: number): ReactNode {
  return <a href={`?thread=${number}`}>#{number}</a>;
}

const RenderersContext = createContext<Renderers>({
  origin: "",
  renderMention: (actor) => `@${actor}`,
  renderThreadLink: defaultThreadLink,
});

/** True for an http(s) link to another site. Those open in a new tab. */
export function isExternalMarkdownLink(href: string, origin: string): boolean {
  try {
    const url = new URL(href, origin || undefined);
    return (url.protocol === "https:" || url.protocol === "http:") && url.origin !== origin;
  } catch {
    return false;
  }
}

function MarkdownLink({
  href,
  children,
  node: _node,
  ...props
}: ComponentProps<"a"> & { node?: unknown }) {
  const { origin } = use(RenderersContext);
  const external = typeof href === "string" && isExternalMarkdownLink(href, origin);
  return (
    <a
      href={href}
      {...props}
      {...(external ? { target: "_blank", rel: "noopener noreferrer" } : {})}
    >
      {children}
    </a>
  );
}

function MentionElement(props: Record<string, unknown>) {
  const { renderMention } = use(RenderersContext);
  const actor = props["data-actor"];
  return typeof actor === "string" ? <>{renderMention(actor)}</> : null;
}

/** An image of one of the app's own files: inline when it is in inlineFiles, else a link. */
function FileImageElement(props: Record<string, unknown>) {
  const { inlineFiles, renderFileImage } = use(RenderersContext);
  const href = String(props["data-href"] ?? "");
  const id = String(props["data-file"] ?? "");
  const alt = typeof props.children === "string" ? props.children : href;
  if (id && renderFileImage && inlineFiles?.has(id)) return <>{renderFileImage(id, alt)}</>;
  return <a href={href}>{props.children as ReactNode}</a>;
}

function ThreadElement(props: Record<string, unknown>) {
  const { renderThreadLink } = use(RenderersContext);
  return <>{threadReference(String(props["data-number"] ?? ""), renderThreadLink)}</>;
}

/** "#12" as a thread link; "#0" and numbers past the safe range stay text. */
function threadReference(
  digits: string,
  renderThreadLink: (number: number) => ReactNode,
): ReactNode {
  const number = Number(digits);
  return Number.isSafeInteger(number) && number > 0 ? renderThreadLink(number) : `#${digits}`;
}

/** Columns containing only numbers, optionally followed by a unit, align as quantities. */
export function numericColumns(rows: readonly (readonly string[])[]): boolean[] {
  const width = Math.max(0, ...rows.map((row) => row.length));
  const quantity =
    /^[+−-]?(?:(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?|\.\d+)\s*(?:%|[\p{L}µμ°]+(?:\/[\p{L}]+)?)?$/u;
  return Array.from(
    { length: width },
    (_, column) => rows.length > 0 && rows.every((row) => quantity.test(row[column]?.trim() ?? "")),
  );
}

function nodeText(node: HastNode): string {
  if (isText(node)) return node.value;
  return (node.children ?? []).map(nodeText).join("");
}

function alignNumericTables(parent: HastParent): void {
  for (const child of parent.children) {
    if (!isElement(child)) continue;
    if (child.tagName === "table") {
      const sections = child.children.filter(isElement);
      const body = sections.find((section) => section.tagName === "tbody");
      const rows = body?.children.filter(isElement) ?? [];
      const numeric = numericColumns(
        rows.map((row) => row.children.filter(isElement).map(nodeText)),
      );
      for (const section of sections) {
        for (const row of section.children.filter(isElement)) {
          row.children.filter(isElement).forEach((cell, column) => {
            if (numeric[column]) cell.properties["data-numeric"] = "true";
          });
        }
      }
    } else alignNumericTables(child);
  }
}

function MarkdownCell({
  node,
  ...props
}: ComponentProps<"td"> & { node?: { properties: Record<string, unknown> } | undefined }) {
  return (
    <td
      {...props}
      style={{
        ...props.style,
        ...(node?.properties["data-numeric"] === "true" ? { textAlign: "right" } : {}),
      }}
    />
  );
}

function MarkdownHeaderCell({
  node,
  ...props
}: ComponentProps<"th"> & { node?: { properties: Record<string, unknown> } | undefined }) {
  return (
    <th
      {...props}
      style={{
        ...props.style,
        ...(node?.properties["data-numeric"] === "true" ? { textAlign: "right" } : {}),
      }}
    />
  );
}

function MarkdownTable({
  children,
  node: _node,
  ...props
}: ComponentProps<"table"> & { node?: unknown }) {
  return (
    <div data-streamdown="table-wrapper">
      <div data-streamdown="table-scroll">
        <table data-streamdown="table" {...props}>
          {children}
        </table>
      </div>
      <div className="flex items-center justify-end" data-streamdown="table-controls">
        <TableCopyDropdown />
      </div>
    </div>
  );
}

// After t3code@cba2f06 apps/web/src/components/ui/checkbox.tsx: keep task states legible
// while the stored Markdown remains a read-only native checkbox.
function MarkdownInput({
  node: _node,
  type,
  checked,
  ...props
}: ComponentProps<"input"> & { node?: unknown }) {
  if (type !== "checkbox") return <input type={type} {...props} />;
  return (
    <span className="markdown-task-checkbox">
      <input
        // A read-only box has no label of its own: rehypeBoardReferences names it after its item;
        // this name is the fallback, so it is never an unnamed control.
        aria-label="Checklist item"
        {...props}
        checked={checked === true}
        className="sr-only"
        readOnly
        type="checkbox"
      />
      <CheckboxMark checked={checked === true} />
    </span>
  );
}

const COMPONENTS: Components = {
  a: MarkdownLink,
  input: MarkdownInput,
  table: MarkdownTable,
  td: MarkdownCell,
  th: MarkdownHeaderCell,
  [MENTION_TAG]: MentionElement,
  [THREAD_TAG]: ThreadElement,
  [FILE_IMAGE_TAG]: FileImageElement,
};

export interface MarkdownProps {
  children: string;
  /** The app's own origin: the only origin images may load from. */
  origin: string;
  /** Renders a mention chip for an actor ID. */
  renderMention: (actor: string) => ReactNode;
  /**
   * Renders a #12 reference. The app passes its router link here; without one it is a plain
   * link to ?thread=12.
   */
  renderThreadLink?: (number: number) => ReactNode;
  /**
   * Files whose images render inline (a task description's own files, D153); every other image
   * of the app's files stays a link. Needs renderFileImage.
   */
  inlineFiles?: ReadonlySet<string>;
  /** Renders an inline image of one of inlineFiles. */
  renderFileImage?: (id: string, alt: string) => ReactNode;
  className?: string;
}

/**
 * Markdown text cut into its top-level blocks (a heading, a paragraph, a list, a code block ...),
 * as Streamdown cuts it to draw it: joined, the blocks are the text. Text with link or footnote
 * definitions stays one block, as their references reach across blocks.
 */
export function markdownBlocks(text: string): string[] {
  return parseMarkdownIntoBlocks(text);
}

/** A message's Markdown. Text with no Markdown or HTML syntax takes the fast path (PlainMarkdown). */
export function Markdown(props: MarkdownProps) {
  return isPlainText(props.children) ? <PlainMarkdown {...props} /> : <RichMarkdown {...props} />;
}

/** How long "Copied" stays in a code block's status line after its Copy (Streamdown's 2s). */
const COPIED_MS = 2000;

/** The full pipeline: Streamdown with the hardened plugins. */
export function RichMarkdown({
  children,
  origin,
  renderMention,
  renderThreadLink = defaultThreadLink,
  inlineFiles,
  renderFileImage,
  className,
}: MarkdownProps) {
  // A code block that scrolls sideways is reachable by keyboard (scroll-region.ts). Streamdown's
  // root takes no ref, but it does take data- attributes: data-code-regions finds it.
  const regions = useId();
  const code = CODE_BLOCK.test(children);
  useCodeScrollRegions(regions, code);
  // A code block's Copy only swaps its icon, and Streamdown's own "Copied" region mounts with its
  // text, which most screen readers do not read (and chat.css hides it, so none do). So a status
  // line that is always there says "Copied" politely, again on each copy (a new text node each
  // time), and empties after 2s.
  const [copies, setCopies] = useState(0);
  useEffect(() => {
    if (copies === 0) return;
    const timer = window.setTimeout(() => setCopies(0), COPIED_MS);
    return () => window.clearTimeout(timer);
  }, [copies]);
  const controls = {
    table: { copy: true, download: false, fullscreen: false },
    code: { copy: { onCopy: () => setCopies((count) => count + 1) } },
  };
  return (
    <RenderersContext
      value={{ origin, renderMention, renderThreadLink, inlineFiles, renderFileImage }}
    >
      <Streamdown
        className={cn("chat-markdown", MARKDOWN_RHYTHM, className)}
        mode="static"
        controls={controls}
        tableMaxHeight="none"
        {...(CODE_FENCE.test(children) ? { plugins: CODE_PLUGINS } : {})}
        rehypePlugins={rehypeFor(origin, children.includes("<"))}
        components={COMPONENTS}
        data-code-regions={code ? regions : undefined}
      >
        {children}
      </Streamdown>
      {code ? (
        <span className="sr-only" data-code-copied="" role="status">
          {copies > 0 ? <span key={copies}>Copied</span> : null}
        </span>
      ) : null}
    </RenderersContext>
  );
}

// ---------- the fast path ----------

// Streamdown's own root classes; its className prop is merged after them, as here.
// message-text.test.tsx checks that both paths still render the same markup.
const MARKDOWN_RHYTHM =
  "[&_p]:my-2! [&_li+li]:mt-1! [&_li>:first-child]:mt-0! [&_li>:last-child]:mb-0! [&_[data-streamdown=table-wrapper]]:my-3! [&_:is(p,ul,ol,h1,h2,h3,h4,h5,h6,blockquote)]:max-w-[640px] [&>:first-child]:mt-0! [&>:last-child]:mb-0!";

const STREAMDOWN_ROOT = "space-y-4 whitespace-normal [&>*:first-child]:mt-0 [&>*:last-child]:mb-0";

const MENTION = /@\[([^\]\s]{1,120})\]/g;
// Actor IDs made only of these read as plain text in Markdown too.
const PLAIN_ACTOR = /^[\p{L}\p{N}:+.-]+$/u;
// A line that could open a block: indentation, a heading, a quote, a list item, a setext
// underline or a thematic break.
const BLOCK_START = /^(?:[ \t]|#{1,6}(?:[ \t]|$)|[>*+-]|\d{1,9}[.)]|=+[ \t]*$)/m;
// Trailing spaces (a hard break, or spaces Markdown trims), carriage returns and NUL.
const TRAILING_SPACE = /[ \t]$|[\r\0]/m;
// Emphasis, strikethrough, code, links, HTML, tables and backslash escapes.
const INLINE_SYNTAX = /[*_~`[<|\\]/;
// Character references Markdown decodes ("&amp;", "&#169;").
const ENTITY = /&(?:#\d{1,7}|#x[\da-f]{1,6}|[a-z][a-z\d]{1,31});/i;
// Literal autolinks (GFM): URLs, www. and email addresses.
const AUTOLINK = /https?:\/\/|www\.|[^\s@]@[a-z\d]/i;

/**
 * Whether Markdown would render `text` as plain paragraphs: no block or inline syntax, no HTML,
 * no entity and no link. Mentions (@[actor]) and #12 references are allowed.
 */
export function isPlainText(text: string): boolean {
  const rest = text.replace(MENTION, (all, actor: string) => (PLAIN_ACTOR.test(actor) ? "@" : all));
  return !(
    BLOCK_START.test(rest) ||
    TRAILING_SPACE.test(rest) ||
    INLINE_SYNTAX.test(rest) ||
    ENTITY.test(rest) ||
    AUTOLINK.test(rest)
  );
}

/** Splits text into paragraphs at blank lines, as Markdown does, with their offsets as keys. */
function paragraphs(text: string): { at: number; text: string }[] {
  const out: { at: number; text: string }[] = [];
  const blank = /\n{2,}/g;
  let start = 0;
  for (let match = blank.exec(text); ; match = blank.exec(text)) {
    const end = match ? match.index : text.length;
    const part = text.slice(start, end).replace(/^\n+|\n+$/g, "");
    if (part) out.push({ at: start, text: part });
    if (!match) break;
    start = match.index + match[0].length;
  }
  return out;
}

/** A paragraph's text with its mentions and #12 references rendered. */
function referenceNodes(
  text: string,
  renderMention: (actor: string) => ReactNode,
  renderThreadLink: (number: number) => ReactNode,
): ReactNode[] {
  REFERENCE.lastIndex = 0;
  const out: ReactNode[] = [];
  let last = 0;
  for (let match = REFERENCE.exec(text); match; match = REFERENCE.exec(text)) {
    if (match.index > last) out.push(text.slice(last, match.index));
    const [all, actor, digits] = match;
    out.push(
      <Fragment key={match.index}>
        {actor ? renderMention(actor) : threadReference(digits ?? "", renderThreadLink)}
      </Fragment>,
    );
    last = match.index + all.length;
  }
  if (last < text.length) out.push(text.slice(last));
  return out;
}

export function InlineMarkdown({
  children,
  renderMention,
  renderThreadLink = defaultThreadLink,
  className,
}: Omit<MarkdownProps, "origin">) {
  return (
    <span className={className}>{referenceNodes(children, renderMention, renderThreadLink)}</span>
  );
}

/**
 * Text with no Markdown syntax as paragraphs, without the parser: the markup Streamdown renders
 * for it, mentions and #12 references included. Callers make sure the text is plain
 * (isPlainText), or want it shown as written (previews).
 */
export function PlainMarkdown({
  children,
  renderMention,
  renderThreadLink = defaultThreadLink,
  className,
}: Omit<MarkdownProps, "origin"> & { origin?: string }) {
  const parts = paragraphs(children);
  return (
    <div className={cn(STREAMDOWN_ROOT, "chat-markdown", MARKDOWN_RHYTHM, className)}>
      {parts.map((part, index) => (
        <Fragment key={part.at}>
          {index > 0 ? "\n" : null}
          <p>{referenceNodes(part.text, renderMention, renderThreadLink)}</p>
        </Fragment>
      ))}
    </div>
  );
}
