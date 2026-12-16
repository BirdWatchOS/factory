// Which Settings section the page is on. The address changes once the next page has loaded,
// while the pending navigation (lib/router.tsx) names it as soon as the click happens, so the top
// bar follows the page on screen and only the nav's highlight moves at once.
// After t3code@cba2f06 apps/web/src/components/settings/useRenderedSettingsPathname.ts and its
// callers in apps/web/src/routes/_chat.settings.tsx.
import { usePathname } from "next/navigation";

import { usePendingPath } from "~/lib/router";

import { type SettingsSectionLink, settingsSectionFor } from "./sections";

/** The section on screen: the top bar's title. */
export function useShownSettingsSection(): SettingsSectionLink | null {
  return settingsSectionFor(usePathname());
}

/**
 * The section the nav highlights: the one being opened, so a click shows at once. While Settings
 * is being left for another page, the section still on screen.
 */
export function useActiveSettingsSection(): SettingsSectionLink | null {
  const pending = usePendingPath();
  const shown = useShownSettingsSection();
  return (pending === null ? null : settingsSectionFor(pending)) ?? shown;
}
