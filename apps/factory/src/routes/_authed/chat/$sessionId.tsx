// /chat/<sessionId>: one chat (features/harness-chat/chat-view.tsx). A missing chat, or one
// that belongs to someone else, shows "Chat not found" inside the chat frame.
import { useSuspenseQuery } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";

import { Page } from "~/components/page";
import { harnessSessionQueries } from "~/data/harness-sessions";
import { throwRouteError } from "~/data/queries";
import { ChatNotFound, ChatView } from "~/features/harness-chat/chat-view";

/** Session IDs are lowercase UUIDs. */
const SESSION_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export const Route = createFileRoute("/_authed/chat/$sessionId")({
  loader: async ({ context: { queryClient }, params: { sessionId } }) => {
    if (!SESSION_ID.test(sessionId)) return { title: null };
    try {
      const session = await queryClient.ensureQueryData(harnessSessionQueries.get(sessionId));
      return { title: session?.title ?? null };
    } catch (error) {
      throwRouteError(error);
    }
  },
  head: ({ loaderData }) => ({
    meta: [{ title: `${loaderData?.title ?? "Chat"} · Factory` }],
  }),
  component: SessionPage,
});

function SessionPage() {
  const { sessionId } = Route.useParams();
  return SESSION_ID.test(sessionId) ? (
    <LoadedSession key={sessionId} sessionId={sessionId} />
  ) : (
    <MissingSession />
  );
}

function LoadedSession({ sessionId }: { sessionId: string }) {
  const { data: session } = useSuspenseQuery(harnessSessionQueries.get(sessionId));
  return session ? <ChatView session={session} /> : <MissingSession />;
}

function MissingSession() {
  return (
    <Page crumbs={[{ key: "chat", label: "Chat not found" }]}>
      <ChatNotFound />
    </Page>
  );
}
