import type { Metadata } from "next";
import type { ReactNode } from "react";

import { ChatLayout } from "./chat-layout";

export const metadata: Metadata = { title: "Chat · Factory" };

export default function Layout({ children }: { children: ReactNode }) {
  return <ChatLayout>{children}</ChatLayout>;
}
