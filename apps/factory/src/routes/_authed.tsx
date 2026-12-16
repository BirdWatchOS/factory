import { createFileRoute, Outlet, redirect } from "@tanstack/react-router";

import { LiveUpdatesProvider } from "~/data/live-updates";
import { useRememberSettingsReturn } from "~/features/settings/return-path";

// Every page under here needs a signed-in person, and keeps its data live (data/live-updates.tsx).
export const Route = createFileRoute("/_authed")({
  beforeLoad: ({ context, location }) => {
    if (!context.isAuthenticated) {
      throw redirect({ to: "/sign-in", search: { redirect: location.href } });
    }
  },
  component: AuthedLayout,
});

function AuthedLayout() {
  // Settings' Back link returns to the last page outside Settings.
  useRememberSettingsReturn();
  return (
    <LiveUpdatesProvider>
      <Outlet />
    </LiveUpdatesProvider>
  );
}
