import { warmCodeHighlighter } from "@birdwatch/factory-ui/src/components/markdown-code";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { WaitForDescriptionCode } from "./code-wait";

const draw = (text: string) =>
  renderToStaticMarkup(
    <WaitForDescriptionCode fallback="loading" text={text}>
      shown
    </WaitForDescriptionCode>,
  );

describe("WaitForDescriptionCode", () => {
  it("shows at once a description with no code block", () => {
    expect(draw("Plain words, `inline code` and\n\n    indented code")).toBe("shown");
    expect(draw("")).toBe("shown");
  });

  it("waits for the grammars of the description's code blocks, then shows", async () => {
    const text = "Steps\n\n```lua\nprint(1)\n```";
    expect(draw(text)).toBe("loading");
    await warmCodeHighlighter(["lua"]);
    expect(draw(text)).toBe("shown");
  });
});
