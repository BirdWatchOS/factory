// The board's app shell: the resizable sidebar, the page column with the header controls every
// page shares, the right panel with its toggles in the main page header, and the shell's
// dialogs and keyboard shortcuts. The dialogs load their code the first time they open.
// After t3code@cba2f06 apps/web/src/components/AppSidebarLayout.tsx (the provider with cookie
// state, the resizable offcanvas sidebar, the one fixed sidebar toggle, panel animations) and
// apps/web/src/components/ChatView.tsx (the panel toggles fixed at the window's corner).
import { useClientSettings } from "@birdwatch/factory-ui/src/lib/client-settings";
import {
  clampThreadSidebarWidth,
  resolveInitialThreadSidebarWidth,
  resolveThreadSidebarMaximumWidth,
  resolveThreadSidebarMinimumWidth,
} from "@birdwatch/factory-ui/src/vendor/t3code/components/threadSidebarWidth";
import { RenderErrorBoundary } from "@birdwatch/factory-ui/src/vendor/t3code/components/RenderErrorBoundary";
import { Kbd } from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/kbd";
import { SharedTooltipTrigger } from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/shared-tooltip";
import {
  SidebarInset,
  SidebarProvider,
  SidebarTrigger,
  useMobileSidebarSheetMounted,
  useSidebar,
  useSidebarVisibility,
} from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/sidebar";
import { useSuspenseQuery } from "@tanstack/react-query";
import {
  Outlet,
  useMatches,
  useNavigate,
  useParams,
  useRouter,
  useSearch,
} from "@tanstack/react-router";
import {
  type CSSProperties,
  type ReactNode,
  Suspense,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";

import { PageChromeProvider } from "~/components/page";
import { type Me, q } from "~/data/queries";
import { useMarkChannelRead } from "~/data/read-state";
import { useChannelDialogs } from "~/features/channels/channel-dialogs-store";
import { closeThreadSearch, taskSearch, threadSearch } from "~/lib/navigation";
import { useUi } from "~/lib/session";

import { ConnectionAnnouncer, ConnectionBanner } from "./connection-status";
import { rememberLastChannel } from "./last-channel";
import {
  ChannelDialogsHost,
  CreateChannelDialog,
  loadQuickSwitcher,
  NewTaskDialog,
  QuickSwitcher,
  ShortcutsDialog,
} from "./lazy-dialogs";
import { NavigationProgress } from "./navigation-progress";
import { usePanelAnimations } from "./panel-animations";
import { HistoryButtons, PanelToggles } from "./panel-controls";
import { RightPanel, usePanelPlacement } from "./right-panel";
import {
  type PanelContent,
  type Section,
  type Shell,
  ShellContext,
  useShell,
} from "./shell-context";
import { SHORTCUTS, shortcutText, useIsMac, useShellHotkeys } from "./shortcuts";
import { BoardSidebar } from "./sidebar/board-sidebar";
import { channelOrder } from "./sidebar/channel-tree-model";
import { SidebarCookieSync } from "./sidebar/sidebar-cookie-sync";
import { useTabTitle } from "./use-tab-title";

const subscribeResize = (onChange: () => void) => {
  window.addEventListener("resize", onChange);
  return () => window.removeEventListener("resize", onChange);
};
const viewportWidth = () => window.innerWidth;
const noViewport = () => null;

/** The window's width in the browser; null on the server and during hydration. */
function useViewportWidth(): number | null {
  return useSyncExternalStore(subscribeResize, viewportWidth, noViewport);
}

export function AppShell({ board, me }: { board: string; me: Me }) {
  const ui = useUi();
  const { animate } = usePanelAnimations();
  const fontSize = useClientSettings((settings) => settings.fontSizeInterface);
  const viewport = useViewportWidth();
  const minWidth = resolveThreadSidebarMinimumWidth(0, fontSize);
  // Never measure the window on the server: the cookie width renders as is, then fits.
  const maxWidth =
    viewport === null
      ? Number.POSITIVE_INFINITY
      : resolveThreadSidebarMaximumWidth(viewport, minWidth);
  const width = clampThreadSidebarWidth(
    resolveInitialThreadSidebarWidth(ui.sidebarWidth),
    minWidth,
    maxWidth,
  );
  return (
    <SidebarProvider
      className="h-dvh min-h-0"
      data-panel-animations={animate ? "true" : "false"}
      defaultOpen={ui.sidebarOpen}
      style={{ "--sidebar-width": `${width}px` } as CSSProperties}
    >
      <ShellProvider board={board} me={me}>
        <BoardSidebar maxWidth={maxWidth} minWidth={minWidth} />
        <ShellMain />
        <FloatingSidebarTrigger />
        <SidebarCookieSync />
      </ShellProvider>
    </SidebarProvider>
  );
}

const SECTIONS: Partial<Record<string, Section>> = {
  "/_authed/board/$board/": "activity",
  "/_authed/board/$board/inbox": "inbox",
  "/_authed/board/$board/tasks": "tasks",
  "/_authed/board/$board/c/$": "channel",
};

/** The kind of page from the deepest route, and the channel's path on a channel page. */
function useRouteSection(): { section: Section; channel: string | null } {
  const routeId = useMatches({ select: (matches) => matches.at(-1)?.routeId ?? "" });
  const splat = useParams({ strict: false, select: (params) => params._splat });
  const section: Section =
    SECTIONS[routeId] ??
    (routeId.startsWith("/_authed/board/$board/settings") ? "settings" : "other");
  const channel = section === "channel" ? (splat ?? "").replace(/\/+$/, "") || null : null;
  return { section, channel };
}

function ShellProvider({ board, me, children }: { board: string; me: Me; children: ReactNode }) {
  const { data: sidebar } = useSuspenseQuery(q.sidebar(board));
  const { section, channel } = useRouteSection();
  const search = useSearch({ from: "/_authed/board/$board" });
  const navigate = useNavigate();
  const router = useRouter();
  const { toggleSidebar, setOpenMobile } = useSidebar();
  const markChannelRead = useMarkChannelRead();
  const thread = search.task ?? search.thread ?? null;
  const task = search.task !== undefined;

  const [switcher, setSwitcher] = useState({ open: false, query: "" });
  const [createChannel, setCreateChannel] = useState({ open: false, parent: "", name: "" });
  const [newTaskOpen, setNewTaskOpen] = useState(false);
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  // Each dialog's code loads the first time it opens; it then stays mounted for its animations.
  const switcherLoaded = useOpenedOnce(switcher.open);
  const createChannelLoaded = useOpenedOnce(createChannel.open);
  const newTaskLoaded = useOpenedOnce(newTaskOpen);
  const shortcutsLoaded = useOpenedOnce(shortcutsOpen);
  // Browse channels and channel settings open from many places through their own store; their
  // host loads the first time the store asks for either.
  const channelDialogsLoaded = useOpenedOnce(
    useChannelDialogs((state) => state.settings !== null || state.browse !== null),
  );
  const [detailsOpen, setDetailsOpen] = useState(false);
  const [lastThread, setLastThread] = useState(thread === null ? null : { board, thread, task });
  const [seen, setSeen] = useState({ thread, channel, task });
  // Adjusted while rendering, not in an effect, so the panel never shows a stale kind for a
  // frame: a newly opened thread replaces the details, and so does another channel.
  if (seen.thread !== thread || seen.channel !== channel || seen.task !== task) {
    setSeen({ thread, channel, task });
    if (thread !== null && (seen.thread !== thread || seen.task !== task))
      setLastThread({ board, thread, task });
    if ((thread !== null && seen.thread !== thread) || seen.channel !== channel) {
      setDetailsOpen(false);
    }
  }
  const reopenable = lastThread !== null && lastThread.board === board ? lastThread.thread : null;
  const panel: PanelContent | null =
    thread !== null
      ? { kind: "thread", thread, ...(search.message ? { message: search.message } : {}) }
      : detailsOpen && channel !== null
        ? { kind: "details", channel }
        : null;

  const openThread = (number: number) =>
    void navigate({
      to: ".",
      search: lastThread?.task ? taskSearch(number) : threadSearch(number),
    });
  const closeThread = () => void navigate({ to: ".", search: closeThreadSearch });
  const closePanel = () => {
    if (thread !== null) closeThread();
    setDetailsOpen(false);
  };
  const toggleThreadPanel = () => {
    if (thread !== null) closeThread();
    else if (reopenable !== null) openThread(reopenable);
  };
  const toggleDetails = () => {
    if (panel?.kind === "details") {
      setDetailsOpen(false);
      return;
    }
    if (channel === null) return;
    if (thread !== null) closeThread();
    setDetailsOpen(true);
  };
  const togglePanel = () => {
    if (panel !== null) closePanel();
    else if (reopenable !== null) openThread(reopenable);
    else if (channel !== null) setDetailsOpen(true);
  };
  const toggleSwitcher = () => {
    void loadQuickSwitcher();
    setSwitcher((current) => ({ open: !current.open, query: "" }));
  };

  const order = channelOrder(sidebar.channels);
  const moveChannel = (step: 1 | -1) => {
    const at = channel === null ? -1 : order.indexOf(channel);
    const next = at === -1 ? (step === 1 ? order[0] : order.at(-1)) : order[at + step];
    if (next !== undefined)
      void navigate({ to: "/board/$board/c/$", params: { board, _splat: next } });
  };
  // Esc: close the panel; with none open, mark the channel read up to its newest thread. It is
  // explicit, so the open timeline drops its New line too.
  const escape = () => {
    if (panel !== null) {
      closePanel();
      return;
    }
    if (channel === null) return;
    const row = sidebar.channels.find((each) => each.path === channel);
    if (row?.unread && row.lastRootN !== null) {
      markChannelRead({ board, channel, through: row.lastRootN, explicit: true });
    }
  };

  useShellHotkeys({
    switcherOpen: switcher.open,
    toggleSwitcher,
    toggleSidebar,
    togglePanel,
    escape,
    moveChannel,
    openShortcuts: () => setShortcutsOpen(true),
  });
  useTabTitle({ board, section, channel, thread, sidebar });
  useEffect(() => {
    if (channel !== null) rememberLastChannel(board, channel);
  }, [board, channel]);
  // The phone sheet closes once a navigation from it has rendered.
  useEffect(
    () =>
      router.subscribe("onResolved", (event) => {
        if (event.pathChanged) setOpenMobile(false);
      }),
    [router, setOpenMobile],
  );

  const shell: Shell = {
    board,
    me,
    sidebar,
    section,
    channel,
    panel,
    canReopenThread: reopenable !== null,
    switcherOpen: switcher.open,
    openSwitcher: (query = "") => setSwitcher({ open: true, query }),
    toggleSwitcher,
    openCreateChannel: (parent = "", name = "") => setCreateChannel({ open: true, parent, name }),
    openNewTask: () => setNewTaskOpen(true),
    openShortcuts: () => setShortcutsOpen(true),
    toggleThreadPanel,
    toggleDetails,
    togglePanel,
    closePanel,
  };
  return (
    <ShellContext value={shell}>
      {children}
      {switcherLoaded ? (
        <LazyMount>
          <QuickSwitcher
            initialQuery={switcher.query}
            onOpenChange={(open) => setSwitcher((current) => ({ ...current, open }))}
            open={switcher.open}
          />
        </LazyMount>
      ) : null}
      {createChannelLoaded ? (
        <LazyMount>
          <CreateChannelDialog
            name={createChannel.name}
            onOpenChange={(open) => setCreateChannel((current) => ({ ...current, open }))}
            open={createChannel.open}
            parent={createChannel.parent}
          />
        </LazyMount>
      ) : null}
      {newTaskLoaded ? (
        <LazyMount>
          <NewTaskDialog board={board} onOpenChange={setNewTaskOpen} open={newTaskOpen} />
        </LazyMount>
      ) : null}
      {shortcutsLoaded ? (
        <LazyMount>
          <ShortcutsDialog onOpenChange={setShortcutsOpen} open={shortcutsOpen} />
        </LazyMount>
      ) : null}
      {channelDialogsLoaded ? (
        <LazyMount>
          <ChannelDialogsHost board={board} />
        </LazyMount>
      ) : null}
    </ShellContext>
  );
}

/** True from the first time `open` is true. Set while rendering, so the dialog mounts open. */
function useOpenedOnce(open: boolean): boolean {
  const [opened, setOpened] = useState(open);
  if (open && !opened) setOpened(true);
  return opened || open;
}

/**
 * A lazily loaded dialog: nothing while its code loads, and nothing if the code fails to load
 * (lib/chunk-reload.ts reloads the page for a new deploy), so the board keeps working.
 */
function LazyMount({ children }: { children: ReactNode }) {
  return (
    <RenderErrorBoundary fallback={null}>
      <Suspense fallback={null}>{children}</Suspense>
    </RenderErrorBoundary>
  );
}

/**
 * The page column and the right panel, side by side, inside the page's <main>. The panel
 * toggles stay in the page header, leaving the panel header's full width for its own content.
 */
function ShellMain() {
  const rowRef = useRef<HTMLDivElement>(null);
  const { placement, measured } = usePanelPlacement(rowRef);
  return (
    <SidebarInset className="h-dvh min-h-0 overflow-hidden overscroll-y-none">
      <div className="flex min-h-0 flex-1 flex-col outline-none" id="main" tabIndex={-1}>
        <NavigationProgress />
        <ConnectionAnnouncer />
        <div className="flex min-h-0 min-w-0 flex-1" ref={rowRef}>
          <div className="flex min-h-0 min-w-0 flex-1 flex-col">
            <PageChromeProvider
              banner={<ConnectionBanner />}
              leading={<HistoryButtons />}
              controls={<PanelToggles />}
            >
              <Outlet />
            </PageChromeProvider>
          </div>
          <RightPanel measured={measured} placement={placement} rowRef={rowRef} />
        </div>
      </div>
    </SidebarInset>
  );
}

/**
 * The one sidebar toggle, fixed at the top left: over the sidebar's top row while it is open,
 * over the page header while it is closed. A dot shows when the hidden sidebar has unread
 * channels or something in the Inbox. The phone sheet has its own toggle.
 */
function FloatingSidebarTrigger() {
  const { sidebar } = useShell();
  const mac = useIsMac();
  const visible = useSidebarVisibility();
  const sheetMounted = useMobileSidebarSheetMounted();
  if (sheetMounted) return null;
  const unread =
    sidebar.unreadMentions + sidebar.needsYou > 0 || sidebar.channels.some((each) => each.unread);
  return (
    <div className="pointer-events-none fixed top-[var(--workspace-controls-top)] left-[var(--workspace-controls-left)] z-50 ms-px flex h-[var(--workspace-topbar-height)] items-center">
      <SharedTooltipTrigger
        label={
          <span className="flex items-center gap-2">
            Toggle sidebar <Kbd>{shortcutText(SHORTCUTS.sidebar.keys, mac)}</Kbd>
          </span>
        }
        render={<span className="pointer-events-auto relative flex" />}
        side="bottom"
      >
        <SidebarTrigger aria-label="Toggle sidebar" />
        {!visible && unread ? (
          <span
            aria-hidden
            className="pointer-events-none absolute end-1 top-1 size-1.5 rounded-full bg-primary"
          />
        ) : null}
      </SharedTooltipTrigger>
    </div>
  );
}
