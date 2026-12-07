import { createFileRoute, redirect } from "@tanstack/react-router";

// /board/<board>/settings opens the first section.
export const Route = createFileRoute("/_authed/board/$board/settings/")({
  beforeLoad: ({ params }) => {
    throw redirect({ to: "/board/$board/settings/account", params, replace: true });
  },
});
