import { cloneElement, type ButtonHTMLAttributes, type ReactElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  data: { runs: [], mentions: [], assigned: [], unreadCount: 0 },
  failed: false,
  markAll: vi.fn(),
  buttons: new Map<string, ButtonHTMLAttributes<HTMLButtonElement>>(),
}));
vi.mock("@tanstack/react-query", () => ({
  keepPreviousData: (value: unknown) => value,
  useQueryClient: () => ({}),
  useQuery: ({ queryKey }: { queryKey: string[] }) =>
    queryKey[0] === "mentionables"
      ? { data: [] }
      : { data: state.data, isError: state.failed, error: state.failed ? new Error("x") : null },
}));
vi.mock("~/data/queries", () => ({
  useMe: () => ({ actor: "user:avery" }),
  q: { mentionables: () => ({ queryKey: ["mentionables"] }) },
}));
vi.mock("~/data/read-state", () => ({
  useMarkInboxRead: () => state.markAll,
  useMarkThreadRead: () => vi.fn(),
}));
vi.mock("react-hotkeys-hook", () => ({ useHotkeys: () => {} }));
vi.mock("../tasks/list-keys", () => ({ useListKeys: () => {}, keyboardBusy: () => false }));
vi.mock("./inbox-row", () => ({ InboxRow: () => null }));
vi.mock("@birdwatch/factory-ui/src/vendor/t3code/components/ui/toggle-group", () => ({
  ToggleGroup: ({ children }: { children: ReactNode }) => <div>{children}</div>,
  Toggle: ({ children }: { children: ReactNode }) => <button>{children}</button>,
}));
vi.mock("@birdwatch/factory-ui/src/vendor/t3code/components/ui/button", () => ({
  Button: (props: ButtonHTMLAttributes<HTMLButtonElement>) => {
    if (props["aria-label"]) state.buttons.set(props["aria-label"], props);
    return <button disabled={props.disabled}>{props.children}</button>;
  },
}));
vi.mock("@birdwatch/factory-ui/src/vendor/t3code/components/ui/tooltip", () => ({
  Tooltip: ({ children }: { children: ReactNode }) => <>{children}</>,
  TooltipTrigger: ({ render, children }: { render: ReactElement; children: ReactNode }) =>
    cloneElement(render, {}, children),
  TooltipPopup: ({ children }: { children: ReactNode }) => <span role="tooltip">{children}</span>,
}));

import { InboxHeaderActions, InboxList } from "./inbox-list";

beforeEach(() => {
  state.data.unreadCount = 0;
  state.failed = false;
  state.markAll.mockClear();
  state.buttons.clear();
});

describe("Inbox controls", () => {
  it("keeps the remaining tabs and hides zero counts", () => {
    const html = renderToStaticMarkup(
      <InboxList board="main" tab={undefined} onTabChange={vi.fn()} selectedThread={null} />,
    );
    for (const label of ["All", "Unread", "Mentions", "Assigned"]) {
      expect(html).toContain(label);
    }
    expect(html).not.toContain("Needs you");
    expect(html).not.toMatch(/<span[^>]*>0<\/span>/);
  });

  it("keeps Mark all read visible and disabled when nothing is unread", () => {
    const html = renderToStaticMarkup(<InboxHeaderActions board="main" />);
    expect(html).toContain('role="tooltip">Nothing unread');
    expect(html).toContain('tabindex="0"');
    expect(html).toContain("Mark all read");
    expect(html).not.toContain("0 unread");
    expect(state.buttons.get("Mark all read")?.disabled).toBe(true);
  });

  it("enables Mark all read and uses the existing mutation when items are unread", () => {
    state.data.unreadCount = 3;
    const html = renderToStaticMarkup(<InboxHeaderActions board="main" />);
    expect(html).not.toContain("3 unread");
    expect(html).toContain('role="tooltip">Mark all read');
    const action = state.buttons.get("Mark all read")!;
    expect(action.disabled).toBe(false);
    action.onClick!({} as Parameters<NonNullable<typeof action.onClick>>[0]);
    expect(state.markAll).toHaveBeenCalledExactlyOnceWith("main");
  });

  it("keeps what it shows when a fetch again fails, as when offline", () => {
    state.failed = true;
    const html = renderToStaticMarkup(
      <InboxList board="main" tab={undefined} onTabChange={vi.fn()} selectedThread={null} />,
    );
    expect(html).not.toContain("could not load");
    expect(html).toContain("all caught up");
  });
});
