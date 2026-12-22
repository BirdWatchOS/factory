import { lazyCodeHighlighter } from "@birdwatch/factory-ui/src/components/markdown-code";
import { Editor } from "@tiptap/core";
import type { DecorationSet } from "@tiptap/pm/view";
import { afterEach, describe, expect, it, vi } from "vitest";

import { createTriggerStore } from "~/features/chat/composer/use-trigger-state";

import {
  ANSWER_WAIT_MS,
  highlightedCode,
  TYPING_PAUSE_MS,
  tokenAttributes,
  tokenRanges,
} from "./code-highlight";
import { descriptionExtensions, loadDescription } from "./extensions";

describe("the description editor's highlighted code", () => {
  it("highlights the code Streamdown highlights: without trailing newlines", () => {
    expect(highlightedCode("const a = 1;\n\n")).toBe("const a = 1;");
    expect(highlightedCode("a\nb")).toBe("a\nb");
  });

  it("gives a token Streamdown's classes and colour variables", () => {
    expect(
      tokenAttributes({
        content: "const",
        htmlStyle: { color: "#A0111F", "--shiki-dark": "#FF7B72" },
      }),
    ).toEqual({
      class: "text-[var(--sdm-c,inherit)] dark:text-[var(--shiki-dark,var(--sdm-c,inherit))]",
      style: "--sdm-c: #A0111F; --shiki-dark: #FF7B72",
    });
    expect(tokenAttributes({ content: "x", color: "#111", bgColor: "#eee" })?.class).toContain(
      "bg-[var(--sdm-tbg)]",
    );
    expect(tokenAttributes({ content: " " })).toBeNull();
  });

  it("places each token at its characters, line by line", () => {
    const code = "const a\nb";
    const ranges = tokenRanges(
      code,
      {
        tokens: [
          [
            { content: "const", color: "#a00" },
            { content: " a", color: "#00a" },
          ],
          [{ content: "b", color: "#0a0" }],
        ],
      },
      10,
    );
    expect(ranges.map(({ from, to }) => [from, to])).toEqual([
      [10, 15],
      [15, 17],
      [18, 19],
    ]);
  });

  it("leaves a line plain when its tokens do not spell it", () => {
    const ranges = tokenRanges(
      "ab\ncd",
      { tokens: [[{ content: "xy", color: "#a00" }], [{ content: "cd", color: "#a00" }]] },
      0,
    );
    expect(ranges.map(({ from, to }) => [from, to])).toEqual([[3, 5]]);
  });
});

/** An editor with the description's extensions, holding `markdown`. */
function descriptionEditor(markdown: string): Editor {
  const editor = new Editor({
    content: { type: "doc", content: [{ type: "paragraph" }] },
    extensions: descriptionExtensions({ placeholder: () => "", trigger: createTriggerStore() }),
  });
  editor.view.updateState(editor.state.reconfigure({ plugins: editor.extensionManager.plugins }));
  loadDescription(editor, markdown);
  return editor;
}

/** The highlighted tokens: their text, style and decoration type (kept when a token is kept). */
function tokens(editor: Editor) {
  const plugin = editor.state.plugins.find((p) =>
    (p as unknown as { key: string }).key.startsWith("descriptionCodeHighlight"),
  );
  const set = plugin?.getState(editor.state) as DecorationSet | undefined;
  return (set?.find() ?? []).map((decoration) => {
    const text = editor.state.doc.textBetween(decoration.from, decoration.to);
    const type = (decoration as unknown as { type: { attrs: { style: string } } }).type;
    return { text, style: type.attrs.style, type };
  });
}

/** Highlights `code` as the read-only view would, so the highlighter has it. */
function highlightFirst(code: string) {
  return new Promise((resolve) => {
    const now = lazyCodeHighlighter.highlight(
      { code, language: "ts", themes: lazyCodeHighlighter.getThemes() },
      resolve,
    );
    if (now) resolve(now);
  });
}

