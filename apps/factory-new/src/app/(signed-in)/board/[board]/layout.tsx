import type { Metadata } from "next";
import type { ReactNode } from "react";

import { BoardLayout } from "./board-layout";

// One board ships in the build; any other board's page is built on its first visit and kept.
export function generateStaticParams() {
  return [{ board: "main" }];
}

export async function generateMetadata({
  params,
}: {
  params: Promise<{ board: string }>;
}): Promise<Metadata> {
  const { board } = await params;
  // The browser keeps a fuller title current (shell/use-tab-title.ts).
  return { title: `${board} · Factory` };
}

export default function Layout({ children }: { children: ReactNode }) {
  return <BoardLayout>{children}</BoardLayout>;
}
