// The Settings page's left column: a Back link to the page Settings was opened from, then the
// sections in groups. Below md it is an icon rail, with each name in a tooltip.
// After t3code@cba2f06 apps/web/src/components/settings/SettingsSidebarNav.tsx (groups, rows,
// icon rail), without search.
import { SharedTooltipTrigger } from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/shared-tooltip";
import {
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarProvider,
} from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/sidebar";
import { Link } from "@tanstack/react-router";
import { ArrowLeftIcon } from "lucide-react";

import { settingsBackLabel, useSettingsReturnPath } from "./return-path";
import { SETTINGS_GROUPS } from "./sections";
import { useActiveSettingsSection } from "./use-settings-section";

export function SettingsNav({ owner }: { owner: boolean }) {
  const activeSection = useActiveSettingsSection();
  return (
    // The rows read the sidebar's context. The provider wraps only this column, so the page's top
    // bar keeps no room for a sidebar toggle. One nav landmark holds Back and the sections, so
    // moving between landmarks reaches both.
    <SidebarProvider className="min-h-0 w-auto shrink-0">
      <nav
        aria-label="Settings"
        className="flex w-46 flex-col border-e bg-sidebar surface-grain text-sidebar-foreground max-md:w-14"
      >
        <div className="flex h-[var(--workspace-topbar-height)] shrink-0 items-center p-2">
          <BackLink />
        </div>
        <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto p-2 pt-1">
          {SETTINGS_GROUPS.map((group) => {
            const links = group.links.filter((link) => owner || !link.ownerOnly);
            if (links.length === 0) return null;
            const headingId = `settings-nav-${group.heading.toLowerCase()}`;
            return (
              <div
                className="flex flex-col gap-1 max-md:border-sidebar-border max-md:border-t max-md:pt-4 max-md:first:border-t-0 max-md:first:pt-0"
                key={group.heading}
              >
                <h3
                  className="px-2 text-xs font-medium text-sidebar-muted-foreground/80 max-md:sr-only"
                  id={headingId}
                >
                  {group.heading}
                </h3>
                <SidebarMenu aria-labelledby={headingId}>
                  {links.map((link) => {
                    const Icon = link.icon;
                    const active = activeSection?.to === link.to;
                    return (
                      <SidebarMenuItem key={link.to}>
                        <SharedTooltipTrigger
                          className="md:hidden"
                          label={link.label}
                          render={
                            <SidebarMenuButton
                              aria-current={active ? "page" : undefined}
                              className="max-md:justify-center"
                              isActive={active}
                              render={<Link activeOptions={{ exact: true }} to={link.to} />}
                            />
                          }
                          side="right"
                        >
                          <Icon aria-hidden="true" />
                          <span className="truncate max-md:sr-only">{link.label}</span>
                        </SharedTooltipTrigger>
                      </SidebarMenuItem>
                    );
                  })}
                </SidebarMenu>
              </div>
            );
          })}
        </div>
      </nav>
    </SidebarProvider>
  );
}

/** Back to the board or the chat page Settings was opened from. */
function BackLink() {
  const path = useSettingsReturnPath();
  const label = settingsBackLabel(path);
  // href (the remembered page, with its search) wins over to, which Link's types require.
  return (
    <SharedTooltipTrigger
      className="md:hidden"
      label={label}
      render={
        <SidebarMenuButton
          className="max-md:justify-center"
          render={<Link href={path} to="/board" />}
        />
      }
      side="right"
    >
      <ArrowLeftIcon aria-hidden="true" />
      <span className="truncate max-md:sr-only">{label}</span>
    </SharedTooltipTrigger>
  );
}
