// The composer's editor, typed into the way a browser types: ProseMirror offers each character
// to handleTextInput (the input rules) before it inserts it, and Markdown comes out the other end.
// The editor runs headless (no DOM, never mounted), so its plugins are installed by hand.
import { Editor, type JSONContent } from "@tiptap/core";
import { Selection } from "@tiptap/pm/state";
import { afterEach, beforeAll, describe, expect, it } from "vitest";

import {
  composerExtensions,
  getComposerMarkdown,
  INPUT_RULES,
  loadMarkdown,
  normalizeMarkdown,
  serializeDoc,
} from "./editor-core";
import { loadEmojiIndex } from "./emoji-names";
import type { SubmitKeyHandlers } from "./extensions/submit-keys";
import { hasUnsupportedMarkdown, tidyMarkdown, unsupportedMarkdown } from "./markdown";
import { createTriggerStore } from "./use-trigger-state";

const EMPTY_DOC: JSONContent = { type: "doc", content: [{ type: "paragraph" }] };
const open: Editor[] = [];

afterEach(() => {
  for (const editor of open.splice(0)) editor.destroy();
});

/** A composer editor holding `markdown`, cursor at the end. What Enter sends goes to `sent`. */
function makeEditor(
  markdown = "",
  sent: string[] = [],
  keys: Omit<SubmitKeyHandlers, "submit"> = {},
): Editor {
  const editor = new Editor({
    content: EMPTY_DOC,
    extensions: composerExtensions({
      placeholder: () => "Message",
      trigger: createTriggerStore(),
      keys: {
        ...keys,
        submit: (e) => {
          sent.push(getComposerMarkdown(e));
          return true;
        },
      },
      onLink: () => true,
    }),
    enableInputRules: INPUT_RULES,
  });
  // A headless editor adds its plugins when it mounts; typing needs them now.
  editor.view.updateState(editor.state.reconfigure({ plugins: editor.extensionManager.plugins }));
  if (markdown !== "") loadMarkdown(editor, markdown);
  editor.commands.setTextSelection(Selection.atEnd(editor.state.doc).from);
  open.push(editor);
  return editor;
}

/** Types `text` one character at a time, through the input rules like a browser. */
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

/** Presses a key through the editor's key handlers. Returns whether one of them used it. */
function press(editor: Editor, key: string, mods: { shift?: boolean; ctrl?: boolean } = {}) {
  const event = {
    key,
    code: key,
    keyCode: key === "Enter" ? 13 : key === "Escape" ? 27 : 0,
    shiftKey: mods.shift ?? false,
    ctrlKey: mods.ctrl ?? false,
    metaKey: false,
    altKey: false,
    isComposing: false,
    preventDefault: () => {},
    stopPropagation: () => {},
  } as unknown as KeyboardEvent;
  return editor.state.plugins.some(
    (plugin) => plugin.props.handleKeyDown?.call(plugin, editor.view, event) === true,
  );
}

/** Inline nodes of the first block, as [type, text, marks]. */
function inline(editor: Editor, block = 0): Array<[string, string, string[]]> {
  const doc: JSONContent = editor.getJSON();
  const content = doc.content?.[block]?.content ?? [];
  return content.map((node) => [
    node.type ?? "",
    node.text ?? "",
    (node.marks ?? []).map((mark) => mark.type),
  ]);
}

/** The document's blocks by type, without the empty paragraph the editor keeps after a code block. */
function blocks(editor: Editor): string[] {
  const content = editor.getJSON().content ?? [];
  const last = content.at(-1);
  const trailing = last?.type === "paragraph" && !last.content?.length && content.length > 1;
  return (trailing ? content.slice(0, -1) : content).map((node) => node.type ?? "");
}

/** Saves the text as a draft does, then loads it into a fresh editor. */
function reload(editor: Editor): Editor {
  return makeEditor(serializeDoc(editor, editor.state.doc));
}

beforeAll(async () => {
  await loadEmojiIndex();
});

