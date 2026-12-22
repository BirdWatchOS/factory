// The task description editor's extensions and Markdown helpers, without React (D153): the task
// panel's editor, the New task dialog's description and the tests build the same editor from here.
// Text goes in and out as Markdown; headings, lists, checklists, code, quotes, dividers, links,
// images of the task's own files, @mentions (stored as @[actor]), #task links (with the task's
// status glyph), : emoji and the / menu. Markdown the editor does not model (raw HTML, comments, tables, footnotes, link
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
  textblockTypeInputRule,
} from "@tiptap/core";
import CodeBlock from "@tiptap/extension-code-block";
import Image, { type ImageOptions } from "@tiptap/extension-image";
import { BulletList, TaskItem, TaskList } from "@tiptap/extension-list";
import Paragraph from "@tiptap/extension-paragraph";
import { Placeholder } from "@tiptap/extensions";
import { Markdown } from "@tiptap/markdown";
import {
  type DOMOutputSpec,
  DOMSerializer,
  Fragment,
  type Node as PMNode,
  type Schema,
} from "@tiptap/pm/model";
import { Plugin, PluginKey, type Transaction } from "@tiptap/pm/state";
import type { StepMap } from "@tiptap/pm/transform";
import { Decoration, DecorationSet } from "@tiptap/pm/view";
import { ReactNodeViewRenderer } from "@tiptap/react";
import StarterKit from "@tiptap/starter-kit";

import { statusGlyphElement, type TaskStatus } from "~/components/task-status";
import { createEmojiSuggestion } from "~/features/chat/composer/extensions/emoji-suggestion";
import { createMention } from "~/features/chat/composer/extensions/mention";
import { applyTidyEscaping, tidyMarkdown } from "~/features/chat/composer/markdown";
import type { TriggerStore } from "~/features/chat/composer/use-trigger-state";
import { fileUrl } from "~/features/files/file-urls";

import { CodeBlockView } from "./code-block-view";
import { codeHighlightPlugin } from "./code-highlight";
import { revealCodeCaretPlugin } from "./editor-code-carry";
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

/** Whether the task carries file `id`: only then does its image show in the editor. */
export type CarriedFile = (id: string) => boolean;

/** The address an image of file `id` loads from in the editor. */
export type ImageSource = (id: string) => string;

/**
 * How an image node looks: an image of one of the app's files the task carries; a file the task
 * does not carry (removed from the task) as its name in link style, as the read-only view and
 * History show it; any other address as its alt text, never loaded.
 */
function fileImageSpec(
  HTMLAttributes: Record<string, unknown>,
  extra: Record<string, unknown>,
  carried: CarriedFile | null,
  source: ImageSource = (id) => fileUrl(id),
): DOMOutputSpec {
  const id = fileIdOfSrc(HTMLAttributes.src);
  const alt = typeof HTMLAttributes.alt === "string" ? HTMLAttributes.alt : "";
  if (!id) {
    return [
      "span",
      { class: "description-image-blocked", title: String(HTMLAttributes.src) },
      alt || "image",
    ];
  }
  if (carried && !carried(id)) {
    return ["span", { class: "description-image-removed", "data-file": id }, alt || "file"];
  }
  return [
    "img",
    mergeAttributes(extra, HTMLAttributes, {
      src: source(id),
      "data-file": id,
      class: "description-image",
    }),
  ];
}

const fileImagesKey = new PluginKey<DecorationSet>("descriptionFileImages");

/** The mark of one image of an app file, or null. */
function fileImageMark(node: PMNode, pos: number, carried: CarriedFile): Decoration | null {
  if (node.type.name !== "image") return null;
  const id = fileIdOfSrc(node.attrs.src);
  return id ? Decoration.node(pos, pos + node.nodeSize, {}, { carried: carried(id) }) : null;
}

/**
 * Marks each image of an app file with whether the task carries it now. The marks change nothing
 * on screen; a changed one makes the editor draw that image again (FileImage's node view).
 */
function fileImageMarks(doc: PMNode, carried: CarriedFile): DecorationSet {
  const decorations: Decoration[] = [];
  doc.descendants((node, pos) => {
    const mark = fileImageMark(node, pos, carried);
    if (mark) decorations.push(mark);
  });
  return DecorationSet.create(doc, decorations);
}

/**
 * The marks after an edit: the old ones move with the text, and only the changed ranges are read
 * again, so a keystroke does not walk the whole description. A step that moves no text (an
 * attribute or a mark changed) reads the whole text again.
 */
