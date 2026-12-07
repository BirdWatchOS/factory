// The Channels section: the channel tree with unread channels in bold, mention pills and a mark
// on channels with a draft. Sub-channels sit under their parent and can be folded away; a folded
// parent shows the unread state of what it hides. Arrow keys move between rows.
// A channel being created shows at once but is not a link until the server confirms it. The
// section's + opens a small menu: create a channel, or browse the channels you are not in.
// After t3code@cba2f06 apps/web/src/components/Sidebar.tsx (section header with a hover add
// button, folder rows with a chevron, nested rows, the keyboard tree from lib/sidebarTree) and
// apps/web/src/components/sidebar/SidebarThreadRow.tsx (the selected row's hairline in light mode).
import { cn } from "@birdwatch/factory-ui/src/lib/utils";
import { Button } from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/button";
import { CollapsibleSectionHeader } from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/collapsible-section-header";
import {
  Menu,
  MenuItem,
  MenuPopup,
  MenuTrigger,
} from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/menu";
import { SharedTooltipTrigger } from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/shared-tooltip";
import {
  SidebarGroup,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarMenuSub,
  SidebarMenuSubButton,
  SidebarMenuSubItem,
} from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/sidebar";
import { Spinner } from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/spinner";
import { attachSidebarTree } from "@birdwatch/factory-ui/src/vendor/t3code/lib/sidebarTree";
import { Link } from "@tanstack/react-router";
import { ChevronDownIcon, CompassIcon, PencilLineIcon, PlusIcon } from "lucide-react";
import { type ReactNode, useState } from "react";

import { openBrowseChannels } from "~/features/channels/channel-dialogs-store";
import { ChannelIcon } from "~/features/channels/channel-icon";
import { useHasDraft } from "~/features/chat/composer/drafts-store";
import { setUiCookie, UI_COOKIES, useUi } from "~/lib/session";

import { usePendingChannels } from "../pending-channels";
import { useShell } from "../shell-context";
import {
  type Activity,
  activityOf,
  buildChannelTree,
  type ChannelNode,
  descendantActivity,
  isAncestor,
} from "./channel-tree-model";

interface TreeState {
  board: string;
  active: string | null;
  folded: ReadonlySet<string>;
  /** Channels being created, not confirmed by the server yet. */
  pending: ReadonlySet<string>;
  toggle: (path: string) => void;
}

export function ChannelTree() {
  const { board, channel: active, sidebar, openCreateChannel } = useShell();
  const { channelsOpen } = useUi();
  const [folded, setFolded] = useState<ReadonlySet<string>>(() => new Set());
  const pending = usePendingChannels(board);
  const tree = buildChannelTree(sidebar.channels);
  const empty = tree.length === 0;
  const hidden = channelsOpen ? null : activityOf(sidebar.channels);
  const state: TreeState = {
    board,
    active,
    folded,
    pending,
    toggle: (path) =>
      setFolded((previous) => {
        const next = new Set(previous);
        if (next.has(path)) next.delete(path);
        else next.add(path);
        return next;
      }),
  };

  return (
    <SidebarGroup>
      <div className="group/channels relative">
        <CollapsibleSectionHeader
          accessory={hidden ? <ActivityMark activity={hidden} /> : undefined}
          expanded={channelsOpen}
          onClick={() => setUiCookie(UI_COOKIES.channelsOpen, !channelsOpen)}
        >
          Channels
        </CollapsibleSectionHeader>
        <div
          className={cn(
            "absolute inset-y-0 end-6 flex items-center has-[[data-popup-open]]:opacity-100",
            empty
              ? "opacity-100"
              : "opacity-0 focus-within:opacity-100 group-hover/channels:opacity-100 pointer-coarse:opacity-100",
          )}
        >
          <Menu>
            <SharedTooltipTrigger
              label="Add channels"
              render={<span className="flex" />}
              side="bottom"
            >
              <MenuTrigger
                render={<Button aria-label="Add channels" size="icon-xs" variant="ghost-muted" />}
              >
                <PlusIcon />
              </MenuTrigger>
            </SharedTooltipTrigger>
            <MenuPopup align="start">
              <MenuItem onClick={() => openCreateChannel()}>
                <PlusIcon aria-hidden />
                Create a channel
              </MenuItem>
              <MenuItem onClick={() => openBrowseChannels()}>
                <CompassIcon aria-hidden />
                Browse channels
              </MenuItem>
            </MenuPopup>
          </Menu>
        </div>
      </div>
      {channelsOpen ? (
        empty ? (
          <div className="flex flex-col items-start gap-2 px-2 py-1.5">
            <p className="text-sidebar-muted-foreground text-xs">You're not in any channels yet.</p>
            <div className="flex flex-wrap gap-1.5">
              <Button onClick={() => openCreateChannel()} size="xs" variant="outline">
                <PlusIcon aria-hidden />
                Create a channel
              </Button>
              <Button onClick={() => openBrowseChannels()} size="xs" variant="ghost">
                <CompassIcon aria-hidden />
                Browse channels
              </Button>
            </div>
          </div>
        ) : (
          <SidebarMenu aria-label="Channels" ref={attachSidebarTree}>
            {tree.map((node) => (
              <SidebarMenuItem key={node.path}>
                <ChannelNodeRows node={node} state={state} />
              </SidebarMenuItem>
            ))}
          </SidebarMenu>
        )
      ) : null}
    </SidebarGroup>
  );
}

