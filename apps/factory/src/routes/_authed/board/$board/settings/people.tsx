// People: everyone with access, invitations, roles and disabling (the controls are for owners).
import { createFileRoute } from "@tanstack/react-router";

import { q, throwRouteError } from "~/data/queries";
import { PeopleSection } from "~/features/settings/people-section";
import { settingsQ } from "~/features/settings/queries";

export const Route = createFileRoute("/_authed/board/$board/settings/people")({
  loader: async ({ context: { queryClient } }) => {
    try {
      const me = await queryClient.ensureQueryData(q.me());
      await Promise.all([
        queryClient.ensureQueryData(settingsQ.people()),
        queryClient.ensureQueryData(q.actors()),
        me?.role === "owner" ? queryClient.ensureQueryData(settingsQ.invites()) : null,
      ]);
    } catch (error) {
      throwRouteError(error);
    }
  },
  head: () => ({ meta: [{ title: "People · Settings · Factory" }] }),
  component: PeopleSection,
});
