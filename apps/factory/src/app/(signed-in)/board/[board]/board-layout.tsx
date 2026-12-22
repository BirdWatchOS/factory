"use client";
// The board layout: loads the signed-in person, the sidebar and the board list, then renders
// the app shell (shell/app-shell.tsx) around the board's pages. ?task= or ?thread= opens a
// panel on any board page; ?message= highlights a reply. ?thread= also accepts tasks.
import { usePrefetchQuery, useSuspenseQuery } from "@tanstack/react-query";
import type { ReactNode } from "react";

import { NoProfile } from "~/components/no-profile";
import { LiveUpdates } from "~/data/live-updates";
import { q } from "~/data/queries";
import { useBoardParams } from "~/lib/router";
import { AppShell } from "~/shell/app-shell";

export function BoardLayout({ children }: { children: ReactNode }) {
  const board = useBoardParams().board ?? "";
  // The sidebar and the board list load beside you, not after.
  usePrefetchQuery(q.sidebar(board));
  usePrefetchQuery(q.boards());
  const { data: me } = useSuspenseQuery(q.me());
  if (!me) return <NoProfile />;
  return (
    <>
      <LiveUpdates board={board} person={me.handle} />
      <AppShell board={board} me={me}>
        {children}
      </AppShell>
    </>
  );
}
