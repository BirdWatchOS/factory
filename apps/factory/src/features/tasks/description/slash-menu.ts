// The description's / menu (D153), as in Linear: "/" at the start of a line or after a space opens
// it; typing filters; Enter or Tab picks; Escape closes it and leaves the "/". Drawn by the
// description editor with the composer's menu list (features/chat/composer/suggestion-menu.tsx).
import { type Editor, Extension, type Range } from "@tiptap/core";
import { PluginKey } from "@tiptap/pm/state";
import { Suggestion } from "@tiptap/suggestion";

import { allowOutsideCode } from "~/features/chat/composer/extensions/mention";
import { suggestionRenderer, type TriggerStore } from "~/features/chat/composer/use-trigger-state";

import { allowTaskPickerAt } from "./task-ref-suggestion";

export type SlashItemId =
  | "heading1"
  | "heading2"
  | "heading3"
  | "bulletList"
  | "orderedList"
  | "taskList"
  | "codeBlock"
  | "blockquote"
  | "divider"
  | "file"
  | "mention"
  | "task";

export interface SlashItem {
  id: SlashItemId;
  label: string;
  /** Other words that find it. */
  keywords: string[];
  /** The Markdown shortcut that does the same, shown at the row's end. */
  hint: string;
}

export const SLASH_ITEMS: readonly SlashItem[] = [
  { id: "heading1", label: "Heading 1", keywords: ["h1", "title"], hint: "#" },
  { id: "heading2", label: "Heading 2", keywords: ["h2", "subtitle"], hint: "##" },
  { id: "heading3", label: "Heading 3", keywords: ["h3"], hint: "###" },
  { id: "bulletList", label: "Bulleted list", keywords: ["ul", "bullet", "unordered"], hint: "-" },
  { id: "orderedList", label: "Numbered list", keywords: ["ol", "ordered", "1."], hint: "1." },
  { id: "taskList", label: "Checklist", keywords: ["todo", "task", "checkbox"], hint: "[]" },
  { id: "codeBlock", label: "Code block", keywords: ["code", "snippet", "pre"], hint: "```" },
  { id: "blockquote", label: "Quote", keywords: ["blockquote", "citation"], hint: ">" },
  { id: "divider", label: "Divider", keywords: ["hr", "rule", "line", "separator"], hint: "---" },
  { id: "file", label: "Image or file", keywords: ["upload", "picture", "attach"], hint: "" },
  { id: "mention", label: "Mention a person", keywords: ["@", "person", "people"], hint: "@" },
  { id: "task", label: "Link a task", keywords: ["#", "issue", "reference"], hint: "#" },
];

/**
 * The items whose label or keywords start with a word of the query, in menu order. With files
 * turned off on the server, "Image or file" is left out.
 */
export function filterSlashItems(query: string, { files = true } = {}): SlashItem[] {
  const q = query.trim().toLowerCase();
  const items = files ? SLASH_ITEMS : SLASH_ITEMS.filter((item) => item.id !== "file");
  if (q === "") return [...items];
  return items.filter((item) =>
    [item.label, ...item.keywords].some(
      (word) =>
        word
          .toLowerCase()
          .split(/\s+/)
          .some((part) => part.startsWith(q)) || word.toLowerCase().startsWith(q),
    ),
  );
}

export interface SlashPick {
  id: SlashItemId;
}

/** What the editor does for an item the menu cannot do alone: the file picker. */
export interface SlashActions {
  openFilePicker: () => void;
}

/** Runs a / menu item in place of the typed "/query". */
export function runSlashItem(
  editor: Editor,
  range: Range,
  id: SlashItemId,
  actions: SlashActions,
): void {
  const chain = editor.chain().focus().deleteRange(range);
  switch (id) {
    case "heading1":
      chain.setNode("heading", { level: 1 }).run();
      return;
    case "heading2":
      chain.setNode("heading", { level: 2 }).run();
      return;
    case "heading3":
      chain.setNode("heading", { level: 3 }).run();
      return;
    case "bulletList":
      chain.toggleBulletList().run();
      return;
    case "orderedList":
      chain.toggleOrderedList().run();
      return;
    case "taskList":
      chain.toggleTaskList().run();
      return;
    case "codeBlock":
      chain.toggleCodeBlock().run();
      return;
    case "blockquote":
      chain.toggleBlockquote().run();
      return;
    case "divider":
      chain.setHorizontalRule().run();
      return;
    case "file":
      chain.run();
      actions.openFilePicker();
      return;
    case "mention":
      chain.insertContent({ type: "text", text: "@" }).run();
      return;
    case "task":
      // The # picker opens here even at the start of a line, where "# " is otherwise a heading.
      allowTaskPickerAt(editor, range.from);
      chain.insertContent({ type: "text", text: "#" }).run();
      return;
  }
}

/** Where the editor puts its SlashActions: editor.storage.descriptionSlash.actions. */
export interface SlashStorage {
  actions: SlashActions | null;
}

const NO_ACTIONS: SlashActions = { openFilePicker: () => {} };

/** The / trigger. Picking an item runs it in place of the typed "/query" (runSlashItem). */
export function createSlashCommand(trigger: TriggerStore) {
  return Extension.create({
    name: "descriptionSlash",
    priority: 200,
    addProseMirrorPlugins() {
      return [
        Suggestion<unknown, SlashPick>({
          editor: this.editor,
          char: "/",
          pluginKey: new PluginKey("descriptionSlash"),
          allowedPrefixes: [" ", "\u00a0"],
          allow: (props) => {
            if (!allowOutsideCode(props)) return false;
            // Not inside a link or a word such as "and/or".
            const before = props.state.doc.textBetween(
              Math.max(0, props.range.from - 1),
              props.range.from,
            );
            return before === "" || /\s/.test(before);
          },
          items: () => [],
          // The menu calls state.pick with the item; the range is the typed "/query".
          command: ({ editor, range, props }) => {
            const storage = editor.storage as unknown as { descriptionSlash?: SlashStorage };
            runSlashItem(editor, range, props.id, storage.descriptionSlash?.actions ?? NO_ACTIONS);
          },
          render: suggestionRenderer(trigger, "slash"),
        }),
      ];
    },
    addStorage(): SlashStorage {
      return { actions: null };
    },
  });
}
