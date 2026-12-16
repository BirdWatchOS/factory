"use client";
// /chat/<sessionId>: one chat (features/harness-chat/chat-view.tsx). A missing chat, or one
// that belongs to someone else, shows "Chat not found" inside the chat frame.
import { useSuspenseQuery } from "@tanstack/react-query";
import { useEffect } from "react";

import { Page } from "~/components/page";
import { harnessSessionQueries } from "~/data/harness-sessions";
import { ChatNotFound, ChatView } from "~/features/harness-chat/chat-view";
import { useParams } from "~/lib/router";

/** Session IDs are lowercase UUIDs. */
const SESSION_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export function SessionPage() {
  const sessionId = useParams().sessionId ?? "";
  return SESSION_ID.test(sessionId) ? (
    <LoadedSession key={sessionId} sessionId={sessionId} />
  ) : (
    <MissingSession />
  );
}

function LoadedSession({ sessionId }: { sessionId: string }) {
  const { data: session } = useSuspenseQuery(harnessSessionQueries.get(sessionId));
  const title = session?.title ?? null;
  // The tab shows the chat's title.
  useEffect(() => {
    if (title !== null) document.title = `${title} · Factory`;
  }, [title]);
  return session ? <ChatView session={session} /> : <MissingSession />;
}

function MissingSession() {
  return (
    <Page crumbs={[{ key: "chat", label: "Chat not found" }]}>
      <ChatNotFound />
    </Page>
  );
}
