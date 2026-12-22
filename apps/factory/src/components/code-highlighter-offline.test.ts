// The lazy code highlighter when its code fails to load: offline it waits and highlights once the
// browser is back online, logging nothing; online a failure is logged once and forgotten, so the
// next code block tries again. @streamdown/code itself would keep the failure until a reload.
import { createRequire } from "node:module";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

type Highlighter = typeof import("@birdwatch/factory-ui/src/components/markdown-code");
type HighlightResult = NonNullable<ReturnType<Highlighter["lazyCodeHighlighter"]["highlight"]>>;
type Languages = Record<string, () => Promise<unknown>>;

// Shiki as the UI package imports it: the web app has no copy of its own.
const SHIKI = createRequire(
  new URL("../../../../packages/ui/package.json", import.meta.url),
).resolve("shiki");

/** Shiki whose JavaScript grammar fails to load the first `failures` times. */
async function highlighterFailing(failures: number): Promise<Highlighter> {
  vi.resetModules();
  let left = failures;
  vi.doMock(SHIKI, async (importOriginal) => {
    const real = await importOriginal<{ bundledLanguages: Languages }>();
    const javascript = real.bundledLanguages.javascript;
    if (!javascript) throw new Error("Shiki has no JavaScript grammar");
    const flaky = () => {
      if (left > 0) {
        left -= 1;
        return Promise.reject(new Error("Failed to load chunk /_next/static/chunks/js.js"));
      }
      return javascript();
    };
    return {
      ...real,
      bundledLanguages: { ...real.bundledLanguages, javascript: flaky, js: flaky },
    };
  });
  return import("@birdwatch/factory-ui/src/components/markdown-code");
}

function highlight(
  highlighter: Highlighter["lazyCodeHighlighter"],
  done: (result: HighlightResult) => void,
) {
  return highlighter.highlight(
    { code: "const answer = 42;", language: "js", themes: highlighter.getThemes() },
    done,
  );
}

const tick = () => new Promise((resolve) => setTimeout(resolve, 20));

describe("the lazy code highlighter when its code fails to load", () => {
  const browser = { onLine: true };
  let error: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    vi.stubGlobal("window", new EventTarget());
    vi.stubGlobal("navigator", browser);
    error = vi.spyOn(console, "error").mockImplementation(() => {});
  });
  afterEach(() => {
    vi.doUnmock(SHIKI);
    vi.unstubAllGlobals();
    error.mockRestore();
  });

  it("waits offline and highlights once the browser is back online", async () => {
    browser.onLine = false;
    const { lazyCodeHighlighter } = await highlighterFailing(1);
    const done = vi.fn<(result: HighlightResult) => void>();
    expect(highlight(lazyCodeHighlighter, done)).toBeNull();
    await tick();
    expect(done).not.toHaveBeenCalled();

    browser.onLine = true;
    window.dispatchEvent(new Event("online"));
    // Shiki and its grammar and themes load first: give a busy machine time.
    await vi.waitFor(() => expect(done).toHaveBeenCalled(), { timeout: 10_000 });
    expect(done.mock.calls[0]?.[0]).toMatchObject({ tokens: expect.any(Array) });
    expect(error).not.toHaveBeenCalled();
  }, 15_000);

  it("forgets a failure online, so the next block highlights", async () => {
    browser.onLine = true;
    const { lazyCodeHighlighter } = await highlighterFailing(1);
    const first = vi.fn<(result: HighlightResult) => void>();
    expect(highlight(lazyCodeHighlighter, first)).toBeNull();
    await vi.waitFor(() => expect(error).toHaveBeenCalledTimes(1), { timeout: 10_000 });
    expect(first).not.toHaveBeenCalled();

    const result = await new Promise<HighlightResult>((resolve) => {
      const now = highlight(lazyCodeHighlighter, resolve);
      if (now) resolve(now);
    });
    expect(result).toMatchObject({ tokens: expect.any(Array) });
    expect(error).toHaveBeenCalledTimes(1);
  }, 15_000);
});
