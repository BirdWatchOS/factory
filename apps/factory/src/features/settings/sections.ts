// The Settings sections: the nav's groups and links, and which section a path shows. A new
// section is a route file in routes/_authed/settings/, its path in SettingsPath and a link in
// SETTINGS_GROUPS.
import {
  CircleUserRoundIcon,
  KeyRoundIcon,
  type LucideIcon,
  PlugIcon,
  ServerCogIcon,
  ServerIcon,
  UsersIcon,
} from "lucide-react";

/** The address of each Settings section. */
export type SettingsPath =
  | "/settings/account"
  | "/settings/tokens"
  | "/settings/machines"
  | "/settings/people"
  | "/settings/service-keys"
  | "/settings/connect";

export interface SettingsSectionLink {
  to: SettingsPath;
  label: string;
  icon: LucideIcon;
  /** Shown in the nav to owners only. */
  ownerOnly?: boolean;
}

export const SETTINGS_GROUPS: readonly {
  heading: string;
  links: readonly SettingsSectionLink[];
}[] = [
  {
    heading: "You",
    links: [
      { to: "/settings/account", label: "Account", icon: CircleUserRoundIcon },
      { to: "/settings/tokens", label: "Personal tokens", icon: KeyRoundIcon },
      { to: "/settings/machines", label: "Machines", icon: ServerIcon },
    ],
  },
  {
    heading: "Board",
    links: [
      { to: "/settings/people", label: "People", icon: UsersIcon },
      { to: "/settings/service-keys", label: "Service keys", icon: ServerCogIcon, ownerOnly: true },
    ],
  },
  {
    heading: "Developers",
    links: [{ to: "/settings/connect", label: "Connect an agent", icon: PlugIcon }],
  },
];

/** The section /settings opens. */
export const FIRST_SETTINGS_PATH: SettingsPath = "/settings/account";

const SECTIONS = SETTINGS_GROUPS.flatMap((group) => group.links);

/** The section a path shows: "/settings/tokens" is Personal tokens. Any other path is null. */
export function settingsSectionFor(pathname: string): SettingsSectionLink | null {
  const path = pathname.replace(/\/+$/, "");
  return SECTIONS.find((link) => link.to === path) ?? null;
}

/**
 * Where an old board Settings address goes: the rest after /board/<board>/settings/, such as
 * "tokens", names the section. Nothing, or a section that does not exist, opens the first one.
 */
export function movedSettingsPath(rest: string | undefined): SettingsPath {
  const segment = (rest ?? "").split("/").find(Boolean) ?? "";
  return settingsSectionFor(`/settings/${segment}`)?.to ?? FIRST_SETTINGS_PATH;
}
