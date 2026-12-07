// /board: back to the last channel you opened (when you can still see it), else the main board.
import { createFileRoute, redirect } from "@tanstack/react-router";

import { q } from "~/data/queries";
import { readLastChannel } from "~/shell/last-channel";

export const Route = createFileRoute("/_authed/board/")({
  beforeLoad: async ({ context: { queryClient } }) => {
    const last = readLastChannel();
    if (last) {
      // The same sidebar query the board layout loads next, so this costs no extra request.
      const sidebar = await queryClient.ensureQueryData(q.sidebar(last.board)).catch(() => null);
      if (sidebar?.channels.some((channel) => channel.path === last.channel)) {
        throw redirect({
          to: "/board/$board/c/$",
          params: { board: last.board, _splat: last.channel },
          replace: true,
        });
      }
    }
    throw redirect({ to: "/board/$board", params: { board: "main" }, replace: true });
  },
});
