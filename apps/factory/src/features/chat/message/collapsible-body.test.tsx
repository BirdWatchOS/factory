import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { CollapsibleBody } from "./collapsible-body";

const state = vi.hoisted(() => ({
  expanded: false,
  hidden: false,
  calls: 0,
  ref: { current: null as { scrollHeight: number; firstElementChild: object | null } | null },
  effect: () => undefined as void | (() => void),
  setExpanded: vi.fn(),
  setHidden: vi.fn(),
  hold: vi.fn(),
}));
vi.mock("react", async (original) => ({
  ...(await original<typeof import("react")>()),
  useId: () => "opening-body",
  useRef: () => state.ref,
  useLayoutEffect: (effect: typeof state.effect) => {
    state.effect = effect;
  },
  useState: () =>
    state.calls++ === 0 ? [state.expanded, state.setExpanded] : [state.hidden, state.setHidden],
}));
vi.mock("./hold-scroll-position", () => ({ useHoldScrollPosition: () => state.hold }));

beforeEach(() => {
  state.expanded = false;
  state.hidden = false;
  state.calls = 0;
  state.ref.current = null;
  vi.clearAllMocks();
});
afterEach(() => vi.unstubAllGlobals());

const body = () => CollapsibleBody({ children: <div>Full opening post</div> });

describe("opening post disclosure", () => {
  it("shows short posts in full without a disclosure", () => {
    const html = renderToStaticMarkup(body());
    expect(html).toContain("Full opening post");
    expect(html).not.toContain("max-h-80");
    expect(html).not.toContain("Show more");
  });

  it("folds only above 320px and observes the inner body for late content growth", () => {
    body();
    const inner = {};
    const node = { scrollHeight: 320, firstElementChild: inner };
    state.ref.current = node;
    let resize = () => {};
    const observe = vi.fn();
    const disconnect = vi.fn();
    vi.stubGlobal(
      "ResizeObserver",
      class {
        constructor(callback: () => void) {
          resize = callback;
        }
        observe = observe;
        disconnect = disconnect;
      },
    );
    const mutationsDisconnect = vi.fn();
    vi.stubGlobal(
      "MutationObserver",
      class {
        observe = vi.fn();
        disconnect = mutationsDisconnect;
      },
    );
    const cleanup = state.effect();
    expect(state.setHidden).toHaveBeenLastCalledWith(false);
    expect(observe).toHaveBeenCalledWith(inner);
    node.scrollHeight = 321;
    resize();
    expect(state.setHidden).toHaveBeenLastCalledWith(true);
    if (typeof cleanup === "function") cleanup();
    expect(disconnect).toHaveBeenCalledOnce();
    expect(mutationsDisconnect).toHaveBeenCalledOnce();
  });

  it("clips at 320px with a short fade that ends at the clip edge, and holds position on expansion", () => {
    state.hidden = true;
    const element = body();
    const html = renderToStaticMarkup(element);
    expect(html).toContain("max-h-80 overflow-hidden");
    expect(html).toContain('aria-controls="opening-body" aria-expanded="false"');
    expect(html).toContain("Show more");
    // The fade covers only the last 24px of the clipped block; "Show more" follows right under it.
    expect(html).toContain("calc(100%-24px),transparent)");
    element.props.children[1].props.onClick();
    expect(state.hold).toHaveBeenCalledWith(false);
    expect(state.setExpanded).toHaveBeenCalledWith(true);
  });

  it("holds position when collapsing and expands when a concealed control takes focus", () => {
    state.hidden = true;
    state.expanded = true;
    const expanded = body();
    expect(renderToStaticMarkup(expanded)).toContain("Show less");
    expanded.props.children[1].props.onClick();
    expect(state.hold).toHaveBeenCalledWith(true);
    expect(state.setExpanded).toHaveBeenCalledWith(false);

    state.calls = 0;
    state.expanded = false;
    const folded = body();
    folded.props.children[0].props.onFocusCapture({ target: {}, currentTarget: {} });
    expect(state.hold).toHaveBeenLastCalledWith(false);
    expect(state.setExpanded).toHaveBeenLastCalledWith(true);
  });
});
