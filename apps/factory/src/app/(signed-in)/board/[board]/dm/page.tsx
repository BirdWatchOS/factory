import type { Metadata } from "next";

import { DirectListPage } from "~/features/direct/direct-list-page";

export async function generateMetadata({
  params,
}: {
  params: Promise<{ board: string }>;
}): Promise<Metadata> {
  return { title: `Direct messages · ${(await params).board} · Factory` };
}

export default function Page() {
  return <DirectListPage />;
}
