// The board's main pages: Activity, Inbox (with what needs you) and Tasks (with the open count),
// and the Chat page.
// A clicked row turns active at once, while its page loads, so the click always answers.
// After t3code@cba2f06 apps/web/src/components/Sidebar.tsx (top navigation rows) and
// apps/web/src/components/settings/SettingsSidebarNav.tsx (stock navigation rows).
import { cn } from "@birdwatch/factory-ui/src/lib/utils";
import {
  SidebarGroup,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
} from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/sidebar";
import { Link, useMatchRoute, useRouterState } from "@tanstack/react-router";
import { ActivityIcon, InboxIcon, ListTodoIcon, MessagesSquareIcon } from "lucide-react";

import { useShell } from "../shell-context";
import { BadgeTooltip } from "./badge-tooltip";

/**
 * While a navigation loads, whether it goes to the page `to` (with `fuzzy`, or below it).
 * Null when nothing is loading: the current page decides then.
 */
export function usePendingRoute(): (
  to: "/board/$board" | "/board/$board/inbox" | "/board/$board/tasks" | "/board/$board/settings",
  board: string,
  fuzzy?: boolean,
) => boolean | null {
  const matchRoute = useMatchRoute();
  const pending = useRouterState({ select: (state) => state.status === "pending" });
  return (to, board, fuzzy = false) =>
    pending
      ? Boolean(matchRoute({ to, params: { board }, pending: true, fuzzy, includeSearch: false }))
      : null;
}

export function NavItems() {
  const { board, section, sidebar } = useShell();
  const pendingRoute = usePendingRoute();
  const inbox = sidebar.needsYou + sidebar.unreadMentions;
  const openTasks = sidebar.openTasks.open;
  const activityActive = pendingRoute("/board/$board", board) ?? section === "activity";
  const inboxActive = pendingRoute("/board/$board/inbox", board) ?? section === "inbox";
  const tasksActive = pendingRoute("/board/$board/tasks", board) ?? section === "tasks";
  // The chat has its own frame, so its row is active only while its page loads.
  const matchRoute = useMatchRoute();
  const chatActive = Boolean(matchRoute({ to: "/chat", pending: true, fuzzy: true }));
  return (
    <SidebarGroup>
      <SidebarMenu>
        <SidebarMenuItem>
          <SidebarMenuButton
            isActive={activityActive}
            render={<Link activeOptions={{ exact: true }} params={{ board }} to="/board/$board" />}
          >
            <ActivityIcon />
            <span
              className={cn(
                "text-sidebar-foreground",
                activityActive ? "font-medium" : "font-normal",
              )}
            >
              Activity
            </span>
          </SidebarMenuButton>
        </SidebarMenuItem>
        <SidebarMenuItem>
          <SidebarMenuButton
            isActive={inboxActive}
            render={<Link params={{ board }} to="/board/$board/inbox" />}
          >
            <InboxIcon />
            <span
              className={cn(
                "min-w-0 flex-1 truncate text-sidebar-foreground",
                inboxActive ? "font-medium" : inbox > 0 ? "font-semibold" : "font-normal",
              )}
            >
              Inbox
            </span>
            <BadgeTooltip count={inbox} label={`${inbox} unread`} />
          </SidebarMenuButton>
        </SidebarMenuItem>
        <SidebarMenuItem>
          <SidebarMenuButton
            isActive={tasksActive}
            render={<Link params={{ board }} to="/board/$board/tasks" />}
          >
            <ListTodoIcon />
            <span
              className={cn(
                "min-w-0 flex-1 truncate text-sidebar-foreground",
                tasksActive ? "font-medium" : "font-normal",
              )}
            >
              Tasks
            </span>
            <BadgeTooltip
              count={openTasks}
              label={`${openTasks} open ${openTasks === 1 ? "task" : "tasks"}`}
              total
            />
          </SidebarMenuButton>
        </SidebarMenuItem>
        <SidebarMenuItem>
          <SidebarMenuButton isActive={chatActive} render={<Link to="/chat" />}>
            <MessagesSquareIcon />
            <span
              className={cn(
                "min-w-0 flex-1 truncate text-sidebar-foreground",
                chatActive ? "font-medium" : "font-normal",
              )}
            >
              Chat
            </span>
          </SidebarMenuButton>
        </SidebarMenuItem>
      </SidebarMenu>
    </SidebarGroup>
  );
}
