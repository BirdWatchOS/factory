import type { Metadata } from "next";

import { NewMessagePage } from "~/features/direct/new-message-page";

export async function generateMetadata({
  params,
}: {
  params: Promise<{ board: string }>;
}): Promise<Metadata> {
  return { title: `New message · ${(await params).board} · Factory` };
}

export default function Page() {
  return <NewMessagePage />;
}