function remapFileImageMarks(
  tr: Transaction,
  old: DecorationSet,
  carried: CarriedFile,
): DecorationSet {
  if (tr.mapping.maps.some(isEmptyMap)) {
    return fileImageMarks(tr.doc, carried);
  }
  let set = old.map(tr.mapping, tr.doc);
  const size = tr.doc.content.size;
  tr.mapping.maps.forEach((map, index) => {
    // Where the step's new text is in the final text: later steps may have moved it.
    const after = tr.mapping.slice(index + 1);
    map.forEach((_oldStart, _oldEnd, newStart, newEnd) => {
      // One more on each side: an image right beside the change is found and marked again too.
      const from = Math.max(0, after.map(newStart, -1) - 1);
      const to = Math.min(size, after.map(newEnd, 1) + 1);
      set = set.remove(set.find(from, to));
      const marks: Decoration[] = [];
      tr.doc.nodesBetween(from, to, (node, pos) => {
        const mark = fileImageMark(node, pos, carried);
        if (mark) marks.push(mark);
      });
      set = set.add(tr.doc, marks);
    });
  });
  return set;
}

/** Whether a step's map moves no text. */
function isEmptyMap(map: StepMap): boolean {
  let empty = true;
  map.forEach(() => {
    empty = false;
  });
  return empty;
}

/** Draws the images again after the task's files changed (one was removed from the task). */
export function refreshFileImages(editor: Editor): void {
  editor.commands.command(({ tr }) => {
    tr.setMeta(fileImagesKey, true).setMeta("addToHistory", false);
    return true;
  });
}

/**
 * Images, inline, only of the app's own files (/api/files/<id>): they load through the session
 * file route. With `carried` (the task panel's editor), a file the task no longer carries shows
 * as its name, as the read-only view shows it, so the editor swaps in without the text changing.
 * Copies and the Markdown keep the image as written.
 */
const FileImage = Image.extend<
  ImageOptions & { carried: CarriedFile | null; source: ImageSource | null }
