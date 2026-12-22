// @vitest-environment jsdom
// The mouse wheel over the context strip scrolls the thread under it, as anywhere else in the
// thread: the strip sits beside the list, not in it, so the browser alone would scroll nothing.
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { passWheel } from "~/lib/wheel";

import { ContextStrip } from "./context-strip";

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined;
}

let root: Root | null = null;
let host: HTMLElement | null = null;

beforeEach(() => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  host = document.createElement("div");
  document.body.append(host);
});
afterEach(() => {
  act(() => root?.unmount());
  host?.remove();
  root = null;
  host = null;
});

it("scrolls the thread when the wheel turns over the strip", () => {
  const list = document.createElement("div");
  const scrollBy = vi.fn();
  list.scrollBy = scrollBy as unknown as HTMLElement["scrollBy"];
  root = createRoot(host!);
  act(() =>
    root!.render(
      <ContextStrip
        opening={{
          kind: "thread",
          actor: "user:jonas",
          author: "Jonas Weber",
          preview: "Proposal: move the timeline",
        }}
        linkCount={2}
        showLinked
        onOpening={() => {}}
        onLinked={() => {}}
        onWheel={(event) => passWheel(event, list)}
      />,
    ),
  );
  const [opening, linked] = host!.querySelectorAll("button");
  act(() => {
    opening!.dispatchEvent(new WheelEvent("wheel", { bubbles: true, deltaY: -20 }));
    linked!.dispatchEvent(new WheelEvent("wheel", { bubbles: true, deltaY: 100 }));
  });
  expect(scrollBy.mock.calls).toEqual([[{ top: -20 }], [{ top: 100 }]]);
});
