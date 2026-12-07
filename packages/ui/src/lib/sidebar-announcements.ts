// Tells screen reader users when the sidebar is shown or hidden. Stands in for T3 Code's
// apps/web/src/lib/accessibilityAnnouncements.ts, which keeps its own pair of live regions and
// reads its text from their message catalog. Ours goes through the copied announce()
// (vendor/t3code/lib/announce.ts), which already alternates two polite live regions and waits
// for focus to settle: hiding the sidebar moves focus to its trigger, which would cut speech off.
// After t3code@cba2f06 apps/web/src/lib/accessibilityAnnouncements.ts
import { announce } from "../vendor/t3code/lib/announce";
import { msg } from "./i18n";

const SOURCE = "sidebar-visibility";

/** Announces the sidebar's new state. A quick second toggle replaces a message still waiting. */
export function announceSidebarVisibility(open: boolean): void {
  announce(open ? msg("Sidebar shown") : msg("Sidebar hidden"), SOURCE);
}
