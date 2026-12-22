import { cloneElement, type ReactElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { SidebarProvider } from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/sidebar";

import { type Shell, ShellContext } from "~/shell/shell-context";

import type { DirectConversation } from "./direct-model";
import { DirectSidebarSection } from "./direct-sidebar-section";

const { state } = vi.hoisted(() => ({
  state: {
    list: undefined as { conversations: unknown[]; next: string | null } | undefined,
    open: true,
  },
}));

vi.mock("@tanstack/react-query", () => ({
  useQuery: () => ({ data: state.list, isError: false }),
}));
vi.mock("./mutations", () => ({
  useMuteDirect: () => ({ mutate: () => {} }),
  useCloseDirect: () => ({ mutate: () => {} }),
  useMarkDirectUnread: () => ({ mutate: () => {} }),
}));
vi.mock("~/lib/session", () => ({
  useUi: () => ({ directOpen: state.open }),
  setUiCookie: () => {},
  UI_COOKIES: { directOpen: "factory_direct_open" },
}));
vi.mock("~/lib/router", () => ({
  Link: ({ children, params }: { children?: ReactNode; params?: Record<string, string> }) => (
    <a href={`/dm/${params?.key ?? ""}`}>{children}</a>
  ),
}));
vi.mock("@birdwatch/factory-ui/src/vendor/t3code/components/ui/shared-tooltip", () => ({
  SharedTooltipTrigger: ({
    render,
    children,
  }: {
    render: ReactElement<{ children?: ReactNode }>;
    children?: ReactNode;
  }) => cloneElement(render, {}, children ?? render.props.children),
}));

const member = (handle: string, name: string) => ({
  principal: `user:${handle}`,
  handle,
  name,
  disabled: false,
});

function conversation(key: string, extra: Partial<DirectConversation> = {}): DirectConversation {
  return {
    key,
    members: [member("toan", "Toan"), member(key, key.toUpperCase())],
    root: "1",
    lastMessageAt: 10,
    excerpt: "",
    lastMessage: "2",
    unread: 0,
    muted: false,
    closed: false,
    ...extra,
  };
}

const shell = {
  board: "main",
  me: { actor: "user:toan", principal: "user:toan", handle: "toan", name: "Toan" },
  direct: null,
} as unknown as Shell;

const render = () =>
  renderToStaticMarkup(
    <SidebarProvider>
      <ShellContext value={shell}>
        <DirectSidebarSection />
      </ShellContext>
    </SidebarProvider>,
  );

beforeEach(() => {
  state.list = undefined;
  state.open = true;
});

describe("the Direct messages section", () => {
  it("pins unread conversations first, with a count unless muted", () => {
    state.list = {
      conversations: [
        conversation("bo", { lastMessageAt: 90 }),
        conversation("maya", { lastMessageAt: 10, unread: 3 }),
        conversation("cy", { lastMessageAt: 50, unread: 2, muted: true }),
      ],
      next: null,
    };
    const html = render();
    const order = ["CY", "MAYA", "BO"].map((name) => html.indexOf(`>${name}<`));
    expect(order.every((at) => at >= 0)).toBe(true);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
    expect(html).toContain("3 unread");
    expect(html).not.toContain("2 unread");
    expect(html).toContain('aria-label="Muted"');
  });

  it("moves the count aside for the row's menu button on touch screens", () => {
    state.list = { conversations: [conversation("maya", { unread: 2 })], next: null };
    const html = render();
    expect(html).toContain("2 unread");
    expect(html).toContain("pointer-coarse:me-7");
  });

  it("says when there are none, and hides its rows when folded", () => {
    state.list = { conversations: [], next: null };
    expect(render()).toContain("No direct messages yet.");
    // Only closed ones: they wait on All direct messages, so it never says there are none.
    state.list = { conversations: [conversation("maya", { unread: 1, closed: true })], next: null };
    const closed = render();
    expect(closed).toContain("No open conversations.");
    expect(closed).toContain("All direct messages");
    expect(closed).not.toContain("No direct messages yet.");
    state.open = false;
    state.list = { conversations: [conversation("maya", { unread: 1 })], next: null };
    const folded = render();
    expect(folded).not.toContain(">MAYA<");
    expect(folded).toContain("Direct messages");
  });
});
