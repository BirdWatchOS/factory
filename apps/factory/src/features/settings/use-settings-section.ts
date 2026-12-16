// Which Settings section the page is on. useLocation moves to the next address as soon as a
// navigation starts, while the old page stays on screen until the next one has loaded, so the
// top bar follows the page on screen and only the nav's highlight moves at once.
// After t3code@cba2f06 apps/web/src/components/settings/useRenderedSettingsPathname.ts and its
// callers in apps/web/src/routes/_chat.settings.tsx.
import { useLocation, useMatches } from "@tanstack/react-router";

import { type SettingsSectionLink, settingsSectionFor } from "./sections";

/** The section on screen: the top bar's title. */
export function useShownSettingsSection(): SettingsSectionLink | null {
  const pathname = useMatches({ select: (matches) => matches.at(-1)?.pathname ?? "" });
  return settingsSectionFor(pathname);
}

/**
 * The section the nav highlights: the one being opened, so a click shows at once. While Settings
 * is being left for another page, the section still on screen.
 */
export function useActiveSettingsSection(): SettingsSectionLink | null {
  const pathname = useLocation({ select: (location) => location.pathname });
  const shown = useShownSettingsSection();
  return settingsSectionFor(pathname) ?? shown;
}
