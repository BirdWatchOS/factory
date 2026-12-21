// The board's main pages: Activity, Inbox (with what needs you) and Tasks (with the active count),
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
import { fillPath, Link, usePendingPath } from "~/lib/router";
import { ActivityIcon, InboxIcon, ListTodoIcon } from "lucide-react";

import { inboxBadgeCount } from "~/features/inbox/queries";
import { useShell } from "../shell-context";
import { BadgeTooltip } from "./badge-tooltip";

/**
 * While a navigation loads, whether it goes to the page `to`. Null when nothing is loading: the
 * current page decides then.
 */
function usePendingRoute(): (
  to: "/board/$board" | "/board/$board/inbox" | "/board/$board/tasks",
  board: string,
) => boolean | null {
  const pending = usePendingPath();
  return (to, board) => (pending === null ? null : pending === fillPath(to, { board }));
}

export function NavItems() {
  const { board, section, sidebar } = useShell();
  const pendingRoute = usePendingRoute();
  const inbox = inboxBadgeCount(sidebar);
  const openTasks = sidebar.openTasks.active;
  const activityActive = pendingRoute("/board/$board", board) ?? section === "activity";
  const inboxActive = pendingRoute("/board/$board/inbox", board) ?? section === "inbox";
  const tasksActive = pendingRoute("/board/$board/tasks", board) ?? section === "tasks";
  return (
    <SidebarGroup>
      <SidebarMenu>
        <SidebarMenuItem>
          <SidebarMenuButton
            isActive={activityActive}
            render={<Link params={{ board }} to="/board/$board" />}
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
              label={`${openTasks} active ${openTasks === 1 ? "task" : "tasks"}`}
              total
            />
          </SidebarMenuButton>
        </SidebarMenuItem>
      </SidebarMenu>
    </SidebarGroup>
  );
}
