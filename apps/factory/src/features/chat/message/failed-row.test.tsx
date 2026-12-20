import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

import { FailedRow, failedLabel } from "./failed-row";

vi.mock("~/components/avatar", () => ({ Avatar: () => null }));
vi.mock("~/components/message-text", () => ({
  MessageText: ({ text }: { text: string }) => <p>{text}</p>,
}));

const send = (text: string, names: string[]) => ({
  key: "k",
  text,
  files: names.map((name, index) => ({ id: `att_${index}`, name })),
  error: "Offline",
  code: null,
  at: 0,
  retry: () => undefined,
  edit: () => undefined,
  discard: () => undefined,
});

describe("failed rows with files", () => {
  it("reads as the text, or the file names when it has no text", () => {
    expect(failedLabel(send("Here is the log", ["app.log"]))).toBe("Not sent: Here is the log");
    expect(failedLabel(send("", ["screenshot.png", "app.log"]))).toBe(
      "Not sent: screenshot.png, app.log",
    );
  });

  it("lists the file names under the text", () => {
    const html = renderToStaticMarkup(
      <FailedRow actor="user:me" send={send("", ["screenshot.png"])} />,
    );
    expect(html).toContain('aria-label="Not sent: screenshot.png"');
    expect(html).toContain("screenshot.png</span>");
    expect(html).not.toContain("<p>");
  });
});
