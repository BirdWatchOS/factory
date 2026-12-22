import type { Metadata } from "next";

import { AgentRunsPage } from "./agent-runs-page";

export const metadata: Metadata = { title: "Agent runs · Settings · Factory" };

export default function Page() {
  return <AgentRunsPage />;
}
