// The task description editor's extensions and Markdown helpers, without React (D153): the task
// panel's editor and the tests build the same editor from here (the New task dialog still has its
// own box). Text goes in and out as Markdown; headings, lists, checklists, code, quotes, dividers,
// links, images of the task's own files, @mentions (stored as @[actor]), #task links, : emoji and
// the / menu. Markdown the editor does not model (raw HTML, comments, tables, footnotes, link
// definitions) is kept exactly as written, shown read-only. Every Markdown shortcut types on here
// (# , - , 1. , [] , ``` , > , --- , **b** ...); the reply composer keeps its own smaller set
// (features/chat/composer/editor-core.ts INPUT_RULES).
// After t3code@cba2f06 apps/web/src/components/ComposerPromptEditorTiptap.tsx.
import {
  type Editor,
  Extension,
  type Extensions,
  type JSONContent,
  type MarkdownToken,
  mergeAttributes,
  Node,
} from "@tiptap/core";
import Image from "@tiptap/extension-image";
import { TaskItem, TaskList } from "@tiptap/extension-list";
import { Placeholder } from "@tiptap/extensions";
import { Markdown } from "@tiptap/markdown";
import type { Node as PMNode } from "@tiptap/pm/model";
import { Plugin, PluginKey } from "@tiptap/pm/state";
import { Decoration, DecorationSet } from "@tiptap/pm/view";
import StarterKit from "@tiptap/starter-kit";

import { createEmojiSuggestion } from "~/features/chat/composer/extensions/emoji-suggestion";
import { createMention } from "~/features/chat/composer/extensions/mention";
import { applyTidyEscaping, tidyMarkdown } from "~/features/chat/composer/markdown";
import type { TriggerStore } from "~/features/chat/composer/use-trigger-state";
import { fileUrl } from "~/features/files/file-urls";

import { createSlashCommand } from "./slash-menu";
import { createTaskReference } from "./task-ref-suggestion";

/** Markdown with escaping that leaves snake_case, & and < alone (composer/markdown.ts). */
const DescriptionMarkdown = Markdown.extend({
  onBeforeCreate(event) {
    this.parent?.(event);
    if (this.editor.markdown) applyTidyEscaping(this.editor.markdown);
  },
});

