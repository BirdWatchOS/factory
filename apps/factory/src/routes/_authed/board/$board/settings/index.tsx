import { createFileRoute, redirect } from "@tanstack/react-router";

import { FIRST_SETTINGS_PATH } from "~/features/settings/sections";

// The old address /board/<board>/settings: Settings is now one page for the whole app.
export const Route = createFileRoute("/_authed/board/$board/settings/")({
  beforeLoad: () => {
    throw redirect({ to: FIRST_SETTINGS_PATH, replace: true });
  },
});
