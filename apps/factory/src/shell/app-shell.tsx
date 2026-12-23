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
import { usePrefetchQuery, useSuspenseQuery } from "@tanstack/react-query";
import { usePathname } from "next/navigation";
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
import { directUnreadCount, sidebarConversations } from "~/features/direct/direct-model";
import { DIRECT_LIST_ROUTE, DIRECT_ROUTE } from "~/features/direct/paths";
import { useDirectConversations } from "~/features/direct/queries";
import { useWindowFileDropGuard } from "~/features/files/drop-target";
import { resetFilesScroll, resetFilesView } from "~/features/files/files-list-store";
import { useMediaViewer } from "~/features/files/media-viewer-store";
import { inboxBadgeCount } from "~/features/inbox/queries";
import { validateBoardSearch } from "~/lib/board-search";
import { closeThreadSearch, taskSearch, threadSearch } from "~/lib/navigation";
import { useNavigate, usePathEffect, useSearch } from "~/lib/router";
import { useUi } from "~/lib/session";

import { ConnectionAnnouncer, ConnectionBanner } from "./connection-status";
import { afterThreadChange, type FilesPanel, NO_FILES_PANEL, openedFromFiles } from "./files-panel";
import { rememberLastChannel } from "./last-channel";
import {
  ChannelDialogsHost,
  MediaViewerHost,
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
  type FilesScope,
  type PanelContent,
  type Section,
  type Shell,
  ShellContext,
  useShell,
} from "./shell-context";
import { useTaskHotkeys } from "~/features/tasks/task-keys";
import { leaveUndoPage, useUndoKey } from "~/features/tasks/undo";
import { SHORTCUTS, shortcutText, useIsMac, useShellHotkeys } from "./shortcuts";
import { BoardSidebar } from "./sidebar/board-sidebar";
import { channelOrder } from "./sidebar/channel-tree-model";
import { SidebarCookieSync } from "./sidebar/sidebar-cookie-sync";
import {
  CLOSED_SWITCHER,
  closedSwitcher,
  openedSwitcher,
  remembersFocusBefore,
  toggledSwitcher,
} from "./switcher-state";
import { UploadStatus } from "./upload-status";
import { useTabTitle } from "./use-tab-title";

const subscribeResize = (onChange: () => void) => {
  window.addEventListener("resize", onChange);
  return () => window.removeEventListener("resize", onChange);
};
const viewportWidth = () => window.innerWidth;
const noViewport = () => null;

/** The window's width, updated on resize. The fallback snapshot is null. */
function useViewportWidth(): number | null {
  return useSyncExternalStore(subscribeResize, viewportWidth, noViewport);
}

export function AppShell({ board, me, children }: { board: string; me: Me; children: ReactNode }) {
  const ui = useUi();
  const { animate } = usePanelAnimations();
  const fontSize = useClientSettings((settings) => settings.fontSizeInterface);
  const viewport = useViewportWidth();
  const minWidth = resolveThreadSidebarMinimumWidth(0, fontSize);
  // Cap the sidebar width once the viewport width is available.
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
        <ShellMain>{children}</ShellMain>
        <FloatingSidebarTrigger />
        <SidebarCookieSync />
      </ShellProvider>
    </SidebarProvider>
  );
}

const SECTIONS: Partial<Record<string, Section>> = {
  "": "activity",
  inbox: "inbox",
  tasks: "tasks",
  c: "channel",
  dm: "direct",
};

/**
 * The kind of page from the address below /board/<board>/, the channel's path on a channel
 * page (/board/main/c/eng/db is the channel "eng/db"), and the conversation's key on a direct
 * message page (/board/main/dm/dm-abc is "dm-abc"; the list and New message have none).
 */
export function routeSection(pathname: string): {
  section: Section;
  channel: string | null;
  direct: string | null;
} {
  const [, , , page = "", ...rest] = pathname.split("/");
  const section: Section = SECTIONS[page] ?? "other";
  const path = rest.filter(Boolean).map(decodeURIComponent).join("/");
  const channel = section === "channel" ? path || null : null;
  const direct = section === "direct" && path !== "" && path !== "new" ? path : null;
  return { section, channel, direct };
}

