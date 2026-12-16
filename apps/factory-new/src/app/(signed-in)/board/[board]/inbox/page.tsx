import type { Metadata } from "next";

import { InboxPage } from "./inbox-page";

export async function generateMetadata({
  params,
}: {
  params: Promise<{ board: string }>;
}): Promise<Metadata> {
  return { title: `Inbox · ${(await params).board} · Factory` };
}

export default function Page() {
  return <InboxPage />;
}
