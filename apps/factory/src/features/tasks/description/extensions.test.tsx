// The description editor's Markdown: every block it holds comes back out as the Markdown it came
// in as, Markdown it does not model comes back exactly as written, other people's text loads
// without joining the undo history, and the shortcuts type the blocks. The editor runs headless,
// as in the composer's tests.
import { RichMarkdown } from "@birdwatch/factory-ui/src/components/markdown";
import { Editor, type JSONContent } from "@tiptap/core";
import { Selection } from "@tiptap/pm/state";
import type { DecorationSet } from "@tiptap/pm/view";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it } from "vitest";

import type { TaskStatus } from "~/components/task-status";
import { createTriggerStore } from "~/features/chat/composer/use-trigger-state";

import {
  descriptionExtensions,
  fileIdOfSrc,
  getDescriptionMarkdown,
  hasTable,
  loadDescription,
  normalizeDescription,
  parseDescription,
  refreshFileImages,
  refreshTaskReferences,
  taskReferencesIn,
  validDoc,
} from "./extensions";
import { fileContent } from "./file-image";
import { runSlashItem } from "./slash-menu";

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
  ["bulleted list then a checklist", "- one\n- two\n\n* [ ] open\n* [x] done"],
  ["checklist then a bulleted list", "- [ ] open\n\n* one"],
  ["three lists in a row", "- one\n\n* [ ] open\n\n- two"],
  ["code block", "```ts\nconst a = 1;\n```"],
  ["quote", "> quoted"],
  ["divider", "above\n\n---\n\nbelow"],
  ["mention", "Ask @[user:maya]."],
  ["task reference", "Blocked by #12."],
  ["image of a file", "![shot.png](/api/files/att_abcdefghijklmnop)"],
  ["file link", "[notes.txt](/api/files/att_abcdefghijklmnop)"],
];

/** What agents write that the editor does not model: it must come back exactly. */
const KEPT_AS_WRITTEN: Array<[string, string]> = [
  ["heading 4", "#### Acceptance criteria"],
  ["headings 5 and 6", "##### Five\n\n###### Six"],
  ["details block", "<details><summary>More</summary>\n\nInside\n\n</details>"],
  ["one-piece details block", "<details>\n<summary>More</summary>\nInside\n</details>"],
  ["hidden comment", "<!-- note for agents -->"],
  ["inline HTML", "Use <kbd>Ctrl</kbd> to <u>pick</u>."],
  ["footnote", "Note[^1].\n\n[^1]: footnote"],
  ["footnotes in a row", "One[^1] two[^2].\n\n[^1]: one\n[^2]: two\n    more"],
  ["table", "| a | b |\n| --- | --- |\n| 1 | 2 |"],
  ["table between paragraphs", "Before\n\n| a | b |\n| --- | --- |\n| 1 | 2 |\n\nAfter"],
  ["reference link", "See [the doc][ref].\n\n[ref]: https://example.com"],
  ["autolink", "Mail <me@example.com> or see <https://example.com>."],
  ["HTML in a list", "- item <b>bold</b>\n- two"],
  ["HTML in code", "`<kbd>` and\n\n```html\n<div>\n```"],
];

describe("code in the description editor", () => {
  it("is never spell-checked inline (a code block's pre says so in code-block-view.tsx)", () => {
    const { schema } = makeEditor();
    const code = schema.marks.code!.spec.toDOM!(schema.marks.code!.create(), true);
    expect(JSON.stringify(code)).toContain('"spellcheck":"false"');
  });
});

