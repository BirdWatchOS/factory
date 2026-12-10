// The settings sections, as a column of links on the left of the Settings popup. Below md it is
// an icon rail. Moving between sections replaces the history entry, so Back closes Settings.
// After t3code@cba2f06 apps/web/src/components/settings/SettingsSidebarNav.tsx (groups, rows,
// icon rail, replace on navigate), without search.
import { SharedTooltipTrigger } from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/shared-tooltip";
import {
  SidebarMenu,
  SidebarMenuItem,
  SidebarMenuButton,
} from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/sidebar";
import { Link, useLocation } from "@tanstack/react-router";
import {
  CircleUserRoundIcon,
  CloudIcon,
  KeyRoundIcon,
  type LucideIcon,
  PlugIcon,
  ServerCogIcon,
  ServerIcon,
  UsersIcon,
} from "lucide-react";

export interface SettingsSectionLink {
  segment: string;
  to:
    | "/board/$board/settings/account"
    | "/board/$board/settings/tokens"
    | "/board/$board/settings/people"
    | "/board/$board/settings/service-keys"
    | "/board/$board/settings/servers"
    | "/board/$board/settings/cloud-accounts"
    | "/board/$board/settings/connect";
  label: string;
  icon: LucideIcon;
  ownerOnly?: boolean;
}

export const SETTINGS_GROUPS: readonly {
  heading: string;
  links: readonly SettingsSectionLink[];
}[] = [
  {
    heading: "You",
    links: [
      {
        segment: "account",
        to: "/board/$board/settings/account",
        label: "Account",
        icon: CircleUserRoundIcon,
      },
      {
        segment: "tokens",
        to: "/board/$board/settings/tokens",
        label: "Personal tokens",
        icon: KeyRoundIcon,
      },
    ],
  },
  {
    heading: "Board",
    links: [
      { segment: "people", to: "/board/$board/settings/people", label: "People", icon: UsersIcon },
      {
        segment: "service-keys",
        to: "/board/$board/settings/service-keys",
        label: "Service keys",
        icon: ServerCogIcon,
        ownerOnly: true,
      },
    ],
  },
  {
    heading: "Code",
    links: [
      {
        segment: "servers",
        to: "/board/$board/settings/servers",
        label: "Servers",
        icon: ServerIcon,
      },
      {
        segment: "cloud-accounts",
        to: "/board/$board/settings/cloud-accounts",
        label: "Cloud accounts",
        icon: CloudIcon,
        ownerOnly: true,
      },
    ],
  },
  {
    heading: "Developers",
    links: [
      {
        segment: "connect",
        to: "/board/$board/settings/connect",
        label: "Connect an agent",
        icon: PlugIcon,
      },
    ],
  },
];

/** The section a settings path shows, for the page title. */
export function settingsSectionFor(pathname: string): SettingsSectionLink | null {
  const segment = pathname.replace(/\/+$/, "").split("/").at(-1);
  for (const group of SETTINGS_GROUPS) {
    const link = group.links.find((candidate) => candidate.segment === segment);
    if (link) return link;
  }
  return null;
}

export function SettingsNav({ board, owner }: { board: string; owner: boolean }) {
  const pathname = useLocation({ select: (location) => location.pathname });
  const activeSection = settingsSectionFor(pathname);
  return (
    <nav
      aria-label="Settings sections"
      className="flex w-46 shrink-0 flex-col overflow-y-auto border-e bg-sidebar p-2 text-sidebar-foreground max-md:w-14"
    >
      <div className="flex flex-col gap-4">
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
                    <SidebarMenuItem key={link.segment}>
                      <SharedTooltipTrigger
                        className="md:hidden"
                        label={link.label}
                        render={
                          <SidebarMenuButton
                            aria-current={active ? "page" : undefined}
                            className="max-md:justify-center"
                            isActive={active}
                            render={
                              <Link
                                activeOptions={{ exact: true }}
                                params={{ board }}
                                replace
                                to={link.to}
                              />
                            }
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
  );
}
