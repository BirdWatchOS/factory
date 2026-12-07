import { createFileRoute, Outlet, redirect } from "@tanstack/react-router";

// Every page under here needs a signed-in person.
export const Route = createFileRoute("/_authed")({
  beforeLoad: ({ context, location }) => {
    if (!context.isAuthenticated) {
      throw redirect({ to: "/sign-in", search: { redirect: location.href } });
    }
  },
  component: Outlet,
});
