// Keeps the factory_sidebar_open cookie in step with the sidebar, so the browser restores
// the open or closed state on the next load.
import { useSidebar } from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/sidebar";
import { useEffect } from "react";

import { setUiCookie, UI_COOKIES, useUi } from "~/lib/session";

export function SidebarCookieSync() {
  const { open } = useSidebar();
  const { sidebarOpen } = useUi();
  useEffect(() => {
    if (open !== sidebarOpen) setUiCookie(UI_COOKIES.sidebarOpen, open);
  }, [open, sidebarOpen]);
  return null;
}
