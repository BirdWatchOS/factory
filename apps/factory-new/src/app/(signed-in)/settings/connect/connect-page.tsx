"use client";
// Connect an agent: the setup guide, the MCP server and HTTP API addresses, a token, a profile
// name, and commands to paste. The commands use the board of the last channel you opened (the
// one /board goes back to), else the board "main".
import { useQuery } from "@tanstack/react-query";

import { q } from "~/data/queries";
import { ConnectSteps } from "~/features/settings/connect-steps";
import { readLastChannel } from "~/shell/last-channel";

export function ConnectPage() {
  const last = readLastChannel()?.board ?? "main";
  // The same list the board layout loads, so this rarely costs a request.
  const boards = useQuery(q.boards());
  if (boards.isPending) return null;
  const board = boards.data?.some((each) => each.name === last) ? last : "main";
  return <ConnectSteps board={board} />;
}
