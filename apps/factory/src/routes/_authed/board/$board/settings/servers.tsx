// Servers: your code servers, where T3 Code's server and your coding agents run (owners see
// everyone's). Open one in Code, start, stop, refresh, delete, or add one.
import { createFileRoute } from "@tanstack/react-router";

import { q, throwRouteError } from "~/data/queries";
import { settingsQ } from "~/features/settings/queries";
import { ServersSection } from "~/features/settings/servers-section";

export const Route = createFileRoute("/_authed/board/$board/settings/servers")({
  loader: async ({ context: { queryClient } }) => {
    try {
      await Promise.all([
        queryClient.ensureQueryData(q.me()),
        queryClient.ensureQueryData(settingsQ.codeServers()),
        queryClient.ensureQueryData(settingsQ.cloudAccounts()),
      ]);
    } catch (error) {
      throwRouteError(error);
    }
  },
  head: () => ({ meta: [{ title: "Servers · Settings · Factory" }] }),
  component: ServersPage,
});

function ServersPage() {
  const { board } = Route.useParams();
  return <ServersSection board={board} />;
}
