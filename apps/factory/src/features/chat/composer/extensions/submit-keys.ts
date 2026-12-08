// Enter sends; Shift+Enter starts a new line in the same paragraph (a line break, as in Slack).
// Enter does not send inside a code block, while a menu is open (the menu's plugin takes the key
// first), during IME input, or on touch screens, where Enter adds a line and the send button
// sends. "```" (or "```js") then Enter or Shift+Enter starts a code block. Up in an empty editor
// edits your last message.
// After t3code@cba2f06 apps/web/src/components/ComposerPromptEditorTiptap.tsx (its key handling).
import { type CommandProps, type Editor, Extension, isActive } from "@tiptap/core";
import { Plugin, PluginKey } from "@tiptap/pm/state";

export interface SubmitKeyHandlers {
  /** Dialog fields use Enter for a new line and Mod+Enter to submit. */
  multiline?: boolean;
  /** Enter or Mod+Enter. Returns whether the key was used. */
  submit: (editor: Editor) => boolean;
  /** Up in an empty editor. */
  editLast?: (editor: Editor) => boolean;
  /** Escape when no menu is open. Returns whether the key was used. */
  cancel?: (editor: Editor) => boolean;
}

/** Touch-first screens: Enter adds a line there, and nothing grabs focus on its own. */
export function coarsePointer(): boolean {
  return typeof window !== "undefined" && window.matchMedia("(pointer: coarse)").matches;
}

/** A paragraph that is only a code fence, with an optional language: "```" or "```ts". */
const FENCE_LINE = /^```([\w+#.-]*)$/;

/** A command: a paragraph holding only "```lang", cursor at its end, becomes a code block. */
export function fenceToCodeBlock({ state, chain }: CommandProps): boolean {
  const { selection } = state;
  const { $from } = selection;
  if (!selection.empty || $from.parent.type.name !== "paragraph") return false;
  if ($from.parentOffset !== $from.parent.content.size) return false;
  const match = FENCE_LINE.exec($from.parent.textContent);
  if (!match) return false;
  const language = match[1] ?? "";
  return chain()
    .deleteRange({ from: $from.start(), to: $from.pos })
    .setCodeBlock(language ? { language } : undefined)
    .run();
}

/**
 * A command: Shift+Enter on an empty line of a quote leaves the quote. That is an empty
 * paragraph, or the end of a paragraph right after a line break (the break is dropped).
 */
function leaveQuote({ state, chain, commands }: CommandProps): boolean {
  const { selection } = state;
  const { $from } = selection;
  if (!selection.empty || !isActive(state, "blockquote")) return false;
  if ($from.parent.content.size === 0) return commands.liftEmptyBlock();
  const atEnd = $from.parentOffset === $from.parent.content.size;
  if (!atEnd || $from.nodeBefore?.type.name !== "hardBreak") return false;
  return chain()
    .deleteRange({ from: $from.pos - 1, to: $from.pos })
    .splitBlock()
    .liftEmptyBlock()
    .run();
}

export function createSubmitKeys(handlers: SubmitKeyHandlers) {
  return Extension.create({
    name: "submitKeys",
    // After the @ and : menus (200), before lists, code blocks and hard breaks (100).
    priority: 150,
    addKeyboardShortcuts() {
      return {
        // A line break, like Slack. In code it adds a line; in a list it starts the next item
        // (or leaves the list from an empty one); an empty line in a quote leaves the quote.
        "Shift-Enter": ({ editor }) =>
          editor.commands.first(({ commands }) => [
            (props) => fenceToCodeBlock(props),
            () => commands.newlineInCode(),
            () => commands.splitListItem("listItem"),
            (props) => leaveQuote(props),
            () => commands.setHardBreak(),
          ]),
      };
    },
    addProseMirrorPlugins() {
      const editor = this.editor;
      return [
        new Plugin({
          key: new PluginKey("composerSubmitKeys"),
          props: {
            handleKeyDown: (_view, event) => {
              if (event.isComposing || event.keyCode === 229) return false;
              if (event.key === "Enter" && !event.shiftKey && !event.altKey) {
                if (event.metaKey || event.ctrlKey) return handlers.submit(editor);
                if (handlers.multiline || coarsePointer() || editor.isActive("codeBlock"))
                  return false;
                if (editor.commands.command(fenceToCodeBlock)) return true;
                return handlers.submit(editor);
              }
              const plain = !event.shiftKey && !event.altKey && !event.metaKey && !event.ctrlKey;
              if (event.key === "ArrowUp" && plain && editor.isEmpty) {
                return handlers.editLast?.(editor) ?? false;
              }
              if (event.key === "Escape" && plain) return handlers.cancel?.(editor) ?? false;
              return false;
            },
          },
        }),
      ];
    },
  });
}
