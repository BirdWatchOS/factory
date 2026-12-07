// Connect an agent: the setup guide, the MCP server and HTTP API addresses, a token, a profile
// name, and commands to paste.
import { createFileRoute } from "@tanstack/react-router";

import { ConnectSteps } from "~/features/settings/connect-steps";

export const Route = createFileRoute("/_authed/board/$board/settings/connect")({
  head: () => ({ meta: [{ title: "Connect an agent · Settings · Factory" }] }),
  component: ConnectPage,
});

function ConnectPage() {
  const { board } = Route.useParams();
  return <ConnectSteps board={board} />;
}
