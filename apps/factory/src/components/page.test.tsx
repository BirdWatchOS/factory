import { readFileSync } from "node:fs";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { Page, PageChromeProvider } from "./page";

/** The narrow headers where the uploads' button is an icon alone (shell/upload-status.tsx). */
const NARROW = ["max-sm", "@max-3xl/page-header"];

describe("the uploads' status in the header", () => {
  const html = renderToStaticMarkup(
    <PageChromeProvider status={<button type="button">Uploading 1 file…</button>}>
      <Page crumbs={[{ key: "general", label: "# general" }]}>Body</Page>
    </PageChromeProvider>,
  );
  const slot = /<div class="([^"]*)" data-page-status="">/.exec(html)?.[1] ?? "";

  it("gives way whole in a wide header", () => {
    expect(slot).toContain("shrink-[1000]");
    expect(slot).toContain("flex-wrap");
  });

  it("never gives way where the button is an icon alone, so a phone can see and press it", () => {
    for (const at of NARROW) expect(slot).toContain(`${at}:shrink-0`);
    const label = readFileSync(new URL("../shell/upload-status.tsx", import.meta.url), "utf8");
    for (const at of NARROW) expect(label).toContain(`${at}:sr-only`);
  });
});