/** The address an image in a description may have: one of the app's own files. */
export const FILE_SRC = /^\/api\/files\/(att_[a-z2-7]{16})(?:[?#].*)?$/;

/** The file ID of an image's address, or null for any other address. */
export function fileIdOfSrc(src: unknown): string | null {
  return typeof src === "string" ? (FILE_SRC.exec(src)?.[1] ?? null) : null;
}

/**
 * Images, inline, only of the app's own files (/api/files/<id>): they load through the session
 * file route. Any other address stays in the text but shows as its alt text, never loaded.
 */
const FileImage = Image.extend({
  renderHTML({ HTMLAttributes }) {
    const id = fileIdOfSrc(HTMLAttributes.src);
    const alt = typeof HTMLAttributes.alt === "string" ? HTMLAttributes.alt : "";
    if (!id) {
      return [
        "span",
        { class: "description-image-blocked", title: String(HTMLAttributes.src) },
        alt || "image",
      ];
    }
    return [
      "img",
      mergeAttributes(this.options.HTMLAttributes, HTMLAttributes, {
        src: fileUrl(id),
        "data-file": id,
        class: "description-image",
      }),
    ];
  },
}).configure({ inline: true, allowBase64: false });

/**
 * An upload in progress where its image or link will go: never saved (it writes no Markdown).
 * file-image.ts swaps it for the image or link once the file is ready, or removes it.
 */
export const UploadPlaceholder = Node.create({
  name: "descriptionUpload",
  group: "inline",
  inline: true,
  atom: true,
  selectable: false,
  addAttributes() {
    return { localId: { default: "" }, name: { default: "" } };
  },
  parseHTML: () => [],
  renderHTML({ HTMLAttributes }) {
    return [
      "span",
      mergeAttributes(HTMLAttributes, {
        class: "description-upload",
        "data-upload": String(HTMLAttributes.localId ?? ""),
        contenteditable: "false",
      }),
      `Uploading ${String(HTMLAttributes.name ?? "file")}…`,
    ];
  },
  renderMarkdown: () => "",
});

// ---------- Markdown kept as written ----------

/** Text the editor does not model, kept exactly as written. */
function sourceOf(value: unknown): string {
  return typeof value === "string" ? value : "";
}

/**
 * A block of Markdown the editor does not model: raw HTML (<details>, comments), a table, link
 * or footnote definitions. It is shown read-only, as its text, and written back unchanged, so an
 * edit elsewhere never rewrites it. It can be deleted whole.
 */
export const RawBlock = Node.create({
  name: "descriptionRaw",
  group: "block",
  atom: true,
  selectable: true,
  markdownTokenName: "html",
  addAttributes() {
    return { source: { default: "" } };
  },
  parseHTML: () => [
    {
      tag: "pre[data-description-raw]",
      getAttrs: (element) => ({ source: (element as HTMLElement).textContent ?? "" }),
    },
  ],
  renderHTML({ node }) {
    return [
      "pre",
      { "data-description-raw": "", class: "description-raw", contenteditable: "false" },
      sourceOf(node.attrs.source),
    ];
  },
  parseMarkdown: (token: MarkdownToken) => rawBlock(token),
  renderMarkdown: (node: { attrs?: { source?: unknown } }) => sourceOf(node.attrs?.source),
});

function rawBlock(token: MarkdownToken): JSONContent[] {
  const source = sourceOf(token.raw).replace(/\s+$/, "");
  return source === "" ? [] : [{ type: "descriptionRaw", attrs: { source } }];
}

/** Tables are not in this release: a table is kept as written (RawBlock). */
const RawTable = Extension.create({
  name: "descriptionRawTable",
  markdownTokenName: "table",
  parseMarkdown: (token: MarkdownToken) => rawBlock(token),
});

/** Link and footnote definitions, one or more lines in a row: "[ref]: url", "[^1]: note". */
const DEFINITIONS = /^(?: {0,3}\[[^\]\n]+\]:[^\n]*(?:\n(?: {2,}|\t)[^\n]*)*(?:\n|$))+/;

/**
 * Definitions are kept as written (RawBlock). Taken before Markdown reads them, so a reference
 * ("[doc][ref]", "[^1]") is never rewritten into an inline link.
 */
const RawDefinitions = Extension.create({
  name: "descriptionRawDefinitions",
  markdownTokenName: "descriptionDefinitions",
  markdownTokenizer: {
    name: "descriptionDefinitions",
    level: "block",
    // Only where a block starts, never in the middle of a paragraph.
    start: (src: string) => (DEFINITIONS.test(src) ? 0 : -1),
    tokenize: (src: string) => {
      const match = DEFINITIONS.exec(src);
      return match ? { type: "descriptionDefinitions", raw: match[0] } : undefined;
    },
  },
  parseMarkdown: (token: MarkdownToken) => rawBlock(token),
});

/**
 * Inline text the editor does not model: an HTML tag or comment (<kbd>, <u>, <!-- -->), an
 * autolink ("<https://…>"), a footnote reference ("[^1]") or a reference link ("[doc][ref]").
 * Shown read-only, written back unchanged.
 */
const INLINE_RAW =
  /^(?:<[A-Za-z][A-Za-z0-9+.-]{1,31}:[^\s<>]*>|<[^\s<>@]+@[^\s<>@]+>|<!--[\s\S]*?-->|<\/?[A-Za-z][A-Za-z0-9-]*(?:\s+[A-Za-z_:][\w.:-]*(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s"'=<>`]+))?)*\s*\/?>|\[\^[^\]\s]+\]|\[[^\]\n]*\]\[[^\]\n]*\])/;

export const RawInline = Node.create({
  name: "descriptionRawInline",
  group: "inline",
  inline: true,
  atom: true,
  selectable: true,
  addAttributes() {
    return { source: { default: "" } };
  },
  parseHTML: () => [
    {
      tag: "span[data-description-raw]",
      getAttrs: (element) => ({ source: (element as HTMLElement).textContent ?? "" }),
    },
  ],
  renderHTML({ node }) {
    return [
      "span",
      { "data-description-raw": "", class: "description-raw-inline", contenteditable: "false" },
      sourceOf(node.attrs.source),
    ];
  },
  markdownTokenizer: {
    name: "descriptionRawInline",
    level: "inline",
    start: (src: string) => {
      const match = /<|\[/.exec(src);
      return match ? match.index : -1;
    },
    tokenize: (src: string) => {
      const match = INLINE_RAW.exec(src);
      return match ? { type: "descriptionRawInline", raw: match[0] } : undefined;
    },
  },
  parseMarkdown: (token: MarkdownToken) => ({
    type: "descriptionRawInline",
    attrs: { source: sourceOf(token.raw) },
  }),
  renderMarkdown: (node: { attrs?: { source?: unknown } }) => sourceOf(node.attrs?.source),
});

/** "#12" as a link-looking reference while editing; it stays plain text in the Markdown. */
const TASK_REFERENCE = /(?<![\p{L}\p{N}_&#/@-])#(\d{1,9})(?![\p{L}\p{N}_])/gu;

function referenceDecorations(doc: PMNode): DecorationSet {
  const decorations: Decoration[] = [];
  doc.descendants((node, pos) => {
    if (!node.isText || !node.text) return;
    if (node.marks.some((mark) => mark.type.name === "code" || mark.type.name === "link")) return;
    for (const match of node.text.matchAll(TASK_REFERENCE)) {
      const from = pos + match.index;
      decorations.push(
        Decoration.inline(from, from + match[0].length, {
          class: "description-task-ref",
          "data-task": match[1] ?? "",
        }),
      );
    }
  });
  return DecorationSet.create(doc, decorations);
}

const TaskReferenceLook = Extension.create({
  name: "descriptionTaskReferenceLook",
  addProseMirrorPlugins() {
    return [
      new Plugin({
        key: new PluginKey("descriptionTaskReferenceLook"),
        state: {
          init: (_, state) => referenceDecorations(state.doc),
          apply: (tr, old) => (tr.docChanged ? referenceDecorations(tr.doc) : old),
        },
        props: {
          decorations(state) {
            return this.getState(state);
          },
        },
      }),
    ];
  },
});

export interface DescriptionExtensionConfig {
  /** Read whenever the empty editor paints its placeholder. */
  placeholder: () => string;
  trigger: TriggerStore;
}

/** The extensions of the description editor. */
export function descriptionExtensions(config: DescriptionExtensionConfig): Extensions {
  return [
    StarterKit.configure({
      heading: { levels: [1, 2, 3, 4, 5, 6] },
      underline: false,
      link: {
        openOnClick: false,
        autolink: true,
        linkOnPaste: true,
        defaultProtocol: "https",
      },
    }),
    TaskList,
    TaskItem.configure({ nested: true }),
    FileImage,
    UploadPlaceholder,
    RawBlock,
    RawTable,
    RawDefinitions,
    RawInline,
    DescriptionMarkdown,
    Placeholder.configure({ placeholder: () => config.placeholder() }),
    createMention(config.trigger),
    createEmojiSuggestion(config.trigger),
    createTaskReference(config.trigger),
    createSlashCommand(config.trigger),
    TaskReferenceLook,
  ];
}

/** A GFM table's delimiter row: "| --- | :-: |". */
const TABLE_DELIMITER = /^\s*\|?\s*:?-+:?\s*(?:\|\s*:?-+:?\s*)+\|?\s*$/;

/** Whether Markdown text has a table, which the editor keeps as written. */
export function hasTable(markdown: string): boolean {
  return markdown.split("\n").some((line) => TABLE_DELIMITER.test(line));
}

/** The editor's text, ready to save. */
export function getDescriptionMarkdown(editor: Editor): string {
  return tidyMarkdown(editor.getMarkdown());
}

/** Stored text as this editor writes it back, so a merge compares like with like. */
export function normalizeDescription(editor: Editor, markdown: string): string {
  const manager = editor.markdown;
  return manager
    ? tidyMarkdown(manager.serialize(manager.parse(markdown)))
    : tidyMarkdown(markdown);
}

/**
 * Puts other text in the editor (someone else's save, or a merge) without counting it as the
 * person's change: only the part that differs is replaced, so the caret, the selection and what
 * the person typed keep their places, and Undo never takes the other text back out (it is kept
 * out of the undo history).
 */
export function loadDescription(editor: Editor, markdown: string): void {
  const manager = editor.markdown;
  if (!manager) {
    editor.commands.setContent(markdown, { contentType: "markdown", emitUpdate: false });
    return;
  }
  const next = editor.schema.nodeFromJSON(manager.parse(markdown));
  editor.commands.command(({ tr, state }) => {
    const start = tr.doc.content.findDiffStart(next.content);
    if (start === null) return true;
    const ends = tr.doc.content.findDiffEnd(next.content);
    let endA = ends?.a ?? tr.doc.content.size;
    let endB = ends?.b ?? next.content.size;
    // Repeated text can make the two ends cross: move both past the start.
    const overlap = start - Math.min(endA, endB);
    if (overlap > 0) {
      endA += overlap;
      endB += overlap;
    }
    tr.replace(start, endA, next.slice(start, endB));
    tr.setMeta("addToHistory", false);
    tr.setMeta("preventUpdate", true);
    if (state.storedMarks) tr.setStoredMarks(state.storedMarks);
    return true;
  });
}

/** Text pasted as Markdown: formatting, lists, checklists, images, links, mentions. */
const MARKDOWN_HINT =
  /(?:^|\n) {0,3}(?:[-*+] |\d{1,9}[.)] |#{1,3} |> ?|```|~~~|[-*+] \[[ xX]\] )|\*\*[^*\n]+\*\*|__[^_\n]+__|~~[^~\n]+~~|`[^`\n]+`|!?\[[^\]\n]*\]\([^)\s]+\)|@\[[^\]\s]{1,120}\]/;

export function looksLikeDescriptionMarkdown(text: string): boolean {
  return MARKDOWN_HINT.test(text);
}
