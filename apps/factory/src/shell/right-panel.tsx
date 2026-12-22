// The right panel: an open thread, a channel's details, or the Files list. It sits inline beside the page, and
// can be resized, when the page keeps 640px beside it; otherwise it is a sheet from the right.
// The choice follows the measured width, so opening or closing the sidebar can switch it, and
// the panel keeps its content when it does. Closing keeps the last content on screen until the
// panel has slid away, and puts focus back where it was.
// The thread view (with the editor and the Markdown renderer), the channel details and the Files
// list load only when first shown, so pages without a panel never download them. A task's panel
// also starts loading the code highlighter while the task loads.
// After t3code@cba2f06 apps/web/src/components/preview/PreviewPanelShell.tsx (inline panel:
// width transition, content pinned to the right edge), apps/web/src/components/RightPanelSheet.tsx
// (the sheet) and apps/web/src/components/threadSidebarWidth.ts (the 640px main column).
import { PanelHeader } from "./panel-header";
import { cn } from "@birdwatch/factory-ui/src/lib/utils";
import {
  Sheet,
  SheetHeader,
  SheetPopup,
  SheetTitle,
} from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/sheet";
import { Skeleton } from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/skeleton";
import { useMediaQuery } from "@birdwatch/factory-ui/src/vendor/t3code/hooks/useMediaQuery";
import { observeResize } from "@birdwatch/factory-ui/src/vendor/t3code/lib/observeResize";
import { QueryErrorResetBoundary } from "@tanstack/react-query";
import {
  Component,
  type CSSProperties,
  lazy,
  type ReactNode,
  type RefObject,
  Suspense,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";

import { ErrorState } from "~/components/error-state";
import { setUiCookie, UI_COOKIES, useUi } from "~/lib/session";

import { usePanelAnimations } from "./panel-animations";
import {
  clampPanelWidth,
  inlinePanelFits,
  PANEL_DEFAULT_WIDTH,
  type PanelPlacement,
  panelMaxWidth,
} from "./panel-width";
import { filesScopeKey } from "./files-panel";
import { RightPanelResizeHandle } from "./right-panel-resize-handle";
import { type PanelContent, useShell } from "./shell-context";

const ThreadView = lazy(() =>
  import("~/features/chat/thread/thread-view").then((module) => ({ default: module.ThreadView })),
);

const ChannelDetailsPanel = lazy(() => import("~/features/channels/channel-details-panel"));

const FilesList = lazy(() => import("~/features/files/files-list"));

/** The panel's marker attribute (data-right-panel), so focus and keys can tell it from the page. */
const PANEL_SELECTOR = "[data-right-panel]";

function samePanel(a: PanelContent | null, b: PanelContent | null): boolean {
  if (a === null || b === null) return a === b;
  if (a.kind === "thread" && b.kind === "thread") {
    return (
      a.thread === b.thread &&
      a.message === b.message &&
      a.fromFiles === b.fromFiles &&
      a.task === b.task
    );
  }
  if (a.kind === "details" && b.kind === "details") return a.channel === b.channel;
  if (a.kind === "files" && b.kind === "files") {
    return filesScopeKey(a.scope) === filesScopeKey(b.scope);
  }
  return false;
}

function panelLabel(content: PanelContent | null): string {
  if (content?.kind === "details") return `#${content.channel} details`;
  if (content?.kind === "files") return "Files";
  if (content?.kind === "thread") return `${content.task ? "Task" : "Thread"} #${content.thread}`;
  return "Panel";
}

/**
 * Where the panel goes in this row: inline when the page keeps 640px beside the narrowest panel,
 * else a sheet. The window's width decides until the row has been measured.
 * Only a change of placement re-renders, not every pixel of a resize.
 */
export function usePanelPlacement(rowRef: RefObject<HTMLDivElement | null>): {
  placement: PanelPlacement;
  measured: boolean;
} {
  const narrowWindow = useMediaQuery("max-lg");
  const [fits, setFits] = useState<boolean | null>(null);
  // Measured before the first paint too, so the panel never starts in one place and moves.
  useLayoutEffect(() => {
    const row = rowRef.current;
    if (!row) return;
    setFits(inlinePanelFits(row.clientWidth));
    return observeResize(row, (entries) => {
      const entry = entries.at(-1);
      if (entry) setFits(inlinePanelFits(entry.contentRect.width));
    });
  }, [rowRef]);
  if (fits === null) return { placement: narrowWindow ? "sheet" : "inline", measured: false };
  return { placement: fits ? "inline" : "sheet", measured: true };
}

export function RightPanel({
  rowRef,
  placement,
  measured,
}: {
  /** The row the panel shares with the page; its width limits the inline panel's. */
  rowRef: RefObject<HTMLDivElement | null>;
  placement: PanelPlacement;
  /** The row has been measured; until then CSS hides the inline panel on narrow windows. */
  measured: boolean;
}) {
  const { board, panel, closePanel, backToFiles } = useShell();
  const { animate, durationMs } = usePanelAnimations();
  // The last content shown, kept while the panel closes.
  const [retained, setRetained] = useState(panel);
  if (panel !== null && !samePanel(panel, retained)) setRetained(panel);
  const content = panel ?? (animate ? retained : null);
  const clear = () => setRetained(null);
  useReturnFocus(panel !== null);

  const body = content ? (
    <PanelBody board={board} content={content} onBack={backToFiles} onClose={closePanel} />
  ) : null;
  if (placement === "sheet") {
    return (
      <PanelSheet
        durationMs={animate ? durationMs : 0}
        label={panelLabel(content)}
        onClose={closePanel}
        onClosed={clear}
        open={panel !== null}
      >
        {body}
      </PanelSheet>
    );
  }
  return (
    <InlinePanel
      durationMs={durationMs}
      label={panelLabel(content)}
      measured={measured}
      onClosed={clear}
      open={panel !== null}
      rowRef={rowRef}
    >
      {body}
    </InlinePanel>
  );
}

function PanelBody({
  board,
  content,
  onBack,
  onClose,
}: {
  board: string;
  content: PanelContent;
  /** Back to the Files list, for a thread it opened. */
  onBack: () => void;
  onClose: () => void;
}) {
  // One key for the Files list in every scope, so its scope switch keeps it (and its focus).
  const key =
    content.kind === "thread"
      ? `thread:${content.thread}`
      : content.kind === "details"
        ? `details:${content.channel}`
        : "files";
  // Try again bumps this, which resets the error boundary.
  const [attempt, setAttempt] = useState(0);
  // A task's description often holds code: its highlighter loads while the task does, so the
  // code can paint in its colours as soon as it shows.
  const task = content.kind === "thread" && content.task === true;
  useEffect(() => {
    if (!task) return;
    void import("@birdwatch/factory-ui/src/components/markdown-code").then(
      (module) => module.warmCodeHighlighter(),
      () => {},
    );
  }, [task]);
  // Thread headers own their auto height and scroll border; other panels keep the top bar height.
  return (
    <div className="contents" key={key}>
      <QueryErrorResetBoundary>
        {({ reset }) => (
          <PanelErrorBoundary
            onClose={onClose}
            onRetry={() => {
              // Failed queries load again instead of throwing their old error.
              reset();
              setAttempt((current) => current + 1);
            }}
            resetKeys={[key, attempt]}
          >
            <Suspense fallback={<PanelLoading />}>
              {content.kind === "thread" ? (
                <ThreadView
                  board={board}
                  id={String(content.thread)}
                  key={key}
                  onClose={onClose}
                  task={content.task === true}
                  {...(content.message ? { highlight: String(content.message) } : {})}
                  {...(content.fromFiles ? { onBack } : {})}
                />
              ) : content.kind === "details" ? (
                <ChannelDetailsPanel
                  board={board}
                  key={key}
                  onClose={onClose}
                  path={content.channel}
                />
              ) : (
                <FilesList board={board} onClose={onClose} scope={content.scope} />
              )}
            </Suspense>
          </PanelErrorBoundary>
        )}
      </QueryErrorResetBoundary>
    </div>
  );
}

interface PanelErrorBoundaryProps {
  readonly children: ReactNode;
  readonly onRetry: () => void;
  readonly onClose: () => void;
  /** A change to any of these clears the error and renders the children again. */
  readonly resetKeys: ReadonlyArray<unknown>;
}

interface PanelErrorBoundaryState {
  readonly failed: boolean;
  readonly error: unknown;
  readonly resetKeys: ReadonlyArray<unknown>;
}

/**
 * Catches a render error in the panel, so the page beside it keeps working, and shows it with
 * Try again and Close. After t3code@cba2f06 apps/web/src/components/RenderErrorBoundary.tsx
 * (reset by resetKeys), keeping the error for the message.
 */
class PanelErrorBoundary extends Component<PanelErrorBoundaryProps, PanelErrorBoundaryState> {
  override state: PanelErrorBoundaryState = {
    failed: false,
    error: null,
    resetKeys: this.props.resetKeys,
  };

  static getDerivedStateFromProps(
    { resetKeys }: PanelErrorBoundaryProps,
    state: PanelErrorBoundaryState,
  ): Partial<PanelErrorBoundaryState> | null {
    if (
      resetKeys.length !== state.resetKeys.length ||
      resetKeys.some((key, index) => !Object.is(key, state.resetKeys[index]))
    ) {
      return { failed: false, error: null, resetKeys };
    }
    return null;
  }

  static getDerivedStateFromError(error: unknown): Partial<PanelErrorBoundaryState> {
    return { failed: true, error };
  }

  override render() {
    if (!this.state.failed) return this.props.children;
    return (
      <ErrorState
        className="h-full"
        error={this.state.error}
        onClose={this.props.onClose}
        onRetry={this.props.onRetry}
        title="This panel hit an error"
      />
    );
  }
}

function PanelLoading() {
  return (
    <div aria-busy="true" className="flex h-full min-h-0 flex-col" role="status">
      <span className="sr-only">Loading</span>
      <PanelHeader>
        <Skeleton className="h-4 w-40" />
      </PanelHeader>
      <div className="flex flex-col gap-4 p-4">
        <Skeleton className="h-4 w-3/4" />
        <Skeleton className="h-4 w-1/2" />
        <Skeleton className="h-16 w-full" />
      </div>
    </div>
  );
}

function InlinePanel({
  open,
  durationMs,
  label,
  measured,
  onClosed,
  rowRef,
  children,
}: {
  open: boolean;
  durationMs: number;
  label: string;
  measured: boolean;
  onClosed: () => void;
  /** The row the panel shares with the page; its width limits the panel's. */
  rowRef: RefObject<HTMLDivElement | null>;
  children: ReactNode;
}) {
  const { threadWidth } = useUi();
  const panelRef = useRef<HTMLElement>(null);
  const [rowWidth, setRowWidth] = useState<number | null>(null);
  useEffect(() => {
    const row = rowRef.current;
    if (!row) return;
    return observeResize(row, (entries) => {
      const entry = entries.at(-1);
      if (entry) setRowWidth(entry.contentRect.width);
    });
  }, [rowRef]);
  const max = panelMaxWidth(rowWidth);
  const width = clampPanelWidth(threadWidth ?? PANEL_DEFAULT_WIDTH, max);
  const closing = !open && children !== null;
  // A panel already open when the page loads (a ?thread= link) shows at its full width at once:
  // sliding it in would shift the page beside it. Panels opened later slide in.
  const [openedWithPage, setOpenedWithPage] = useState(open);
  if (openedWithPage && !open) setOpenedWithPage(false);
  // The row is measured before the panel's first paint too (the panel sits in it), so a
  // remembered width too wide for this row never shows for a frame and then shrinks.
  useLayoutEffect(() => {
    const row = panelRef.current?.parentElement;
    if (row) setRowWidth((known) => known ?? row.clientWidth);
  });
  // That measurement lays the panel out at its first width, so changing it before the first paint
  // would still run the width transition and slide the page beside it. A panel open with the page
  // gets its transition one frame after the row is measured; until then its width just changes.
  const [settled, setSettled] = useState(!open);
  useEffect(() => {
    if (settled || rowWidth === null) return;
    const frame = window.requestAnimationFrame(() => setSettled(true));
    return () => window.cancelAnimationFrame(frame);
  }, [settled, rowWidth]);

  // transitionend can be skipped (a hidden tab, a width that did not change); do not wait forever.
  useEffect(() => {
    if (!closing) return;
    const timer = window.setTimeout(onClosed, durationMs + 150);
    return () => window.clearTimeout(timer);
  }, [closing, durationMs, onClosed]);

  if (children === null) return null;
  return (
    <aside
      aria-label={label}
      className={cn(
        "relative h-full min-h-0 shrink-0 self-stretch overflow-hidden border-border border-l bg-background surface-grain",
        // Before the row is measured, hide the inline panel on narrow windows.
        !measured && "max-lg:hidden",
        settled &&
          "[[data-panel-animations=true]_&]:transition-[width] [[data-panel-animations=true]_&]:duration-(--panel-animation-duration) [[data-panel-animations=true]_&]:ease-out",
        open
          ? !openedWithPage && "[[data-panel-animations=true]_&]:starting:w-0!"
          : "pointer-events-none border-l-0",
      )}
      data-panel-placement="inline"
      data-right-panel=""
      inert={!open}
      onTransitionEnd={(event) => {
        if (!open && event.target === event.currentTarget && event.propertyName === "width") {
          onClosed();
        }
      }}
      ref={panelRef}
      style={
        {
          "--resizable-width": `${width}px`,
          width: open ? "var(--resizable-width)" : "0px",
        } as CSSProperties
      }
    >
      {open ? (
        <RightPanelResizeHandle
          max={max}
          onCommit={(next) => setUiCookie(UI_COOKIES.threadWidth, next)}
          panelRef={panelRef}
          width={width}
        />
      ) : null}
      {/* Pinned to the right edge, so closing slides the content out instead of squeezing it.
          The width is passed down by hand because --resizable-width does not inherit. */}
      <div className="flex h-full min-h-0 w-full justify-end overflow-clip [--resizable-width:inherit]">
        <div
          className="flex h-full min-h-0 min-w-0 shrink-0 flex-col [--resizable-width:inherit]"
          style={{ width: "calc(var(--resizable-width) - 1px)" }}
        >
          {children}
        </div>
      </div>
    </aside>
  );
}

function PanelSheet({
  open,
  durationMs,
  label,
  onClose,
  onClosed,
  children,
}: {
  open: boolean;
  durationMs: number;
  label: string;
  onClose: () => void;
  onClosed: () => void;
  children: ReactNode;
}) {
  return (
    <Sheet
      onOpenChange={(next, eventDetails) => {
        if (next) return;
        // Base UI's dismiss handler fires on held Esc repeats after a nested popup closes.
        if (eventDetails.reason === "escape-key" && eventDetails.event.repeat) {
          eventDetails.cancel();
          return;
        }
        onClose();
      }}
      onOpenChangeComplete={(next) => {
        if (!next) onClosed();
      }}
      open={open}
    >
      <SheetPopup
        className="w-[min(92vw,30rem)] max-w-none max-sm:w-full"
        data-panel-placement="sheet"
        data-right-panel=""
        showCloseButton={false}
        side="right"
        transitionDurationMs={durationMs}
      >
        <SheetHeader className="sr-only">
          <SheetTitle>{label}</SheetTitle>
        </SheetHeader>
        {children}
      </SheetPopup>
    </Sheet>
  );
}

/**
 * When the panel closes with focus inside it (or lost to the page body), focus goes back to the
 * last thing focused outside the panel, else to the page.
 */
function useReturnFocus(open: boolean): void {
  const lastOutside = useRef<HTMLElement | null>(null);
  const wasOpen = useRef(open);
  useEffect(() => {
    const onFocusIn = (event: FocusEvent) => {
      const target = event.target;
      if (target instanceof HTMLElement && !target.closest(PANEL_SELECTOR)) {
        lastOutside.current = target;
      }
    };
    document.addEventListener("focusin", onFocusIn);
    return () => document.removeEventListener("focusin", onFocusIn);
  }, []);
  useEffect(() => {
    const closed = wasOpen.current && !open;
    wasOpen.current = open;
    if (!closed) return;
    const active = document.activeElement;
    const lost =
      active === null ||
      active === document.body ||
      (active instanceof HTMLElement && active.closest(PANEL_SELECTOR) !== null);
    if (!lost) return;
    const target = lastOutside.current;
    if (target?.isConnected) target.focus({ preventScroll: true });
    else document.getElementById("main")?.focus({ preventScroll: true });
  }, [open]);
}
