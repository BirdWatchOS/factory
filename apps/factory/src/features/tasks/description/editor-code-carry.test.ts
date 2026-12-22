// The description editor taking over the read-only view's code blocks (editor-code-carry.ts):
// it waits until TipTap has drawn its code blocks, then scrolls them and puts focus in the code
// at once. No DOM package is installed: the elements are plain objects with what the code reads.
import { afterEach, describe, expect, it, vi } from "vitest";

import {
  keepCodeBlocks,
  nodeViewsDrawn,
  takeOverCode,
  whenNodeViewsDrawn,
} from "./editor-code-carry";

/** A node view's element: drawn once React put its NodeViewWrapper in it. */
function nodeView(drawn: boolean) {
  return { querySelector: () => (drawn ? {} : null) };
}

function root(views: ReturnType<typeof nodeView>[]) {
  return { querySelectorAll: () => views } as unknown as ParentNode & Node;
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe("the editor's node views", () => {
  it("count as drawn once React has drawn each of them", () => {
    expect(nodeViewsDrawn(root([]))).toBe(true);
    expect(nodeViewsDrawn(root([nodeView(true), nodeView(false)]))).toBe(false);
    expect(nodeViewsDrawn(root([nodeView(true), nodeView(true)]))).toBe(true);
  });

  it("are waited for: the editor shows when React has drawn them, once", () => {
    const observers: { fire: () => void; disconnected: boolean }[] = [];
    vi.stubGlobal(
      "MutationObserver",
      class {
        disconnected = false;
        constructor(callback: () => void) {
          observers.push(Object.assign(this, { fire: callback }));
        }
        observe() {}
        disconnect() {
          this.disconnected = true;
        }
      },
    );
    const views = [nodeView(false)];
    const drawn = vi.fn();
    whenNodeViewsDrawn(root(views), drawn);
    observers[0]!.fire();
    expect(drawn).not.toHaveBeenCalled();
    views[0] = nodeView(true);
    observers[0]!.fire();
    observers[0]!.fire();
    expect(drawn).toHaveBeenCalledTimes(1);
    expect(observers[0]!.disconnected).toBe(true);
  });

  it("show anyway after a while when one never is drawn", () => {
    vi.useFakeTimers();
    vi.stubGlobal(
      "MutationObserver",
      class {
        observe() {}
        disconnect() {}
      },
    );
    const drawn = vi.fn();
    whenNodeViewsDrawn(root([nodeView(false)]), drawn, 1000);
    vi.advanceTimersByTime(999);
    expect(drawn).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(drawn).toHaveBeenCalledTimes(1);
  });
});

describe("taking over the read-only view's code", () => {
  /** An editor with one code block whose pre logs every scroll set, and what it is asked. */
  function editorWithBlock(views: ReturnType<typeof nodeView>[] = []) {
    const log: string[] = [];
    let left = 0;
    const pre = {
      get scrollLeft() {
        return left;
      },
      set scrollLeft(value: number) {
        left = value;
        log.push(`scroll ${value}`);
      },
      scrollTop: 0,
      scrollHeight: 20,
      getBoundingClientRect: () => ({ top: 0, left: 0, right: 300, bottom: 20 }),
      querySelector: () => ({}),
    };
    const block = { querySelector: () => pre, querySelectorAll: () => [] };
    const doc = { content: { size: 40 }, resolve: () => ({}) };
    const view = {
      dom: {
        querySelectorAll: (selector: string) => (selector === ".react-renderer" ? views : [block]),
      },
      state: {
        doc,
        tr: {
          setSelection: () => {
            log.push("caret");
            return "tr";
          },
        },
      },
      dispatch: (tr: string) => log.push(`dispatch ${tr}`),
      focus: () => log.push("focus"),
      posAtCoords: () => ({ pos: 7 }),
      coordsAtPos: () => ({ left: 10 }),
      posAtDOM: () => 3,
    };
    vi.stubGlobal("getComputedStyle", () => ({ lineHeight: "20px", paddingTop: "0px" }));
    const editor = { isDestroyed: false, view } as never;
    return { editor, log };
  }

  it("scrolls the editor's code as the read-only view's was, without moving focus", () => {
    const { editor, log } = editorWithBlock();
    keepCodeBlocks(editor, { scroll: [{ left: 82, top: 0 }], focus: null }, true);
    expect(log).toEqual(["scroll 82"]);
  });

  it("puts the caret in the code at once, where it shows, and keeps the scroll", async () => {
    vi.doMock("@tiptap/pm/state", () => ({
      TextSelection: { create: (_doc: unknown, pos: number) => ({ pos }) },
    }));
    vi.resetModules();
    const { keepCodeBlocks: keep } = await import("./editor-code-carry");
    const { editor, log } = editorWithBlock();
    keep(editor, { scroll: [{ left: 82, top: 0 }], focus: { block: 0, button: null } }, true);
    // Focus moves in the same call (TipTap's own focus waits a frame, and the page had none).
    expect(log).toEqual(["scroll 82", "caret", "dispatch tr", "focus"]);
    vi.doUnmock("@tiptap/pm/state");
  });

  it("leaves focus alone when the person's own way in puts the caret elsewhere", () => {
    const { editor, log } = editorWithBlock();
    keepCodeBlocks(
      editor,
      { scroll: [{ left: 0, top: 0 }], focus: { block: 0, button: null } },
      false,
    );
    expect(log).toEqual([]);
  });
});

describe("taking over the code when the editor showed before its node views", () => {
  function stubObserver() {
    const observers: (() => void)[] = [];
    vi.stubGlobal(
      "MutationObserver",
      class {
        constructor(callback: () => void) {
          observers.push(callback);
        }
        observe() {}
        disconnect() {}
      },
    );
    return () => observers.forEach((fire) => fire());
  }

  /** An editor whose one node view is drawn once `draw` is called, with what it is asked. */
  function lateEditor(focused: "page" | "elsewhere") {
    const views = [nodeView(false)];
    const log: string[] = [];
    const pre = {
      set scrollLeft(value: number) {
        log.push(`scroll ${value}`);
      },
      scrollTop: 0,
      querySelector: () => ({}),
    };
    const block = {
      querySelector: () => pre,
      querySelectorAll: () => [{ focus: () => log.push("button focus") }],
    };
    const view = {
      dom: {
        querySelectorAll: (selector: string) =>
          selector === ".react-renderer" ? views : views[0]!.querySelector() ? [block] : [],
      },
    };
    const body = {};
    vi.stubGlobal("document", { body, activeElement: focused === "page" ? body : {} });
    return {
      editor: { isDestroyed: false, view } as never,
      log,
      draw: () => (views[0] = nodeView(true)),
    };
  }

  const carry = { scroll: [{ left: 82, top: 0 }], focus: { block: 0, button: 0 } };

  it("scrolls the code and gives it focus once it is drawn, when the page has none", () => {
    const fire = stubObserver();
    const { editor, log, draw } = lateEditor("page");
    takeOverCode(editor, carry, true);
    expect(log).toEqual([]);
    draw();
    fire();
    expect(log).toEqual(["scroll 82", "button focus"]);
  });

  it("keeps focus where it went in the meantime", () => {
    const fire = stubObserver();
    const { editor, log, draw } = lateEditor("elsewhere");
    takeOverCode(editor, carry, true);
    draw();
    fire();
    expect(log).toEqual(["scroll 82"]);
  });

  it("takes nothing over once stopped", () => {
    const fire = stubObserver();
    const { editor, log, draw } = lateEditor("page");
    takeOverCode(editor, carry, true)();
    draw();
    fire();
    expect(log).toEqual([]);
  });
});
