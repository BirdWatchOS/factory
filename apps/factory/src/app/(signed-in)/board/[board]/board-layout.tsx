"use client";
// The board layout: loads the signed-in person, the sidebar and the board list, then renders
// the app shell (shell/app-shell.tsx) around the board's pages. ?task= or ?thread= opens a
// panel on any board page; ?message= highlights a reply. ?thread= also accepts tasks. Avatars on
// board pages take a person's initial from the board's display names (components/avatar.tsx).
import { usePrefetchQuery, useSuspenseQuery } from "@tanstack/react-query";
import type { ReactNode } from "react";

import { AvatarNamesContext } from "~/components/avatar";
import { NoProfile } from "~/components/no-profile";
import { LiveUpdates } from "~/data/live-updates";
import { q } from "~/data/queries";
import { useActorNames } from "~/features/chat/queries";
import { useBoardParams } from "~/lib/router";
import { AppShell } from "~/shell/app-shell";

export function BoardLayout({ children }: { children: ReactNode }) {
  const board = useBoardParams().board ?? "";
  // The sidebar, the board list and the board's people (for avatars) load beside you, not after.
  usePrefetchQuery(q.sidebar(board));
  usePrefetchQuery(q.boards());
  usePrefetchQuery(q.mentionables(board));
  const { data: me } = useSuspenseQuery(q.me());
  const names = useActorNames();
  if (!me) return <NoProfile />;
  return (
    <AvatarNamesContext value={names}>
      <LiveUpdates board={board} person={me.handle} />
      <AppShell board={board} me={me}>
        {children}
      </AppShell>
    </AvatarNamesContext>
  );
}
