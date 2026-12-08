// The Channels section: the channel tree with bold unread labels and dots, mention pills and a mark
// on channels with a draft. Sub-channels sit under their parent and can be folded away; a folded
// parent shows the unread state of what it hides. Arrow keys move between rows.
// A channel being created shows at once but is not a link until the server confirms it. The
// section's + opens a small menu: create a channel, or browse the channels you are not in.
// After t3code@cba2f06 apps/web/src/components/Sidebar.tsx (section header with an add
// button, folder rows with a chevron, nested rows, the keyboard tree from lib/sidebarTree) and
// apps/web/src/components/sidebar/SidebarThreadRow.tsx (flat selected rows, quieter read titles).
// After t3code@cba2f06 apps/web/src/components/sidebar/SidebarProjectFolderHeader.tsx
// (the header action before its chevron, kept visible at rest here).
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
import { BadgeTooltip } from "./badge-tooltip";
import {
  type Activity,
  activityOf,
  buildChannelTree,
  type ChannelNode,
  descendantActivity,
  isAncestor,
  rowActivity,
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
  const hidden = channelsOpen ? null : activityOf(sidebar.channels, active);
  const hiddenActivity = hidden !== null && (hidden.unread || hidden.mentions > 0);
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
      <div className="relative">
        <SharedTooltipTrigger
          label={channelsOpen ? "Collapse channels" : "Expand channels"}
          render={<span className="flex w-full" />}
          side="right"
        >
          <CollapsibleSectionHeader
            accessory={<span className="me-6 shrink-0" />}
            expanded={channelsOpen}
            onClick={() => setUiCookie(UI_COOKIES.channelsOpen, !channelsOpen)}
          >
            {/* A folded section marks what it hides next to its label, so the add and fold
              buttons never move. */}
            <span
              className={cn(
                "inline-flex items-center gap-1.5",
                hidden?.unread && "font-semibold text-foreground",
              )}
            >
              Channels
              {hiddenActivity ? <ActivityMark activity={hidden} inline /> : null}
            </span>
          </CollapsibleSectionHeader>
        </SharedTooltipTrigger>
        <span className="absolute inset-y-0 right-6 flex items-center">
          <Menu>
            <SharedTooltipTrigger
              label="Add channels"
              render={<span className="flex" />}
              side="bottom"
            >
              <MenuTrigger
                render={<Button aria-label="Add channels" size="icon-xs" variant="ghost-muted" />}
              >
                <PlusIcon aria-hidden />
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
        </span>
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

// T3's SidebarMenuSub spends 49px per level (mx-3.5, px-2.5, border-l), and upstream
// never nests it. Channel paths nest up to 8 segments, so each level indents 16px here.
// After t3code@cba2f06 apps/web/src/components/ui/sidebar.tsx (SidebarMenuSub)
function ChannelSubList({ children }: { children: ReactNode }) {
  return (
    <ul
      data-sidebar="menu-sub"
      data-slot="sidebar-menu-sub"
      className="mt-1 flex min-w-0 flex-col gap-1 ps-4 group-data-[collapsible=icon]:hidden"
    >
      {children}
    </ul>
  );
}

/** A node's own row, then its children (unless folded) in a nested list. */
function ChannelNodeRows({ node, state }: { node: ChannelNode; state: TreeState }) {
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
          node={node}
          state={state}
        />
      ) : (
        <FolderRow activity={shown} expanded={expanded} node={node} state={state} />
      )}
      {hasChildren && expanded ? (
        <ChannelSubList>
          {node.children.map((child) => (
            <SidebarMenuSubItem key={child.path}>
              <ChannelNodeRows node={child} state={state} />
            </SidebarMenuSubItem>
          ))}
        </ChannelSubList>
      ) : null}
    </>
  );
}

function ChannelRow({
  node,
  expanded,
  hasChildren,
  hidden,
  state,
}: {
  node: ChannelNode;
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
    return <PendingChannelRow node={node} />;
  }
  const { unread, mentions } = rowActivity(channel, active, hidden);
  const link = <Link params={{ board: state.board, _splat: node.path }} to="/board/$board/c/$" />;
  const content = (
    <>
      <ChannelIcon
        className={cn(
          "size-4",
          hasChildren &&
            "group-hover/channel:invisible group-focus-within/channel:invisible pointer-coarse:invisible",
        )}
        kind={channel.kind}
        openTo={channel.openTo}
        visibility={channel.visibility}
      />
      <span
        className={cn(
          "min-w-0 flex-1 truncate text-sidebar-foreground",
          active ? "font-medium" : unread ? "font-semibold" : "font-normal",
        )}
      >
        {node.name}
      </span>
      {hasDraft && !active ? (
        <>
          <PencilLineIcon aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />
          <span className="sr-only">, draft</span>
        </>
      ) : null}
      <ActivityMark
        activity={{ unread, mentions }}
        srLabel={active ? ", unread sub-channels" : undefined}
      />
    </>
  );
  return (
    <div className="group/channel relative">
      <SidebarMenuButton
        data-sidebar-parent={node.parent ?? undefined}
        data-sidebar-row={node.path}
        isActive={active}
        render={link}
      >
        {content}
      </SidebarMenuButton>
      {hasChildren ? <FoldButton expanded={expanded} node={node} toggle={state.toggle} /> : null}
    </div>
  );
}