/** Where the text of the `index`th code block in `editor` ends. */
function codeEnd(editor: Editor, index = 0): number {
  const ends: number[] = [];
  editor.state.doc.descendants((node, pos) => {
    if (node.type.name === "codeBlock") ends.push(pos + node.nodeSize - 1);
    return node.type.name !== "codeBlock";
  });
  return ends[index] ?? 0;
}

const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

describe("the editor's code blocks", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  it("are highlighted in the first frame with what the read-only view highlighted", async () => {
    const code = "const answer = 42;";
    // The read-only view highlighted this code before the editor loaded.
    await highlightFirst(code);
    const editor = descriptionEditor(`\`\`\`ts\n${code}\n\`\`\``);
    try {
      const keyword = tokens(editor).find(({ text }) => text === "const");
      expect(keyword?.style).toContain("--sdm-c: #A0111F");
      expect(keyword?.style).toContain("--shiki-dark:");

      // Typed text the highlighter has not seen keeps the colours of the code around it.
      editor.view.dispatch(editor.state.tr.insertText(" // done", codeEnd(editor)));
      expect(tokens(editor).find(({ text }) => text === "const")?.style).toBe(keyword?.style);
    } finally {
      editor.destroy();
    }
  }, 20_000);

  it("keep their colours as they are while text outside them changes", async () => {
    const code = "const kept = 1;";
    await highlightFirst(code);
    const editor = descriptionEditor(`Intro\n\n\`\`\`ts\n${code}\n\`\`\``);
    try {
      const before = tokens(editor);
      expect(before.length).toBeGreaterThan(0);
      const highlight = vi.spyOn(lazyCodeHighlighter, "highlight");
      editor.view.dispatch(editor.state.tr.insertText(" more", 6));
      const after = tokens(editor);
      expect(after.map(({ type }) => type)).toEqual(before.map(({ type }) => type));
      expect(after.find(({ text }) => text === "const")).toBeDefined();
      expect(highlight).not.toHaveBeenCalled();
    } finally {
      editor.destroy();
    }
  }, 20_000);

  it("ask the highlighter about typed code once typing pauses", async () => {
    const code = "const typed = 1;";
    await highlightFirst(code);
    const editor = descriptionEditor(`\`\`\`ts\n${code}\n\`\`\``);
    try {
      const highlight = vi.spyOn(lazyCodeHighlighter, "highlight");
      // Only this block's code: an earlier test's editor may still ask about its own.
      const asked = () =>
        highlight.mock.calls.map(([options]) => options.code).filter((c) => c.startsWith(code));
      for (const letter of ["/", "/", " ", "a"]) {
        editor.view.dispatch(editor.state.tr.insertText(letter, codeEnd(editor)));
      }
      expect(asked()).toEqual([]);
      await pause(TYPING_PAUSE_MS + 50);
      expect(asked()).toEqual([`${code}// a`]);
    } finally {
      editor.destroy();
    }
  }, 20_000);

  it("ask again about code whose highlight never answered", () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    // The highlighter's code fails to load: no answer, and no callback.
    const highlight = vi.spyOn(lazyCodeHighlighter, "highlight").mockReturnValue(null);
    const editor = descriptionEditor("```ts\nfirst\n```\n\n```ts\nsecond\n```");
    try {
      const asked = () => highlight.mock.calls.map(([options]) => options.code);
      expect(asked()).toEqual(["first", "second"]);
      // Typing in the second block, before the wait is over: the first is not asked again.
      editor.view.dispatch(editor.state.tr.insertText("!", codeEnd(editor, 1)));
      vi.advanceTimersByTime(TYPING_PAUSE_MS);
      expect(asked()).toEqual(["first", "second", "second!"]);
      // Once the wait is over, the next pause asks about the first block again.
      vi.advanceTimersByTime(ANSWER_WAIT_MS);
      editor.view.dispatch(editor.state.tr.insertText("?", codeEnd(editor, 1)));
      vi.advanceTimersByTime(TYPING_PAUSE_MS);
      expect(asked()).toEqual(["first", "second", "second!", "first", "second!?"]);
    } finally {
      editor.destroy();
    }
  });
});
