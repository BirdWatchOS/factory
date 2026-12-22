// The board's frame while the signed-in pages load in the browser (D141): the sidebar, the top
// bar, a few rows in the page and, on a ?thread= or ?task= link, the right panel, as grey shapes in
// their final places, in the static HTML, so a cold load never shows a blank page and a deep link's
// panel does not pop in beside the page. It renders on the server with no data. FRAME_SCRIPT,
// which the root layout runs before the first paint, marks the html element on board pages only,
// sizes the sidebar from the remembered layout (lib/ui-cookies.ts) and, when the URL opens a
// thread or task and the panel fits beside the page, marks and sizes the panel by the same rules
// as the real one (panel-width.ts); every other signed-in page keeps a plain background.
// On a channel page it marks that too, and the page shows the channel's own shapes instead of
// generic rows: the name and topic, then topic cards in the centered lane, where they will land.
// It only shapes the wait: the page's content still comes once the app's code has loaded.
// The same frame is the signed-in layout's loading fallback, which can show again while you move
// between pages, so FrameMarksSync (frame-marks.tsx) sets the marks again for each page (frameMarks, the script's rules
// in TypeScript).
import { cn } from "@birdwatch/factory-ui/src/lib/utils";
import { Skeleton } from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/skeleton";

import { CardShape } from "~/components/row-skeleton";
import { TIMELINE_GUTTER, TIMELINE_LANE } from "~/features/chat/timeline/lane";
import { UI_COOKIES } from "~/lib/ui-cookies";

import {
  PAGE_MIN_WIDTH,
  PANEL_DEFAULT_WIDTH,
  PANEL_MAX_WIDTH,
  PANEL_MIN_WIDTH,
} from "./panel-width";

/** The sidebar's narrowest and default widths, and the room the page keeps beside it (threadSidebarWidth.ts). */
const MIN_WIDTH = 13 * 16;
const DEFAULT_WIDTH = 16 * 16;
const MAIN_MIN_WIDTH = 40 * 16;
/** Tailwind's md breakpoint, where the sidebar shows beside the page. */
const MD = 768;

const cookie = (name: string) => `(document.cookie.match(/(?:^|;\\s*)${name}=([^;]*)/)||[])[1]`;
const width = (value: string) => `(${value}>0&&${value}<1e4)`;

// Kept tiny and dependency free, like the theme script (lib/theme-script.ts).
export const FRAME_SCRIPT = `(function(){if(!/^\\/board\\//.test(location.pathname))return;var d=document.documentElement,o=${cookie(UI_COOKIES.sidebarOpen)},w=Number(${cookie(UI_COOKIES.sidebarWidth)}),t=Number(${cookie(UI_COOKIES.threadWidth)}),open=!(o==="0"||o==="false"),s=${DEFAULT_WIDTH},q=new URLSearchParams(location.search),r;d.dataset.frame=open?"open":"closed";if(/^\\/board\\/[^/]+\\/c\\//.test(location.pathname))d.dataset.framePage="channel";if(${width("w")}){s=Math.max(${MIN_WIDTH},Math.min(Math.round(w),innerWidth-${MAIN_MIN_WIDTH}));d.style.setProperty("--frame-sidebar-width",s+"px")}if(!q.get("thread")&&!q.get("task"))return;r=innerWidth-(open&&innerWidth>=${MD}?s:0);if(r-${PANEL_MIN_WIDTH}<${PAGE_MIN_WIDTH})return;d.dataset.framePanel="";d.style.setProperty("--frame-panel-width",Math.min(Math.max(${PANEL_MIN_WIDTH},Math.min(${PANEL_MAX_WIDTH},Math.floor(r-${PAGE_MIN_WIDTH}))),Math.max(${PANEL_MIN_WIDTH},Math.round(${width("t")}?t:${PANEL_DEFAULT_WIDTH})))+"px")})();`;

/** What FRAME_SCRIPT marks on the html element for a page: its data attributes and widths. */
export interface FrameMarks {
  frame?: "open" | "closed";
  framePage?: "channel";
  framePanel?: "";
  sidebarWidth?: string;
  panelWidth?: string;
}

function cookieValue(cookies: string, name: string): string | undefined {
  return new RegExp(`(?:^|;\\s*)${name}=([^;]*)`).exec(cookies)?.[1];
}

const isWidth = (value: number) => value > 0 && value < 1e4;

