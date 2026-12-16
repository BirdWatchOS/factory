// Connect an agent: the setup guide, the MCP server and HTTP API addresses, a token, a profile
// name, and commands to paste. The commands use the board of the last channel you opened (the
// one /board goes back to), else the board "main".
import { createFileRoute } from "@tanstack/react-router";

import { q } from "~/data/queries";
import { ConnectSteps } from "~/features/settings/connect-steps";
import { readLastChannel } from "~/shell/last-channel";

export const Route = createFileRoute("/_authed/settings/connect")({
  loader: async ({ context: { queryClient } }) => {
    const last = readLastChannel()?.board;
    if (!last || last === "main") return { board: "main" };
    // The same list the board layout loads, so this rarely costs a request.
    const boards = await queryClient.ensureQueryData(q.boards()).catch(() => []);
    return { board: boards.some((each) => each.name === last) ? last : "main" };
  },
  head: () => ({ meta: [{ title: "Connect an agent · Settings · Factory" }] }),
  component: ConnectPage,
});

function ConnectPage() {
  const { board } = Route.useLoaderData();
  return <ConnectSteps board={board} />;
}
