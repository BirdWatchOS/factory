// /chat: a new chat (features/harness-chat/new-chat.tsx).
import { createFileRoute } from "@tanstack/react-router";

import { NewChat } from "~/features/harness-chat/new-chat";

export const Route = createFileRoute("/_authed/chat/")({
  head: () => ({ meta: [{ title: "New chat · Factory" }] }),
  component: NewChat,
});
