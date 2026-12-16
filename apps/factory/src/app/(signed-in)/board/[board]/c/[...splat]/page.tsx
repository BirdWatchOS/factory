import type { Metadata } from "next";

import { ChannelPage } from "./channel-page";

// One channel ships in the build; any other channel's page is built on its first visit and kept.
export function generateStaticParams() {
  return [{ splat: ["general"] }];
}

export async function generateMetadata({
  params,
}: {
  params: Promise<{ board: string; splat: string[] }>;
}): Promise<Metadata> {
  const { board, splat } = await params;
  return { title: `# ${splat.join("/")} · ${board} · Factory` };
}

export default function Page() {
  return <ChannelPage />;
}
