// The description editor taking over the read-only view's code blocks (editor-code-carry.ts):
// it waits until TipTap has drawn its code blocks, then scrolls them and puts focus in the code
// at once. No DOM package is installed: the elements are plain objects with what the code reads.
import { afterEach, describe, expect, it, vi } from "vitest";

import {
  keepCodeBlocks,
  nodeViewsDrawn,
  revealCodeCaret,
  scrollLeftToShow,
  takeOverCode,
  visibleCodePosition,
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
      hasFocus: () => false,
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

  /**
   * An editor with one code block, its pre 300px wide at left 0 and scrolled 82px when the read-
   * only view left, that really takes focus, and whose focus scrolls the code to 30px. The caret's left on the page is `caretLeft` of its
   * position; `visible` is where a visible line meets the left edge, or null when none does.
   */
  function focusingEditor(visible: number | null, caretLeft: (pos: number) => number) {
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
    const inCode = { parent: { type: { spec: { code: true } } } };
    let focused = false;
    let chosen = 0;
    const state = {
      doc: { content: { size: 40 } },
      selection: { head: 0, $head: inCode },
      tr: {
        setSelection: (selection: { pos: number }) => {
          chosen = selection.pos;
          return "tr";
        },
      },
    };
    const view = {
      dom: {
        querySelectorAll: (selector: string) => (selector === ".react-renderer" ? [] : [block]),
        contains: () => true,
      },
      state,
      dispatch: () => {
        state.selection = { head: chosen, $head: inCode };
        log.push(`caret ${chosen}`);
      },
      // Taking focus scrolls the code on its own, as the browser does to show the caret.
      focus: () => {
        focused = true;
        left = 30;
        log.push("focus");
      },
      hasFocus: () => focused,
      posAtCoords: () => (visible === null ? null : { pos: visible }),
      // Scrolled: a letter's left moves with the code's scroll.
      coordsAtPos: (pos: number) => ({ left: caretLeft(pos) - left, top: 0 }),
      domAtPos: () => ({ node: { nodeType: 1, closest: () => pre } }),
      posAtDOM: () => 3,
    };
    vi.stubGlobal("getComputedStyle", () => ({ lineHeight: "20px", paddingTop: "0px" }));
    return { editor: { isDestroyed: false, view } as never, log, pre };
  }

  async function keepWithSelection() {
    vi.doMock("@tiptap/pm/state", () => ({
      TextSelection: { create: (_doc: unknown, pos: number) => ({ pos }) },
    }));
    vi.resetModules();
    const { keepCodeBlocks: keep } = await import("./editor-code-carry");
    vi.doUnmock("@tiptap/pm/state");
    return keep;
  }

  const codeFocus = { scroll: [{ left: 82, top: 0 }], focus: { block: 0, button: null } };

  it("keeps the code's scroll and the caret in view once the editor has focus", async () => {
    const keep = await keepWithSelection();
    // The visible line meets the left edge at 17, 10px into the box.
    const { editor, log, pre } = focusingEditor(17, (pos) => pos * 8 - 44);
    keep(editor, codeFocus, true);
    expect(log).toEqual(["scroll 82", "caret 17", "focus", "scroll 82"]);
    expect(pre.scrollLeft).toBe(82);
  });

  it("scrolls the code to its start when no visible line reaches the left edge", async () => {
    const keep = await keepWithSelection();
    // The caret goes to the block's start (3), 82px left of the box: the code scrolls back to it,
    // and its kept scroll is lost, the price of a caret that shows.
    const { editor, log, pre } = focusingEditor(null, () => 0);
    keep(editor, codeFocus, true);
    expect(log).toEqual(["scroll 82", "caret 3", "focus", "scroll 82", "scroll 0"]);
    expect(pre.scrollLeft).toBe(0);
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

/**
 * A code block of monospace lines, 8px a letter and 20px a line, in a pre whose box is 300px
 * wide at left 100, with 16px of padding before the text.
 */
function monospace(lines: string[], scrollLeft: number, scrollTop = 0, height = 20 * lines.length) {
  const starts: number[] = [];
  let pos = 1;
  for (const text of lines) {
    starts.push(pos);
    pos += text.length + 1;
  }
  const x = (column: number) => 100 + 16 + column * 8 - scrollLeft;
  const pre = {
    scrollLeft,
    scrollTop,
    scrollHeight: 20 * lines.length,
    getBoundingClientRect: () => ({ top: 0, bottom: height, left: 100, right: 400 }),
  };
  const view = {
    state: { doc: { content: { size: pos + 1 } } },
    posAtCoords: ({ left, top }: { left: number; top: number }) => {
      const line = Math.min(lines.length - 1, Math.max(0, Math.floor((top + scrollTop) / 20)));
      const column = Math.min(lines[line]!.length, Math.max(0, Math.round((left - x(0)) / 8)));
      return { pos: starts[line]! + column, inside: -1 };
    },
    coordsAtPos: (at: number) => {
      let line = 0;
      while (line + 1 < starts.length && starts[line + 1]! <= at) line++;
      const top = line * 20 - scrollTop;
      return { left: x(at - starts[line]!), right: 0, top, bottom: top + 20 };
    },
  };
  return { pre, view: view as never, starts };
}

const STYLE = { lineHeight: "20px", paddingTop: "0px" };

describe("the caret in a scrolled code block", () => {
  it("goes to the visible left edge, not to the letter gap just left of it", () => {
    const { pre, view, starts } = monospace(["const answer = computeTheAnswer(42); // more"], 64);
    // The gap nearest the edge (102) is at 100, under it; the next one, at 108, shows.
    expect(visibleCodePosition(view, pre, STYLE)).toBe(starts[0]! + 7);
  });

  it("goes to the first line that reaches the edge", () => {
    const { pre, view, starts } = monospace(["ab", "const answer = computeTheAnswer(42);"], 64);
    expect(visibleCodePosition(view, pre, STYLE)).toBe(starts[1]! + 7);
  });

  it("starts from the line at the top of the visible part", () => {
    const lines = ["const first = 1;", "const second = 2;", "const third = 3;"];
    const { pre, view, starts } = monospace(lines, 0, 20, 40);
    expect(visibleCodePosition(view, pre, STYLE)).toBe(starts[1]!);
  });

  it("has no place when no visible line reaches the edge", () => {
    const { pre, view } = monospace(["ab", "cd"], 64);
    expect(visibleCodePosition(view, pre, STYLE)).toBeNull();
  });

  it("scrolls the code sideways just enough to show the caret", () => {
    const box = { left: 100, right: 400 };
    expect(scrollLeftToShow(box, 30, 250)).toBe(30);
    expect(scrollLeftToShow(box, 30, 410)).toBe(42);
    expect(scrollLeftToShow(box, 30, 90)).toBe(18);
    expect(scrollLeftToShow(box, 5, 40)).toBe(0);
  });

  function caretIn(code: boolean, focused: boolean, scrollLeft: number, caret: number) {
    const pre = {
      scrollLeft,
      getBoundingClientRect: () => ({ top: 0, bottom: 20, left: 100, right: 400 }),
    };
    const view = {
      hasFocus: () => focused,
      state: { selection: { head: 5, $head: { parent: { type: { spec: { code } } } } } },
      domAtPos: () => ({ node: { nodeType: 3, parentElement: { closest: () => pre } } }),
      dom: { contains: () => true },
      coordsAtPos: () => ({ left: caret }),
    };
    revealCodeCaret(view as never);
    return pre.scrollLeft;
  }

  it("keeps the caret in view as it moves in the code", () => {
    // ArrowRight past the right edge, and ArrowLeft past the left one.
    expect(caretIn(true, true, 30, 405)).toBe(37);
    expect(caretIn(true, true, 30, 96)).toBe(24);
    expect(caretIn(true, true, 30, 200)).toBe(30);
  });

  it("leaves the code alone without focus, or with the caret outside code", () => {
    expect(caretIn(true, false, 30, 405)).toBe(30);
    expect(caretIn(false, true, 30, 405)).toBe(30);
  });
});
