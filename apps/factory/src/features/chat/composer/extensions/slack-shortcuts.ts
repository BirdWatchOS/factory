// Slack's formatting keys, on top of Tiptap's own (Mod+B, Mod+I, Mod+E code, Mod+Shift+7 and 8
// lists, Mod+Shift+B quote, Mod+Alt+C code block).
import { type Editor, Extension } from "@tiptap/core";

export interface SlackShortcutHandlers {
  /** Mod+Shift+U: edit the link at the cursor, or add one. */
  link: (editor: Editor) => boolean;
}

export function createSlackShortcuts(handlers: SlackShortcutHandlers) {
  return Extension.create({
    name: "slackShortcuts",
    priority: 150,
    addKeyboardShortcuts() {
      return {
        "Mod-Shift-x": ({ editor }) => editor.commands.toggleStrike(),
        "Mod-Shift-c": ({ editor }) => editor.commands.toggleCode(),
        "Mod-Alt-Shift-c": ({ editor }) => editor.commands.toggleCodeBlock(),
        "Mod-Shift-9": ({ editor }) => editor.commands.toggleBlockquote(),
        "Mod-Shift-7": ({ editor }) => editor.commands.toggleOrderedList(),
        "Mod-Shift-8": ({ editor }) => editor.commands.toggleBulletList(),
        "Mod-Shift-u": ({ editor }) => handlers.link(editor),
      };
    },
  });
}
