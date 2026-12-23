// @vitest-environment jsdom
// A code block's Copy in a DOM (RichMarkdown, packages/ui/src/components/markdown.tsx): the click
// reaches Streamdown's onCopy, and the status line that is always there says "Copied", the only
// "Copied" left in the accessibility tree. A Streamdown upgrade that renames or drops onCopy, or
// moves its own "Copied" region out of chat.css's reach, fails here.
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { RichMarkdown } from "@birdwatch/factory-ui/src/components/markdown";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined;
}

/** chat.css's rules that hide Streamdown's own "Copied" region: each rule naming the Copy button. */
const copyRules = readFileSync(
  join(dirname(fileURLToPath(import.meta.url)), "../styles/chat.css"),
  "utf8",
)
  .replaceAll(/\/\*[\s\S]*?\*\//g, "")
  .match(/[^{}]*code-block-copy-button[^{}]*\{[^}]*\}/g);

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

it("leaves only the status line's Copied in the accessibility tree", async () => {
  expect(copyRules).toHaveLength(1);
  const style = document.createElement("style");
  style.textContent = copyRules!.join("\n");
  document.head.append(style);
  try {
    root = createRoot(host!);
    act(() =>
      root!.render(
        <RichMarkdown origin="https://factory.test" renderMention={(actor) => `@${actor}`}>
          {"```ts\nconst a = 1;\n```"}
        </RichMarkdown>,
      ),
    );
    const copy = await until(() =>
      host!.querySelector<HTMLButtonElement>('[data-streamdown="code-block-copy-button"]'),
    );
    await act(async () => copy.click());
    // Streamdown's own region still comes right after its button, where chat.css finds it.
    const own = await until(() => host!.querySelector("output"));
    // Both regions fill once the clipboard write resolves, which can take a few ticks under load.
    await until(() =>
      own.textContent === "Copied" &&
      host!.querySelector("[data-code-copied]")?.textContent === "Copied"
        ? true
        : null,
    );
    expect(own.previousElementSibling).toBe(copy);
    expect(own.getAttribute("aria-live")).toBe("polite");
    expect(own.textContent).toBe("Copied");
    expect(getComputedStyle(own).display).toBe("none");
    const spoken = [...host!.querySelectorAll<HTMLElement>("[aria-live], [role=status]")].filter(
      (region) => region.textContent === "Copied" && getComputedStyle(region).display !== "none",
    );
    expect(spoken.map((region) => region.dataset.codeCopied)).toEqual([""]);
  } finally {
    style.remove();
  }
});
