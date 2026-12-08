// The sidebar's footer: Settings, the theme button (System, Light, Dark in turn) and your
// account menu.
// After t3code@cba2f06 apps/web/src/components/Sidebar.tsx (footer icon buttons).
import { SharedTooltipTrigger } from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/shared-tooltip";
import {
  SidebarFooter,
  SidebarMenuButton,
} from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/sidebar";
import { Link } from "@tanstack/react-router";
import { SettingsIcon } from "lucide-react";

import { useAppearance } from "~/lib/theme";

import { useShell } from "../shell-context";
import { nextTheme, THEME_CHOICES, themeLabel } from "../theme-choice";
import { usePendingRoute } from "./nav-items";
import { UserMenu } from "./user-menu";

export function BoardSidebarFooter() {
  const { board, section } = useShell();
  const pendingRoute = usePendingRoute();
  const { theme, setTheme } = useAppearance();
  const choice = THEME_CHOICES.find((each) => each.value === theme) ?? THEME_CHOICES[0];
  const following = nextTheme(theme);
  return (
    <SidebarFooter>
      <div className="flex items-center gap-1">
        <SharedTooltipTrigger label="Settings" render={<span className="flex" />} side="top">
          <SidebarMenuButton
            aria-label="Settings"
            isActive={pendingRoute("/board/$board/settings", board, true) ?? section === "settings"}
            render={<Link params={{ board }} to="/board/$board/settings" />}
            size="icon"
          >
            <SettingsIcon aria-hidden className="size-4" />
          </SidebarMenuButton>
        </SharedTooltipTrigger>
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
        <div className="flex-1" />
        <UserMenu />
      </div>
    </SidebarFooter>
  );
}