/**
 * A channel the server has not confirmed yet: shown where it will be, with a spinner, but not a
 * link, so nobody opens a channel that does not exist yet.
 */
function PendingChannelRow({ node }: { node: ChannelNode }) {
  return (
    <SidebarMenuButton aria-disabled render={<div />}>
      <Spinner className="size-4 shrink-0" />
      <span className="min-w-0 flex-1 truncate">{node.name}</span>
      <span className="sr-only">, being created</span>
    </SidebarMenuButton>
  );
}

/** A parent that is not a channel itself: a row that folds its channels. */
function FolderRow({
  node,
  expanded,
  activity,
  state,
}: {
  node: ChannelNode;
  expanded: boolean;
  activity: Activity | null;
  state: TreeState;
}) {
  const content: ReactNode = (
    <>
      <ChevronDownIcon
        aria-hidden
        className={cn("size-4 shrink-0 transition-transform", !expanded && "-rotate-90")}
      />
      <span
        className={cn(
          "min-w-0 flex-1 truncate text-sidebar-foreground",
          activity?.unread ? "font-semibold" : "font-normal",
        )}
      >
        {node.name}
      </span>
      <ActivityMark activity={activity} />
    </>
  );
  return (
    <SidebarMenuButton
      aria-expanded={expanded}
      data-sidebar-parent={node.parent ?? undefined}
      data-sidebar-row={node.path}
      onClick={() => state.toggle(node.path)}
      type="button"
    >
      {content}
    </SidebarMenuButton>
  );
}

// Centers the 32px (28px on desktop) control over the row's 16px icon, which sits at
// --sidebar-row-content-inset on every row.
// After t3code@cba2f06 apps/web/src/components/ui/sidebar.tsx (stock row geometry).
function FoldButton({
  node,
  expanded,
  toggle,
}: {
  node: ChannelNode;
  expanded: boolean;
  toggle: (path: string) => void;
}) {
  return (
    <span className="absolute start-[calc(var(--sidebar-row-content-inset)-8px)] top-1/2 inline-flex -translate-y-1/2 opacity-0 group-hover/channel:opacity-100 group-focus-within/channel:opacity-100 pointer-coarse:opacity-100 sm:start-[calc(var(--sidebar-row-content-inset)-6px)]">
      <SharedTooltipTrigger
        label={expanded ? `Fold #${node.path}` : `Unfold #${node.path}`}
        render={
          <Button
            variant="ghost-muted"
            size="icon-sm"
            aria-expanded={expanded}
            aria-label={expanded ? `Fold #${node.path}` : `Unfold #${node.path}`}
            data-sidebar-action-for={node.path}
            onClick={() => toggle(node.path)}
            type="button"
          />
        }
        side="right"
      >
        <ChevronDownIcon
          aria-hidden
          className={cn("size-4 shrink-0 transition-transform", !expanded && "-rotate-90")}
        />
      </SharedTooltipTrigger>
    </span>
  );
}

function MentionPill({ count }: { count: number }) {
  return <BadgeTooltip count={count} label={`${count} ${count === 1 ? "mention" : "mentions"}`} />;
}

/**
 * A row's reserved trailing column: mentions win over the unread dot, including folded children.
 * `inline` sits it right after a label instead (the folded Channels section).
 */
function ActivityMark({
  activity,
  inline = false,
  srLabel = ", unread",
}: {
  activity: Activity | null;
  inline?: boolean;
  srLabel?: string;
}) {
  return (
    <span
      className={cn(
        "inline-flex h-[18px] shrink-0 items-center",
        inline ? "font-normal" : "ms-auto min-w-[18px] justify-end",
      )}
    >
      {activity && activity.mentions > 0 ? (
        <MentionPill count={activity.mentions} />
      ) : activity?.unread ? (
        <>
          <SharedTooltipTrigger
            label="Unread messages"
            render={<span aria-hidden className="size-1.5 rounded-full bg-foreground/60" />}
          />
          <span className="sr-only">{srLabel}</span>
        </>
      ) : null}
    </span>
  );
}
