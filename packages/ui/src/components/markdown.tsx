// Markdown for board messages: Streamdown with the hardened config from
// docs/webapp/libraries.md#streamdown-markdown (D58). Images from other origins and data: images
// are blocked. Links open without a confirm step; links to other sites open in a new tab.
// Mentions written as @[actor-id] render as chips, and #12 becomes a link to thread 12, except
// inside code and links. The app passes the renderers, so this file needs no router.
// Ours: written for Factory, not copied. The root class is the chat-markdown style (D73).
import { code } from "@streamdown/code";
import { createContext, type ComponentProps, type ReactNode, use } from "react";
import { harden } from "rehype-harden";
import { defaultRehypePlugins, Streamdown, type Components } from "streamdown";
import type { Pluggable, PluggableList } from "unified";

import { cn } from "../lib/utils";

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
  for (const child of parent.children) {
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

/**
 * Runs after the sanitizer and harden, so the two elements it adds are ours alone: message text
 * cannot produce them.
 */
function rehypeBoardReferences() {
  return (tree: unknown) => {
    replaceReferences(tree as HastParent);
  };
}

// One list per origin, so Streamdown sees the same plugins on every render.
const rehypeByOrigin = new Map<string, PluggableList>();

function rehypeFor(origin: string): PluggableList {
  const cached = rehypeByOrigin.get(origin);
  if (cached) return cached;
  const list: PluggableList = [
    raw,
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
    rehypeBoardReferences,
  ];
  rehypeByOrigin.set(origin, list);
  return list;
}

const PLUGINS = { code };

interface Renderers {
  origin: string;
  renderMention: (actor: string) => ReactNode;
  renderThreadLink: (number: number) => ReactNode;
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
function isExternal(href: string, origin: string): boolean {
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
  const external = typeof href === "string" && isExternal(href, origin);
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

function ThreadElement(props: Record<string, unknown>) {
  const { renderThreadLink } = use(RenderersContext);
  const number = Number(props["data-number"]);
  return Number.isSafeInteger(number) && number > 0 ? <>{renderThreadLink(number)}</> : null;
}

const COMPONENTS: Components = {
  a: MarkdownLink,
  [MENTION_TAG]: MentionElement,
  [THREAD_TAG]: ThreadElement,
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
  className?: string;
}

export function Markdown({
  children,
  origin,
  renderMention,
  renderThreadLink = defaultThreadLink,
  className,
}: MarkdownProps) {
  return (
    <RenderersContext value={{ origin, renderMention, renderThreadLink }}>
      <Streamdown
        className={cn("chat-markdown", className)}
        mode="static"
        plugins={PLUGINS}
        rehypePlugins={rehypeFor(origin)}
        components={COMPONENTS}
      >
        {children}
      </Streamdown>
    </RenderersContext>
  );
}
