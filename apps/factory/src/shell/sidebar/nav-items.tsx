// The board's main pages: Activity, Inbox (with what needs you) and Tasks (with the open count).
// A clicked row turns active at once, while its page loads, so the click always answers.
// After t3code@cba2f06 apps/web/src/components/Sidebar.tsx (top navigation rows) and
// apps/web/src/components/SidebarThreadRow.tsx (the hairline ring on a selected row in light mode).
import {
  SidebarGroup,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
} from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/sidebar";
import { Link, useMatchRoute, useRouterState } from "@tanstack/react-router";
import { ActivityIcon, InboxIcon, ListTodoIcon } from "lucide-react";

import { useShell } from "../shell-context";

/** The selected row's hairline ring in light mode, as on T3's selected rows. */
export const ACTIVE_ROW_RING =
  "light:data-[active=true]:ring-1 light:data-[active=true]:ring-inset light:data-[active=true]:ring-sidebar-border/70";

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
  return (
    <SidebarGroup>
      <SidebarMenu>
        <SidebarMenuItem>
          <SidebarMenuButton
            className={ACTIVE_ROW_RING}
            isActive={pendingRoute("/board/$board", board) ?? section === "activity"}
            render={<Link activeOptions={{ exact: true }} params={{ board }} to="/board/$board" />}
          >
            <ActivityIcon />
            <span>Activity</span>
          </SidebarMenuButton>
        </SidebarMenuItem>
        <SidebarMenuItem>
          <SidebarMenuButton
            className={ACTIVE_ROW_RING}
            isActive={pendingRoute("/board/$board/inbox", board) ?? section === "inbox"}
            render={<Link params={{ board }} to="/board/$board/inbox" />}
          >
            <InboxIcon />
            <span className="min-w-0 flex-1 truncate">Inbox</span>
            {inbox > 0 ? (
              <span className="ms-auto flex shrink-0 items-center gap-1.5 font-semibold text-sidebar-foreground text-xs tabular-nums">
                <span aria-hidden className="size-1.5 rounded-full bg-warning" />
                {inbox}
                <span className="sr-only"> need you</span>
              </span>
            ) : null}
          </SidebarMenuButton>
        </SidebarMenuItem>
        <SidebarMenuItem>
          <SidebarMenuButton
            className={ACTIVE_ROW_RING}
            isActive={pendingRoute("/board/$board/tasks", board) ?? section === "tasks"}
            render={<Link params={{ board }} to="/board/$board/tasks" />}
          >
            <ListTodoIcon />
            <span className="min-w-0 flex-1 truncate">Tasks</span>
            {openTasks > 0 ? (
              <span className="ms-auto shrink-0 text-sidebar-muted-foreground text-xs tabular-nums">
                {openTasks}
                <span className="sr-only"> open</span>
              </span>
            ) : null}
          </SidebarMenuButton>
        </SidebarMenuItem>
      </SidebarMenu>
    </SidebarGroup>
  );
}
