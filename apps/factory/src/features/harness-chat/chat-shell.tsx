// The frame of /chat: a sidebar with New chat and your chats, most recent first, and the chat
// on the right. It has the board's look: the same sidebar (open or closed as you left it), the
// sidebar toggle fixed at the top left, and the same top bar on each page.
// After shell/app-shell.tsx and shell/sidebar/* (the board's frame), and t3code@cba2f06
// apps/web/src/components/Sidebar.tsx (the thread list).
import { cn } from "@birdwatch/factory-ui/src/lib/utils";
import { Skeleton } from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/skeleton";
import { SharedTooltipTrigger } from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/shared-tooltip";
import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarGroup,
  SidebarInset,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarProvider,
  SidebarTrigger,
  useMobileSidebarSheetMounted,
  useSidebar,
  useSidebarMobile,
} from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/sidebar";
import { resolveInitialThreadSidebarWidth } from "@birdwatch/factory-ui/src/vendor/t3code/components/threadSidebarWidth";
import { useQuery } from "@tanstack/react-query";
import { Link, Outlet, useMatchRoute, useParams, useRouter } from "@tanstack/react-router";
import { LayoutGridIcon, SquarePenIcon } from "lucide-react";
import { type CSSProperties, useEffect } from "react";

import { FactoryMark } from "~/components/brand";
import { RelativeTime } from "~/components/time";
import { harnessSessionQueries } from "~/data/harness-sessions";
import { useUi } from "~/lib/session";
import { useAppearance } from "~/lib/theme";
import { NavigationProgress } from "~/shell/navigation-progress";
import { usePanelAnimations } from "~/shell/panel-animations";
import { SidebarCookieSync } from "~/shell/sidebar/sidebar-cookie-sync";
import { nextTheme, THEME_CHOICES, themeLabel } from "~/shell/theme-choice";

/** The board's sidebar width when it was resized, kept narrow enough for a phone-sized window. */
const MAX_SIDEBAR_PX = 420;

export function ChatShell() {
  const ui = useUi();
  const { animate } = usePanelAnimations();
  const width = Math.min(resolveInitialThreadSidebarWidth(ui.sidebarWidth), MAX_SIDEBAR_PX);
  return (
    <SidebarProvider
      className="h-dvh min-h-0"
      data-panel-animations={animate ? "true" : "false"}
      defaultOpen={ui.sidebarOpen}
      style={{ "--sidebar-width": `${width}px` } as CSSProperties}
    >
      <ChatSidebar />
      <SidebarInset className="h-dvh min-h-0 overflow-hidden overscroll-y-none">
        <div className="flex min-h-0 flex-1 flex-col outline-none" id="main" tabIndex={-1}>
          <NavigationProgress />
          <Outlet />
        </div>
      </SidebarInset>
      <FloatingSidebarTrigger />
      <SidebarCookieSync />
      <CloseSheetOnNavigate />
    </SidebarProvider>
  );
}

function ChatSidebar() {
  return (
    <Sidebar
      aria-label="Chats"
      collapsible="offcanvas"
      data-app-sidebar=""
      role="navigation"
      side="left"
    >
      <BrandRow />
      <SidebarContent>
        <NewChatItem />
        <SessionList />
      </SidebarContent>
      <ChatSidebarFooter />
    </Sidebar>
  );
}

/** The top row: Factory's mark, leaving room on wide screens for the fixed sidebar toggle. */
function BrandRow() {
  const { isMobile } = useSidebarMobile();
  return (
    <div
      className={cn(
        "relative flex h-[var(--workspace-topbar-height)] shrink-0 items-center gap-1.5 pe-3",
        isMobile ? "ps-2" : "ms-[var(--workspace-titlebar-content-left)]",
      )}
    >
      {isMobile ? (
        <SharedTooltipTrigger
          label="Toggle sidebar"
          render={<SidebarTrigger aria-label="Toggle sidebar" />}
          side="bottom"
        />
      ) : null}
      <Link
        className="flex min-w-0 items-center rounded-md px-1 text-sm focus-visible:outline-2 focus-visible:outline-ring"
        to="/chat"
      >
        <FactoryMark />
      </Link>
    </div>
  );
}

