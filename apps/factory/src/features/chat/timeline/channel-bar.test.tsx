import { cloneElement, type ReactElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { ChannelInfo } from "~/data/queries";
import { infoAfterJoin } from "~/features/channels/channel-optimistic";

import { ChannelBar, ChannelPrimaryAction } from "./channel-bar";

const { join, hotkeys, action } = vi.hoisted(() => ({
  join: { mutate: vi.fn(), isPending: false },
  hotkeys: vi.fn(),
  action: { click: undefined as (() => void) | undefined },
}));
vi.mock("~/features/chat/queries", () => ({ useActorNames: () => new Map() }));
vi.mock("react-hotkeys-hook", () => ({ useHotkeys: hotkeys }));
vi.mock("~/data/queries", () => ({ useMe: () => ({ actor: "user:ana" }) }));
vi.mock("~/features/channels/mutations", () => ({ useJoinChannel: () => join }));
vi.mock("~/features/chat/channel-header", () => ({
  ChannelMembersButton: () => <button>Members</button>,
}));
vi.mock("~/features/chat/new-thread-dialog", () => ({
  NewThreadDialog: () => <div data-new-thread-dialog />,
}));
vi.mock("./channel-timeline", () => ({ TIMELINE_GUTTER: "px-3", TIMELINE_LANE: "mx-auto" }));
vi.mock("@birdwatch/factory-ui/src/vendor/t3code/components/ui/shared-tooltip", () => ({
  SharedTooltipTrigger: ({
    children,
    render,
    label,
  }: {
    children: ReactNode;
    render: ReactElement<{ onClick: () => void; children?: ReactNode }>;
    label: ReactNode;
  }) => {
    action.click = render.props.onClick;
    return (
      <>
        {cloneElement(render, {}, children)}
        <span data-tooltip>{label}</span>
      </>
    );
  },
}));

type Info = NonNullable<ChannelInfo>;
function info(
  membership: Partial<Info["membership"]> = {},
  rights: Partial<Info["rights"]> = {},
): Info {
  return {
    path: "eng",
    threadCount: 0,
    createdAt: 1,
    createdBy: "user:ana",
    lastActivityAt: 1,
    topic: null,
    description: null,
    updatedAt: null,
    membership: {
      isMember: false,
      kind: "members",
      visibility: "public",
      memberCount: 2,
      openTo: null,
      ...membership,
    },
    subChannels: 0,
    rights: {
      post: true,
      react: true,
      label: true,
      manage: false,
      edit: false,
      join: true,
      leave: false,
      addMembers: false,
      removeMembers: false,
      changeVisibility: false,
      limitToMembers: false,
      ...rights,
    },
  };
}
function props(channelInfo = info()) {
  return {
    board: "main",
    channel: "eng",
    info: channelInfo,
    creating: false,
    setCreating: vi.fn(),
  };
}
beforeEach(() => {
  vi.clearAllMocks();
  join.isPending = false;
  action.click = undefined;
});

describe("channel primary action", () => {
  it("offers Join instead of New thread until the optimistic membership change", () => {
    const channelInfo = info();
    const html = renderToStaticMarkup(<ChannelPrimaryAction {...props(channelInfo)} />);
    expect(html).toContain("Join channel");
    expect(html).not.toContain("New thread");
    expect(html).toContain("Join #eng to post here and keep it in your sidebar");
    expect(hotkeys).toHaveBeenLastCalledWith(
      "c",
      expect.any(Function),
      expect.objectContaining({ enabled: false }),
    );
    action.click?.();
    expect(join.mutate).toHaveBeenCalledWith({ board: "main", path: "eng" });

    const joined = infoAfterJoin(channelInfo);
    const next = props(joined);
    const after = renderToStaticMarkup(<ChannelPrimaryAction {...next} />);
    expect(after).toContain("New thread");
    expect(after).not.toContain("Join channel");
    // T3's own primary Button at its compact size, with no overrides (D87).
    expect(after).toContain('data-slot="button"');
    expect(after).toContain("h-7 gap-1.5 rounded-md");
    expect(after).not.toContain("h-8 gap-1.5");
    expect(after).toContain("border-primary bg-primary");
    expect(html).toContain("border-input bg-popover");
    expect(html).not.toContain("bg-primary");
    expect(after).not.toMatch(/class="[^"]*!/);
    expect(hotkeys).toHaveBeenLastCalledWith(
      "c",
      expect.any(Function),
      expect.objectContaining({ enabled: true }),
    );
    action.click?.();
    expect(next.setCreating).toHaveBeenCalledWith(true);
  });
  it("guards pending joins and shows their spinner", () => {
    join.isPending = true;
    const html = renderToStaticMarkup(<ChannelPrimaryAction {...props()} />);
    expect(html).toContain('aria-disabled="true"');
    expect(html).toContain('role="status"');
    action.click?.();
    expect(join.mutate).not.toHaveBeenCalled();
  });
  it("renders no primary action without the relevant right", () => {
    expect(
      renderToStaticMarkup(<ChannelPrimaryAction {...props(info({}, { join: false }))} />),
    ).toBe("");
    expect(
      renderToStaticMarkup(
        <ChannelPrimaryAction {...props(info({ isMember: true }, { post: false }))} />,
      ),
    ).toBe("");
  });
  it("disables the shortcut while the dialog is open", () => {
    renderToStaticMarkup(<ChannelPrimaryAction {...props(info({ isMember: true }))} creating />);
    expect(hotkeys).toHaveBeenLastCalledWith(
      "c",
      expect.any(Function),
      expect.objectContaining({ enabled: false }),
    );
  });
});

describe("channel content header", () => {
  it("shows public membership under the name, keeps members and mounts the dialog", () => {
    const before = renderToStaticMarkup(<ChannelBar {...props()} />);
    expect(before).toContain(">Public</p>");
    expect(before).toContain("Members");
    expect(before).toContain("data-new-thread-dialog");
    expect(before).not.toContain("Join channel");
    expect(before).not.toContain("New thread");
    expect(renderToStaticMarkup(<ChannelBar {...props(infoAfterJoin(info()))} />)).toContain(
      "Public · Joined",
    );
    expect(hotkeys).not.toHaveBeenCalled();
  });
  it.each([
    { kind: "everyone" as const, visibility: "public" as const },
    { kind: "members" as const, visibility: "private" as const },
  ])("omits the meta line for $kind $visibility channels", (membership) => {
    const html = renderToStaticMarkup(<ChannelBar {...props(info(membership))} />);
    expect(html).not.toContain("Public");
    expect(html).not.toContain("Joined");
    if (membership.visibility === "private") expect(html).toContain("lucide-lock");
  });
});

it("keeps members on the name row with compact facts below it", () => {
  const channelInfo = { ...info({ kind: "everyone" }), description: "Company news" };
  const html = renderToStaticMarkup(<ChannelBar {...props(channelInfo)} />);
  expect(html).toContain("scrollbar-gutter-stable pt-6");
  expect(html).toContain("flex h-6 min-w-0 items-center justify-between");
  expect(html).toContain("text-base font-semibold");
  expect(html).toContain("-my-0.5 flex shrink-0 items-center");
  expect(html).toContain("mt-0.5 line-clamp-1 text-xs leading-normal");
  expect(html.indexOf("Members")).toBeLessThan(html.indexOf("Company news"));
});
