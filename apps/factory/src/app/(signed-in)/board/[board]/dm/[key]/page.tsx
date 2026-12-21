import type { Metadata } from "next";

import { ConversationPage } from "~/features/direct/conversation-page";

// One placeholder conversation ships in the build; a real conversation's page is built on its
// first visit and kept. The page loads the conversation in the browser, for its members only.
export function generateStaticParams() {
  return [{ key: "dm-aaaaaaaaaa" }];
}

export async function generateMetadata({
  params,
}: {
  params: Promise<{ board: string }>;
}): Promise<Metadata> {
  // The browser keeps a fuller title current (shell/use-tab-title.ts). Names never go in the
  // static HTML: only members may know who is in a conversation.
  return { title: `Direct message · ${(await params).board} · Factory` };
}

export default function Page() {
  return <ConversationPage />;
}