function ShellProvider({ board, me, children }: { board: string; me: Me; children: ReactNode }) {
  // The board's people load beside the sidebar, not after the page's rows ask for them, so names
  // are there with the first rows instead of replacing handles a moment later.
  usePrefetchQuery(q.mentionables(board));
  const { data: sidebar } = useSuspenseQuery(q.sidebar(board));
  const { section, channel, direct } = routeSection(usePathname());
  const conversations = useDirectConversations();
  const directUnread = directUnreadCount(conversations);
  const search = useSearch(validateBoardSearch);
  const navigate = useNavigate();
  const { toggleSidebar, setOpenMobile } = useSidebar();
  const markChannelRead = useMarkChannelRead();
  const thread = search.task ?? search.thread ?? null;
  const task = search.task !== undefined;

  // A file dropped outside every drop target never makes the tab leave the board.
  useWindowFileDropGuard();
  const [switcher, setSwitcher] = useState(CLOSED_SWITCHER);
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
  // The image viewer opens from any image through its store; its code loads the first time.
  const viewerLoaded = useOpenedOnce(useMediaViewer((state) => state.open !== null));
  const [detailsOpen, setDetailsOpen] = useState(false);
  // The Files list (features/files/files-list.tsx) and the list Open in thread came from.
  const [files, setFiles] = useState<FilesPanel>(NO_FILES_PANEL);
  const [lastThread, setLastThread] = useState(thread === null ? null : { board, thread, task });
  const [seen, setSeen] = useState({ thread, channel, task });
  // Adjusted while rendering, not in an effect, so the panel never shows a stale kind for a
  // frame: a newly opened thread replaces the details and the Files list, and so does another
  // channel. Closing a thread the Files list opened shows the list again.
  if (seen.thread !== thread || seen.channel !== channel || seen.task !== task) {
    setSeen({ thread, channel, task });
    if (thread !== null && (seen.thread !== thread || seen.task !== task))
      setLastThread({ board, thread, task });
    if ((thread !== null && seen.thread !== thread) || seen.channel !== channel) {
      setDetailsOpen(false);
    }
    setFiles(
      seen.channel !== channel ? NO_FILES_PANEL : afterThreadChange(files, seen.thread, thread),
    );
  }
  const reopenable = lastThread !== null && lastThread.board === board ? lastThread.thread : null;
  const panel: PanelContent | null =
    thread !== null
      ? {
          kind: "thread",
          thread,
          ...(task ? { task: true } : {}),
          ...(search.message ? { message: search.message } : {}),
          ...(files.back?.thread === thread ? { fromFiles: true } : {}),
        }
      : files.files !== null
        ? { kind: "files", scope: files.files }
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
    // Forgotten first, so closing a thread the Files list opened does not show the list again.
    setFiles(NO_FILES_PANEL);
    if (thread !== null) closeThread();
    setDetailsOpen(false);
  };
  const openFiles = (scope: FilesScope, options: { keepFilters?: boolean } = {}) => {
    if (options.keepFilters) resetFilesScroll();
    else resetFilesView();
    setFiles({ files: scope, back: null });
    setDetailsOpen(false);
    if (thread !== null) closeThread();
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
    setFiles(NO_FILES_PANEL);
    if (thread !== null) closeThread();
    setDetailsOpen(true);
  };
  const togglePanel = () => {
    if (panel !== null) closePanel();
    else if (reopenable !== null) openThread(reopenable);
    else if (channel !== null) setDetailsOpen(true);
  };
  // The quick switcher's New task action closes the switcher as the dialog opens: the dialog
  // gives focus back to what had it before the switcher, not to the switcher's gone search box.
  const beforeSwitcher = useRef<HTMLElement | null>(null);
  const newTaskReturn = useRef<HTMLElement | null>(null);
  const rememberBeforeSwitcher = () => {
    const active = document.activeElement;
    if (!remembersFocusBefore(switcher, active)) return;
    beforeSwitcher.current = active instanceof HTMLElement ? active : null;
  };
  const toggleSwitcher = () => {
    void loadQuickSwitcher();
    rememberBeforeSwitcher();
    setSwitcher(toggledSwitcher);
  };
  const openNewTask = () => {
    newTaskReturn.current = switcher.open ? beforeSwitcher.current : null;
    setNewTaskOpen(true);
  };

  // Alt+Up/Down walks through the channels, then the direct messages in the sidebar's order.
  const order = [
    ...channelOrder(sidebar.channels).map((path) => ({ channel: path })),
    ...sidebarConversations(conversations, direct).map((c) => ({ direct: c.key })),
  ];
  const moveChannel = (step: 1 | -1) => {
    const at = order.findIndex((each) =>
      "channel" in each ? each.channel === channel : each.direct === direct,
    );
    const next = at === -1 ? (step === 1 ? order[0] : order.at(-1)) : order[at + step];
    if (next === undefined) return;
    if ("channel" in next) {
      void navigate({ to: "/board/$board/c/$", params: { board, _splat: next.channel } });
    } else {
      void navigate({ to: DIRECT_ROUTE, params: { board, key: next.direct } });
    }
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
    openDirectMessages: () => void navigate({ to: DIRECT_LIST_ROUTE, params: { board } }),
  });
  // Mod+Z undoes the latest task change, on one task or many, while its notice shows and for a
  // while after, until you leave the page.
  useUndoKey();
  usePathEffect(leaveUndoPage);
  // S, P, A, L and I on a focused task row or the open task panel; C in the task panel.
  useTaskHotkeys({
    newTask: openNewTask,
    newTaskKeyFree: section !== "tasks",
  });
  useTabTitle({ board, section, channel, thread, sidebar, directUnread });
  useEffect(() => {
    if (channel !== null) rememberLastChannel(board, channel);
  }, [board, channel]);
  // The phone sheet closes once a navigation from it has rendered.
  usePathEffect(() => setOpenMobile(false));

  const shell: Shell = {
    board,
    me,
    sidebar,
    section,
    channel,
    direct,
    panel,
    canReopenThread: reopenable !== null,
    switcherOpen: switcher.open,
    openSwitcher: (query = "") => {
      rememberBeforeSwitcher();
      setSwitcher((current) => openedSwitcher(current, query));
    },
    toggleSwitcher,
    openCreateChannel: (parent = "", name = "") => setCreateChannel({ open: true, parent, name }),
    openNewTask,
    openShortcuts: () => setShortcutsOpen(true),
    toggleThreadPanel,
    toggleDetails,
    togglePanel,
    closePanel,
    openFiles,
    openFromFiles: (message) => {
      const root = Number(message.root);
      setFiles((current) => openedFromFiles(current, root));
      void navigate({
        to: ".",
        search: (message.channel === null ? taskSearch : threadSearch)(root, message.id),
      });
    },
    // Closing the thread the list opened shows the list again (afterThreadChange).
    backToFiles: closeThread,
  };
  return (
    <ShellContext value={shell}>
      {children}
      {switcherLoaded ? (
        <LazyMount>
          <QuickSwitcher
            initialQuery={switcher.query}
            onOpenChange={(open) => {
              if (!open) setSwitcher(closedSwitcher);
            }}
            open={switcher.open}
            opening={switcher.opening}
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
          <NewTaskDialog
            board={board}
            onOpenChange={setNewTaskOpen}
            open={newTaskOpen}
            returnFocus={() => newTaskReturn.current}
          />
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
      {viewerLoaded ? (
        <LazyMount>
          <MediaViewerHost />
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
 * (lib/chunk-reload.ts marks the tab out of date for a new deploy), so the board keeps working.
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
function ShellMain({ children }: { children: ReactNode }) {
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
              status={<UploadStatus />}
              controls={<PanelToggles />}
            >
              {children}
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
  const unread = inboxBadgeCount(sidebar) > 0 || sidebar.channels.some((each) => each.unread);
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