/** A node's own row, then its children (unless folded) in a nested list. */
function ChannelNodeRows({ node, state }: { node: ChannelNode; state: TreeState }) {
  const nested = node.parent !== null;
  const hasChildren = node.children.length > 0;
  // The open channel's parents stay unfolded, so the open channel is always in view.
  const expanded = !state.folded.has(node.path) || isAncestor(node.path, state.active);
  const shown: Activity | null = hasChildren && !expanded ? descendantActivity(node) : null;
  return (
    <>
      {node.channel ? (
        <ChannelRow
          expanded={expanded}
          hasChildren={hasChildren}
          hidden={shown}
          nested={nested}
          node={node}
          state={state}
        />
      ) : (
        <FolderRow activity={shown} expanded={expanded} nested={nested} node={node} state={state} />
      )}
      {hasChildren && expanded ? (
        <SidebarMenuSub>
          {node.children.map((child) => (
            <SidebarMenuSubItem key={child.path}>
              <ChannelNodeRows node={child} state={state} />
            </SidebarMenuSubItem>
          ))}
        </SidebarMenuSub>
      ) : null}
    </>
  );
}

function ChannelRow({
  node,
  nested,
  expanded,
  hasChildren,
  hidden,
  state,
}: {
  node: ChannelNode;
  nested: boolean;
  expanded: boolean;
  hasChildren: boolean;
  /** Unread state of folded sub-channels, shown on this row. */
  hidden: Activity | null;
  state: TreeState;
}) {
  const channel = node.channel;
  const active = state.active === node.path;
  const hasDraft = useHasDraft(`${state.board}/c/${node.path}`);
  if (!channel) return null;
  if (state.pending.has(node.path)) {
    return <PendingChannelRow nested={nested} node={node} />;
  }
  const unread = channel.unread || (hidden?.unread ?? false);
  const mentions = channel.mentions + (hidden?.mentions ?? 0);
  const link = <Link params={{ board: state.board, _splat: node.path }} to="/board/$board/c/$" />;
  const className = cn(
    "light:data-[active=true]:ring-1 light:data-[active=true]:ring-inset light:data-[active=true]:ring-sidebar-border/70",
    unread && "font-semibold text-sidebar-foreground",
    hasChildren && "pe-8",
  );
  const content = (
    <>
      <ChannelIcon
        className={nested ? "size-3.5" : "size-4"}
        openTo={channel.openTo}
        visibility={channel.visibility}
      />
      <span className="min-w-0 flex-1 truncate">{node.name}</span>
      {unread && mentions === 0 ? <span className="sr-only">, unread</span> : null}
      {hasDraft && !active ? (
        <>
          <PencilLineIcon aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />
          <span className="sr-only">, draft</span>
        </>
      ) : null}
      {mentions > 0 ? <MentionPill count={mentions} /> : null}
    </>
  );
  return (
    <>
      {nested ? (
        <SidebarMenuSubButton
          className={className}
          data-sidebar-parent={node.parent ?? undefined}
          data-sidebar-row={node.path}
          isActive={active}
          render={link}
        >
          {content}
        </SidebarMenuSubButton>
      ) : (
        <SidebarMenuButton
          className={className}
          data-sidebar-row={node.path}
          isActive={active}
          render={link}
        >
          {content}
        </SidebarMenuButton>
      )}
      {hasChildren ? (
        <FoldButton expanded={expanded} nested={nested} node={node} toggle={state.toggle} />
      ) : null}
    </>
  );
}

