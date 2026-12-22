// The Settings sections: the nav's groups and links, and which section a path shows. A new
// section is a page in app/(signed-in)/settings/<section>/, its name in SETTINGS_SECTIONS
// (paths.ts) and a link in SETTINGS_GROUPS.
import {
  BotIcon,
  CircleUserRoundIcon,
  KeyRoundIcon,
  type LucideIcon,
  PlugIcon,
  ServerCogIcon,
  ServerIcon,
  UsersIcon,
} from "lucide-react";

import { FIRST_SETTINGS_PATH, type SettingsPath } from "./paths";

export { FIRST_SETTINGS_PATH, type SettingsPath };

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
      { to: "/settings/agent-runs", label: "Agent runs", icon: BotIcon, ownerOnly: true },
    ],
  },
  {
    heading: "Developers",
    links: [{ to: "/settings/connect", label: "Connect an agent", icon: PlugIcon }],
  },
];

const SECTIONS = SETTINGS_GROUPS.flatMap((group) => group.links);

/** The section a path shows: "/settings/tokens" is Personal tokens. Any other path is null. */
export function settingsSectionFor(pathname: string): SettingsSectionLink | null {
  const path = pathname.replace(/\/+$/, "");
  return SECTIONS.find((link) => link.to === path) ?? null;
}