/** FRAME_SCRIPT's rules, for the browser to apply again as you move between pages. */
export function frameMarks(
  pathname: string,
  search: string,
  cookies: string,
  innerWidth: number,
): FrameMarks {
  if (!/^\/board\//.test(pathname)) return {};
  const o = cookieValue(cookies, UI_COOKIES.sidebarOpen);
  const w = Number(cookieValue(cookies, UI_COOKIES.sidebarWidth));
  const t = Number(cookieValue(cookies, UI_COOKIES.threadWidth));
  const open = !(o === "0" || o === "false");
  const marks: FrameMarks = { frame: open ? "open" : "closed" };
  if (/^\/board\/[^/]+\/c\//.test(pathname)) marks.framePage = "channel";
  let sidebar = DEFAULT_WIDTH;
  if (isWidth(w)) {
    sidebar = Math.max(MIN_WIDTH, Math.min(Math.round(w), innerWidth - MAIN_MIN_WIDTH));
    marks.sidebarWidth = `${sidebar}px`;
  }
  const query = new URLSearchParams(search);
  if (!query.get("thread") && !query.get("task")) return marks;
  const room = innerWidth - (open && innerWidth >= MD ? sidebar : 0);
  if (room - PANEL_MIN_WIDTH < PAGE_MIN_WIDTH) return marks;
  marks.framePanel = "";
  const fits = Math.max(
    PANEL_MIN_WIDTH,
    Math.min(PANEL_MAX_WIDTH, Math.floor(room - PAGE_MIN_WIDTH)),
  );
  const wanted = Math.max(PANEL_MIN_WIDTH, Math.round(isWidth(t) ? t : PANEL_DEFAULT_WIDTH));
  marks.panelWidth = `${Math.min(fits, wanted)}px`;
  return marks;
}

function SidebarRows({ count, label = false }: { count: number; label?: boolean }) {
  return (
    <div className="flex flex-col gap-3 px-2 py-1.5">
      {label ? <Skeleton className="h-3 w-16" /> : null}
      {Array.from({ length: count }, (_, index) => (
        <Skeleton className={index % 2 === 0 ? "h-4 w-28" : "h-4 w-20"} key={index} />
      ))}
    </div>
  );
}

export function FrameSkeleton() {
  return (
    <div aria-busy="true" aria-label="Loading" className="flex h-dvh bg-background" role="status">
      <div className="hidden w-(--frame-sidebar-width,16rem) shrink-0 flex-col gap-3 border-e bg-sidebar p-2 md:[html[data-frame=open]_&]:flex">
        <div className="flex h-8 items-center gap-2 px-2">
          <Skeleton className="size-5" />
          <Skeleton className="h-4 w-20" />
        </div>
        <SidebarRows count={4} />
        <SidebarRows count={3} label />
      </div>
      {/* The page column and, beside it at full height, the right panel, as in ShellMain. */}
      <div className="hidden min-w-0 flex-1 [html[data-frame]_&]:flex">
        <div className="flex min-w-0 flex-1 flex-col overflow-hidden">
          <div className="flex h-(--workspace-topbar-height) shrink-0 items-center gap-3 ps-(--workspace-gutter-start) pe-(--workspace-gutter-end)">
            <Skeleton className="h-4 w-40" />
            <Skeleton className="ms-auto size-7" />
            <Skeleton className="size-7" />
          </div>
          <div className="flex min-h-0 flex-1 flex-col justify-end ps-(--workspace-gutter-start) pe-(--workspace-gutter-end) pb-4 [html[data-frame-page=channel]_&]:hidden">
            <MessageRows count={4} />
          </div>
          <ChannelBody />
        </div>
        <div className="hidden w-(--frame-panel-width) shrink-0 flex-col overflow-hidden border-s bg-background [html[data-frame-panel]_&]:flex">
          <div className="flex h-(--workspace-topbar-height) shrink-0 items-center px-4">
            <Skeleton className="h-4 w-40" />
          </div>
          <div className="px-4 pt-2">
            <MessageRows count={3} />
          </div>
        </div>
      </div>
    </div>
  );
}

/**
 * A channel page's body, laid out as ChannelBar and ChannelTimeline lay out theirs: the name and
 * topic at the top of the lane, then topic cards from the bottom up, where the timeline opens.
 */
function ChannelBody() {
  return (
    <div className="@container hidden min-h-0 flex-1 flex-col [html[data-frame-page=channel]_&]:flex">
      <div className={cn(TIMELINE_GUTTER, "shrink-0 overflow-hidden scrollbar-gutter-stable pt-6")}>
        <div className={TIMELINE_LANE}>
          <div className="flex h-6 items-center">
            <Skeleton className="h-4 w-32" />
          </div>
          <div className="mt-0.5 flex h-[18px] items-center">
            <Skeleton className="h-3 w-56" />
          </div>
        </div>
      </div>
      <div
        className={cn(
          TIMELINE_GUTTER,
          "flex min-h-0 flex-1 flex-col justify-end overflow-hidden scrollbar-gutter-stable pt-2 pb-6",
        )}
      >
        <div className={cn(TIMELINE_LANE, "flex flex-col gap-2")}>
          {Array.from({ length: 4 }, (_, index) => (
            <CardShape index={index} key={index} />
          ))}
        </div>
      </div>
    </div>
  );
}

/** Message rows: an avatar, a name and a line or two of text. */
function MessageRows({ count }: { count: number }) {
  return (
    <div className="flex flex-col gap-5">
      {Array.from({ length: count }, (_, index) => (
        <div className="flex gap-3" key={index}>
          <Skeleton className="size-8 shrink-0" />
          <div className="flex min-w-0 flex-1 flex-col gap-2 pt-0.5">
            <Skeleton className="h-3.5 w-28" />
            <Skeleton className={index % 2 === 0 ? "h-3.5 w-3/4" : "h-3.5 w-1/2"} />
          </div>
        </div>
      ))}
    </div>
  );
}