describe("the description's Markdown", () => {
  it.each(ROUND_TRIP)("keeps a %s", (_name, markdown) => {
    expect(getDescriptionMarkdown(makeEditor(markdown))).toBe(markdown);
  });

  it.each(KEPT_AS_WRITTEN)("keeps a %s exactly as written", (_name, markdown) => {
    expect(getDescriptionMarkdown(makeEditor(markdown))).toBe(markdown);
  });

  it("keeps what it does not model when the person edits elsewhere", () => {
    const markdown =
      "#### Acceptance criteria\n\n- [ ] one\n\n<details>\n<summary>x</summary>\ny\n</details>\n\n| a |\n| - |\n| 1 |";
    const editor = makeEditor(markdown);
    let at = -1;
    editor.state.doc.descendants((node, pos) => {
      if (node.type.name === "taskItem") at = pos;
    });
    editor.commands.command(({ tr }) => {
      tr.setNodeAttribute(at, "checked", true);
      return true;
    });
    expect(getDescriptionMarkdown(editor)).toBe(markdown.replace("- [ ] one", "- [x] one"));
  });

  it("normalizes stored text the way the editor writes it", () => {
    const editor = makeEditor();
    expect(normalizeDescription(editor, "* one\n* two")).toBe("- one\n- two");
  });

  it("writes a checklist after a bulleted list so every Markdown reader sees two lists", () => {
    const editor = makeEditor();
    editor.commands.setContent({
      type: "doc",
      content: [
        {
          type: "bulletList",
          content: ["first bullet", "second bullet"].map((text) => ({
            type: "listItem",
            content: [{ type: "paragraph", content: [{ type: "text", text }] }],
          })),
        },
        {
          type: "taskList",
          content: ["first item", "second item"].map((text) => ({
            type: "taskItem",
            attrs: { checked: false },
            content: [{ type: "paragraph", content: [{ type: "text", text }] }],
          })),
        },
        { type: "paragraph", content: [{ type: "text", text: "After" }] },
      ],
    });
    const markdown = getDescriptionMarkdown(editor);
    expect(markdown).toBe(
      "- first bullet\n- second bullet\n\n* [ ] first item\n* [ ] second item\n\nAfter",
    );
    // The read-only view draws the two lists the editor holds.
    const html = renderToStaticMarkup(
      <RichMarkdown origin="https://factory.test" renderMention={(actor) => actor}>
        {markdown}
      </RichMarkdown>,
    );
    expect(html.match(/<ul/g)).toHaveLength(2);
    expect(html).toMatch(
      /<ul[^>]*>\s*<li[^>]*>first bullet<\/li>\s*<li[^>]*>second bullet<\/li>\s*<\/ul>/,
    );
    // And the editor reads them back as two lists.
    expect(
      makeEditor(markdown)
        .getJSON()
        .content?.map((node) => node.type),
    ).toEqual(["bulletList", "taskList", "paragraph"]);
  });

  it("writes text saved as one list of bullets and checklist items as two", () => {
    const editor = makeEditor();
    expect(normalizeDescription(editor, "- a\n\n- [ ] b")).toBe("- a\n\n* [ ] b");
  });

  it("finds a pasted table, which it keeps as written", () => {
    expect(hasTable("| a | b |\n| --- | --- |\n| 1 | 2 |")).toBe(true);
    expect(hasTable("a | b")).toBe(false);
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

describe("other people's text", () => {
  function typeAtEnd(editor: Editor, text: string) {
    editor.commands.setTextSelection(Selection.atEnd(editor.state.doc).from);
    editor.commands.command(({ tr }) => {
      tr.insertText(text);
      return true;
    });
  }

  it("loads in place without joining the undo history", () => {
    const editor = makeEditor("Mine");
    typeAtEnd(editor, " word");
    loadDescription(editor, "Theirs\n\nMine word");
    expect(getDescriptionMarkdown(editor)).toBe("Theirs\n\nMine word");
    // Undo takes back the person's own word, never the other person's paragraph.
    editor.commands.undo();
    expect(getDescriptionMarkdown(editor)).toBe("Theirs\n\nMine");
  });

  it("keeps the caret on the same text when lines are added above it", () => {
    const editor = makeEditor("First\n\nSecond line");
    typeAtEnd(editor, "!");
    const { from } = editor.state.selection;
    expect(editor.state.doc.textBetween(from - 5, from)).toBe("line!");
    loadDescription(editor, "New top\n\nFirst\n\nSecond line!");
    const after = editor.state.selection.from;
    expect(editor.state.doc.textBetween(after - 5, after)).toBe("line!");
  });

  it("changes nothing when the text is the same", () => {
    const editor = makeEditor("Same");
    const before = editor.state.doc;
    loadDescription(editor, "Same");
    expect(editor.state.doc).toBe(before);
  });
});

describe("the / menu's Link a task", () => {
  it("opens the # picker at the start of a line", () => {
    const editor = makeEditor();
    runSlashItem(editor, { from: 1, to: 1 }, "task", { openFilePicker: () => {} });
    const picker = editor.state.plugins.find((plugin) =>
      (plugin.spec.key as { key?: string } | undefined)?.key?.startsWith(
        "descriptionTaskReference",
      ),
    );
    expect(editor.state.doc.textContent).toBe("#");
    expect((picker?.getState(editor.state) as { active?: boolean } | undefined)?.active).toBe(true);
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

  it("``` then a word and a space keeps the word as text, not the language", () => {
    const editor = makeEditor();
    typeText(editor, "```const x = 1;");
    expect(editor.state.doc.firstChild?.type.name).toBe("paragraph");
    expect(editor.state.doc.textContent).toBe("```const x = 1;");
  });

  it("```ts then Enter starts a code block in that language", () => {
    const editor = makeEditor();
    typeText(editor, "```ts");
    const { from } = editor.state.selection;
    const insert = () => editor.state.tr.insertText("\n", from, from);
    const handled = editor.state.plugins.some(
      (plugin) =>
        plugin.props.handleKeyDown?.call(plugin, editor.view, { key: "Enter" } as KeyboardEvent) ===
        true,
    );
    if (!handled) editor.view.dispatch(insert());
    expect(editor.state.doc.firstChild?.type.name).toBe("codeBlock");
    expect(editor.state.doc.firstChild?.attrs.language).toBe("ts");
  });

  it("**bold** types bold", () => {
    const editor = makeEditor();
    typeText(editor, "**bold**");
    expect(getDescriptionMarkdown(editor)).toBe("**bold**");
    expect(editor.state.doc.firstChild?.firstChild?.marks[0]?.type.name).toBe("bold");
  });
});

describe("Markdown that does not fit the editor as parsed", () => {
  const IMAGE = "![shot.png](/api/files/att_aaaaaaaaaaaaaaaa)";

  it("loads an image alone on its line inside a paragraph, so later changes work", () => {
    const editor = makeEditor(`Intro\n\n${IMAGE}`);
    expect(() => editor.state.doc.check()).not.toThrow();
    // The trailing paragraph and a drop at the end insert after it without an error.
    editor.view.dispatch(
      editor.state.tr.insert(
        editor.state.doc.content.size,
        editor.schema.nodes.paragraph!.create(),
      ),
    );
    expect(getDescriptionMarkdown(editor)).toBe(`Intro\n\n${IMAGE}`);
  });

  it.each([
    ["at the top level", (a: string, b: string) => `${a}\n\n${b}`],
    ["in a quote", (a: string, b: string) => `> ${a}\n>\n> ${b}`],
    ["in a list item", (a: string, b: string) => `- ${a}\n\n  ${b}`],
  ])("keeps two images on lines of their own apart %s", (_where, write) => {
    const markdown = write(IMAGE, IMAGE.replace("shot", "next").replace(/a{16}/, "b".repeat(16)));
    const editor = makeEditor();
    // Each way the text reaches the editor: a load, a parse (paste) and the first content.
    loadDescription(editor, markdown);
    expect(() => editor.state.doc.check()).not.toThrow();
    expect(getDescriptionMarkdown(editor)).toBe(markdown);
    expect(normalizeDescription(editor, markdown)).toBe(markdown);
    expect(() => parseDescription(editor, markdown).check()).not.toThrow();
    const created = new Editor({
      content: markdown,
      contentType: "markdown",
      extensions: descriptionExtensions({ placeholder: () => "", trigger: createTriggerStore() }),
    });
    open.push(created);
    // The first content fits as parsed, so the editor's first repair (repairFirstDoc) changes nothing.
    expect(validDoc(created.schema, created.state.doc)).toBe(created.state.doc);
    expect(getDescriptionMarkdown(created)).toBe(markdown);
  });

  it("fills an empty list item or quote", () => {
    const editor = makeEditor();
    for (const markdown of ["1. ", "> ", `> ${IMAGE}`]) {
      expect(() => parseDescription(editor, markdown).check()).not.toThrow();
    }
  });

  it("repairs a document made from unchecked Markdown", () => {
    const editor = makeEditor();
    const bare = editor.schema.nodeFromJSON({
      type: "doc",
      content: [
        { type: "paragraph", content: [{ type: "text", text: "Intro" }] },
        { type: "image", attrs: { src: "/api/files/att_aaaaaaaaaaaaaaaa", alt: "shot.png" } },
      ],
    });
    expect(() => bare.check()).toThrow();
    const fixed = validDoc(editor.schema, bare);
    expect(() => fixed.check()).not.toThrow();
    expect(fixed.childCount).toBe(2);
    expect(fixed.lastChild?.type.name).toBe("paragraph");
  });

  it("repairs two bare images into a paragraph each", () => {
    const editor = makeEditor();
    const image = (id: string) => ({
      type: "image",
      attrs: { src: `/api/files/att_${id.repeat(16)}`, alt: `${id}.png` },
    });
    const bare = editor.schema.nodeFromJSON({ type: "doc", content: [image("a"), image("b")] });
    const fixed = validDoc(editor.schema, bare);
    expect(() => fixed.check()).not.toThrow();
    expect(fixed.childCount).toBe(2);
  });
});

describe("#12 task links", () => {
  it("show the task's status glyph before the number, and follow a change", () => {
    const statuses = new Map<string, TaskStatus>([["12", "in_progress"]]);
    const editor = new Editor({
      content: EMPTY_DOC,
      extensions: descriptionExtensions({
        placeholder: () => "",
        trigger: createTriggerStore(),
        taskStatus: (id) => statuses.get(id),
      }),
    });
    open.push(editor);
    editor.view.updateState(editor.state.reconfigure({ plugins: editor.extensionManager.plugins }));
    loadDescription(editor, "See #12 and #13, not `#12`.");
    expect(taskReferencesIn(editor.state.doc)).toEqual(["12", "13"]);
    // The editor runs headless here: the glyphs are read from the decorations' keys.
    const glyphs = () => {
      const plugin = editor.state.plugins.find((p) =>
        (p as unknown as { key: string }).key.startsWith("descriptionTaskReferenceLook"),
      );
      const look = plugin?.getState(editor.state) as { decorations: DecorationSet } | undefined;
      const set = look?.decorations;
      return (set?.find() ?? [])
        .map((decoration) => (decoration.spec as { key?: string }).key)
        .filter((key): key is string => key !== undefined);
    };
    expect(glyphs()).toEqual(["task-12-in_progress"]);
    statuses.set("12", "done");
    statuses.set("13", "todo");
    refreshTaskReferences(editor);
    expect(glyphs()).toEqual(["task-12-done", "task-13-todo"]);
    // The glyph is drawn only: the Markdown keeps the plain reference.
    expect(getDescriptionMarkdown(editor)).toBe("See #12 and #13, not `#12`.");
  });
});

describe("images of files removed from the task", () => {
  it("are marked so the editor draws them as their names, and follow the task's files", () => {
    const carried = new Set(["att_aaaaaaaaaaaaaaaa", "att_bbbbbbbbbbbbbbbb"]);
    const editor = new Editor({
      content: EMPTY_DOC,
      extensions: descriptionExtensions({
        placeholder: () => "",
        trigger: createTriggerStore(),
        carried: (file) => carried.has(file),
      }),
    });
    open.push(editor);
    editor.view.updateState(editor.state.reconfigure({ plugins: editor.extensionManager.plugins }));
    const text =
      "Before ![a.png](/api/files/att_aaaaaaaaaaaaaaaa) and ![b.png](/api/files/att_bbbbbbbbbbbbbbbb)";
    loadDescription(editor, text);
    // The editor runs headless here: what it draws is read from the marks' specs.
    const marks = () => {
      const plugin = editor.state.plugins.find((p) =>
        (p as unknown as { key: string }).key.startsWith("descriptionFileImages"),
      );
      const set = plugin?.getState(editor.state) as DecorationSet | undefined;
      return (set?.find() ?? []).map(
        (decoration) => (decoration.spec as { carried: boolean }).carried,
      );
    };
    expect(marks()).toEqual([true, true]);
    carried.delete("att_bbbbbbbbbbbbbbbb");
    refreshFileImages(editor);
    expect(marks()).toEqual([true, false]);
    // Only the look changes: the Markdown keeps the image as written.
    expect(getDescriptionMarkdown(editor)).toBe(text);
  });

  it("keep their marks as text is typed and images come and go, without reading the whole text", () => {
    const carried = new Set(["att_aaaaaaaaaaaaaaaa"]);
    const editor = new Editor({
      content: EMPTY_DOC,
      extensions: descriptionExtensions({
        placeholder: () => "",
        trigger: createTriggerStore(),
        carried: (file) => carried.has(file),
      }),
    });
    open.push(editor);
    editor.view.updateState(editor.state.reconfigure({ plugins: editor.extensionManager.plugins }));
    loadDescription(
      editor,
      "![a.png](/api/files/att_aaaaaaaaaaaaaaaa)\n\nMiddle\n\n![b.png](/api/files/att_bbbbbbbbbbbbbbbb)",
    );
    const marks = () => {
      const plugin = editor.state.plugins.find((p) =>
        (p as unknown as { key: string }).key.startsWith("descriptionFileImages"),
      );
      const set = plugin?.getState(editor.state) as DecorationSet | undefined;
      return (set?.find() ?? []).map((decoration) => {
        const node = editor.state.doc.nodeAt(decoration.from);
        return `${node?.type.name}:${String(node?.attrs.alt)}:${String((decoration.spec as { carried: boolean }).carried)}`;
      });
    };
    expect(marks()).toEqual(["image:a.png:true", "image:b.png:false"]);
    // Typing right beside the first image and in the middle moves the marks with the images.
    editor.view.dispatch(editor.state.tr.insertText("Before ", 1));
    editor.commands.setTextSelection(Selection.atStart(editor.state.doc).from);
    typeText(editor, "x");
    expect(marks()).toEqual(["image:a.png:true", "image:b.png:false"]);
    // A new image is marked as it goes in; a deleted one loses its mark.
    editor.commands.insertContentAt(1, {
      type: "image",
      attrs: { src: "/api/files/att_aaaaaaaaaaaaaaaa", alt: "c.png" },
    });
    expect(marks()).toEqual(["image:c.png:true", "image:a.png:true", "image:b.png:false"]);
    editor.commands.deleteRange({ from: 1, to: 2 });
    expect(marks()).toEqual(["image:a.png:true", "image:b.png:false"]);
  });
});
