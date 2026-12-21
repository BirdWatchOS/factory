// The board's sidebar: the board switcher, search, the main pages, the channel tree, your
// direct messages and the footer. Drag the rail to resize it (past a quarter below its minimum, it closes); double-click
// the rail to reset the width. The browser reads the width and open state from cookies to
// show the sidebar as you left it.
// After t3code@cba2f06 apps/web/src/components/AppSidebarLayout.tsx (resizable offcanvas
// sidebar, rail, widths) and apps/web/src/components/Sidebar.tsx (its sections).
import {
  Sidebar,
  SidebarContent,
  SidebarRail,
} from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/sidebar";
import {
  resolveInitialThreadSidebarWidth,
  THREAD_MAIN_CONTENT_MIN_WIDTH,
} from "@birdwatch/factory-ui/src/vendor/t3code/components/threadSidebarWidth";

import { DirectSidebarSection } from "~/features/direct/direct-sidebar-section";
import { setUiCookie, UI_COOKIES } from "~/lib/session";

import { BrandRow } from "./brand-row";
import { ChannelTree } from "./channel-tree";
import { NavItems } from "./nav-items";
import { SearchRow } from "./search-row";
import { BoardSidebarFooter } from "./sidebar-footer";

export function BoardSidebar({ minWidth, maxWidth }: { minWidth: number; maxWidth: number }) {
  return (
    <Sidebar
      aria-label="Board"
      collapsible="offcanvas"
      data-app-sidebar=""
      resizable={{
        collapseOnResize: true,
        minWidth,
        maxWidth,
        // Never squeeze the page below its minimum while widening.
        shouldAcceptWidth: ({ currentWidth, nextWidth, wrapper }) =>
          nextWidth <= currentWidth ||
          wrapper.clientWidth - nextWidth >= THREAD_MAIN_CONTENT_MIN_WIDTH,
        onResize: (width) => setUiCookie(UI_COOKIES.sidebarWidth, width),
      }}
      role="navigation"
      side="left"
    >
      <BrandRow />
      <SidebarContent fixedHeader={<SearchRow />}>
        <NavItems />
        <ChannelTree />
        <DirectSidebarSection />
      </SidebarContent>
      <BoardSidebarFooter />
      <SidebarRail
        onDoubleClick={() =>
          setUiCookie(UI_COOKIES.sidebarWidth, resolveInitialThreadSidebarWidth(null))
        }
      />
    </Sidebar>
  );
}
