// /chat: chat with Claude Code. Each chat runs in a sandbox of its own. This layout loads the
// signed-in person and their chats, then renders the chat frame (features/harness-chat) around
// the new chat page or one chat.
import { Button } from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/button";
import { useSuspenseQuery } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";

import { harnessSessionQueries } from "~/data/harness-sessions";
import { LiveUpdates } from "~/data/live-updates";
import { q, throwRouteError } from "~/data/queries";
import { ChatShell } from "~/features/harness-chat/chat-shell";
import { authClient } from "~/lib/auth-client";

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

async function signOut() {
  await authClient.signOut();
  window.location.assign("/sign-in");
}

/** The same screen the board shows to someone signed in without a Factory profile. */
function NoProfile() {
  return (
    <main className="grid min-h-dvh place-items-center p-6 text-center" id="main" tabIndex={-1}>
      <div className="max-w-sm space-y-3">
        <h1 className="font-semibold text-lg">No Factory profile</h1>
        <p className="text-muted-foreground text-sm">
          You are signed in, but an owner has not added you to Factory yet.
        </p>
        <Button onClick={() => void signOut()} variant="outline">
          Sign out
        </Button>
      </div>
    </main>
  );
}
