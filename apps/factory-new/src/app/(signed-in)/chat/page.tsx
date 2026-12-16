import type { Metadata } from "next";

import { NewChatPage } from "./new-chat-page";

export const metadata: Metadata = { title: "New chat · Factory" };

export default function Page() {
  return <NewChatPage />;
}
