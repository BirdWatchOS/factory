// The sidebar's Direct messages section (D152), below the channel tree on every board: your open
// conversations, those with unread messages first, bold with a count (none when muted), and a
// "..." menu on each row with Mute, Mark unread and Close. The + starts a New message. It folds
// like Channels, remembered in a cookie. After 15 conversations, "All direct messages".
// After t3code@cba2f06 apps/web/src/components/Sidebar.tsx (section header with an add button,
// flat rows) and apps/web/src/components/sidebar/SidebarThreadRow.tsx (a row's hover menu).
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
} from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/sidebar";
import { useQuery } from "@tanstack/react-query";
import {
  BellIcon,
  BellOffIcon,
  EllipsisIcon,
  MailIcon,
  MessagesSquareIcon,
  PlusIcon,
  XIcon,
} from "lucide-react";

import { Avatar, AvatarStack } from "~/components/avatar";
import { Link } from "~/lib/router";
import { setUiCookie, UI_COOKIES, useUi } from "~/lib/session";
import { BadgeTooltip } from "~/shell/sidebar/badge-tooltip";
import { useShell } from "~/shell/shell-context";

import {
  conversationName,
  type DirectConversation,
  othersOf,
  sidebarConversations,
  SIDEBAR_CONVERSATIONS,
  unreadOf,
} from "./direct-model";
import { useCloseDirect, useMarkDirectUnread, useMuteDirect } from "./mutations";
import { DIRECT_LIST_ROUTE, DIRECT_ROUTE, NEW_DIRECT_ROUTE } from "./paths";
import { directQueries } from "./queries";

export function DirectSidebarSection() {
  const { board, me, direct: active } = useShell();
  const { directOpen } = useUi();
  const list = useQuery(directQueries.list());
  const all = list.data?.conversations ?? [];
  const rows = sidebarConversations(all, active);
  const hiddenUnread = !directOpen && all.some((c) => !c.closed && c.unread > 0);
  const more = all.filter((c) => !c.closed).length > SIDEBAR_CONVERSATIONS || list.data?.next;

  return (
    <SidebarGroup>
      <div className="relative">
        <SharedTooltipTrigger
          label={directOpen ? "Collapse direct messages" : "Expand direct messages"}
          render={<span className="flex w-full" />}
          side="right"
        >
          <CollapsibleSectionHeader
            accessory={<span className="me-6 shrink-0" />}
            expanded={directOpen}
            onClick={() => setUiCookie(UI_COOKIES.directOpen, !directOpen)}
          >
            <span className={cn(hiddenUnread && "font-semibold text-foreground")}>
              Direct messages
            </span>
          </CollapsibleSectionHeader>
        </SharedTooltipTrigger>
        <span className="absolute inset-y-0 right-6 flex items-center">
          <SharedTooltipTrigger
            label="New message"
            render={
              <Button
                aria-label="New message"
                render={<Link params={{ board }} to={NEW_DIRECT_ROUTE} />}
                size="icon-xs"
                variant="ghost-muted"
              />
            }
            side="bottom"
          >
            <PlusIcon aria-hidden />
          </SharedTooltipTrigger>
        </span>
      </div>
      {directOpen ? (
        list.isError && !list.data ? (
          <p className="px-2 py-1.5 text-sidebar-muted-foreground text-xs">
            Couldn't load direct messages.
          </p>
        ) : list.data && rows.length === 0 && all.length > 0 ? (
          // Every conversation is closed: they are on the All direct messages page.
          <div className="flex flex-col items-start gap-2 px-2 py-1.5">
            <p className="text-sidebar-muted-foreground text-xs">No open conversations.</p>
            <Button
              render={<Link params={{ board }} to={DIRECT_LIST_ROUTE} />}
              size="xs"
              variant="outline"
            >
              <MessagesSquareIcon aria-hidden />
              All direct messages
            </Button>
          </div>
        ) : list.data && rows.length === 0 ? (
          <div className="flex flex-col items-start gap-2 px-2 py-1.5">
            <p className="text-sidebar-muted-foreground text-xs">No direct messages yet.</p>
            <Button
              render={<Link params={{ board }} to={NEW_DIRECT_ROUTE} />}
              size="xs"
              variant="outline"
            >
              <PlusIcon aria-hidden />
              New message
            </Button>
          </div>
        ) : (
          <SidebarMenu aria-label="Direct messages">
            {rows.map((conversation) => (
              <SidebarMenuItem key={conversation.key}>
                <DirectRow
                  active={conversation.key === active}
                  board={board}
                  conversation={conversation}
                  me={me.principal}
                />
              </SidebarMenuItem>
            ))}
            {more ? (
              <SidebarMenuItem>
                <SidebarMenuButton render={<Link params={{ board }} to={DIRECT_LIST_ROUTE} />}>
                  <MessagesSquareIcon />
                  <span className="text-sidebar-muted-foreground">All direct messages</span>
                </SidebarMenuButton>
              </SidebarMenuItem>
            ) : null}
          </SidebarMenu>
        )
      ) : null}
    </SidebarGroup>
  );
}

