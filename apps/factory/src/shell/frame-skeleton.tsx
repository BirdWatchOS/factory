// The board's frame while the signed-in pages load in the browser (D141): the sidebar and the top
// bar as grey shapes in their final places, in the static HTML, so a cold load never shows a blank
// page. It renders on the server with no data. FRAME_SCRIPT, which the root layout runs before the
// first paint, marks the html element on board pages only and sizes the sidebar from the
// remembered layout (lib/ui-cookies.ts); every other signed-in page keeps a plain background.
import { Skeleton } from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/skeleton";

import { UI_COOKIES } from "~/lib/ui-cookies";

/** The sidebar's narrowest width, and the room the page keeps beside it (threadSidebarWidth.ts). */
const MIN_WIDTH = 13 * 16;
const MAIN_MIN_WIDTH = 40 * 16;

const cookie = (name: string) => `(document.cookie.match(/(?:^|;\\s*)${name}=([^;]*)/)||[])[1]`;

// Kept tiny and dependency free, like the theme script (lib/theme-script.ts).
export const FRAME_SCRIPT = `(function(){if(!/^\\/board\\//.test(location.pathname))return;var d=document.documentElement,o=${cookie(UI_COOKIES.sidebarOpen)},w=Number(${cookie(UI_COOKIES.sidebarWidth)});d.dataset.frame=o==="0"||o==="false"?"closed":"open";if(w>0&&w<1e4)d.style.setProperty("--frame-sidebar-width",Math.max(${MIN_WIDTH},Math.min(Math.round(w),innerWidth-${MAIN_MIN_WIDTH}))+"px")})();`;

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
      <div className="hidden min-w-0 flex-1 flex-col [html[data-frame]_&]:flex">
        <div className="flex h-(--workspace-topbar-height) shrink-0 items-center gap-3 ps-(--workspace-gutter-start) pe-(--workspace-gutter-end)">
          <Skeleton className="h-4 w-40" />
          <Skeleton className="ms-auto size-7" />
          <Skeleton className="size-7" />
        </div>
      </div>
    </div>
  );
}
