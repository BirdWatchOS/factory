// The description editor's Markdown: every block it holds comes back out as the Markdown it came
// in as, and the shortcuts type the blocks. The editor runs headless, as in the composer's tests.
import { Editor, type JSONContent } from "@tiptap/core";
import { Selection } from "@tiptap/pm/state";
import { afterEach, describe, expect, it } from "vitest";

import { createTriggerStore } from "~/features/chat/composer/use-trigger-state";

import {
  descriptionExtensions,
  fileIdOfSrc,
  getDescriptionMarkdown,
  hasTable,
  loadDescription,
  normalizeDescription,
  tablesAsCode,
} from "./extensions";
import { fileContent } from "./file-image";

const EMPTY_DOC: JSONContent = { type: "doc", content: [{ type: "paragraph" }] };
const open: Editor[] = [];

afterEach(() => {
  for (const editor of open.splice(0)) editor.destroy();
});

function makeEditor(markdown = ""): Editor {
  const editor = new Editor({
    content: EMPTY_DOC,
    extensions: descriptionExtensions({ placeholder: () => "", trigger: createTriggerStore() }),
  });
  editor.view.updateState(editor.state.reconfigure({ plugins: editor.extensionManager.plugins }));
  if (markdown !== "") loadDescription(editor, markdown);
  editor.commands.setTextSelection(Selection.atEnd(editor.state.doc).from);
  open.push(editor);
  return editor;
}

function typeText(editor: Editor, text: string): void {
  for (const char of text) {
    const { from, to } = editor.state.selection;
    const insert = () => editor.state.tr.insertText(char, from, to);
    const handled = editor.state.plugins.some(
      (plugin) =>
        plugin.props.handleTextInput?.call(plugin, editor.view, from, to, char, insert) === true,
    );
    if (!handled) editor.view.dispatch(insert());
  }
}

const ROUND_TRIP: Array<[string, string]> = [
  ["heading 1", "# Plan"],
  ["heading 2", "## Steps"],
  ["heading 3", "### Notes"],
  ["paragraph with marks", "Some **bold**, *italic*, ~~gone~~ and `code`."],
  ["link", "See [the doc](https://example.com/doc)."],
  ["bulleted list", "- one\n- two"],
  ["numbered list", "1. one\n2. two"],
  ["checklist", "- [ ] open\n- [x] done"],
  ["nested checklist", "- [ ] parent\n  - [x] child"],
  ["code block", "```ts\nconst a = 1;\n```"],
  ["quote", "> quoted"],
  ["divider", "above\n\n---\n\nbelow"],
  ["mention", "Ask @[user:maya]."],
  ["task reference", "Blocked by #12."],
  ["image of a file", "![shot.png](/api/files/att_abcdefghijklmnop)"],
  ["file link", "[notes.txt](/api/files/att_abcdefghijklmnop)"],
];

describe("the description's Markdown", () => {
  it.each(ROUND_TRIP)("keeps a %s", (_name, markdown) => {
    expect(getDescriptionMarkdown(makeEditor(markdown))).toBe(markdown);
  });

  it("normalizes stored text the way the editor writes it", () => {
    const editor = makeEditor();
    expect(normalizeDescription(editor, "* one\n* two")).toBe("- one\n- two");
  });

  it("keeps a table as text in a code block", () => {
    const table = "| a | b |\n| --- | --- |\n| 1 | 2 |";
    expect(hasTable(table)).toBe(true);
    expect(tablesAsCode(`Before\n\n${table}\n\nAfter`)).toBe(
      `Before\n\n\`\`\`\n${table}\n\`\`\`\n\nAfter`,
    );
    expect(tablesAsCode("```\n| a |\n| - |\n```")).toBe("```\n| a |\n| - |\n```");
    expect(getDescriptionMarkdown(makeEditor(table))).toBe(`\`\`\`\n${table}\n\`\`\``);
  });

  it("writes no Markdown for an upload in progress", () => {
    const editor = makeEditor("Text");
    editor.commands.insertContent({
      type: "descriptionUpload",
      attrs: { localId: "l1", name: "a.png" },
    });
    expect(getDescriptionMarkdown(editor)).toBe("Text");
  });

  it("turns a finished file into an image or a link with no session tag", () => {
    expect(
      fileContent({ name: "a.png", type: "image/png", fileId: "att_abcdefghijklmnop" }),
    ).toEqual({
      type: "image",
      attrs: { src: "/api/files/att_abcdefghijklmnop", alt: "a.png" },
    });
    expect(
      fileContent({ name: "a.txt", type: "text/plain", fileId: "att_abcdefghijklmnop" }),
    ).toMatchObject({
      type: "text",
      text: "a.txt",
    });
  });

  it("reads file IDs only from the app's own file addresses", () => {
    expect(fileIdOfSrc("/api/files/att_abcdefghijklmnop?s=x")).toBe("att_abcdefghijklmnop");
    expect(fileIdOfSrc("https://evil.example/a.png")).toBeNull();
    expect(fileIdOfSrc("/api/files/../secret")).toBeNull();
  });
});

describe("Markdown shortcuts", () => {
  it.each([
    ["# ", "heading"],
    ["- ", "bulletList"],
    ["1. ", "orderedList"],
    ["[] ", "taskList"],
    ["> ", "blockquote"],
    ["``` ", "codeBlock"],
  ])("%s starts a %s", (typed, type) => {
    const editor = makeEditor();
    typeText(editor, typed);
    expect(editor.state.doc.firstChild?.type.name).toBe(type);
  });

  it("**bold** types bold", () => {
    const editor = makeEditor();
    typeText(editor, "**bold**");
    expect(getDescriptionMarkdown(editor)).toBe("**bold**");
    expect(editor.state.doc.firstChild?.firstChild?.marks[0]?.type.name).toBe("bold");
  });
});
