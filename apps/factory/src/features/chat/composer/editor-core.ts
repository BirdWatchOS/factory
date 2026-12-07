// The editor's extensions and its Markdown helpers, without React: the composer, the message
// editor and the tests build the same editor from here. Text goes in and out as Markdown;
// mentions are chips stored as @[actor]; `:` and @ open menus; Enter sends.
// After t3code@cba2f06 apps/web/src/components/ComposerPromptEditorTiptap.tsx.
import type { Editor, Extensions } from "@tiptap/core";
import { Placeholder } from "@tiptap/extensions";
import { Markdown } from "@tiptap/markdown";
import type { Node as PMNode } from "@tiptap/pm/model";
import StarterKit from "@tiptap/starter-kit";

import { createEmojiSuggestion } from "./extensions/emoji-suggestion";
import { createMention } from "./extensions/mention";
import { createSlackShortcuts } from "./extensions/slack-shortcuts";
import { createSubmitKeys, type SubmitKeyHandlers } from "./extensions/submit-keys";
import { applyTidyEscaping, tidyMarkdown } from "./markdown";
import type { TriggerStore } from "./use-trigger-state";

/** Markdown with escaping that leaves snake_case, & and < alone (see markdown.ts). */
const ComposerMarkdown = Markdown.extend({
  onBeforeCreate(event) {
    this.parent?.(event);
    if (this.editor.markdown) applyTidyEscaping(this.editor.markdown);
  },
});

/**
 * Extensions whose typing shortcuts stay on ("**bold**", "- " lists, "```" code). Headings and
 * rules exist only so stored messages keep them when edited; "# " and "---" stay plain text.
 */
export const INPUT_RULES = [
  "bold",
  "italic",
  "strike",
  "code",
  "codeBlock",
  "blockquote",
  "bulletList",
  "orderedList",
  "listItem",
  "emojiSuggestion",
];

export interface ComposerExtensionConfig {
  /** Read whenever the empty editor paints its placeholder. */
  placeholder: () => string;
  trigger: TriggerStore;
  keys: SubmitKeyHandlers;
  /** Mod+Shift+U. */
  onLink: (editor: Editor) => boolean;
}

/** The extensions of every composer editor. Pass them with `enableInputRules: INPUT_RULES`. */
export function composerExtensions(config: ComposerExtensionConfig): Extensions {
  return [
    StarterKit.configure({
      heading: { levels: [1, 2, 3, 4, 5, 6] },
      underline: false,
      link: {
        openOnClick: false,
        autolink: false,
        linkOnPaste: true,
        defaultProtocol: "https",
      },
    }),
    ComposerMarkdown,
    Placeholder.configure({ placeholder: () => config.placeholder() }),
    createMention(config.trigger),
    createEmojiSuggestion(config.trigger),
    createSubmitKeys(config.keys),
    createSlackShortcuts({ link: config.onLink }),
  ];
}

/** The editor's text, ready to send or store. */
export function getComposerMarkdown(editor: Editor): string {
  return tidyMarkdown(editor.getMarkdown());
}

/** A document's text, for a draft save that runs after the editor may be gone. */
export function serializeDoc(editor: Editor, doc: PMNode): string {
  const manager = editor.markdown;
  return manager ? tidyMarkdown(manager.serialize(doc.toJSON())) : "";
}

/**
 * Stored text as this editor would write it back: the same text the editor holds after loading
 * it. "* one" becomes "- one", "_it_" becomes "*it*" and so on, without changing what it means.
 */
export function normalizeMarkdown(editor: Editor, markdown: string): string {
  const manager = editor.markdown;
  return manager
    ? tidyMarkdown(manager.serialize(manager.parse(markdown)))
    : tidyMarkdown(markdown);
}

/** Replaces the text without saving it as a draft change. */
export function loadMarkdown(editor: Editor, markdown: string): void {
  editor.commands.setContent(markdown, { contentType: "markdown", emitUpdate: false });
}

/** Repaints the placeholder after its text changed (it only repaints on a transaction). */
export function refreshPlaceholder(editor: Editor): void {
  if (editor.isDestroyed) return;
  editor.view.dispatch(editor.state.tr.setMeta("composerPlaceholder", true));
}
