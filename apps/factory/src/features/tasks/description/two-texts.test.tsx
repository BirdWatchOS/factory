// The two texts side by side (Compare and the description history).
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { TwoTexts } from "./conflict-dialog";

function draw(): string {
  return renderToStaticMarkup(
    <TwoTexts
      left={{ label: "This version", body: <h1>Plan heading</h1> }}
      right={{ label: "Before", body: <h1>Plan heading</h1> }}
    />,
  );
}

describe("two texts side by side", () => {
  it("label each text without a heading, so the texts' own headings keep their order", () => {
    const html = draw();
    expect(html).not.toMatch(/<h[2-6]/);
    expect(html).toContain('aria-label="This version"');
    expect(html).toContain('aria-label="Before"');
  });

  it("name their code blocks after the text they are in", () => {
    const html = draw();
    expect(html).toContain('data-code-place="This version"');
    expect(html).toContain('data-code-place="Before"');
  });
});
