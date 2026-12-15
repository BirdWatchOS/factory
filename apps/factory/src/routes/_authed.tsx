import { createFileRoute, Outlet, redirect } from "@tanstack/react-router";

import { LiveUpdatesProvider } from "~/data/live-updates";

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
  return (
    <LiveUpdatesProvider>
      <Outlet />
    </LiveUpdatesProvider>
  );
}