/**
 * A channel the server has not confirmed yet: shown where it will be, with a spinner, but not a
 * link, so nobody opens a channel that does not exist yet.
 */
function PendingChannelRow({ node, nested }: { node: ChannelNode; nested: boolean }) {
  const content = (
    <>
      <Spinner className={nested ? "size-3.5" : "size-4"} />
      <span className="min-w-0 flex-1 truncate">{node.name}</span>
      <span className="sr-only">, being created</span>
    </>
  );
  const className = "cursor-default text-sidebar-muted-foreground hover:bg-transparent";
  if (nested) {
    return (
      <SidebarMenuSubButton aria-disabled className={className} render={<div />}>
        {content}
      </SidebarMenuSubButton>
    );
  }
  return (
    <SidebarMenuButton aria-disabled className={className} render={<div />}>
      {content}
    </SidebarMenuButton>
  );
}

/** A parent that is not a channel itself: a row that folds its channels. */
function FolderRow({
  node,
  nested,
  expanded,
  activity,
  state,
}: {
  node: ChannelNode;
  nested: boolean;
  expanded: boolean;
  activity: Activity | null;
  state: TreeState;
}) {
  const content: ReactNode = (
    <>
      <ChevronDownIcon
        aria-hidden
        className={cn("size-3.5 transition-transform", !expanded && "-rotate-90")}
      />
      <span className="min-w-0 flex-1 truncate">{node.name}</span>
      {activity ? <ActivityMark activity={activity} /> : null}
    </>
  );
  const className = cn(activity?.unread && "font-semibold text-sidebar-foreground");
  if (nested) {
    return (
      <SidebarMenuSubButton
        aria-expanded={expanded}
        className={className}
        data-sidebar-parent={node.parent ?? undefined}
        data-sidebar-row={node.path}
        onClick={() => state.toggle(node.path)}
        render={<button type="button" />}
      >
        {content}
      </SidebarMenuSubButton>
    );
  }
  return (
    <SidebarMenuButton
      aria-expanded={expanded}
      className={className}
      data-sidebar-row={node.path}
      onClick={() => state.toggle(node.path)}
      type="button"
    >
      {content}
    </SidebarMenuButton>
  );
}

function FoldButton({
  node,
  nested,
  expanded,
  toggle,
}: {
  node: ChannelNode;
  nested: boolean;
  expanded: boolean;
  toggle: (path: string) => void;
}) {
  return (
    <button
      aria-expanded={expanded}
      aria-label={expanded ? `Fold #${node.path}` : `Unfold #${node.path}`}
      className={cn(
        "absolute end-1 flex size-6 items-center justify-center rounded-md text-(--sidebar-icon-color) outline-none hover:bg-sidebar-row-hover hover:text-sidebar-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset",
        nested ? "top-0.5" : "top-1",
      )}
      data-sidebar-action-for={node.path}
      onClick={() => toggle(node.path)}
      type="button"
    >
      <ChevronDownIcon
        aria-hidden
        className={cn("size-3.5 transition-transform", !expanded && "-rotate-90")}
      />
    </button>
  );
}

function MentionPill({ count }: { count: number }) {
  return (
    <span className="ms-auto flex h-5 min-w-5 shrink-0 items-center justify-center rounded-full bg-destructive px-1.5 font-semibold text-2xs text-white tabular-nums">
      {count > 99 ? "99+" : count}
      <span className="sr-only">{count === 1 ? " mention" : " mentions"}</span>
    </span>
  );
}

/** What a folded section or parent hides: a mention pill, or a dot for unread. */
function ActivityMark({ activity }: { activity: Activity }) {
  if (activity.mentions > 0) return <MentionPill count={activity.mentions} />;
  if (!activity.unread) return null;
  return (
    <span className="ms-auto flex shrink-0 items-center">
      <span aria-hidden className="size-1.5 rounded-full bg-sidebar-foreground" />
      <span className="sr-only">unread</span>
    </span>
  );
}
