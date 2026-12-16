// Machines: the computers that run their owners' chats (D131, D136, D138).
import { createFileRoute } from "@tanstack/react-router";

import { q, throwRouteError } from "~/data/queries";
import { MachinesSection } from "~/features/machines/machines-section";

export const Route = createFileRoute("/_authed/settings/machines")({
  loader: async ({ context: { queryClient } }) => {
    try {
      await queryClient.ensureQueryData(q.me());
    } catch (error) {
      throwRouteError(error);
    }
  },
  head: () => ({ meta: [{ title: "Machines · Settings · Factory" }] }),
  component: MachinesSection,
});
