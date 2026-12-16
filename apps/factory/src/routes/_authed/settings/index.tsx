import { createFileRoute, redirect } from "@tanstack/react-router";

import { FIRST_SETTINGS_PATH } from "~/features/settings/sections";

// /settings opens the first section.
export const Route = createFileRoute("/_authed/settings/")({
  beforeLoad: () => {
    throw redirect({ to: FIRST_SETTINGS_PATH, replace: true });
  },
});
