import { lazyCodeHighlighter } from "@birdwatch/factory-ui/src/components/markdown-code";
import { Editor } from "@tiptap/core";
import type { DecorationSet } from "@tiptap/pm/view";
import { describe, expect, it } from "vitest";

import { createTriggerStore } from "~/features/chat/composer/use-trigger-state";

import { highlightedCode, tokenAttributes, tokenRanges } from "./code-highlight";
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

describe("the editor's code blocks", () => {
  it("are highlighted in the first frame with what the read-only view highlighted", async () => {
    const code = "const answer = 42;";
    // The read-only view highlighted this code before the editor loaded.
    await new Promise((resolve) => {
      const now = lazyCodeHighlighter.highlight(
        { code, language: "ts", themes: lazyCodeHighlighter.getThemes() },
        resolve,
      );
      if (now) resolve(now);
    });
    const editor = new Editor({
      content: { type: "doc", content: [{ type: "paragraph" }] },
      extensions: descriptionExtensions({ placeholder: () => "", trigger: createTriggerStore() }),
    });
    try {
      editor.view.updateState(
        editor.state.reconfigure({ plugins: editor.extensionManager.plugins }),
      );
      loadDescription(editor, `\`\`\`ts\n${code}\n\`\`\``);
      const tokens = () => {
        const plugin = editor.state.plugins.find((p) =>
          (p as unknown as { key: string }).key.startsWith("descriptionCodeHighlight"),
        );
        const set = plugin?.getState(editor.state) as DecorationSet | undefined;
        return (set?.find() ?? []).map((decoration) => {
          const text = editor.state.doc.textBetween(decoration.from, decoration.to);
          const style = (decoration as unknown as { type: { attrs: { style: string } } }).type.attrs
            .style;
          return [text, style] as const;
        });
      };
      const keyword = tokens().find(([text]) => text === "const");
      expect(keyword?.[1]).toContain("--sdm-c: #A0111F");
      expect(keyword?.[1]).toContain("--shiki-dark:");

      // Typed text the highlighter has not seen keeps the colours of the code around it.
      const end = editor.state.doc.firstChild!.nodeSize - 1;
      editor.view.dispatch(editor.state.tr.insertText(" // done", end));
      expect(tokens().find(([text]) => text === "const")?.[1]).toBe(keyword?.[1]);
    } finally {
      editor.destroy();
    }
  }, 20_000);
});
