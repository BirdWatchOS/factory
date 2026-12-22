// @vitest-environment jsdom
// The real More actions menu (Base UI's Menu) in a DOM: where focus goes when it closes after
// "Mark unread from here", with the toolbar unmounting under it as on a message row.
import { act, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { MessageView } from "~/lib/board";

import { MessageMenu } from "./message-menu";

vi.mock("./timeline-actions", () => ({
  useTimelineActions: () => ({
    kind: "thread",
    canReact: () => true,
    canEdit: () => false,
    canDelete: () => false,
    rights: { label: false },
    markUnread: () => {},
    plainText: () => "Hello",
    linkTo: () => "/board/main?thread=193",
  }),
}));

const message = { id: "194", re: "193", deleted: false } as MessageView;

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined;
}

/**
 * A row as message-row.tsx renders it: not a tab stop (tabIndex -1), a reaction chip as its first
 * control, and the toolbar's menu, which unmounts with the toolbar once it closes.
 */
function Row({ markUnread = true }: { markUnread?: boolean }) {
  const [shown, setShown] = useState(true);
  const [open, setOpen] = useState(false);
  return (
    <div data-testid="row" tabIndex={-1}>
      <button type="button">thumbs up, 1 reaction</button>
      {shown ? (
        <MessageMenu
          anchor={{ current: null }}
          message={message}
          onOpenChange={(next) => {
            setOpen(next);
            if (!next) setShown(false);
          }}
          {...(markUnread
            ? { onMarkedUnread: () => document.querySelector<HTMLElement>('[data-testid="row"]') }
            : {})}
          open={open}
          trigger={<button type="button">More actions</button>}
        />
      ) : null}
    </div>
  );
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

async function settle() {
  for (let i = 0; i < 5; i++) {
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 10));
    });
  }
}

function button(name: string): HTMLElement {
  const found = Array.from(document.querySelectorAll<HTMLElement>("button")).find(
    (element) => element.textContent === name,
  );
  if (!found) throw new Error(`No button ${name}`);
  return found;
}

function menuItem(name: string): HTMLElement {
  const found = Array.from(document.querySelectorAll<HTMLElement>('[role="menuitem"]')).find(
    (element) => element.textContent?.includes(name),
  );
  if (!found) throw new Error(`No menu item ${name}`);
  return found;
}

describe("More actions after Mark unread from here", () => {
  it("hands focus to the row itself, not to its first control", async () => {
    root = createRoot(host!);
    act(() => root!.render(<Row />));
    const row = document.querySelector<HTMLElement>('[data-testid="row"]')!;
    await act(async () => button("More actions").click());
    await settle();
    expect(document.querySelector('[role="menu"]')).not.toBeNull();
    await act(async () => menuItem("Mark unread from here").click());
    await settle();
    expect(document.querySelector('[role="menu"]')).toBeNull();
    expect(document.activeElement).toBe(row);
  });
});
