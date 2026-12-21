// The task description editor's extensions and Markdown helpers, without React (D153): the
// editor, the New task dialog and the tests build the same editor from here. Text goes in and out
// as Markdown; headings 1-3, lists, checklists, code, quotes, dividers, links, images of the
// task's own files, @mentions (stored as @[actor]), #task links, : emoji and the / menu. Every
// Markdown shortcut types on here (# , - , 1. , [] , ``` , > , --- , **b** ...); the reply
// composer keeps its own smaller set (features/chat/composer/editor-core.ts INPUT_RULES).
// After t3code@cba2f06 apps/web/src/components/ComposerPromptEditorTiptap.tsx.
import { type Editor, Extension, type Extensions, mergeAttributes, Node } from "@tiptap/core";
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
      heading: { levels: [1, 2, 3] },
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

/** Whether Markdown text has a table, which the editor cannot hold yet. */
export function hasTable(markdown: string): boolean {
  return markdown.split("\n").some((line) => TABLE_DELIMITER.test(line));
}

/**
 * Tables are not in this release: each table (its header, delimiter and rows) is kept as text in
 * a code block, so nothing is dropped. Fenced code is left alone.
 */
export function tablesAsCode(markdown: string): string {
  const lines = markdown.split("\n");
  const out: string[] = [];
  let fence: string | null = null;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!;
    const marker = /^ {0,3}(`{3,}|~{3,})/.exec(line)?.[1];
    if (fence) {
      out.push(line);
      if (marker && marker[0] === fence[0] && marker.length >= fence.length) fence = null;
      continue;
    }
    if (marker) {
      fence = marker;
      out.push(line);
      continue;
    }
    const next = lines[i + 1];
    if (line.includes("|") && next !== undefined && TABLE_DELIMITER.test(next)) {
      let end = i + 2;
      while (end < lines.length && lines[end]!.includes("|") && lines[end]!.trim() !== "") end++;
      out.push("```", ...lines.slice(i, end), "```");
      i = end - 1;
      continue;
    }
    out.push(line);
  }
  return out.join("\n");
}

/** The editor's text, ready to save. */
export function getDescriptionMarkdown(editor: Editor): string {
  return tidyMarkdown(editor.getMarkdown());
}

/** Stored text as this editor writes it back, so a merge compares like with like. */
export function normalizeDescription(editor: Editor, markdown: string): string {
  const manager = editor.markdown;
  return manager
    ? tidyMarkdown(manager.serialize(manager.parse(tablesAsCode(markdown))))
    : tidyMarkdown(markdown);
}

/** Replaces the text without counting it as a change. */
export function loadDescription(editor: Editor, markdown: string): void {
  editor.commands.setContent(tablesAsCode(markdown), {
    contentType: "markdown",
    emitUpdate: false,
  });
}

/** Text pasted as Markdown: formatting, lists, checklists, images, links, mentions. */
const MARKDOWN_HINT =
  /(?:^|\n) {0,3}(?:[-*+] |\d{1,9}[.)] |#{1,3} |> ?|```|~~~|[-*+] \[[ xX]\] )|\*\*[^*\n]+\*\*|__[^_\n]+__|~~[^~\n]+~~|`[^`\n]+`|!?\[[^\]\n]*\]\([^)\s]+\)|@\[[^\]\s]{1,120}\]/;

export function looksLikeDescriptionMarkdown(text: string): boolean {
  return MARKDOWN_HINT.test(text);
}
