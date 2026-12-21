import type { Editor } from "@tiptap/core";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { registerComposer } from "./focus-registry";

// The tests run without a DOM: nothing on the page is open, and a key press is an Event with the
// keyboard fields the type-to-focus rule reads. The window keeps its listeners, so a key can travel
// as in a browser: the window's capture listeners, then the page's own handlers (react-hotkeys-hook
// listens on the document), then the window's other listeners.
const globals = globalThis as Record<string, unknown>;

type Listener = (event: Event) => void;

class FakeWindow {
  listeners: Array<{ type: string; listener: Listener; capture: boolean }> = [];

  addEventListener(type: string, listener: Listener, options?: boolean | { capture?: boolean }) {
    const capture = typeof options === "boolean" ? options : (options?.capture ?? false);
    this.listeners.push({ type, listener, capture });
  }

  removeEventListener(type: string, listener: Listener, options?: boolean | { capture?: boolean }) {
    const capture = typeof options === "boolean" ? options : (options?.capture ?? false);
    this.listeners = this.listeners.filter(
      (entry) => entry.type !== type || entry.listener !== listener || entry.capture !== capture,
    );
  }

  /** Sends `event` through the window's capture listeners, `page`, then the other listeners. */
  press(event: Event, page: Listener = () => {}) {
    const run = (capture: boolean) => {
      for (const entry of this.listeners) {
        if (entry.type === event.type && entry.capture === capture) entry.listener(event);
      }
    };
    run(true);
    page(event);
    run(false);
  }
}

const fakeWindow = () => window as unknown as FakeWindow;

function keyDown(key: string): Event {
  const event = new Event("keydown", { cancelable: true });
  Object.assign(event, {
    key,
    code: `Key${key.toUpperCase()}`,
    isComposing: false,
    metaKey: false,
    ctrlKey: false,
    altKey: false,
    shiftKey: false,
  });
  return event;
}

function fakeEditor() {
  const focus = vi.fn(() => true);
  const editor = {
    isDestroyed: false,
    isEditable: true,
    view: { dom: { isConnected: true, closest: () => null } },
    commands: { focus },
  } as unknown as Editor;
  return { editor, focus };
}

describe("typing with nothing focused", () => {
  const added: Array<() => void> = [];
  beforeEach(() => {
    globals.window = new FakeWindow();
    globals.document = { querySelector: () => null };
    // Nothing on the page is an element: the window, the only target here, is not one.
    globals.Element = class Element {
      readonly nodeType = 1;
    };
  });
  afterEach(() => {
    for (const remove of added.splice(0)) remove();
    delete globals.window;
    delete globals.document;
    delete globals.Element;
  });

  it("moves focus to the composer", () => {
    const { editor, focus } = fakeEditor();
    added.push(registerComposer(editor, "main/c/eng"));
    fakeWindow().press(keyDown("h"));
    expect(focus).toHaveBeenCalledWith("end");
  });

  it("leaves focus alone when a page shortcut took the key (C opens New task)", () => {
    const { editor, focus } = fakeEditor();
    added.push(registerComposer(editor, "main/t/80"));
    // The Tasks page's C marks the key handled as it opens the dialog.
    fakeWindow().press(keyDown("c"), (event) => event.preventDefault());
    expect(focus).not.toHaveBeenCalled();
  });
});
