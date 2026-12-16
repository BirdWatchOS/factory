"use client";
// /chat: chat with Claude Code. Each chat runs in a sandbox of its own or on the person's
// machine. This layout loads the signed-in person and their chats, then renders the chat frame
// (features/harness-chat) around the new chat page or one chat.
import { usePrefetchQuery, useSuspenseQuery } from "@tanstack/react-query";
import type { ReactNode } from "react";

import { NoProfile } from "~/components/no-profile";
import { harnessSessionQueries } from "~/data/harness-sessions";
import { LiveUpdates } from "~/data/live-updates";
import { q } from "~/data/queries";
import { ChatShell } from "~/features/harness-chat/chat-shell";

export function ChatLayout({ children }: { children: ReactNode }) {
  // Your chats load beside you, not after.
  usePrefetchQuery(harnessSessionQueries.list());
  const { data: me } = useSuspenseQuery(q.me());
  if (!me) return <NoProfile />;
  return (
    <>
      <LiveUpdates board={null} />
      <ChatShell>{children}</ChatShell>
    </>
  );
}
