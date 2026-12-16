"use client";
// /board: back to the last channel you opened (when you can still see it), else the main board.
import { useQueryClient } from "@tanstack/react-query";
import { useEffect } from "react";

import { q } from "~/data/queries";
import { useNavigate } from "~/lib/router";
import { readLastChannel } from "~/shell/last-channel";

export default function BoardIndexPage() {
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  useEffect(() => {
    let cancelled = false;
    void (async () => {
      const last = readLastChannel();
      if (last) {
        // The same sidebar query the board layout loads next, so this costs no extra request.
        const sidebar = await queryClient.ensureQueryData(q.sidebar(last.board)).catch(() => null);
        if (cancelled) return;
        if (sidebar?.channels.some((channel) => channel.path === last.channel)) {
          void navigate({
            to: "/board/$board/c/$",
            params: { board: last.board, _splat: last.channel },
            replace: true,
          });
          return;
        }
      }
      void navigate({ to: "/board/$board", params: { board: "main" }, replace: true });
    })();
    return () => {
      cancelled = true;
    };
  }, [queryClient, navigate]);
  return null;
}
