// /chat: chat with Claude Code. Each chat runs in a sandbox of its own or on the person's
// machine. This layout loads the signed-in person and their chats, then renders the chat frame
// (features/harness-chat) around the new chat page or one chat.
import { useSuspenseQuery } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";

import { NoProfile } from "~/components/no-profile";
import { harnessSessionQueries } from "~/data/harness-sessions";
import { LiveUpdates } from "~/data/live-updates";
import { q, throwRouteError } from "~/data/queries";
import { ChatShell } from "~/features/harness-chat/chat-shell";

export const Route = createFileRoute("/_authed/chat")({
  loader: async ({ context: { queryClient } }) => {
    try {
      const me = await queryClient.ensureQueryData(q.me());
      if (me) await queryClient.ensureQueryData(harnessSessionQueries.list());
    } catch (error) {
      throwRouteError(error);
    }
  },
  head: () => ({ meta: [{ title: "Chat · Factory" }] }),
  component: ChatLayout,
});

function ChatLayout() {
  const { data: me } = useSuspenseQuery(q.me());
  if (!me) return <NoProfile />;
  return (
    <>
      <LiveUpdates board={null} />
      <ChatShell />
    </>
  );
}
