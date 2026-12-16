import type { Metadata } from "next";

import { SessionPage } from "./session-page";

// Chats are built on their first visit and kept; the build needs one address to start from.
export function generateStaticParams() {
  return [{ sessionId: "new" }];
}

export const metadata: Metadata = { title: "Chat · Factory" };

export default function Page() {
  return <SessionPage />;
}
