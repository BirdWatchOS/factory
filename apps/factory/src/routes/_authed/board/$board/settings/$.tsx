import { createFileRoute, redirect } from "@tanstack/react-router";

import { movedSettingsPath } from "~/features/settings/sections";

// The old addresses /board/<board>/settings/<section>, kept for bookmarks and old links: Settings
// is now one page for the whole app, at /settings/<section>.
export const Route = createFileRoute("/_authed/board/$board/settings/$")({
  beforeLoad: ({ params }) => {
    throw redirect({ to: movedSettingsPath(params._splat), replace: true });
  },
});
