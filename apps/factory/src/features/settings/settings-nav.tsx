// The settings sections, as a column of links on the left of the Settings popup. Below md it is
// an icon rail. Moving between sections replaces the history entry, so Back closes Settings.
// After t3code@cba2f06 apps/web/src/components/settings/SettingsSidebarNav.tsx (groups, rows,
// icon rail, replace on navigate), without search.
import { cn } from "@birdwatch/factory-ui/src/lib/utils";
import { SharedTooltipTrigger } from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/shared-tooltip";
import { Link } from "@tanstack/react-router";
import {
  CircleUserRoundIcon,
  KeyRoundIcon,
  type LucideIcon,
  PlugIcon,
  ServerCogIcon,
  UsersIcon,
} from "lucide-react";

export interface SettingsSectionLink {
  segment: string;
  to:
    | "/board/$board/settings/account"
    | "/board/$board/settings/tokens"
    | "/board/$board/settings/people"
    | "/board/$board/settings/service-keys"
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
    heading: "Account",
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

const ROW =
  "flex h-8 w-full min-w-0 items-center gap-2 rounded-[var(--control-radius)] px-2 font-medium text-sidebar-muted-foreground text-sm outline-hidden ring-ring transition-colors hover:bg-sidebar-row-hover hover:text-sidebar-foreground focus-visible:ring-2 focus-visible:ring-inset active:bg-sidebar-row-active aria-[current=page]:bg-sidebar-row-selected aria-[current=page]:text-sidebar-foreground light:aria-[current=page]:ring-1 light:aria-[current=page]:ring-sidebar-border/70 light:aria-[current=page]:ring-inset max-md:justify-center max-md:px-0 pointer-coarse:h-10 [&>svg]:size-4 [&>svg]:shrink-0 [&>svg]:text-(--sidebar-icon-color) hover:[&>svg]:text-sidebar-foreground aria-[current=page]:[&>svg]:text-sidebar-foreground";

export function SettingsNav({ board, owner }: { board: string; owner: boolean }) {
  return (
    <nav
      aria-label="Settings sections"
      className="flex w-60 shrink-0 flex-col overflow-y-auto border-e bg-sidebar p-2 text-sidebar-foreground max-lg:w-52 max-md:w-14"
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
                className="px-2 font-medium text-sidebar-muted-foreground text-xs max-md:sr-only"
                id={headingId}
              >
                {group.heading}
              </h3>
              <ul aria-labelledby={headingId} className="flex flex-col gap-0.5">
                {links.map((link) => {
                  const Icon = link.icon;
                  return (
                    <li key={link.segment}>
                      <SharedTooltipTrigger
                        className="md:hidden"
                        label={link.label}
                        render={
                          <Link
                            activeOptions={{ exact: true }}
                            className={cn(ROW)}
                            params={{ board }}
                            replace
                            to={link.to}
                          />
                        }
                        side="right"
                      >
                        <Icon aria-hidden="true" />
                        <span className="truncate max-md:sr-only">{link.label}</span>
                      </SharedTooltipTrigger>
                    </li>
                  );
                })}
              </ul>
            </div>
          );
        })}
      </div>
    </nav>
  );
}
