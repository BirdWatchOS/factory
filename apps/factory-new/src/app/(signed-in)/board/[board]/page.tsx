import type { Metadata } from "next";

import { ActivityPage } from "./activity-page";

export async function generateMetadata({
  params,
}: {
  params: Promise<{ board: string }>;
}): Promise<Metadata> {
  return { title: `Activity · ${(await params).board} · Factory` };
}

export default function Page() {
  return <ActivityPage />;
}