/** One avatar for a one-to-one or notes, two stacked for a group (with the count from 4 people). */
export function ConversationAvatar({
  conversation,
  me,
  size = "xs",
}: {
  conversation: Pick<DirectConversation, "members">;
  me: string;
  size?: "xs" | "sm" | "md";
}) {
  const others = othersOf(conversation, me);
  if (others.length <= 1) {
    return <Avatar actor={others[0]?.principal ?? me} kind="person" size={size} />;
  }
  return (
    <AvatarStack
      actors={others.map((member) => member.principal)}
      max={2}
      showOverflow={others.length >= 3}
      size={size}
    />
  );
}

function DirectRow({
  board,
  conversation,
  me,
  active,
}: {
  board: string;
  conversation: DirectConversation;
  me: string;
  active: boolean;
}) {
  const name = conversationName(conversation, me);
  const { bold, count } = unreadOf(conversation);
  const deactivated = othersOf(conversation, me).some((member) => member.disabled);
  return (
    <div className="group/direct relative">
      <SidebarMenuButton
        isActive={active}
        render={<Link params={{ board, key: conversation.key }} to={DIRECT_ROUTE} />}
      >
        <ConversationAvatar conversation={conversation} me={me} />
        <span
          className={cn(
            "min-w-0 flex-1 truncate text-sidebar-foreground",
            active ? "font-medium" : bold ? "font-semibold" : "font-normal",
            deactivated && !bold && "text-sidebar-muted-foreground",
          )}
        >
          {name}
        </span>
        {conversation.muted ? (
          <BellOffIcon aria-label="Muted" className="size-3.5 shrink-0 text-muted-foreground" />
        ) : null}
        {/* The count hides while the row's menu button shows in its place. On touch screens the
            button always shows, so the count (and the muted bell before it) move aside for it. */}
        <span className="inline-flex shrink-0 group-hover/direct:invisible group-focus-within/direct:invisible pointer-coarse:me-7">
          <BadgeTooltip count={count} label={`${count} unread`} />
        </span>
        {bold && count === 0 ? <span className="sr-only">, unread</span> : null}
      </SidebarMenuButton>
      <DirectRowMenu conversation={conversation} name={name} />
    </div>
  );
}

function DirectRowMenu({ conversation, name }: { conversation: DirectConversation; name: string }) {
  const mute = useMuteDirect();
  const close = useCloseDirect();
  const markUnread = useMarkDirectUnread();
  const key = conversation.key;
  return (
    <span className="absolute end-1 top-1/2 inline-flex -translate-y-1/2 opacity-0 group-hover/direct:opacity-100 group-focus-within/direct:opacity-100 has-[[data-popup-open]]:opacity-100 pointer-coarse:opacity-100">
      <Menu>
        <MenuTrigger
          render={<Button aria-label={`More for ${name}`} size="icon-xs" variant="ghost-muted" />}
        >
          <EllipsisIcon aria-hidden />
        </MenuTrigger>
        <MenuPopup align="end">
          <MenuItem onClick={() => mute.mutate({ key, muted: !conversation.muted })}>
            {conversation.muted ? <BellIcon aria-hidden /> : <BellOffIcon aria-hidden />}
            {conversation.muted ? "Unmute" : "Mute"}
          </MenuItem>
          <MenuItem
            disabled={conversation.lastMessage === null}
            onClick={() => {
              if (conversation.lastMessage !== null) {
                markUnread.mutate({ key, from: conversation.lastMessage });
              }
            }}
          >
            <MailIcon aria-hidden />
            Mark unread
          </MenuItem>
          <MenuItem onClick={() => close.mutate({ key })}>
            <XIcon aria-hidden />
            Close
          </MenuItem>
        </MenuPopup>
      </Menu>
    </span>
  );
}
