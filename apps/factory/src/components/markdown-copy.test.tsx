// @vitest-environment jsdom
// A code block's Copy in a DOM (RichMarkdown, packages/ui/src/components/markdown.tsx): the click
// reaches Streamdown's onCopy, and the status line that is always there says "Copied". A
// Streamdown upgrade that renames or drops onCopy fails here.
import { RichMarkdown } from "@birdwatch/factory-ui/src/components/markdown";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined;
}

let root: Root | null = null;
let host: HTMLElement | null = null;
const writeText = vi.fn(async () => {});

// jsdom lays nothing out: the code block's scroll check (scroll-region.ts) and Streamdown's
// lazy rendering hear no resize and see nothing come into view.
class NoObserver {
  observe() {}
  unobserve() {}
  disconnect() {}
  takeRecords() {
    return [];
  }
}
vi.stubGlobal("ResizeObserver", NoObserver);
vi.stubGlobal("IntersectionObserver", NoObserver);

beforeEach(() => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText } });
  host = document.createElement("div");
  document.body.append(host);
});
afterEach(() => {
  act(() => root?.unmount());
  host?.remove();
  root = null;
  host = null;
  writeText.mockClear();
});

async function until<T>(find: () => T | null): Promise<T> {
  for (let i = 0; i < 100; i++) {
    const found = find();
    if (found) return found;
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 20));
    });
  }
  throw new Error("Not found in time");
}

it("says Copied in the status line after a code block's Copy", async () => {
  root = createRoot(host!);
  act(() =>
    root!.render(
      <RichMarkdown origin="https://factory.test" renderMention={(actor) => `@${actor}`}>
        {"```ts\nconst a = 1;\n```"}
      </RichMarkdown>,
    ),
  );
  const status = host!.querySelector<HTMLElement>("[data-code-copied]");
  expect(status?.getAttribute("role")).toBe("status");
  expect(status?.textContent).toBe("");
  const copy = await until(() =>
    host!.querySelector<HTMLButtonElement>('[data-streamdown="code-block-copy-button"]'),
  );
  await act(async () => copy.click());
  await until(() => (writeText.mock.calls.length > 0 ? true : null));
  expect(writeText).toHaveBeenCalledWith("const a = 1;\n");
  await until(() => (status?.textContent === "Copied" ? true : null));
});