>({
  addOptions() {
    return { ...this.parent!(), carried: null, source: null };
  },
  renderHTML({ HTMLAttributes }) {
    return fileImageSpec(HTMLAttributes, this.options.HTMLAttributes, null);
  },
  addProseMirrorPlugins() {
    const carried = this.options.carried;
    if (!carried) return [];
    return [
      new Plugin<DecorationSet>({
        key: fileImagesKey,
        state: {
          init: (_, state) => fileImageMarks(state.doc, carried),
          apply: (tr, old) => {
            if (tr.getMeta(fileImagesKey)) return fileImageMarks(tr.doc, carried);
            return tr.docChanged ? remapFileImageMarks(tr, old, carried) : old;
          },
        },
        props: {
          decorations(state) {
            return this.getState(state);
          },
        },
      }),
    ];
  },
  addNodeView() {
    const carried = this.options.carried;
    const source = this.options.source ?? undefined;
    const extra = this.options.HTMLAttributes;
    if (!carried) return null;
    return ({ node, HTMLAttributes }) => {
      const id = fileIdOfSrc(node.attrs.src);
      const shown = id ? carried(id) : false;
      const { dom } = DOMSerializer.renderSpec(
        document,
        fileImageSpec(HTMLAttributes, extra, carried, source),
      );
      return {
        dom,
        // Drawn again (a new view) when the image changes, or the task gains or loses its file.
        update: (next) => next === node && (id ? carried(id) : false) === shown,
      };
    };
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

/** A task's status by its number, when this tab knows it. */
export type TaskStatusOf = (id: string) => TaskStatus | undefined;

/** The task numbers the text refers to (#12), outside code and links. */
export function taskReferencesIn(doc: PMNode): string[] {
  const found = new Set<string>();
  doc.descendants((node) => {
    if (!node.isText || !node.text) return;
    if (node.marks.some((mark) => mark.type.name === "code" || mark.type.name === "link")) return;
    for (const match of node.text.matchAll(TASK_REFERENCE)) found.add(match[1] ?? "");
  });
  return [...found];
}

/** The task statuses the #12 links show, by number, read once each (none known: undefined). */
type KnownStatuses = ReadonlyMap<string, TaskStatus | undefined>;

interface ReferenceLook {
  decorations: DecorationSet;
  statuses: KnownStatuses;
}

/**
 * The #12 links' look. A status is read from `statusOf` only for a number not yet known, so a
 * keystroke reads at most the task it just made: the statuses change through
 * refreshTaskReferences.
 */
function referenceLook(doc: PMNode, known: KnownStatuses, statusOf: TaskStatusOf): ReferenceLook {
  const statuses = new Map(known);
  const decorations: Decoration[] = [];
  doc.descendants((node, pos) => {
    if (!node.isText || !node.text) return;
    if (node.marks.some((mark) => mark.type.name === "code" || mark.type.name === "link")) return;
    for (const match of node.text.matchAll(TASK_REFERENCE)) {
      const from = pos + match.index;
      const id = match[1] ?? "";
      if (!statuses.has(id)) statuses.set(id, statusOf(id));
      const status = statuses.get(id);
      // The task's status glyph before the number, as the read-only view shows it.
      if (status) {
        decorations.push(
          Decoration.widget(
            from,
            () => {
              const glyph = statusGlyphElement(status);
              glyph.classList.add("description-task-glyph");
              return glyph;
            },
            { side: -1, key: `task-${id}-${status}`, ignoreSelection: true },
          ),
        );
      }
      decorations.push(
        Decoration.inline(from, from + match[0].length, {
          class: "description-task-ref",
          "data-task": id,
        }),
      );
    }
  });
  return { decorations: DecorationSet.create(doc, decorations), statuses };
}

const referenceLookKey = new PluginKey<ReferenceLook>("descriptionTaskReferenceLook");

/**
 * Draws the #12 links again with these statuses (useTaskReferenceRefresh), or, without them,
 * with every status read again.
 */
export function refreshTaskReferences(editor: Editor, statuses?: KnownStatuses): void {
  editor.commands.command(({ tr }) => {
    tr.setMeta(referenceLookKey, statuses ?? new Map()).setMeta("addToHistory", false);
    return true;
  });
}

function createTaskReferenceLook(statusOf: TaskStatusOf) {
  return Extension.create({
    name: "descriptionTaskReferenceLook",
    addProseMirrorPlugins() {
      return [
        new Plugin<ReferenceLook>({
          key: referenceLookKey,
          state: {
            init: (_, state) => referenceLook(state.doc, new Map(), statusOf),
            apply: (tr, old) => {
              const refreshed = tr.getMeta(referenceLookKey) as KnownStatuses | undefined;
              if (refreshed) return referenceLook(tr.doc, refreshed, statusOf);
              return tr.docChanged ? referenceLook(tr.doc, old.statuses, statusOf) : old;
            },
          },
          props: {
            decorations(state) {
              return this.getState(state)?.decorations;
            },
          },
        }),
      ];
    },
  });
}

// ---------- lists next to lists ----------

/** Lists whose items Markdown marks with a bullet: bullets and checklists. */
const BULLET_LISTS = new Set(["bulletList", "taskList"]);
/** The bullet each list was written with, by the list's node as it was serialized. */
const listBullets = new WeakMap<object, "-" | "*">();

/**
 * A bullet list or checklist as Markdown, each item marked "-", or "*" when the list comes right
 * after another bullet list or checklist marked "-". Markdown reads two lists with the same bullet
 * and only a blank line between them as one list ("- a", "", "- [ ] b" is one list of two
 * items), so the read-only view, the board's MCP server and any other Markdown reader would see
 * one list where the editor has two; a change of bullet ends a list everywhere.
 */
export function renderBulletList(
  node: JSONContent,
  h: { renderChildren: (nodes: JSONContent[], separator?: string) => string },
  context: { previousNode?: unknown } | undefined,
): string {
  if (!node.content) return "";
  const previous = context?.previousNode;
  const after =
    typeof previous === "object" &&
    previous !== null &&
    BULLET_LISTS.has(String((previous as JSONContent).type))
      ? (listBullets.get(previous) ?? "-")
      : null;
  const bullet = after === "-" ? "*" : "-";
  listBullets.set(node, bullet);
  const markdown = h.renderChildren(node.content, "\n");
  // Items start their lines; everything inside an item is indented under it.
  return bullet === "-" ? markdown : markdown.replace(/^- /gm, "* ");
}

const DescriptionBulletList = BulletList.extend({
  renderMarkdown: renderBulletList,
});

const DescriptionTaskList = TaskList.extend({
  renderMarkdown: renderBulletList,
});

/**
 * Paragraphs whose only content is an image stay paragraphs that hold the image. TipTap's own
 * parser turns them into a bare image, for editors whose images are blocks; here images are
 * inline, so a bare image would not fit, and two images on their own lines would end up joined.
 */
const DescriptionParagraph = Paragraph.extend({
  parseMarkdown(token, helpers) {
    const tokens = token.tokens ?? [];
    if (tokens.length === 1 && tokens[0]?.type === "image") {
      return helpers.createNode("paragraph", undefined, helpers.parseInline(tokens));
    }
    return this.parent?.(token, helpers) ?? [];
  },
});

/**
 * Code blocks start with ``` and a space, or ``` and Enter; a language is taken only with Enter
 * (```ts then Enter). So ``` then "const x = 1;" never takes "const" as the language: the
 * text stays as typed.
 */
const DescriptionCodeBlock = CodeBlock.extend({
  // Highlighted as the read-only view highlights it (code-highlight.ts), with the caret kept in
  // view as it moves (editor-code-carry.ts).
  addProseMirrorPlugins() {
    return [...(this.parent?.() ?? []), codeHighlightPlugin(), revealCodeCaretPlugin()];
  },
  // Drawn in Streamdown's frame, as the read-only view draws it (code-block-view.tsx).
  addNodeView() {
    return ReactNodeViewRenderer(CodeBlockView, {
      className: "description-code-block",
      contentDOMElementTag: "span",
    });
  },
  addInputRules() {
    return [
      textblockTypeInputRule({ find: /^```[ \t]$/, type: this.type }),
      textblockTypeInputRule({
        find: /^```([a-z0-9+#-]+)?\n$/,
        type: this.type,
        getAttributes: (match) => ({ language: match[1] }),
      }),
      textblockTypeInputRule({ find: /^~~~[ \t]$/, type: this.type }),
      textblockTypeInputRule({
        find: /^~~~([a-z0-9+#-]+)?\n$/,
        type: this.type,
        getAttributes: (match) => ({ language: match[1] }),
      }),
    ];
  },
});

export interface DescriptionExtensionConfig {
  /** Read whenever the empty editor paints its placeholder. */
  placeholder: () => string;
  trigger: TriggerStore;
  /** A task's status, for the glyph before each #12; none drawn without it. */
  taskStatus?: TaskStatusOf;
  /**
   * Whether the task carries a file (the task panel's editor): an image of a file it does not
   * carry shows as the file's name. Without it, every image of the app's files shows.
   */
  carried?: CarriedFile;
  /**
   * Where the editor loads an image of a file from (with `carried`), so it shows the same picture
   * as the read-only view. The file's original without it.
   */
  imageSource?: ImageSource;
}

/** The extensions of the description editor. */
export function descriptionExtensions(config: DescriptionExtensionConfig): Extensions {
  return [
    StarterKit.configure({
      heading: { levels: [1, 2, 3, 4, 5, 6] },
      underline: false,
      // Code is never spell-checked; a code block's pre says so in code-block-view.tsx.
      code: { HTMLAttributes: { spellcheck: "false" } },
      codeBlock: false,
      paragraph: false,
      bulletList: false,
      link: {
        openOnClick: false,
        autolink: true,
        linkOnPaste: true,
        defaultProtocol: "https",
      },
    }),
    DescriptionParagraph,
    DescriptionCodeBlock,
    DescriptionBulletList,
    DescriptionTaskList,
    TaskItem.configure({ nested: true }),
    FileImage.configure({ carried: config.carried ?? null, source: config.imageSource ?? null }),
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
    createTaskReferenceLook(config.taskStatus ?? (() => undefined)),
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
 * A node made valid for the schema. Markdown parses into JSON that ProseMirror takes without a
 * check, and some of it does not fit: an empty list item or quote ("1. ", "> ") has no paragraph,
 * and a document made elsewhere can hold a bare image beside the blocks. Such a document breaks
 * the next change made around it ("Called contentMatchAt on a node with invalid content", from a
 * paste, a drop or the trailing paragraph). A bare image among blocks goes into a paragraph of its
 * own, as it stood on a line of its own; other runs of inline nodes go into one paragraph each;
 * and what a node needs but lacks is filled in.
 */
function repairNode(schema: Schema, node: PMNode): PMNode {
  if (node.isText || node.isAtom) return node;
  const children: PMNode[] = [];
  node.content.forEach((child) => children.push(repairNode(schema, child)));
  let content = Fragment.from(children);
  if (!node.type.validContent(content)) {
    if (node.type.inlineContent) {
      content = Fragment.from(children.filter((child) => child.isInline));
    } else {
      const blocks: PMNode[] = [];
      let run: PMNode[] = [];
      const flush = () => {
        if (run.length > 0) blocks.push(schema.nodes.paragraph!.create(null, run));
        run = [];
      };
      for (const child of children) {
        if (child.isInline && child.type.name === "image") {
          flush();
          run.push(child);
          flush();
        } else if (child.isInline) run.push(child);
        else {
          flush();
          blocks.push(child);
        }
      }
      flush();
      content = Fragment.from(blocks);
    }
  }
  if (node.type.validContent(content)) return node.type.create(node.attrs, content, node.marks);
  return (
    node.type.createAndFill(node.attrs, content, node.marks) ??
    node.type.createAndFill(node.attrs, null, node.marks) ??
    node
  );
}

/** Markdown as a document that fits the editor's schema (repairNode). */
export function parseDescription(editor: Editor, markdown: string): PMNode {
  const manager = editor.markdown;
  const doc = editor.schema.nodeFromJSON(
    manager ? manager.parse(markdown) : { type: "doc", content: [{ type: "paragraph" }] },
  );
  return validDoc(editor.schema, doc);
}

/** The document itself when it fits the schema, else repaired (repairNode). */
export function validDoc(schema: Schema, doc: PMNode): PMNode {
  try {
    doc.check();
    return doc;
  } catch {
    return repairNode(schema, doc);
  }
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
  const next = parseDescription(editor, markdown);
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
