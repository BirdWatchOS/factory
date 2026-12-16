import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { SendButton } from "./send-button";
import { ComposerCard } from "./composer";

describe("composer send actions", () => {
  it("names the message arrow for assistive technology", () => {
    const html = renderToStaticMarkup(<SendButton disabled={false} />);
    expect(html).toContain('aria-label="Send message"');
    expect(html).toContain("<svg");
  });
  it("names a thread arrow Send reply", () => {
    const html = renderToStaticMarkup(<SendButton disabled={false} reply />);
    expect(html).toContain('aria-label="Send reply"');
    expect(html).toContain("<svg");
  });
  it("preserves the edit action override and disabled state", () => {
    const html = renderToStaticMarkup(<SendButton disabled label="Save" />);
    expect(html).toContain('aria-label="Save"');
    expect(html).toContain('disabled=""');
  });
  it("keeps empty sends muted and nonempty sends enabled with the message action fill", () => {
    const empty = renderToStaticMarkup(<SendButton disabled />);
    expect(empty).toContain('disabled=""');
    expect(empty).toContain("disabled:bg-foreground/12 disabled:text-muted-foreground");
    const ready = renderToStaticMarkup(<SendButton disabled={false} />);
    expect(ready).not.toContain('disabled=""');
    expect(ready).toContain("bg-message-action text-message-action-foreground");
  });
});

describe("reusable composer card", () => {
  it("accepts an editor and footer actions without an inline send hint", () => {
    const html = renderToStaticMarkup(
      <ComposerCard
        banners={[]}
        body={<textarea aria-label="First post" />}
        footerStart={<button type="button">Formatting</button>}
        footerEnd={<SendButton disabled />}
      />,
    );
    expect(html).toContain('aria-label="First post"');
    expect(html).toContain("Formatting");
    expect(html).toContain("rounded-2xl");
    expect(html).toContain('data-chat-composer-footer="true"');
    expect(html).not.toContain("Enter to send · Shift+Enter for a new line");
  });
});
