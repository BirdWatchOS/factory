import { createFileRoute } from "@tanstack/react-router";

import { serveMcp } from "~/lib/mcp";

// The board's MCP server for coding agents, at https://factory.birdwatch.com/mcp
// (src/lib/mcp.ts). Setup guide: docs/board/agents.md.
export const Route = createFileRoute("/mcp")({
  server: {
    handlers: {
      GET: ({ request }) => serveMcp(request),
      POST: ({ request }) => serveMcp(request),
      DELETE: ({ request }) => serveMcp(request),
    },
  },
});