describe("typing", () => {
  it("keeps inline code", () => {
    const editor = makeEditor();
    typeText(editor, "Welcome to the board with `code`.");
    expect(inline(editor)).toEqual([
      ["text", "Welcome to the board with ", []],
      ["text", "code", ["code"]],
      ["text", ".", []],
    ]);
    expect(getComposerMarkdown(editor)).toBe("Welcome to the board with `code`.");
  });

  it("sends inline code with Enter", () => {
    const sent: string[] = [];
    const editor = makeEditor("", sent);
    typeText(editor, "run `pnpm test` first");
    expect(press(editor, "Enter")).toBe(true);
    expect(sent).toEqual(["run `pnpm test` first"]);
  });

  it("adds lines with Enter in a dialog field and submits with Mod+Enter", () => {
    const sent: string[] = [];
    const editor = makeEditor("First line", sent, { multiline: true });
    press(editor, "Enter");
    typeText(editor, "Second line");
    expect(sent).toEqual([]);
    expect(getComposerMarkdown(editor)).toContain("Second line");
    expect(press(editor, "Enter", { ctrl: true })).toBe(true);
    expect(sent).toHaveLength(1);
    expect(sent[0]).toContain("First line");
    expect(sent[0]).toContain("Second line");
  });

  it("turns typed marks into formatting", () => {
    const cases: Array<[string, string]> = [
      ["an *italic* word", "an *italic* word"],
      ["a **bold** word", "a **bold** word"],
      ["~~gone~~ now", "~~gone~~ now"],
      ["`a` and `b`", "`a` and `b`"],
      ["**bold** then `code` then *it*", "**bold** then `code` then *it*"],
    ];
    for (const [typed, markdown] of cases) {
      const editor = makeEditor();
      typeText(editor, typed);
      expect(getComposerMarkdown(editor), typed).toBe(markdown);
    }
  });

  it("keeps a link", () => {
    const editor = makeEditor();
    typeText(editor, "see docs");
    const end = editor.state.selection.from;
    editor
      .chain()
      .setTextSelection({ from: end - 4, to: end })
      .setLink({ href: "https://x.dev" })
      .run();
    expect(getComposerMarkdown(editor)).toBe("see [docs](https://x.dev)");
  });

  it("never spell-checks code", () => {
    const { schema } = makeEditor();
    // What the editor draws for inline code and a code block (the browser's DOM is not here).
    const code = schema.marks.code!.spec.toDOM!(schema.marks.code!.create(), true);
    const block = schema.nodes.codeBlock!.spec.toDOM!(schema.nodes.codeBlock!.create());
    expect(JSON.stringify(code)).toContain('"spellcheck":"false"');
    expect(JSON.stringify(block)).toMatch(/^\["pre",\{[^}]*"spellcheck":"false"/);
  });

  it("starts a code block from ``` and a space", () => {
    const editor = makeEditor();
    typeText(editor, "``` const a = 1;");
    expect(editor.getJSON().content?.[0]?.type).toBe("codeBlock");
    expect(getComposerMarkdown(editor)).toBe("```\nconst a = 1;\n```");
  });

  it("starts a code block from ```ts and Enter, instead of sending", () => {
    const sent: string[] = [];
    const editor = makeEditor("", sent);
    typeText(editor, "```ts");
    expect(press(editor, "Enter")).toBe(true);
    expect(sent).toEqual([]);
    typeText(editor, "let a = 1;");
    // Enter adds a line inside code; it does not send.
    press(editor, "Enter");
    typeText(editor, "let b = 2;");
    expect(sent).toEqual([]);
    expect(getComposerMarkdown(editor)).toBe("```ts\nlet a = 1;\nlet b = 2;\n```");
  });

  it("starts a code block on a new line after Shift+Enter, and closes it with ```", () => {
    const sent: string[] = [];
    const editor = makeEditor("", sent);
    typeText(editor, "Look at this:");
    press(editor, "Enter", { shift: true });
    typeText(editor, "```ts");
    press(editor, "Enter", { shift: true });
    typeText(editor, "const a = 1;");
    press(editor, "Enter", { shift: true });
    typeText(editor, "```");
    // Posting right after the closing fence keeps it out of the code.
    expect(press(editor, "Enter", { ctrl: true })).toBe(true);
    expect(sent).toEqual(["Look at this:\n\n```ts\nconst a = 1;\n```"]);
    expect(blocks(editor)).toEqual(["paragraph", "codeBlock"]);

    // Shift+Enter after the closing fence leaves the block for a new line.
    press(editor, "Enter", { shift: true });
    typeText(editor, "after");
    expect(getComposerMarkdown(editor)).toBe("Look at this:\n\n```ts\nconst a = 1;\n```\n\nafter");
  });

  it("starts a code block from ``` and a space on a new line after Shift+Enter", () => {
    const editor = makeEditor();
    typeText(editor, "first");
    press(editor, "Enter", { shift: true });
    typeText(editor, "second");
    press(editor, "Enter", { shift: true });
    typeText(editor, "```js let a = 1;");
    expect(blocks(editor)).toEqual(["paragraph", "codeBlock"]);
    expect(
      ["first  \nsecond", "first\\\nsecond"].map(
        (lines) => `${lines}\n\n\`\`\`js\nlet a = 1;\n\`\`\``,
      ),
    ).toContain(getComposerMarkdown(editor));
  });

  it("keeps ``` in the middle of a line as text", () => {
    const editor = makeEditor();
    typeText(editor, "use ```ts here");
    expect(blocks(editor)).toEqual(["paragraph"]);
  });

  it("turns a block holding only ``` back into a paragraph on Enter", () => {
    const sent: string[] = [];
    const editor = makeEditor("", sent);
    typeText(editor, "```");
    press(editor, "Enter");
    typeText(editor, "```");
    expect(press(editor, "Enter")).toBe(true);
    expect(sent).toEqual([]);
    expect(blocks(editor)).toEqual(["paragraph"]);
  });

  it("makes lists and quotes", () => {
    const bullets = makeEditor();
    typeText(bullets, "- one");
    press(bullets, "Enter", { shift: true });
    typeText(bullets, "two");
    expect(getComposerMarkdown(bullets)).toBe("- one\n- two");

    const numbers = makeEditor();
    typeText(numbers, "1. first");
    press(numbers, "Enter", { shift: true });
    typeText(numbers, "second");
    expect(getComposerMarkdown(numbers)).toBe("1. first\n2. second");

    const quote = makeEditor();
    typeText(quote, "> quoted");
    expect(getComposerMarkdown(quote)).toBe("> quoted");
  });

  it("keeps a mention chip as @[actor]", () => {
    const editor = makeEditor();
    typeText(editor, "hi ");
    editor.commands.insertContent({ type: "mention", attrs: { id: "user:bo", label: "bo" } });
    typeText(editor, " see `this`");
    expect(getComposerMarkdown(editor)).toBe("hi @[user:bo] see `this`");
  });

  it("turns :name: into the emoji", () => {
    const editor = makeEditor();
    typeText(editor, "nice :thumbs_up: and `code`");
    expect(getComposerMarkdown(editor)).toBe("nice 👍 and `code`");
  });
});

describe("Shift+Enter", () => {
  it("adds a line break that saves and loads back as one", () => {
    const editor = makeEditor();
    typeText(editor, "line1");
    expect(press(editor, "Enter", { shift: true })).toBe(true);
    typeText(editor, "line2");
    expect(inline(editor).map(([type]) => type)).toEqual(["text", "hardBreak", "text"]);
    const markdown = getComposerMarkdown(editor);
    expect(["line1  \nline2", "line1\\\nline2"]).toContain(markdown);
    const again = makeEditor(markdown);
    expect(inline(again).map(([type]) => type)).toEqual(["text", "hardBreak", "text"]);
    expect(getComposerMarkdown(again)).toBe(markdown);
  });

  it("twice in a row leaves an empty line between paragraphs", () => {
    const editor = makeEditor();
    typeText(editor, "a");
    press(editor, "Enter", { shift: true });
    press(editor, "Enter", { shift: true });
    typeText(editor, "b");
    expect(getComposerMarkdown(editor)).toBe("a\n\nb");
    expect(getComposerMarkdown(makeEditor("a\n\nb"))).toBe("a\n\nb");
  });

  it("adds a line in a code block", () => {
    const editor = makeEditor("```\nx\n```");
    // The cursor at the end of the code (an empty paragraph follows the block).
    editor.commands.setTextSelection(editor.state.doc.child(0).nodeSize - 1);
    press(editor, "Enter", { shift: true });
    typeText(editor, "y");
    expect(getComposerMarkdown(editor)).toBe("```\nx\ny\n```");
  });

  it("leaves a quote from an empty line", () => {
    const editor = makeEditor();
    typeText(editor, "> quoted");
    press(editor, "Enter", { shift: true });
    press(editor, "Enter", { shift: true });
    typeText(editor, "after");
    expect(getComposerMarkdown(editor)).toBe("> quoted\n\nafter");
  });
});

describe("other keys", () => {
  it("Esc goes to the cancel handler, which says whether it used the key", () => {
    const seen: boolean[] = [];
    const editor = makeEditor("", [], {
      cancel: (e) => {
        seen.push(e.isEmpty);
        return true;
      },
    });
    expect(press(editor, "Escape")).toBe(true);
    typeText(editor, "x");
    press(editor, "Escape");
    expect(seen).toEqual([true, false]);
    expect(press(makeEditor(), "Escape")).toBe(false);
  });

  it("Up edits the last message only from an empty box", () => {
    let asked = 0;
    const editor = makeEditor("", [], {
      editLast: () => {
        asked += 1;
        return true;
      },
    });
    expect(press(editor, "ArrowUp")).toBe(true);
    typeText(editor, "x");
    // Only the composer's own key plugin: the arrow keys' others need a mounted view.
    const own = editor.state.plugins.find((plugin) =>
      (plugin as unknown as { key: string }).key.startsWith("composerSubmitKeys"),
    );
    const up = { key: "ArrowUp", shiftKey: false, altKey: false, metaKey: false, ctrlKey: false };
    expect(own?.props.handleKeyDown?.call(own, editor.view, up as KeyboardEvent)).toBe(false);
    expect(asked).toBe(1);
  });
});

describe("drafts", () => {
  it("save and reload every mark and node unchanged", () => {
    const editor = makeEditor();
    typeText(editor, "Hi ");
    editor.commands.insertContent({
      type: "mention",
      attrs: { id: "user:toan+claude", label: "claude" },
    });
    typeText(editor, " **bold** *it* ~~old~~ `code` :rocket: snake_case & <tag>");
    press(editor, "Enter", { shift: true });
    typeText(editor, "second line");
    const again = reload(editor);
    expect(again.getJSON()).toEqual(editor.getJSON());
    expect(getComposerMarkdown(again)).toBe(getComposerMarkdown(editor));
    expect(getComposerMarkdown(editor)).toBe(
      "Hi @[user:toan+claude] **bold** *it* ~~old~~ `code` 🚀 snake_case & \\<tag>  \nsecond line",
    );
  });

  it("save and reload lists, quotes and code blocks", () => {
    const markdown = [
      "- one\n- two",
      "1. a\n2. b",
      "> quoted",
      "```js\nconst a = 1;\n\n\nconst b = 2;\n```",
      "see [docs](https://x.dev) and https://y.dev/a_b",
    ].join("\n\n");
    const editor = makeEditor(markdown);
    expect(getComposerMarkdown(editor)).toBe(markdown);
    expect(reload(editor).getJSON()).toEqual(editor.getJSON());
  });
});

describe("round trips", () => {
  it("load and save each format as it was", () => {
    for (const markdown of [
      "`code` at the start",
      "ends with `code`",
      "a `code with spaces` b",
      "*italic* and **bold** and ***both***",
      "~~strike~~",
      "[link](https://x.dev/a_b)",
      "https://x.dev/bare",
      "- one\n- two\n  - nested",
      "1. one\n2. two",
      "> quote\n> more",
      "```\ncode block\n```",
      "hi @[user:bo] and @[service:ci]",
      "😀 emoji",
      "2 * 3 = 6, snake_case, fish & chips, a < b",
      "line1  \nline2",
      "# Heading",
    ]) {
      expect(getComposerMarkdown(makeEditor(markdown)), markdown).toBe(markdown);
    }
  });
});

describe("editing a message without changes", () => {
  // Stored text the editor writes back in its own words. The message editor compares with what it
  // produced when it opened (normalizeMarkdown), never with the stored text.
  const rewritten: Array<[string, string]> = [
    ["* one", "- one"],
    ["1) a", "1. a"],
    ["_it_", "*it*"],
    ["__b__", "**b**"],
    ["Title\n===", "# Title"],
    ["<https://x.dev>", "https://x.dev"],
  ];

  it("knows the editor's own version of the text", () => {
    for (const [stored, written] of rewritten) {
      const editor = makeEditor(stored);
      const opened = getComposerMarkdown(editor);
      expect(opened, stored).toBe(written);
      expect(opened, stored).not.toBe(tidyMarkdown(stored));
      expect(normalizeMarkdown(editor, stored), stored).toBe(opened);
      // Saving that once more changes nothing.
      expect(getComposerMarkdown(makeEditor(opened)), stored).toBe(opened);
    }
  });

  it("matches what the editor opened with, for other rewrites too", () => {
    for (const stored of ["***", "a\n\n    indented code", "[ref][1]\n\n[1]: https://x.dev"]) {
      const editor = makeEditor(stored);
      expect(normalizeMarkdown(editor, stored), stored).toBe(getComposerMarkdown(editor));
    }
  });

  it("warns before a checklist loses its boxes", () => {
    const stored = "- [x] done\n- [ ] todo";
    expect(hasUnsupportedMarkdown(stored)).toBe(true);
    expect(unsupportedMarkdown(stored)).toEqual(["checkboxes"]);
    expect(getComposerMarkdown(makeEditor(stored))).not.toContain("[x]");
  });
});