function NewChatItem() {
  const matchRoute = useMatchRoute();
  const active = Boolean(matchRoute({ to: "/chat" }));
  return (
    <SidebarGroup>
      <SidebarMenu>
        <SidebarMenuItem>
          <SidebarMenuButton
            isActive={active}
            render={<Link activeOptions={{ exact: true }} to="/chat" />}
          >
            <SquarePenIcon />
            <span className={cn("text-sidebar-foreground", active ? "font-medium" : "font-normal")}>
              New chat
            </span>
          </SidebarMenuButton>
        </SidebarMenuItem>
      </SidebarMenu>
    </SidebarGroup>
  );
}

function SessionList() {
  const sessions = useQuery(harnessSessionQueries.list());
  const current = useParams({ strict: false, select: (params) => params.sessionId });
  return (
    <SidebarGroup>
      <h2 className="px-2 pt-1 pb-1.5 text-xs font-medium text-sidebar-muted-foreground">Chats</h2>
      {sessions.data === undefined ? (
        sessions.isError ? (
          <p className="px-2 text-xs text-sidebar-muted-foreground">Couldn't load your chats.</p>
        ) : (
          <div
            aria-busy="true"
            aria-label="Loading chats"
            className="flex flex-col gap-2 px-2"
            role="status"
          >
            <Skeleton className="h-4 w-3/4" />
            <Skeleton className="h-4 w-1/2" />
            <Skeleton className="h-4 w-2/3" />
          </div>
        )
      ) : sessions.data.length === 0 ? (
        <p className="px-2 text-xs text-sidebar-muted-foreground">No chats yet.</p>
      ) : (
        <SidebarMenu>
          {sessions.data.map((session) => {
            const active = session.sessionId === current;
            return (
              <SidebarMenuItem key={session.sessionId}>
                <SidebarMenuButton
                  isActive={active}
                  render={<Link params={{ sessionId: session.sessionId }} to="/chat/$sessionId" />}
                >
                  <span
                    className={cn(
                      "min-w-0 flex-1 truncate text-sidebar-foreground",
                      active ? "font-medium" : "font-normal",
                    )}
                  >
                    {session.title}
                  </span>
                  <RelativeTime
                    at={session.lastTurnAt}
                    className="shrink-0 text-xs text-sidebar-muted-foreground"
                    tooltip={false}
                  />
                </SidebarMenuButton>
              </SidebarMenuItem>
            );
          })}
        </SidebarMenu>
      )}
    </SidebarGroup>
  );
}

/** Back to the board, and the theme button (System, Light, Dark in turn). */
function ChatSidebarFooter() {
  const { theme, setTheme } = useAppearance();
  const choice = THEME_CHOICES.find((each) => each.value === theme) ?? THEME_CHOICES[0];
  const following = nextTheme(theme);
  return (
    <SidebarFooter>
      <div className="flex items-center gap-1">
        <SidebarMenuButton render={<Link to="/board" />}>
          <LayoutGridIcon />
          <span className="text-sidebar-foreground">Board</span>
        </SidebarMenuButton>
        <SharedTooltipTrigger
          label={`Theme: ${themeLabel(theme)}. Switch to ${themeLabel(following)}.`}
          render={<span className="flex" />}
          side="top"
        >
          <SidebarMenuButton
            aria-label={`Theme: ${themeLabel(theme)}. Switch to ${themeLabel(following)}`}
            onClick={() => setTheme(following)}
            size="icon"
          >
            {choice ? <choice.icon aria-hidden className="size-4" /> : null}
          </SidebarMenuButton>
        </SharedTooltipTrigger>
      </div>
    </SidebarFooter>
  );
}

/** The one sidebar toggle, fixed at the top left, as on the board. Phones use the sheet's own. */
function FloatingSidebarTrigger() {
  const sheetMounted = useMobileSidebarSheetMounted();
  if (sheetMounted) return null;
  return (
    <div className="pointer-events-none fixed top-[var(--workspace-controls-top)] left-[var(--workspace-controls-left)] z-50 ms-px flex h-[var(--workspace-topbar-height)] items-center">
      <SharedTooltipTrigger
        label="Toggle sidebar"
        render={<span className="pointer-events-auto relative flex" />}
        side="bottom"
      >
        <SidebarTrigger aria-label="Toggle sidebar" />
      </SharedTooltipTrigger>
    </div>
  );
}

/** The phone sheet closes once a navigation from it has rendered. */
function CloseSheetOnNavigate() {
  const router = useRouter();
  const { setOpenMobile } = useSidebar();
  useEffect(
    () =>
      router.subscribe("onResolved", (event) => {
        if (event.pathChanged) setOpenMobile(false);
      }),
    [router, setOpenMobile],
  );
  return null;
}
