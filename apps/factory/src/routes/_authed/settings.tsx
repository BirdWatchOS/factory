// Settings, a page of its own at /settings/<section>, for the whole app rather than one board:
// the section nav on the left (features/settings/settings-nav.tsx, with Back to the page
// Settings was opened from), and the top bar with the breadcrumb over the chosen section.
// After t3code@cba2f06 apps/web/src/routes/_chat.settings.tsx (the section nav beside the
// content, a breadcrumb over it) and apps/web/src/components/settings/settingsLayout.tsx (the
// readable width).
import { useSuspenseQuery } from "@tanstack/react-query";
import { createFileRoute, Outlet } from "@tanstack/react-router";

import { NoProfile } from "~/components/no-profile";
import { Page, type PageCrumb } from "~/components/page";
import { LiveUpdates } from "~/data/live-updates";
import { q, throwRouteError } from "~/data/queries";
import { SettingsNav } from "~/features/settings/settings-nav";
import { useShownSettingsSection } from "~/features/settings/use-settings-section";
import { NavigationProgress } from "~/shell/navigation-progress";

export const Route = createFileRoute("/_authed/settings")({
  loader: async ({ context: { queryClient } }) => {
    try {
      await queryClient.ensureQueryData(q.me());
    } catch (error) {
      throwRouteError(error);
    }
  },
  head: () => ({ meta: [{ title: "Settings · Factory" }] }),
  component: SettingsLayout,
});

function SettingsLayout() {
  const { data: me } = useSuspenseQuery(q.me());
  if (!me) return <NoProfile />;
  return (
    <>
      {/* People, invitations and tokens stay live through the people channel. */}
      <LiveUpdates board={null} />
      <div className="flex h-dvh min-h-0">
        <SettingsNav owner={me.role === "owner"} />
        <main className="flex min-h-0 min-w-0 flex-1 flex-col outline-none" id="main" tabIndex={-1}>
          <NavigationProgress />
          <SettingsPage />
        </main>
      </div>
    </>
  );
}

/** The top bar reads "Settings / Account"; phones show the section alone. */
function SettingsPage() {
  const section = useShownSettingsSection();
  const crumbs: PageCrumb[] = [{ key: "settings", label: "Settings" }];
  if (section) crumbs.push({ key: section.to, label: section.label });
  return (
    <Page crumbs={crumbs} width="readable">
      <Outlet />
    </Page>
  );
}
