// The editor's extensions and its Markdown helpers, without React: the composer, the message
// editor and the tests build the same editor from here. Text goes in and out as Markdown;
// mentions are chips stored as @[actor]; `:` and @ open menus; Enter sends.
// After t3code@cba2f06 apps/web/src/components/ComposerPromptEditorTiptap.tsx.
import { type Editor, type Extensions, InputRule, type JSONContent } from "@tiptap/core";
import CodeBlock from "@tiptap/extension-code-block";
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

/** "```" or "```ts", then a space, typed on a new line after a line break (Shift+Enter). */
const FENCE_AFTER_BREAK = /```([a-z]+)?\s$/;

/** A code block's Markdown: a last line of "```" only closed the block, so it is not code. */
export function renderComposerCodeBlock(
  node: JSONContent,
  h: { renderChildren: (nodes: JSONContent[]) => string },
): string {
  const language = typeof node.attrs?.language === "string" ? node.attrs.language : "";
  const code = node.content ? h.renderChildren(node.content).replace(/(?:^|\n)```$/, "") : "";
  return [`\`\`\`${language}`, code, "```"].join("\n");
}

/**
 * Code blocks as StarterKit's, and also typed after a line break, as in Slack: "line", Shift+Enter,
 * "```ts " puts a code block under the paragraph. A last line of "```" (the person closing the
 * block) is left out of the Markdown, so the block still posts as one.
 */
const ComposerCodeBlock = CodeBlock.extend({
  addInputRules() {
    return [
      ...(this.parent?.() ?? []),
      new InputRule({
        find: FENCE_AFTER_BREAK,
        handler: ({ state, range, match, chain }) => {
          if (state.doc.resolve(range.from).nodeBefore?.type.name !== "hardBreak") return null;
          const language = match[1];
          chain()
            .deleteRange({ from: range.from - 1, to: range.to })
            .splitBlock()
            .setCodeBlock(language ? { language } : undefined)
            .run();
        },
      }),
    ];
  },
  renderMarkdown: renderComposerCodeBlock,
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
      // Code is never spell-checked.
      code: { HTMLAttributes: { spellcheck: "false" } },
      codeBlock: false,
      link: {
        openOnClick: false,
        autolink: false,
        linkOnPaste: true,
        defaultProtocol: "https",
      },
    }),
    ComposerCodeBlock.configure({ HTMLAttributes: { spellcheck: "false" } }),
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
