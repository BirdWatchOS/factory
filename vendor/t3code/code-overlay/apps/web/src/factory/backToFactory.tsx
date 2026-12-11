// Ways back to Factory from this app.
//
// This app runs inside Factory at /code, but upstream's screens only lead to other places in this
// app. These links lead to Factory: its home, and its Servers page, where a server is added,
// started and stopped. Each one is a plain link, not the router's, because Factory is outside this
// app: the browser loads Factory's page.

import { FactoryIcon } from "lucide-react";

import { Button, type ButtonSize, type ButtonVariant } from "../components/ui/button";
import { SharedTooltipTrigger } from "../components/ui/shared-tooltip";
import { SidebarMenuButton, SidebarMenuItem } from "../components/ui/sidebar";
import { FACTORY_HOME_URL, FACTORY_SERVERS_URL } from "./openNote";

// For the row of icons at the foot of the sidebar, first in the row. It has the look of
// upstream's icons there (SidebarUtilityItem in components/sidebar/SidebarChrome.tsx), and the
// setting that hides some of them does not hide it.
export function BackToFactoryItem() {
  return (
    <SidebarMenuItem className="shrink-0">
      <SharedTooltipTrigger
        render={
          <SidebarMenuButton
            aria-label="Back to Factory"
            size="icon"
            render={<a href={FACTORY_HOME_URL} />}
          >
            <FactoryIcon />
          </SidebarMenuButton>
        }
        label="Back to Factory"
      />
    </SidebarMenuItem>
  );
}

// For upstream's "Something went wrong." page, next to its Reload app button. That page has no
// sidebar.
export function BackToFactoryButton() {
  return (
    <Button size="sm" variant="outline" render={<a href={FACTORY_HOME_URL} />}>
      Back to Factory
    </Button>
  );
}

// For a server this app cannot reach, or one this browser has not connected to yet. Reconnect
// cannot start a stopped server. Factory's Servers page starts it, and its Open Code button
// connects this browser to it. Small by default, like the other buttons on the banner above the
// message box.
export function OpenServersButton({
  size = "xs",
  variant = "ghost",
}: {
  size?: ButtonSize;
  variant?: ButtonVariant;
}) {
  return (
    <Button
      size={size}
      variant={variant}
      title="Start or add a server on Factory's Servers page."
      render={<a href={FACTORY_SERVERS_URL} />}
    >
      Open Servers in Factory
    </Button>
  );
}
