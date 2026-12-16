import type { Metadata } from "next";

import { TasksPage } from "./tasks-page";

export async function generateMetadata({
  params,
}: {
  params: Promise<{ board: string }>;
}): Promise<Metadata> {
  return { title: `Tasks · ${(await params).board} · Factory` };
}

export default function Page() {
  return <TasksPage />;
}
